import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  counterparties,
  documents,
  journalEntries,
  journalEntryLines,
  journals,
  users,
  workspaces,
} from "@/db/schema";
import {
  assertCompanyAccess,
  assertRole,
  getAccessibleCompanyIds,
  type AuthContext,
} from "@/lib/auth";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { formatDateAO } from "@/lib/format";
import { checkDoubleEntryBalance, formatKz } from "@/lib/money";
import type { EntryStatus } from "@/lib/validation";
import { recordAudit } from "./audit";

export interface EntryLineInput {
  accountId: string;
  description: string;
  sourceDocumentId?: string | null;
  lineDate?: string;
  debitMinor: number;
  creditMinor: number;
}

async function validateEntryCore(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId: string;
    journalId: string;
    entryDate: string;
    sourceDocumentId?: string | null;
    counterpartyId?: string | null;
    lines: EntryLineInput[];
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);

  // 1. Validar período e verificar que está ABERTO
  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, params.periodId),
        eq(accountingPeriods.companyId, params.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!period) {
    throw new ValidationError("O período contabilístico seleccionado não existe nesta empresa.");
  }

  if (period.status === "CLOSED") {
    throw new ConflictError(
      `O período "${period.name}" está fechado. Não é possível criar ou alterar lançamentos sem reabertura autorizada e registada em auditoria.`
    );
  }

  if (params.entryDate < period.startDate || params.entryDate > period.endDate) {
    throw new ValidationError(
      `A data do lançamento (${formatDateAO(params.entryDate)}) deve estar dentro do período "${period.name}" (${formatDateAO(period.startDate)} a ${formatDateAO(period.endDate)}).`
    );
  }

  // 2. Validar diário activo da mesma empresa
  const [journal] = await db
    .select()
    .from(journals)
    .where(
      and(
        eq(journals.id, params.journalId),
        eq(journals.companyId, params.companyId),
        eq(journals.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!journal || !journal.isActive) {
    throw new ValidationError("O diário seleccionado não está activo nesta empresa.");
  }

  // 3. Validar documento de origem (cabeçalho + linhas) e terceiro (SAF-T) pertencem à mesma empresa
  const docIdsToVerify = new Set<string>();
  if (params.sourceDocumentId) docIdsToVerify.add(params.sourceDocumentId);
  for (const line of params.lines ?? []) {
    if (line.sourceDocumentId) docIdsToVerify.add(line.sourceDocumentId);
  }
  if (docIdsToVerify.size > 0) {
    const idList = [...docIdsToVerify];
    const foundDocs = await db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          inArray(documents.id, idList),
          eq(documents.companyId, params.companyId),
          eq(documents.workspaceId, ctx.workspace.id)
        )
      );
    if (foundDocs.length !== idList.length) {
      throw new ValidationError("O documento de origem indicado não pertence a esta empresa.");
    }
  }

  if (params.counterpartyId) {
    const [cp] = await db
      .select({ id: counterparties.id })
      .from(counterparties)
      .where(
        and(
          eq(counterparties.id, params.counterpartyId),
          eq(counterparties.companyId, params.companyId),
          eq(counterparties.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1);
    if (!cp) {
      throw new ValidationError("O cliente ou fornecedor indicado não pertence a esta empresa.");
    }
  }

  // 4. Validar linhas e equilíbrio em partidas dobradas (aritmética inteira exata!)
  if (!params.lines || params.lines.length < 2) {
    throw new ValidationError("Um lançamento contabilístico requer pelo menos duas linhas.");
  }

  for (let i = 0; i < params.lines.length; i++) {
    const line = params.lines[i];
    if (!Number.isInteger(line.debitMinor) || !Number.isInteger(line.creditMinor)) {
      throw new ValidationError(`Linha ${i + 1}: montantes devem ser valores exactos em cêntimos.`);
    }
    if (line.debitMinor < 0 || line.creditMinor < 0) {
      throw new ValidationError(`Linha ${i + 1}: montantes não podem ser negativos.`);
    }
    if (
      !(
        (line.debitMinor > 0 && line.creditMinor === 0) ||
        (line.creditMinor > 0 && line.debitMinor === 0)
      )
    ) {
      throw new ValidationError(
        `Linha ${i + 1}: informe um valor positivo apenas em Débito ou apenas em Crédito.`
      );
    }
  }

  const balance = checkDoubleEntryBalance(params.lines);
  if (!balance.isBalanced) {
    throw new ValidationError(
      `Lançamento desequilibrado: Total de Débitos (${formatKz(balance.totalDebitMinor)}) difere do Total de Créditos (${formatKz(balance.totalCreditMinor)}). Diferença: ${formatKz(Math.abs(balance.differenceMinor))}.`,
      {
        totalDebitMinor: balance.totalDebitMinor,
        totalCreditMinor: balance.totalCreditMinor,
        differenceMinor: balance.differenceMinor,
      }
    );
  }

  // 5. Validar que todas as contas existem, pertencem à mesma empresa, estão ACTIVAS e são movimentáveis (quando política validada)
  const uniqueAccountIds = [...new Set(params.lines.map((l) => l.accountId))];
  const accountRows = await db
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      isActive: accounts.isActive,
      postingPolicy: accounts.postingPolicy,
      postingPolicyValidated: accounts.postingPolicyValidated,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.workspaceId, ctx.workspace.id),
        eq(accounts.companyId, params.companyId),
        inArray(accounts.id, uniqueAccountIds)
      )
    );

  const accountMap = new Map(accountRows.map((a) => [a.id, a]));
  for (let i = 0; i < params.lines.length; i++) {
    const acc = accountMap.get(params.lines[i].accountId);
    if (!acc) {
      throw new ValidationError(
        `Linha ${i + 1}: a conta seleccionada não pertence ao plano de contas desta empresa.`
      );
    }
    if (!acc.isActive) {
      throw new ValidationError(
        `Linha ${i + 1}: a conta ${acc.code} (${acc.name}) está inactiva e não pode receber lançamentos.`
      );
    }
    if (acc.postingPolicy === "AGGREGATION") {
      throw new ValidationError(
        `Linha ${i + 1}: a conta ${acc.code} (${acc.name}) é uma conta de agregação (integradora) e não permite lançamentos directos. Seleccione uma subconta movimentável.`
      );
    }
  }

  return { period, journal, balance, accountMap };
}

