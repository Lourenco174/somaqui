import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  bankStatementImports,
  bankStatementLines,
  documents,
  entrySuggestions,
  journalEntries,
  journalEntryLines,
} from "@/db/schema";
import {
  assertActiveLicense,
  assertCompanyAccess,
  assertRole,
  type AuthContext,
} from "@/lib/auth";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { formatKz, parseMoneyToMinor } from "@/lib/money";
import { recordAudit } from "./audit";
import { parseTabularFile } from "./automation-service";
import {
  classifyAngolaBankMovement,
  detectAngolaBankProfile,
  findOneToManyMatches,
} from "./angola-bank-parsers";
import { createJournalEntry } from "./ledger-service";
import { recordProductivityEvent } from "./telemetry-service";

function normHeader(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function pickCol(row: Record<string, string>, keys: string[]): string {
  for (const [k, v] of Object.entries(row)) {
    const nk = normHeader(k);
    if (keys.some((c) => nk === c || nk.includes(c))) return v.trim();
  }
  return "";
}

function parseDateIso(raw: string): string | null {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

function daysBetween(a: string, b: string): number {
  const msA = Date.parse(`${a}T00:00:00Z`);
  const msB = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return 999;
  return Math.abs(Math.round((msA - msB) / (24 * 60 * 60 * 1000)));
}

/**
 * Importa extracto bancário CSV/XLSX (sem inventar integração bancária directa) e sugere
 * correspondências explicáveis contra movimentos existentes na conta bancária PGC escolhida.
 */
export async function importAndReconcileBankStatement(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    bankAccountId: string;
    fileName: string;
    buffer: Buffer;
  }
) {
  const startedAt = performance.now();
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  const [[period], [bankAcc]] = await Promise.all([
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, input.periodId),
          eq(accountingPeriods.companyId, input.companyId),
          eq(accountingPeriods.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1),
    db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.id, input.bankAccountId),
          eq(accounts.companyId, input.companyId),
          eq(accounts.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1),
  ]);

  if (!period) throw new NotFoundError("Período contabilístico não encontrado.");
  if (!bankAcc) throw new NotFoundError("Conta bancária PGC não encontrada.");
  if (!bankAcc.isActive) {
    throw new ValidationError(`A conta bancária ${bankAcc.code} (${bankAcc.name}) está inactiva.`);
  }
  if (bankAcc.postingPolicy === "AGGREGATION") {
    throw new ValidationError(
      `A conta ${bankAcc.code} (${bankAcc.name}) é uma conta integradora (agregação). Seleccione uma subconta bancária movimentável (ex.: 43.1.1).`
    );
  }

  const { rows } = await parseTabularFile(input.buffer, input.fileName);

  // Carregar movimentos contabilísticos existentes nesta conta bancária
  const ledgerRows = await db
    .select({
      lineId: journalEntryLines.id,
      entryId: journalEntries.id,
      entryNumber: journalEntries.entryNumber,
      entryDate: journalEntries.entryDate,
      description: journalEntries.description,
      lineDescription: journalEntryLines.description,
      debitMinor: journalEntryLines.debitMinor,
      creditMinor: journalEntryLines.creditMinor,
      status: journalEntries.status,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .where(
      and(
        eq(journalEntryLines.workspaceId, ctx.workspace.id),
        eq(journalEntryLines.companyId, input.companyId),
        eq(journalEntryLines.accountId, bankAcc.id),
        inArray(journalEntries.status, ["POSTED", "SUBMITTED", "DRAFT"])
      )
    );

  // Em contas bancárias de Activo: Débito = Entrada (+), Crédito = Saída (-)
  const ledgerCandidates = ledgerRows.map((r) => ({
    ...r,
    signedMinor: Number(r.debitMinor) - Number(r.creditMinor),
    used: false,
  }));

  const detectedBank = detectAngolaBankProfile(
    `${input.fileName} ${Object.keys(rows[0] ?? {}).join(" ")} ${rows
      .slice(0, 5)
      .map((r) => Object.values(r).join(" "))
      .join(" ")}`
  );

  const parsedLines: Array<{
    lineNumber: number;
    txDate: string;
    description: string;
    reference: string;
    amountMinor: number;
    balanceAfterMinor: number | null;
    matchStatus: "MATCHED" | "LIKELY" | "UNMATCHED" | "DISCREPANCY";
    matchedEntryId: string | null;
    matchConfidence: number;
    matchExplanation: string;
    discrepancyMinor: number;
    bankProfile: string;
    matchedEntryIdsJson: string[];
    autoClassification: string;
  }> = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const lineNumber = i + 2;
    const rawDate = pickCol(r, ["data", "date", "data_movimento", "data_valor"]);
    const txDate = parseDateIso(rawDate);
    if (!txDate) {
      throw new ValidationError(`Data inválida na linha ${lineNumber} do extracto ("${rawDate}").`);
    }
    const description =
      pickCol(r, ["descricao", "description", "movimento", "historico", "detalhe"]) ||
      `Movimento linha ${lineNumber}`;
    const reference = pickCol(r, ["referencia", "ref", "documento", "doc"]);

    const rawSigned = pickCol(r, ["valor", "montante", "amount", "importe"]);
    const rawCredit = pickCol(r, ["entrada", "credito", "credit", "deposito"]);
    const rawDebit = pickCol(r, ["saida", "debito", "debit", "levantamento"]);
    const rawBalance = pickCol(r, ["saldo", "balance"]);

    let amountMinor = 0;
    if (rawSigned) {
      const clean = rawSigned.trim();
      const neg = clean.startsWith("-") || (clean.startsWith("(") && clean.endsWith(")"));
      const absMinor = parseMoneyToMinor(clean.replace(/^[-+(]+|[)]+$/g, ""));
      amountMinor = neg ? -absMinor : absMinor;
    } else {
      const inMinor = rawCredit ? parseMoneyToMinor(rawCredit) : 0;
      const outMinor = rawDebit ? parseMoneyToMinor(rawDebit) : 0;
      amountMinor = inMinor - outMinor;
    }

    let balanceAfterMinor: number | null = null;
    if (rawBalance) {
      try {
        const neg = rawBalance.trim().startsWith("-");
        const abs = parseMoneyToMinor(rawBalance.replace(/^-/, ""));
        balanceAfterMinor = neg ? -abs : abs;
      } catch {
        balanceAfterMinor = null;
      }
    }

    const feeClass = classifyAngolaBankMovement(description, amountMinor);

    // Correspondência explicável
    let bestExact = ledgerCandidates.find(
      (c) => !c.used && c.signedMinor === amountMinor && daysBetween(c.entryDate, txDate) <= 2
    );
    if (bestExact) {
      bestExact.used = true;
      parsedLines.push({
        lineNumber,
        txDate,
        description,
        reference,
        amountMinor,
        balanceAfterMinor,
        matchStatus: "MATCHED",
        matchedEntryId: bestExact.entryId,
        matchConfidence: 96,
        matchExplanation: `Correspondência exacta com Lançamento #${bestExact.entryNumber} (${bestExact.entryDate}, diferença de ${daysBetween(bestExact.entryDate, txDate)} dia(s), montante idêntico ${formatKz(Math.abs(amountMinor))}).`,
        discrepancyMinor: 0,
        bankProfile: detectedBank.code,
        matchedEntryIdsJson: [bestExact.entryId],
        autoClassification: feeClass.category,
      });
      continue;
    }

    const bestLikely = ledgerCandidates.find(
      (c) =>
        !c.used &&
        c.signedMinor === amountMinor &&
        daysBetween(c.entryDate, txDate) <= 10
    );
    if (bestLikely) {
      bestLikely.used = true;
      parsedLines.push({
        lineNumber,
        txDate,
        description,
        reference,
        amountMinor,
        balanceAfterMinor,
        matchStatus: "LIKELY",
        matchedEntryId: bestLikely.entryId,
        matchConfidence: 78,
        matchExplanation: `Correspondência provável com Lançamento #${bestLikely.entryNumber} (${bestLikely.entryDate}): mesmo valor (${formatKz(Math.abs(amountMinor))}), desfasamento de ${daysBetween(bestLikely.entryDate, txDate)} dia(s).`,
        discrepancyMinor: 0,
        bankProfile: detectedBank.code,
        matchedEntryIdsJson: [bestLikely.entryId],
        autoClassification: feeClass.category,
      });
      continue;
    }

    // Correspondência 1-para-N (1 transferência paga 2 a 4 lançamentos/facturas do mesmo sinal)
    const oneToMany = findOneToManyMatches(
      Math.abs(amountMinor),
      ledgerCandidates
        .filter(
          (c) =>
            !c.used &&
            Math.sign(c.signedMinor) === Math.sign(amountMinor) &&
            daysBetween(c.entryDate, txDate) <= 15
        )
        .map((c) => ({
          id: c.entryId,
          label: `#${c.entryNumber} (${formatKz(Math.abs(c.signedMinor))})`,
          amountAbsMinor: Math.abs(c.signedMinor),
          date: c.entryDate,
        }))
    );
    if (oneToMany) {
      for (const mid of oneToMany.matchedIds) {
        const hit = ledgerCandidates.find((c) => c.entryId === mid && !c.used);
        if (hit) hit.used = true;
      }
      parsedLines.push({
        lineNumber,
        txDate,
        description,
        reference,
        amountMinor,
        balanceAfterMinor,
        matchStatus: "LIKELY",
        matchedEntryId: oneToMany.matchedIds[0],
        matchConfidence: 84,
        matchExplanation: oneToMany.explanation,
        discrepancyMinor: 0,
        bankProfile: detectedBank.code,
        matchedEntryIdsJson: oneToMany.matchedIds,
        autoClassification: feeClass.category,
      });
      continue;
    }

    // Divergência: mesma data (<= 2 dias) ou referência igual com diferença de valor
    const refLower = reference.toLowerCase();
    const bestDiscrepancy = ledgerCandidates.find(
      (c) =>
        !c.used &&
        Math.sign(c.signedMinor) === Math.sign(amountMinor) &&
        (daysBetween(c.entryDate, txDate) <= 2 ||
          (refLower.length >= 3 &&
            `${c.description} ${c.lineDescription}`.toLowerCase().includes(refLower)))
    );

    if (bestDiscrepancy) {
      const diff = amountMinor - bestDiscrepancy.signedMinor;
      parsedLines.push({
        lineNumber,
        txDate,
        description,
        reference,
        amountMinor,
        balanceAfterMinor,
        matchStatus: "DISCREPANCY",
        matchedEntryId: bestDiscrepancy.entryId,
        matchConfidence: 55,
        matchExplanation: `Divergência face ao Lançamento #${bestDiscrepancy.entryNumber} (${bestDiscrepancy.entryDate}): extracto ${formatKz(amountMinor, { signed: true })} vs contabilidade ${formatKz(bestDiscrepancy.signedMinor, { signed: true })} (diferença ${formatKz(diff, { signed: true })}).`,
        discrepancyMinor: diff,
        bankProfile: detectedBank.code,
        matchedEntryIdsJson: [bestDiscrepancy.entryId],
        autoClassification: feeClass.category,
      });
      continue;
    }

    parsedLines.push({
      lineNumber,
      txDate,
      description,
      reference,
      amountMinor,
      balanceAfterMinor,
      matchStatus: "UNMATCHED",
      matchedEntryId: null,
      matchConfidence: feeClass.suggestedPgcCode ? 70 : 0,
      matchExplanation:
        feeClass.explanation ||
        `Sem movimento correspondente encontrado na contabilidade para esta data e valor (${detectedBank.name}).`,
      discrepancyMinor: 0,
      bankProfile: detectedBank.code,
      matchedEntryIdsJson: [],
      autoClassification: feeClass.category,
    });
  }

  const counts = {
    totalLines: parsedLines.length,
    matchedCount: parsedLines.filter((l) => l.matchStatus === "MATCHED").length,
    likelyCount: parsedLines.filter((l) => l.matchStatus === "LIKELY").length,
    unmatchedCount: parsedLines.filter((l) => l.matchStatus === "UNMATCHED").length,
    discrepancyCount: parsedLines.filter((l) => l.matchStatus === "DISCREPANCY").length,
  };

  const [imp] = await db
    .insert(bankStatementImports)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      bankAccountId: bankAcc.id,
      fileName: input.fileName,
      statementCurrency: "AOA",
      ...counts,
      createdBy: ctx.user.id,
    })
    .returning();

  const savedLines = [];
  for (const pl of parsedLines) {
    const [inserted] = await db
      .insert(bankStatementLines)
      .values({
        importId: imp.id,
        workspaceId: ctx.workspace.id,
        companyId: input.companyId,
        ...pl,
      })
      .returning();
    savedLines.push(inserted);
  }

  const durationMs = performance.now() - startedAt;
  await Promise.all([
    recordAudit(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "BANK_STATEMENT_IMPORTED",
      entityType: "bank_statement_import",
      entityId: imp.id,
      summary: `Extracto bancário "${input.fileName}" (${bankAcc.code}) reconciliado: ${counts.matchedCount} correspondido(s), ${counts.likelyCount} provável(eis), ${counts.discrepancyCount} divergência(s), ${counts.unmatchedCount} sem correspondência.`,
      after: counts,
    }),
    recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      eventType: "BANK_RECONCILED",
      durationMs,
      itemCount: counts.totalLines,
      metadata: counts,
    }),
  ]);

  return { statement: imp, lines: savedLines };
}