async function getNextEntryNumber(db: AppDb, companyId: string): Promise<number> {
  const rows = await db
    .select({
      maxNum: sql<number>`COALESCE(MAX(${journalEntries.entryNumber}), 0)`,
    })
    .from(journalEntries)
    .where(eq(journalEntries.companyId, companyId));
  return Number(rows[0]?.maxNum ?? 0) + 1;
}

export async function listJournalEntries(
  db: AppDb,
  ctx: AuthContext,
  filters?: {
    companyId?: string;
    periodId?: string;
    journalId?: string;
    status?: EntryStatus | "ALL";
  }
) {
  let companyIds: string[];
  if (filters?.companyId) {
    await assertCompanyAccess(db, ctx, filters.companyId);
    companyIds = [filters.companyId];
  } else {
    companyIds = await getAccessibleCompanyIds(db, ctx);
  }
  if (companyIds.length === 0) return [];

  const conditions = [
    eq(journalEntries.workspaceId, ctx.workspace.id),
    inArray(journalEntries.companyId, companyIds),
  ];
  if (filters?.periodId) conditions.push(eq(journalEntries.periodId, filters.periodId));
  if (filters?.journalId) conditions.push(eq(journalEntries.journalId, filters.journalId));
  if (filters?.status && filters.status !== "ALL") {
    conditions.push(eq(journalEntries.status, filters.status));
  }

  return db
    .select({
      id: journalEntries.id,
      companyId: journalEntries.companyId,
      companyName: companies.name,
      periodId: journalEntries.periodId,
      periodName: accountingPeriods.name,
      periodStatus: accountingPeriods.status,
      journalId: journalEntries.journalId,
      journalCode: journals.code,
      journalName: journals.name,
      entryNumber: journalEntries.entryNumber,
      entryDate: journalEntries.entryDate,
      description: journalEntries.description,
      sourceDocumentId: journalEntries.sourceDocumentId,
      status: journalEntries.status,
      totalDebitMinor: journalEntries.totalDebitMinor,
      totalCreditMinor: journalEntries.totalCreditMinor,
      reversalOfEntryId: journalEntries.reversalOfEntryId,
      reversedByEntryId: journalEntries.reversedByEntryId,
      reversalReason: journalEntries.reversalReason,
      createdByName: users.name,
      postedAt: journalEntries.postedAt,
      createdAt: journalEntries.createdAt,
    })
    .from(journalEntries)
    .innerJoin(companies, eq(journalEntries.companyId, companies.id))
    .innerJoin(accountingPeriods, eq(journalEntries.periodId, accountingPeriods.id))
    .innerJoin(journals, eq(journalEntries.journalId, journals.id))
    .leftJoin(users, eq(journalEntries.createdBy, users.id))
    .where(and(...conditions))
    .orderBy(desc(journalEntries.entryDate), desc(journalEntries.entryNumber));
}

export async function getJournalEntryDetail(db: AppDb, ctx: AuthContext, entryId: string) {
  const rows = await db
    .select({
      id: journalEntries.id,
      workspaceId: journalEntries.workspaceId,
      companyId: journalEntries.companyId,
      companyName: companies.name,
      periodId: journalEntries.periodId,
      periodName: accountingPeriods.name,
      periodStatus: accountingPeriods.status,
      journalId: journalEntries.journalId,
      journalCode: journals.code,
      journalName: journals.name,
      entryNumber: journalEntries.entryNumber,
      entryDate: journalEntries.entryDate,
      description: journalEntries.description,
      sourceDocumentId: journalEntries.sourceDocumentId,
      counterpartyId: journalEntries.counterpartyId,
      status: journalEntries.status,
      totalDebitMinor: journalEntries.totalDebitMinor,
      totalCreditMinor: journalEntries.totalCreditMinor,
      reversalOfEntryId: journalEntries.reversalOfEntryId,
      reversedByEntryId: journalEntries.reversedByEntryId,
      reversalReason: journalEntries.reversalReason,
      createdBy: journalEntries.createdBy,
      submittedBy: journalEntries.submittedBy,
      submittedAt: journalEntries.submittedAt,
      rejectedBy: journalEntries.rejectedBy,
      rejectedAt: journalEntries.rejectedAt,
      rejectionReason: journalEntries.rejectionReason,
      postedAt: journalEntries.postedAt,
      createdAt: journalEntries.createdAt,
    })
    .from(journalEntries)
    .innerJoin(companies, eq(journalEntries.companyId, companies.id))
    .innerJoin(accountingPeriods, eq(journalEntries.periodId, accountingPeriods.id))
    .innerJoin(journals, eq(journalEntries.journalId, journals.id))
    .where(
      and(eq(journalEntries.id, entryId), eq(journalEntries.workspaceId, ctx.workspace.id))
    )
    .limit(1);

  const entry = rows[0];
  if (!entry) throw new NotFoundError("Lançamento contabilístico não encontrado.");
  await assertCompanyAccess(db, ctx, entry.companyId);

  const lines = await db
    .select({
      id: journalEntryLines.id,
      lineNumber: journalEntryLines.lineNumber,
      accountId: journalEntryLines.accountId,
      accountCode: accounts.code,
      accountName: accounts.name,
      description: journalEntryLines.description,
      sourceDocumentId: journalEntryLines.sourceDocumentId,
      lineDate: journalEntryLines.lineDate,
      debitMinor: journalEntryLines.debitMinor,
      creditMinor: journalEntryLines.creditMinor,
    })
    .from(journalEntryLines)
    .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
    .where(
      and(
        eq(journalEntryLines.entryId, entry.id),
        eq(journalEntryLines.companyId, entry.companyId),
        eq(journalEntryLines.workspaceId, ctx.workspace.id)
      )
    )
    .orderBy(asc(journalEntryLines.lineNumber));

  let sourceDocument = null;
  if (entry.sourceDocumentId) {
    const [doc] = await db
      .select({
        id: documents.id,
        docType: documents.docType,
        docNumber: documents.docNumber,
        docDate: documents.docDate,
        description: documents.description,
        amountMinor: documents.amountMinor,
        status: documents.status,
      })
      .from(documents)
      .where(
        and(
          eq(documents.id, entry.sourceDocumentId),
          eq(documents.companyId, entry.companyId),
          eq(documents.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1);
    sourceDocument = doc ?? null;
  }

  return { ...entry, lines, sourceDocument };
}

export async function createJournalEntry(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    journalId: string;
    entryDate: string;
    description: string;
    sourceDocumentId?: string | null;
    counterpartyId?: string | null;
    lines: EntryLineInput[];
  }
) {
  const { balance } = await validateEntryCore(db, ctx, input);

  return db.transaction(async (tx) => {
    const entryNumber = await getNextEntryNumber(tx as unknown as AppDb, input.companyId);

    const [entry] = await tx
      .insert(journalEntries)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: input.companyId,
        periodId: input.periodId,
        journalId: input.journalId,
        entryNumber,
        entryDate: input.entryDate,
        description: input.description.trim(),
        sourceDocumentId: input.sourceDocumentId ?? null,
        counterpartyId: input.counterpartyId ?? null,
        status: "DRAFT",
        totalDebitMinor: balance.totalDebitMinor,
        totalCreditMinor: balance.totalCreditMinor,
        createdBy: ctx.user.id,
      })
      .returning();

    const insertedLines = await tx
      .insert(journalEntryLines)
      .values(
        input.lines.map((line, idx) => ({
          workspaceId: ctx.workspace.id,
          companyId: input.companyId,
          entryId: entry.id,
          lineNumber: idx + 1,
          accountId: line.accountId,
          description: line.description.trim(),
          sourceDocumentId: line.sourceDocumentId ?? input.sourceDocumentId ?? null,
          lineDate: line.lineDate ?? input.entryDate,
          debitMinor: line.debitMinor,
          creditMinor: line.creditMinor,
        }))
      )
      .returning();

    await recordAudit(tx as unknown as AppDb, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "ENTRY_CREATED",
      entityType: "journal_entry",
      entityId: entry.id,
      summary: `Rascunho de lançamento #${entry.entryNumber} criado (${formatKz(entry.totalDebitMinor)}): ${entry.description}`,
      after: {
        entryNumber: entry.entryNumber,
        status: entry.status,
        entryDate: entry.entryDate,
        totalDebitMinor: entry.totalDebitMinor,
        totalCreditMinor: entry.totalCreditMinor,
        lineCount: insertedLines.length,
      },
    });

    return { ...entry, lines: insertedLines };
  });
}