export async function listBankStatements(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const imports = await db
    .select()
    .from(bankStatementImports)
    .where(
      and(
        eq(bankStatementImports.workspaceId, ctx.workspace.id),
        eq(bankStatementImports.companyId, companyId)
      )
    )
    .orderBy(desc(bankStatementImports.createdAt))
    .limit(15);

  if (imports.length === 0) return [];
  const latestLines = await db
    .select()
    .from(bankStatementLines)
    .where(eq(bankStatementLines.importId, imports[0].id));

  return imports.map((imp, idx) => ({
    ...imp,
    lines: idx === 0 ? latestLines : [],
  }));
}

export async function resolveBankStatementLine(
  db: AppDb,
  ctx: AuthContext,
  input: {
    lineId: string;
    action: "CONFIRM_MATCH" | "IGNORE" | "CREATE_DRAFT";
    entryId?: string;
    contraAccountId?: string;
    journalId?: string;
  }
) {
  assertActiveLicense(ctx);
  const [line] = await db
    .select()
    .from(bankStatementLines)
    .where(
      and(
        eq(bankStatementLines.id, input.lineId),
        eq(bankStatementLines.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!line) throw new NotFoundError("Linha de extracto bancário não encontrada.");
  await assertCompanyAccess(db, ctx, line.companyId);

  const [imp] = await db
    .select()
    .from(bankStatementImports)
    .where(
      and(
        eq(bankStatementImports.id, line.importId),
        eq(bankStatementImports.workspaceId, ctx.workspace.id),
        eq(bankStatementImports.companyId, line.companyId)
      )
    )
    .limit(1);
  if (!imp) throw new NotFoundError("Importação de extracto não encontrada.");

  if (input.action === "IGNORE") {
    const [updated] = await db
      .update(bankStatementLines)
      .set({
        matchStatus: "IGNORED",
        reviewedBy: ctx.user.id,
        reviewedAt: new Date(),
      })
      .where(eq(bankStatementLines.id, line.id))
      .returning();
    return { line: updated };
  }

  if (input.action === "CONFIRM_MATCH") {
    const targetEntryId = input.entryId || line.matchedEntryId;
    if (!targetEntryId) {
      throw new ValidationError("Indique o lançamento contabilístico para associar.");
    }
    const [targetEntry] = await db
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.id, targetEntryId),
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, line.companyId)
        )
      )
      .limit(1);
    if (!targetEntry) {
      throw new ValidationError("O lançamento indicado não pertence a esta empresa.");
    }
    const [updated] = await db
      .update(bankStatementLines)
      .set({
        matchStatus: "MATCHED",
        matchedEntryId: targetEntry.id,
        discrepancyMinor: 0,
        matchExplanation: `Associação confirmada manualmente por ${ctx.user.name}.`,
        reviewedBy: ctx.user.id,
        reviewedAt: new Date(),
      })
      .where(eq(bankStatementLines.id, line.id))
      .returning();
    return { line: updated };
  }

  // CREATE_DRAFT: cria lançamento em rascunho equilibrado (nunca auto-publica!)
  if (!input.contraAccountId || !input.journalId) {
    throw new ValidationError("Seleccione a conta de contrapartida e o diário para criar o rascunho.");
  }
  const absAmt = Math.abs(Number(line.amountMinor));
  if (absAmt <= 0) throw new ValidationError("Linha sem valor positivo para lançamento.");

  const isInflow = Number(line.amountMinor) > 0;
  const entry = await createJournalEntry(db, ctx, {
    companyId: line.companyId,
    periodId: imp.periodId,
    journalId: input.journalId,
    entryDate: line.txDate,
    description: `Extracto bancário: ${line.description}${line.reference ? ` (${line.reference})` : ""}`,
    lines: isInflow
      ? [
          { accountId: imp.bankAccountId, description: line.description, debitMinor: absAmt, creditMinor: 0 },
          { accountId: input.contraAccountId, description: line.description, debitMinor: 0, creditMinor: absAmt },
        ]
      : [
          { accountId: input.contraAccountId, description: line.description, debitMinor: absAmt, creditMinor: 0 },
          { accountId: imp.bankAccountId, description: line.description, debitMinor: 0, creditMinor: absAmt },
        ],
  });

  const [updated] = await db
    .update(bankStatementLines)
    .set({
      matchStatus: "DRAFT_CREATED",
      matchedEntryId: entry.id,
      matchExplanation: `Rascunho de lançamento #${entry.entryNumber} preparado por ${ctx.user.name} (aguarda revisão/publicação).`,
      reviewedBy: ctx.user.id,
      reviewedAt: new Date(),
    })
    .where(eq(bankStatementLines.id, line.id))
    .returning();

  return { line: updated, entry };
}