export async function createAndPostJournalEntry(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    journalId: string;
    entryDate: string;
    description: string;
    sourceDocumentId?: string | null;
    counterpartyId?: string | null;
    lines: EntryLineInput[];
  },
  opts?: { tx?: AppDb }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "aprovar e publicar lançamentos contabilísticos");
  const runner = opts?.tx ?? db;
  const { balance } = await validateEntryCore(runner, ctx, input);

  const persist = async (tx: AppDb) => {
    const entryNumber = await getNextEntryNumber(tx, input.companyId);
    const now = new Date();

    const [entry] = await tx
      .insert(journalEntries)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: input.companyId,
        periodId: input.periodId,
        journalId: input.journalId,
        entryNumber,
        entryDate: input.entryDate,
        description: input.description.trim(),
        sourceDocumentId: input.sourceDocumentId ?? null,
        counterpartyId: input.counterpartyId ?? null,
        status: "POSTED",
        totalDebitMinor: balance.totalDebitMinor,
        totalCreditMinor: balance.totalCreditMinor,
        createdBy: ctx.user.id,
        postedBy: ctx.user.id,
        postedAt: now,
      })
      .returning();

    const insertedLines = await tx
      .insert(journalEntryLines)
      .values(
        input.lines.map((line, idx) => ({
          workspaceId: ctx.workspace.id,
          companyId: input.companyId,
          entryId: entry.id,
          lineNumber: idx + 1,
          accountId: line.accountId,
          description: line.description.trim(),
          sourceDocumentId: line.sourceDocumentId ?? input.sourceDocumentId ?? null,
          lineDate: line.lineDate ?? input.entryDate,
          debitMinor: line.debitMinor,
          creditMinor: line.creditMinor,
        }))
      )
      .returning();

    await recordAudit(tx, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "ENTRY_POSTED",
      entityType: "journal_entry",
      entityId: entry.id,
      summary: `Lançamento #${entry.entryNumber} criado e publicado automaticamente (${formatKz(entry.totalDebitMinor)}): ${entry.description}`,
      after: {
        entryNumber: entry.entryNumber,
        status: entry.status,
        entryDate: entry.entryDate,
        totalDebitMinor: entry.totalDebitMinor,
        totalCreditMinor: entry.totalCreditMinor,
        lineCount: insertedLines.length,
        postedAt: now,
      },
    });

    return { ...entry, lines: insertedLines };
  };

  if (opts?.tx) {
    return persist(opts.tx);
  }
  return db.transaction(async (tx) => persist(tx as unknown as AppDb));
}

export async function updateJournalEntry(
  db: AppDb,
  ctx: AuthContext,
  entryId: string,
  input: {
    journalId?: string;
    entryDate?: string;
    description?: string;
    sourceDocumentId?: string | null;
    counterpartyId?: string | null;
    lines?: EntryLineInput[];
  }
) {
  const [existing] = await db
    .select()
    .from(journalEntries)
    .where(
      and(eq(journalEntries.id, entryId), eq(journalEntries.workspaceId, ctx.workspace.id))
    )
    .limit(1);

  if (!existing) throw new NotFoundError("Lançamento contabilístico não encontrado.");
  await assertCompanyAccess(db, ctx, existing.companyId);

  if (existing.status === "POSTED" || existing.status === "REVERSED") {
    throw new ConflictError(
      "Lançamentos publicados são imutáveis e nunca podem ser editados ou apagados. Utilize o fluxo de estorno e crie um novo lançamento."
    );
  }

  if (existing.status === "SUBMITTED" && ctx.role === "TECHNICIAN") {
    throw new ConflictError(
      "Este lançamento já foi submetido para revisão. Aguarde a validação de um contabilista/supervisor."
    );
  }

  const currentLines = await db
    .select()
    .from(journalEntryLines)
    .where(eq(journalEntryLines.entryId, existing.id))
    .orderBy(asc(journalEntryLines.lineNumber));

  const nextLines: EntryLineInput[] =
    input.lines ??
    currentLines.map((l) => ({
      accountId: l.accountId,
      description: l.description,
      sourceDocumentId: l.sourceDocumentId,
      lineDate: l.lineDate,
      debitMinor: l.debitMinor,
      creditMinor: l.creditMinor,
    }));

  const nextDate = input.entryDate ?? existing.entryDate;
  const nextJournalId = input.journalId ?? existing.journalId;
  const nextDocId =
    input.sourceDocumentId !== undefined ? input.sourceDocumentId : existing.sourceDocumentId;
  const nextCounterpartyId =
    input.counterpartyId !== undefined ? input.counterpartyId : existing.counterpartyId;

  const { balance } = await validateEntryCore(db, ctx, {
    companyId: existing.companyId,
    periodId: existing.periodId,
    journalId: nextJournalId,
    entryDate: nextDate,
    sourceDocumentId: nextDocId,
    counterpartyId: nextCounterpartyId,
    lines: nextLines,
  });

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(journalEntries)
      .set({
        journalId: nextJournalId,
        entryDate: nextDate,
        description: input.description?.trim() ?? existing.description,
        sourceDocumentId: nextDocId,
        counterpartyId: nextCounterpartyId,
        totalDebitMinor: balance.totalDebitMinor,
        totalCreditMinor: balance.totalCreditMinor,
        updatedAt: new Date(),
      })
      .where(eq(journalEntries.id, existing.id))
      .returning();

    let savedLines = currentLines;
    if (input.lines) {
      await tx.delete(journalEntryLines).where(eq(journalEntryLines.entryId, existing.id));
      savedLines = await tx
        .insert(journalEntryLines)
        .values(
          nextLines.map((line, idx) => ({
            workspaceId: ctx.workspace.id,
            companyId: existing.companyId,
            entryId: existing.id,
            lineNumber: idx + 1,
            accountId: line.accountId,
            description: line.description.trim(),
            sourceDocumentId: line.sourceDocumentId ?? nextDocId ?? null,
            lineDate: line.lineDate ?? nextDate,
            debitMinor: line.debitMinor,
            creditMinor: line.creditMinor,
          }))
        )
        .returning();
    }

    await recordAudit(tx as unknown as AppDb, {
      workspaceId: ctx.workspace.id,
      companyId: existing.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "ENTRY_UPDATED",
      entityType: "journal_entry",
      entityId: existing.id,
      summary: `Lançamento #${existing.entryNumber} actualizado (${formatKz(updated.totalDebitMinor)}).`,
      before: {
        description: existing.description,
        entryDate: existing.entryDate,
        totalDebitMinor: existing.totalDebitMinor,
      },
      after: {
        description: updated.description,
        entryDate: updated.entryDate,
        totalDebitMinor: updated.totalDebitMinor,
      },
    });

    return { ...updated, lines: savedLines };
  });
}