/**
 * Revisão em lote por excepções: agrega movimentos sem documento, duplicados por rever,
 * divergências bancárias, contas por validar movimentadas e sugestões de risco.
 */
export async function getReviewExceptions(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; periodId?: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"]);
  await assertCompanyAccess(db, ctx, input.companyId);

  const entryConds = [
    eq(journalEntries.workspaceId, ctx.workspace.id),
    eq(journalEntries.companyId, input.companyId),
    isNull(journalEntries.sourceDocumentId),
  ];
  if (input.periodId) entryConds.push(eq(journalEntries.periodId, input.periodId));

  const docConds = [
    eq(documents.workspaceId, ctx.workspace.id),
    eq(documents.companyId, input.companyId),
    isNull(documents.duplicateReviewedAt),
  ];
  if (input.periodId) docConds.push(eq(documents.periodId, input.periodId));

  const [entriesNoDoc, allPendingDupDocs, bankDiscrepancies, riskySuggestions] = await Promise.all([
    db
      .select({
        id: journalEntries.id,
        entryNumber: journalEntries.entryNumber,
        entryDate: journalEntries.entryDate,
        description: journalEntries.description,
        totalDebitMinor: journalEntries.totalDebitMinor,
        status: journalEntries.status,
      })
      .from(journalEntries)
      .where(and(...entryConds))
      .orderBy(desc(journalEntries.entryDate))
      .limit(50),
    db
      .select()
      .from(documents)
      .where(and(...docConds))
      .limit(100),
    db
      .select()
      .from(bankStatementLines)
      .where(
        and(
          eq(bankStatementLines.workspaceId, ctx.workspace.id),
          eq(bankStatementLines.companyId, input.companyId),
          inArray(bankStatementLines.matchStatus, ["DISCREPANCY", "UNMATCHED"])
        )
      )
      .limit(50),
    db
      .select()
      .from(entrySuggestions)
      .where(
        and(
          eq(entrySuggestions.workspaceId, ctx.workspace.id),
          eq(entrySuggestions.companyId, input.companyId),
          eq(entrySuggestions.status, "PENDING_REVIEW"),
          inArray(entrySuggestions.riskLevel, ["MEDIUM", "HIGH"])
        )
      )
      .limit(50),
  ]);

  const unreviewedDuplicates = allPendingDupDocs.filter((d) => Boolean(d.duplicateOfDocumentId));

  return {
    counts: {
      entriesWithoutDocument: entriesNoDoc.length,
      unreviewedDuplicates: unreviewedDuplicates.length,
      bankExceptions: bankDiscrepancies.length,
      riskySuggestions: riskySuggestions.length,
      total:
        entriesNoDoc.length +
        unreviewedDuplicates.length +
        bankDiscrepancies.length +
        riskySuggestions.length,
    },
    entriesWithoutDocument: entriesNoDoc,
    unreviewedDuplicates,
    bankExceptions: bankDiscrepancies,
    riskySuggestions,
  };
}