export async function submitJournalEntry(db: AppDb, ctx: AuthContext, entryId: string) {
  const detail = await getJournalEntryDetail(db, ctx, entryId);
  if (detail.status !== "DRAFT") {
    throw new ConflictError(
      `Apenas lançamentos em rascunho podem ser submetidos para revisão (estado actual: ${detail.status}).`
    );
  }
  if (detail.periodStatus === "CLOSED") {
    throw new ConflictError(
      `O período "${detail.periodName}" está fechado. Não é possível submeter lançamentos.`
    );
  }

  const balance = checkDoubleEntryBalance(detail.lines);
  if (!balance.isBalanced) {
    throw new ValidationError("O lançamento não está equilibrado e não pode ser submetido.");
  }

  // Revalida contas activas, não-agregadoras e datas no período antes de submeter
  await validateEntryCore(db, ctx, {
    companyId: detail.companyId,
    periodId: detail.periodId,
    journalId: detail.journalId,
    entryDate: detail.entryDate,
    sourceDocumentId: detail.sourceDocumentId,
    lines: detail.lines.map((l) => ({
      accountId: l.accountId,
      description: l.description,
      sourceDocumentId: l.sourceDocumentId,
      lineDate: l.lineDate,
      debitMinor: l.debitMinor,
      creditMinor: l.creditMinor,
    })),
  });

  const [updated] = await db
    .update(journalEntries)
    .set({
      status: "SUBMITTED",
      submittedBy: ctx.user.id,
      submittedAt: new Date(),
      rejectedBy: null,
      rejectedAt: null,
      rejectionReason: null,
      updatedAt: new Date(),
    })
    .where(eq(journalEntries.id, detail.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: detail.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ENTRY_SUBMITTED",
    entityType: "journal_entry",
    entityId: detail.id,
    summary: `Lançamento #${detail.entryNumber} submetido para revisão de contabilista.`,
    before: { status: detail.status },
    after: { status: updated.status },
  });

  return updated;
}

export async function rejectJournalEntry(
  db: AppDb,
  ctx: AuthContext,
  entryId: string,
  reason: string
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "rejeitar ou devolver lançamentos para rascunho");

  const detail = await getJournalEntryDetail(db, ctx, entryId);
  if (detail.status !== "SUBMITTED") {
    throw new ConflictError(
      `Apenas lançamentos submetidos para revisão podem ser devolvidos para rascunho (estado actual: ${detail.status}).`
    );
  }
  if (detail.periodStatus === "CLOSED") {
    throw new ConflictError(`O período "${detail.periodName}" está fechado.`);
  }

  const cleanReason = reason.trim();
  if (cleanReason.length < 5) {
    throw new ValidationError("Indique o motivo da devolução para rascunho (mínimo 5 caracteres).");
  }

  const [updated] = await db
    .update(journalEntries)
    .set({
      status: "DRAFT",
      rejectedBy: ctx.user.id,
      rejectedAt: new Date(),
      rejectionReason: cleanReason,
      updatedAt: new Date(),
    })
    .where(eq(journalEntries.id, detail.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: detail.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ENTRY_REJECTED_TO_DRAFT",
    entityType: "journal_entry",
    entityId: detail.id,
    summary: `Lançamento #${detail.entryNumber} devolvido para rascunho por ${ctx.user.name}. Motivo: ${cleanReason}`,
    before: { status: detail.status },
    after: { status: updated.status, rejectionReason: cleanReason },
  });

  return updated;
}

export async function postJournalEntry(db: AppDb, ctx: AuthContext, entryId: string) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "aprovar e publicar lançamentos contabilísticos");

  const detail = await getJournalEntryDetail(db, ctx, entryId);
  if (detail.status !== "DRAFT" && detail.status !== "SUBMITTED") {
    throw new ConflictError(
      `Este lançamento não pode ser publicado no estado actual (${detail.status}).`
    );
  }
  if (detail.periodStatus === "CLOSED") {
    throw new ConflictError(
      `O período "${detail.periodName}" está fechado. Reabra o período mediante autorização antes de publicar.`
    );
  }

  // Segregação de funções opcional por escritório: quem criou/submeteu não aprova o mesmo lançamento
  const [ws] = await db
    .select({ enforceSegregationOfDuties: workspaces.enforceSegregationOfDuties })
    .from(workspaces)
    .where(eq(workspaces.id, ctx.workspace.id))
    .limit(1);

  if (
    ws?.enforceSegregationOfDuties &&
    (detail.createdBy === ctx.user.id || detail.submittedBy === ctx.user.id)
  ) {
    throw new ForbiddenError(
      "Segregação de funções activa neste escritório: o utilizador que criou ou submeteu o lançamento não pode aprová-lo/publicá-lo. Solicite aprovação a outro contabilista ou administrador."
    );
  }

  // Revalidar contas activas e equilíbrio no servidor antes da publicação definitiva
  await validateEntryCore(db, ctx, {
    companyId: detail.companyId,
    periodId: detail.periodId,
    journalId: detail.journalId,
    entryDate: detail.entryDate,
    sourceDocumentId: detail.sourceDocumentId,
    lines: detail.lines.map((l) => ({
      accountId: l.accountId,
      description: l.description,
      sourceDocumentId: l.sourceDocumentId,
      lineDate: l.lineDate,
      debitMinor: l.debitMinor,
      creditMinor: l.creditMinor,
    })),
  });

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(journalEntries)
      .set({
        status: "POSTED",
        postedBy: ctx.user.id,
        postedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(journalEntries.id, detail.id))
      .returning();

    if (detail.sourceDocumentId) {
      await tx
        .update(documents)
        .set({ status: "POSTED", updatedAt: new Date() })
        .where(
          and(
            eq(documents.id, detail.sourceDocumentId),
            eq(documents.workspaceId, ctx.workspace.id)
          )
        );
    }

    await recordAudit(tx as unknown as AppDb, {
      workspaceId: ctx.workspace.id,
      companyId: detail.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "ENTRY_POSTED",
      entityType: "journal_entry",
      entityId: detail.id,
      summary: `Lançamento #${detail.entryNumber} aprovado e publicado (${formatKz(detail.totalDebitMinor)}).`,
      before: { status: detail.status },
      after: { status: updated.status, postedAt: updated.postedAt },
    });

    return updated;
  });
}

export async function reverseJournalEntry(
  db: AppDb,
  ctx: AuthContext,
  entryId: string,
  input: { reason: string; reversalDate?: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "estornar lançamentos publicados");

  const original = await getJournalEntryDetail(db, ctx, entryId);

  if (original.status !== "POSTED") {
    throw new ConflictError(
      original.status === "REVERSED"
        ? `O lançamento #${original.entryNumber} já foi estornado anteriormente.`
        : "Apenas lançamentos publicados podem ser estornados."
    );
  }

  if (original.periodStatus === "CLOSED") {
    throw new ConflictError(
      `O período "${original.periodName}" está fechado. Não é possível estornar lançamentos sem reabertura autorizada.`
    );
  }

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(eq(accountingPeriods.id, original.periodId))
    .limit(1);

  const reversalDate = input.reversalDate ?? original.entryDate;
  if (period && (reversalDate < period.startDate || reversalDate > period.endDate)) {
    throw new ValidationError(
      `A data do estorno (${formatDateAO(reversalDate)}) deve situar-se no período "${period.name}".`
    );
  }

  return db.transaction(async (tx) => {
    const nextNum = await getNextEntryNumber(tx as unknown as AppDb, original.companyId);

    // Criar novo lançamento publicado invertendo débitos <-> créditos
    const [reversalEntry] = await tx
      .insert(journalEntries)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: original.companyId,
        periodId: original.periodId,
        journalId: original.journalId,
        entryNumber: nextNum,
        entryDate: reversalDate,
        description: `Estorno do lançamento #${original.entryNumber}: ${input.reason.trim()}`,
        sourceDocumentId: original.sourceDocumentId,
        status: "POSTED",
        totalDebitMinor: original.totalCreditMinor,
        totalCreditMinor: original.totalDebitMinor,
        reversalOfEntryId: original.id,
        reversalReason: input.reason.trim(),
        createdBy: ctx.user.id,
        postedBy: ctx.user.id,
        postedAt: new Date(),
      })
      .returning();

    const reversedLines = await tx
      .insert(journalEntryLines)
      .values(
        original.lines.map((l, idx) => ({
          workspaceId: ctx.workspace.id,
          companyId: original.companyId,
          entryId: reversalEntry.id,
          lineNumber: idx + 1,
          accountId: l.accountId,
          description: `Estorno #${original.entryNumber} — ${l.description}`,
          sourceDocumentId: l.sourceDocumentId,
          lineDate: reversalDate,
          debitMinor: l.creditMinor,
          creditMinor: l.debitMinor,
        }))
      )
      .returning();

    // Preservar o original integralmente e ligar ao estorno
    const [updatedOriginal] = await tx
      .update(journalEntries)
      .set({
        status: "REVERSED",
        reversedByEntryId: reversalEntry.id,
        reversalReason: input.reason.trim(),
        updatedAt: new Date(),
      })
      .where(eq(journalEntries.id, original.id))
      .returning();

    await recordAudit(tx as unknown as AppDb, {
      workspaceId: ctx.workspace.id,
      companyId: original.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "ENTRY_REVERSED",
      entityType: "journal_entry",
      entityId: original.id,
      summary: `Lançamento #${original.entryNumber} estornado pelo lançamento #${reversalEntry.entryNumber}. Motivo: ${input.reason.trim()}`,
      before: { status: original.status, entryNumber: original.entryNumber },
      after: {
        status: updatedOriginal.status,
        reversedByEntryId: reversalEntry.id,
        reversalEntryNumber: reversalEntry.entryNumber,
        reason: input.reason.trim(),
      },
    });

    return {
      originalEntry: updatedOriginal,
      reversalEntry: { ...reversalEntry, lines: reversedLines },
    };
  });
}

export async function deleteDraftEntry(db: AppDb, ctx: AuthContext, entryId: string) {
  const [existing] = await db
    .select()
    .from(journalEntries)
    .where(
      and(eq(journalEntries.id, entryId), eq(journalEntries.workspaceId, ctx.workspace.id))
    )
    .limit(1);

  if (!existing) throw new NotFoundError("Lançamento não encontrado.");
  await assertCompanyAccess(db, ctx, existing.companyId);

  if (existing.status === "POSTED" || existing.status === "REVERSED") {
    throw new ConflictError(
      "Lançamentos publicados nunca podem ser eliminados. Para corrigir, execute um estorno rastreável."
    );
  }

  if (existing.status === "SUBMITTED") {
    throw new ConflictError(
      "Lançamentos submetidos para revisão não podem ser eliminados directamente. Devolva primeiro para rascunho com motivo auditado."
    );
  }

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(eq(accountingPeriods.id, existing.periodId))
    .limit(1);

  if (period?.status === "CLOSED") {
    throw new ConflictError("O período está fechado e impede a remoção deste rascunho.");
  }

  await db.delete(journalEntries).where(eq(journalEntries.id, existing.id));

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: existing.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ENTRY_DRAFT_DELETED",
    entityType: "journal_entry",
    entityId: existing.id,
    summary: `Rascunho #${existing.entryNumber} eliminado antes da publicação.`,
    before: existing,
  });
}
