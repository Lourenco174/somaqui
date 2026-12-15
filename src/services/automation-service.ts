import crypto from "crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accountingRules,
  accounts,
  documentImportBatches,
  documentImportRows,
  documents,
  entrySuggestions,
  journalEntries,
  journalEntryLines,
  journals,
} from "@/db/schema";
import {
  assertActiveLicense,
  assertCompanyAccess,
  assertRole,
  type AuthContext,
} from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { parseMoneyToMinor } from "@/lib/money";
import { recordAudit } from "./audit";
import { createDocument } from "./document-task-service";
import { createJournalEntry, postJournalEntry } from "./ledger-service";
import { recordProductivityEvent } from "./telemetry-service";

function normalizeHeader(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const res: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      res.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  res.push(cur.trim());
  return res;
}

export async function parseTabularFile(
  buffer: Buffer,
  fileName: string
): Promise<{ headers: string[]; rows: Array<Record<string, string>> }> {
  const lower = fileName.toLowerCase();
  let matrix: string[][] = [];

  if (lower.endsWith(".xlsx")) {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.worksheets[0];
    if (!sheet) throw new ValidationError("O ficheiro XLSX não contém folhas de cálculo.");
    sheet.eachRow((row) => {
      const vals: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        if (cell.value instanceof Date) {
          vals[colNumber - 1] = cell.value.toISOString().slice(0, 10);
        } else {
          vals[colNumber - 1] = String(cell.text ?? cell.value ?? "").trim();
        }
      });
      matrix.push(vals);
    });
  } else {
    const text = buffer.toString("utf-8").replace(/^\uFEFF/, "");
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) throw new ValidationError("O ficheiro CSV está vazio.");
    const header = lines[0];
    const semiCount = header.match(/;/g)?.length ?? 0;
    const commaCount = header.match(/,/g)?.length ?? 0;
    const tabCount = header.match(/\t/g)?.length ?? 0;
    const delim =
      tabCount > semiCount && tabCount > commaCount
        ? "\t"
        : semiCount >= commaCount
        ? ";"
        : ",";
    matrix = lines.map((l) => splitCsvLine(l, delim));
  }

  if (matrix.length < 2) {
    throw new ValidationError("O ficheiro precisa de cabeçalho e pelo menos uma linha de dados.");
  }

  const rawHeaders = matrix[0].map((h, idx) => h.trim() || `col_${idx + 1}`);
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i];
    if (r.every((v) => !v || v.trim() === "")) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < rawHeaders.length; c++) {
      obj[rawHeaders[c]] = (r[c] ?? "").trim();
    }
    rows.push(obj);
  }
  return { headers: rawHeaders, rows };
}

function resolveColValue(
  row: Record<string, string>,
  explicitKey: string | undefined,
  candidates: string[]
): string {
  if (explicitKey && row[explicitKey] !== undefined) return row[explicitKey].trim();
  const entries = Object.entries(row);
  for (const [k, v] of entries) {
    const nk = normalizeHeader(k);
    if (candidates.some((c) => nk === c || nk.includes(c))) {
      return v.trim();
    }
  }
  return "";
}

function normalizeDateIso(raw: string): string | null {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return null;
}

function fingerprintRow(parts: string[]): string {
  return crypto
    .createHash("sha256")
    .update(parts.map((p) => p.trim().toLowerCase()).join("|"))
    .digest("hex");
}

// ============================================================================
// FASE 3A — ENTRADA EM LOTE DE DOCUMENTOS COM FILA, ISOLAMENTO DE ERROS E IDEMPOTÊNCIA
// ============================================================================

export async function previewOrImportDocumentBatch(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    fileName: string;
    buffer: Buffer;
    mode: "preview" | "apply";
    columnMapping?: Partial<{
      docType: string;
      docNumber: string;
      docDate: string;
      description: string;
      amount: string;
      currency: string;
      notes: string;
    }>;
  }
) {
  const startedAt = performance.now();
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, input.periodId),
        eq(accountingPeriods.companyId, input.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!period) throw new NotFoundError("Período contabilístico não encontrado.");

  const { headers, rows } = await parseTabularFile(input.buffer, input.fileName);

  // Carregar hashes já importados com sucesso para garantir idempotência em repetições!
  const previouslyImported = await db
    .select({ rowHash: documentImportRows.rowHash })
    .from(documentImportRows)
    .where(
      and(
        eq(documentImportRows.workspaceId, ctx.workspace.id),
        eq(documentImportRows.companyId, input.companyId),
        eq(documentImportRows.status, "IMPORTED")
      )
    );
  const importedHashSet = new Set(previouslyImported.map((r) => r.rowHash));

  const existingDocs = await db
    .select({
      id: documents.id,
      docType: documents.docType,
      docNumber: documents.docNumber,
      docDate: documents.docDate,
      amountMinor: documents.amountMinor,
    })
    .from(documents)
    .where(
      and(
        eq(documents.workspaceId, ctx.workspace.id),
        eq(documents.companyId, input.companyId)
      )
    );

  const existingSigSet = new Set(
    existingDocs.map(
      (d) => `${d.docType.trim().toLowerCase()}|${d.docNumber.trim().toLowerCase()}`
    )
  );

  const seenInBatch = new Set<string>();
  const analyzed: Array<{
    rowNumber: number;
    rowHash: string;
    raw: Record<string, string>;
    normalized: {
      docType: string;
      docNumber: string;
      docDate: string;
      description: string;
      amountMinor: number;
      currency: string;
      notes: string;
    } | null;
    status: "VALID" | "ERROR" | "ALREADY_IMPORTED" | "PROBABLE_DUPLICATE";
    errorMessage: string | null;
    duplicateReason: string | null;
  }> = [];

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i];
    const rowNumber = i + 2;
    const docType =
      resolveColValue(raw, input.columnMapping?.docType, ["tipo", "doc_type", "documento"]) ||
      "Fatura";
    const docNumber = resolveColValue(raw, input.columnMapping?.docNumber, [
      "numero",
      "doc_number",
      "num",
      "referencia",
      "ref",
    ]);
    const rawDate = resolveColValue(raw, input.columnMapping?.docDate, [
      "data",
      "doc_date",
      "date",
      "emissao",
    ]);
    const description = resolveColValue(raw, input.columnMapping?.description, [
      "descricao",
      "description",
      "historico",
      "fornecedor",
      "cliente",
      "entidade",
    ]);
    const rawAmount = resolveColValue(raw, input.columnMapping?.amount, [
      "valor",
      "montante",
      "amount",
      "total",
      "aoa",
      "kz",
    ]);
    const currency = (
      resolveColValue(raw, input.columnMapping?.currency, ["moeda", "currency"]) || "AOA"
    ).toUpperCase();
    const notes = resolveColValue(raw, input.columnMapping?.notes, ["notas", "notes", "obs"]);

    const isoDate = normalizeDateIso(rawDate);
    let amountMinor: number | null = null;
    try {
      const parsed = parseMoneyToMinor(rawAmount);
      amountMinor = parsed >= 0 ? parsed : null;
    } catch {
      amountMinor = null;
    }

    const rowHash = fingerprintRow([
      input.companyId,
      input.periodId,
      docType,
      docNumber,
      isoDate ?? rawDate,
      String(amountMinor ?? rawAmount),
      description,
    ]);

    const errs: string[] = [];
    if (!docNumber) errs.push("Número do documento em falta.");
    if (!isoDate) errs.push(`Data inválida ("${rawDate}"). Use AAAA-MM-DD ou DD/MM/AAAA.`);
    if (!description || description.length < 2) errs.push("Descrição demasiado curta.");
    if (amountMinor === null) errs.push(`Montante inválido ("${rawAmount}").`);
    if (currency !== "AOA" && currency !== "KZ") {
      errs.push(`Moeda "${currency}" diverge de AOA/Kz (converta ou valide câmbio).`);
    }

    if (errs.length > 0) {
      analyzed.push({
        rowNumber,
        rowHash,
        raw,
        normalized: null,
        status: "ERROR",
        errorMessage: errs.join(" "),
        duplicateReason: null,
      });
      continue;
    }

    if (importedHashSet.has(rowHash)) {
      analyzed.push({
        rowNumber,
        rowHash,
        raw,
        normalized: {
          docType,
          docNumber,
          docDate: isoDate!,
          description,
          amountMinor: amountMinor!,
          currency: "AOA",
          notes,
        },
        status: "ALREADY_IMPORTED",
        errorMessage: null,
        duplicateReason: "Linha já concluída numa execução anterior (ignorada por idempotência).",
      });
      continue;
    }

    const sig = `${docType.trim().toLowerCase()}|${docNumber.trim().toLowerCase()}`;
    const isProbDup = existingSigSet.has(sig) || seenInBatch.has(sig);
    seenInBatch.add(sig);

    analyzed.push({
      rowNumber,
      rowHash,
      raw,
      normalized: {
        docType,
        docNumber,
        docDate: isoDate!,
        description,
        amountMinor: amountMinor!,
        currency: "AOA",
        notes,
      },
      status: isProbDup ? "PROBABLE_DUPLICATE" : "VALID",
      errorMessage: null,
      duplicateReason: isProbDup
        ? `Possível duplicado detectado: já existe ${docType} ${docNumber} nesta empresa/lote.`
        : null,
    });
  }

  const summary = {
    totalRows: analyzed.length,
    validRows: analyzed.filter((a) => a.status === "VALID").length,
    probableDuplicates: analyzed.filter((a) => a.status === "PROBABLE_DUPLICATE").length,
    alreadyImportedSkipped: analyzed.filter((a) => a.status === "ALREADY_IMPORTED").length,
    errorRows: analyzed.filter((a) => a.status === "ERROR").length,
  };

  if (input.mode === "preview") {
    return {
      applied: false as const,
      headers,
      summary,
      rows: analyzed.slice(0, 100),
    };
  }

  // Modo APPLY: processa os válidos e possíveis duplicados (sinalizados para revisão),
  // isola erros linha a linha, e ignora linhas já importadas (idempotente!).
  const [batch] = await db
    .insert(documentImportBatches)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      fileName: input.fileName,
      importKind: "DOCUMENTS_BATCH",
      status: summary.errorRows > 0 ? "PARTIAL" : "PROCESSED",
      totalRows: summary.totalRows,
      validRows: summary.validRows + summary.probableDuplicates,
      processedRows: 0,
      errorRows: summary.errorRows,
      duplicateRows: summary.probableDuplicates,
      columnMappingJson: input.columnMapping ?? {},
      summaryJson: summary,
      createdBy: ctx.user.id,
    })
    .returning();

  let processedCount = 0;
  let dupCaught = 0;
  const createdDocIds: string[] = [];

  for (const item of analyzed) {
    if (item.status === "ERROR") {
      await db.insert(documentImportRows).values({
        batchId: batch.id,
        workspaceId: ctx.workspace.id,
        companyId: input.companyId,
        rowNumber: item.rowNumber,
        rowHash: item.rowHash,
        rawJson: item.raw,
        status: "ERROR",
        errorMessage: item.errorMessage,
      });
      continue;
    }

    if (item.status === "ALREADY_IMPORTED") {
      await db.insert(documentImportRows).values({
        batchId: batch.id,
        workspaceId: ctx.workspace.id,
        companyId: input.companyId,
        rowNumber: item.rowNumber,
        rowHash: item.rowHash,
        rawJson: item.raw,
        normalizedJson: item.normalized ?? {},
        status: "SKIPPED",
        duplicateReason: item.duplicateReason,
      });
      continue;
    }

    const norm = item.normalized!;
    const createdDoc = await createDocument(db, ctx, {
      companyId: input.companyId,
      periodId: input.periodId,
      docType: norm.docType,
      docNumber: norm.docNumber,
      docDate: norm.docDate,
      description: norm.description,
      amountMinor: norm.amountMinor,
      status: "TO_PROCESS",
      notes: norm.notes,
    });
    processedCount++;
    createdDocIds.push(createdDoc.id);
    if (createdDoc.duplicateOfDocumentId) dupCaught++;

    await db.insert(documentImportRows).values({
      batchId: batch.id,
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      rowNumber: item.rowNumber,
      rowHash: item.rowHash,
      rawJson: item.raw,
      normalizedJson: norm,
      status: "IMPORTED",
      duplicateReason: createdDoc.duplicateReason,
      createdDocumentId: createdDoc.id,
    });
  }

  const finalStatus =
    summary.errorRows > 0 && processedCount > 0
      ? "PARTIAL"
      : summary.errorRows > 0 && processedCount === 0
      ? "PARTIAL"
      : "PROCESSED";

  const [updatedBatch] = await db
    .update(documentImportBatches)
    .set({
      status: finalStatus,
      processedRows: processedCount,
      createdIdsJson: createdDocIds,
      summaryJson: { ...summary, processedCount, dupCaught },
    })
    .where(eq(documentImportBatches.id, batch.id))
    .returning();

  const durationMs = performance.now() - startedAt;
  await Promise.all([
    recordAudit(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "DOCUMENT_BATCH_IMPORTED",
      entityType: "document_import_batch",
      entityId: batch.id,
      summary: `Lote "${input.fileName}": ${processedCount} documento(s) importados, ${summary.errorRows} erro(s) isolado(s), ${summary.alreadyImportedSkipped} já concluído(s).`,
      after: { processedCount, errorRows: summary.errorRows, dupCaught },
    }),
    recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      eventType: "DOC_BATCH_IMPORTED",
      durationMs,
      itemCount: processedCount,
      outcome: summary.errorRows > 0 ? "PARTIAL" : "SUCCESS",
      metadata: { errorCount: summary.errorRows, duplicateCount: dupCaught },
    }),
  ]);

  if (dupCaught > 0) {
    await recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      eventType: "DUPLICATE_CAUGHT",
      itemCount: dupCaught,
      outcome: "SUCCESS",
    });
  }

  return {
    applied: true as const,
    batch: updatedBatch,
    summary: { ...summary, processedCount, dupCaught },
  };
}

export async function listDocumentBatches(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const batches = await db
    .select()
    .from(documentImportBatches)
    .where(
      and(
        eq(documentImportBatches.workspaceId, ctx.workspace.id),
        eq(documentImportBatches.companyId, companyId),
        eq(documentImportBatches.importKind, "DOCUMENTS_BATCH")
      )
    )
    .orderBy(desc(documentImportBatches.createdAt))
    .limit(20);

  return batches;
}

export async function listBatchErrorRows(db: AppDb, ctx: AuthContext, batchId: string) {
  const [batch] = await db
    .select()
    .from(documentImportBatches)
    .where(
      and(
        eq(documentImportBatches.id, batchId),
        eq(documentImportBatches.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!batch) throw new NotFoundError("Lote não encontrado.");
  if (batch.companyId) await assertCompanyAccess(db, ctx, batch.companyId);

  return db
    .select()
    .from(documentImportRows)
    .where(
      and(
        eq(documentImportRows.batchId, batchId),
        eq(documentImportRows.status, "ERROR")
      )
    );
}

export async function reprocessDocumentBatchErrorRow(
  db: AppDb,
  ctx: AuthContext,
  input: {
    rowId: string;
    docType: string;
    docNumber: string;
    docDate: string;
    description: string;
    amountMinor: number;
    notes?: string;
  }
) {
  assertActiveLicense(ctx);
  const [row] = await db
    .select()
    .from(documentImportRows)
    .where(
      and(
        eq(documentImportRows.id, input.rowId),
        eq(documentImportRows.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!row || !row.companyId) throw new NotFoundError("Linha de lote não encontrada.");
  if (row.status !== "ERROR") {
    throw new ConflictError("Esta linha já foi processada anteriormente.");
  }
  await assertCompanyAccess(db, ctx, row.companyId);

  const [batch] = await db
    .select()
    .from(documentImportBatches)
    .where(eq(documentImportBatches.id, row.batchId))
    .limit(1);
  if (!batch?.periodId) throw new ValidationError("Lote sem período contabilístico associado.");

  const doc = await createDocument(db, ctx, {
    companyId: row.companyId,
    periodId: batch.periodId,
    docType: input.docType,
    docNumber: input.docNumber,
    docDate: input.docDate,
    description: input.description,
    amountMinor: input.amountMinor,
    status: "TO_PROCESS",
    notes: input.notes ?? "",
  });

  const newHash = fingerprintRow([
    row.companyId,
    batch.periodId,
    input.docType,
    input.docNumber,
    input.docDate,
    String(input.amountMinor),
    input.description,
  ]);

  await db
    .update(documentImportRows)
    .set({
      rowHash: newHash,
      normalizedJson: input,
      status: "IMPORTED",
      errorMessage: null,
      createdDocumentId: doc.id,
      updatedAt: new Date(),
    })
    .where(eq(documentImportRows.id, row.id));

  await db
    .update(documentImportBatches)
    .set({
      processedRows: batch.processedRows + 1,
      errorRows: Math.max(0, batch.errorRows - 1),
      status: Math.max(0, batch.errorRows - 1) === 0 ? "PROCESSED" : "PARTIAL",
    })
    .where(eq(documentImportBatches.id, batch.id));

  return { document: doc };
}

// ============================================================================
// FASE 3B — REGRAS REUTILIZÁVEIS (SÓ DE LANÇAMENTOS APROVADOS) E SUGESTÕES EXPLICÁVEIS
// ============================================================================

export async function createRuleFromPostedEntry(
  db: AppDb,
  ctx: AuthContext,
  input: {
    entryId: string;
    name: string;
    counterpartyPattern: string;
    docTypeFilter?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar regras de sugestão contabilística");
  assertActiveLicense(ctx);

  const [entry] = await db
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.id, input.entryId),
        eq(journalEntries.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!entry) throw new NotFoundError("Lançamento de origem não encontrado.");
  await assertCompanyAccess(db, ctx, entry.companyId);

  if (entry.status !== "POSTED") {
    throw new ValidationError(
      "Regras reutilizáveis só podem ser criadas a partir de lançamentos já aprovados e publicados (POSTED) por um contabilista."
    );
  }

  const lines = await db
    .select()
    .from(journalEntryLines)
    .where(eq(journalEntryLines.entryId, entry.id));

  const debitLine = lines.find((l) => Number(l.debitMinor) > 0);
  const creditLine = lines.find((l) => Number(l.creditMinor) > 0);
  if (!debitLine || !creditLine) {
    throw new ValidationError("O lançamento de origem precisa de pelo menos 1 linha de débito e 1 de crédito.");
  }

  const [rule] = await db
    .insert(accountingRules)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: entry.companyId,
      name: input.name.trim(),
      counterpartyPattern: input.counterpartyPattern.trim(),
      docTypeFilter: input.docTypeFilter?.trim() ?? "",
      journalId: entry.journalId,
      debitAccountId: debitLine.accountId,
      creditAccountId: creditLine.accountId,
      defaultDescription: entry.description,
      sourceEntryId: entry.id,
      confidenceScore: 85,
      version: 1,
      isActive: true,
      createdBy: ctx.user.id,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: entry.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ACCOUNTING_RULE_CREATED",
    entityType: "accounting_rule",
    entityId: rule.id,
    summary: `Regra reutilizável "${rule.name}" criada a partir do lançamento publicado #${entry.entryNumber} (padrão "${rule.counterpartyPattern}").`,
    after: { ruleId: rule.id, sourceEntryId: entry.id, pattern: rule.counterpartyPattern },
  });

  return rule;
}

export async function listAccountingRules(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  return db
    .select()
    .from(accountingRules)
    .where(
      and(
        eq(accountingRules.workspaceId, ctx.workspace.id),
        eq(accountingRules.companyId, companyId)
      )
    )
    .orderBy(desc(accountingRules.createdAt));
}

export async function generateSuggestionsForPeriod(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; periodId: string }
) {
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  const [[period], rules, docs, existingEntries, compAccounts, existingPending] = await Promise.all([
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
      .from(accountingRules)
      .where(
        and(
          eq(accountingRules.workspaceId, ctx.workspace.id),
          eq(accountingRules.companyId, input.companyId),
          eq(accountingRules.isActive, true)
        )
      ),
    db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, ctx.workspace.id),
          eq(documents.companyId, input.companyId),
          eq(documents.periodId, input.periodId),
          inArray(documents.status, ["TO_PROCESS", "IN_REVIEW"])
        )
      ),
    db
      .select({ sourceDocumentId: journalEntries.sourceDocumentId })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, input.companyId)
        )
      ),
    db
      .select()
      .from(accounts)
      .where(
        and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, input.companyId))
      ),
    db
      .select({ documentId: entrySuggestions.documentId })
      .from(entrySuggestions)
      .where(
        and(
          eq(entrySuggestions.workspaceId, ctx.workspace.id),
          eq(entrySuggestions.companyId, input.companyId),
          eq(entrySuggestions.status, "PENDING_REVIEW")
        )
      ),
  ]);

  if (!period) throw new NotFoundError("Período contabilístico não encontrado.");

  const linkedDocIds = new Set(existingEntries.map((e) => e.sourceDocumentId).filter(Boolean));
  const pendingDocIds = new Set(existingPending.map((s) => s.documentId));
  const accountById = new Map(compAccounts.map((a) => [a.id, a]));

  const created = [];

  for (const doc of docs) {
    if (linkedDocIds.has(doc.id) || pendingDocIds.has(doc.id)) continue;
    if (Number(doc.amountMinor) <= 0) continue;

    const hay = `${doc.docType} ${doc.docNumber} ${doc.description} ${doc.notes}`.toLowerCase();
    const matchedRules = rules.filter((r) => {
      const patOk = hay.includes(r.counterpartyPattern.toLowerCase());
      const typeOk =
        !r.docTypeFilter ||
        doc.docType.toLowerCase().includes(r.docTypeFilter.toLowerCase());
      return patOk && typeOk;
    });

    if (matchedRules.length === 0) continue;

    const best = matchedRules.sort((a, b) => b.confidenceScore - a.confidenceScore)[0];
    const warnings: string[] = [];

    if (matchedRules.length > 1) {
      warnings.push(
        `Ambiguidade: ${matchedRules.length} regras correspondem a este documento. Confirme a classificação.`
      );
    }
    if (period.status === "CLOSED") {
      warnings.push("Período fechado: não será possível publicar sem reabertura auditada.");
    }
    if (doc.duplicateOfDocumentId && !doc.duplicateReviewedAt) {
      warnings.push("Documento marcado como possível duplicado ainda por rever.");
    }

    const debitAcc = accountById.get(best.debitAccountId);
    const creditAcc = accountById.get(best.creditAccountId);
    if (!debitAcc?.isActive || !creditAcc?.isActive) {
      warnings.push("Uma das contas propostas pela regra encontra-se inactiva.");
    }
    if (
      (debitAcc?.postingPolicyValidated && debitAcc.postingPolicy === "AGGREGATION") ||
      (creditAcc?.postingPolicyValidated && creditAcc.postingPolicy === "AGGREGATION")
    ) {
      warnings.push("Uma das contas propostas está bloqueada como conta de agregação.");
    }

    const riskLevel: "LOW" | "MEDIUM" | "HIGH" =
      warnings.length >= 2 || period.status === "CLOSED" || !debitAcc?.isActive || !creditAcc?.isActive
        ? "HIGH"
        : warnings.length === 1
        ? "MEDIUM"
        : "LOW";

    const confidence = Math.max(
      25,
      Math.min(98, best.confidenceScore - warnings.length * 18)
    );

    const amount = Number(doc.amountMinor);
    const suggestedLines = [
      {
        accountId: best.debitAccountId,
        accountCode: debitAcc?.code ?? "",
        accountName: debitAcc?.name ?? "",
        description: `${doc.docType} ${doc.docNumber} — ${doc.description}`,
        debitMinor: amount,
        creditMinor: 0,
      },
      {
        accountId: best.creditAccountId,
        accountCode: creditAcc?.code ?? "",
        accountName: creditAcc?.name ?? "",
        description: `${doc.docType} ${doc.docNumber} — ${doc.description}`,
        debitMinor: 0,
        creditMinor: amount,
      },
    ];

    const explanation = `Sugerido pela regra "${best.name}" (v${best.version}, padrão "${best.counterpartyPattern}") originada de lançamento anteriormente aprovado. Correspondência em "${doc.docType} ${doc.docNumber}" (${doc.description}).`;

    const [sug] = await db
      .insert(entrySuggestions)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: input.companyId,
        periodId: input.periodId,
        documentId: doc.id,
        ruleId: best.id,
        ruleVersion: best.version,
        suggestedJournalId: best.journalId,
        suggestedDescription: `${best.defaultDescription || doc.description} (${doc.docNumber})`,
        suggestedLinesJson: suggestedLines,
        confidenceScore: confidence,
        riskLevel,
        explanation,
        warningsJson: warnings,
        status: "PENDING_REVIEW",
      })
      .returning();

    created.push(sug);
  }

  if (created.length > 0) {
    await recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      eventType: "SUGGESTION_GENERATED",
      itemCount: created.length,
    });
  }

  return { generatedCount: created.length, suggestions: created };
}

export async function listSuggestions(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  status?: string
) {
  await assertCompanyAccess(db, ctx, companyId);
  const conds = [
    eq(entrySuggestions.workspaceId, ctx.workspace.id),
    eq(entrySuggestions.companyId, companyId),
  ];
  if (status && status !== "ALL") {
    conds.push(eq(entrySuggestions.status, status));
  }
  return db
    .select()
    .from(entrySuggestions)
    .where(and(...conds))
    .orderBy(desc(entrySuggestions.createdAt))
    .limit(100);
}

/**
 * Aprovação ou rejeição controlada de sugestões (individual ou em lote).
 * NUNCA publica automaticamente sem confirmação explícita (`confirmedPreview: true`)
 * e verificação de permissões (Técnico só pode aprovar para DRAFT; Contabilista/Admin pode publicar).
 */
export async function reviewSuggestionsBatch(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    suggestionIds: string[];
    decision: "APPROVE_DRAFT" | "APPROVE_POST" | "REJECT";
    confirmedPreview: boolean;
  }
) {
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  if (input.suggestionIds.length === 0) {
    throw new ValidationError("Seleccione pelo menos uma sugestão para rever.");
  }
  if (input.decision !== "REJECT" && !input.confirmedPreview) {
    throw new ValidationError(
      "A aprovação de sugestões exige pré-visualização linha a linha e confirmação explícita (confirmedPreview: true)."
    );
  }
  if (input.decision === "APPROVE_POST") {
    assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "aprovar e publicar lançamentos sugeridos");
  }

  const rows = await db
    .select()
    .from(entrySuggestions)
    .where(
      and(
        eq(entrySuggestions.workspaceId, ctx.workspace.id),
        eq(entrySuggestions.companyId, input.companyId),
        inArray(entrySuggestions.id, input.suggestionIds)
      )
    );

  const results: Array<{ suggestionId: string; status: string; entryId?: string; error?: string }> =
    [];
  let acceptedCount = 0;
  let rejectedCount = 0;

  for (const sug of rows) {
    if (sug.status !== "PENDING_REVIEW") {
      results.push({ suggestionId: sug.id, status: sug.status, error: "Sugestão já revista." });
      continue;
    }

    if (input.decision === "REJECT") {
      await db
        .update(entrySuggestions)
        .set({ status: "REJECTED", reviewedBy: ctx.user.id, reviewedAt: new Date() })
        .where(eq(entrySuggestions.id, sug.id));
      if (sug.ruleId) {
        const [r] = await db
          .select()
          .from(accountingRules)
          .where(eq(accountingRules.id, sug.ruleId))
          .limit(1);
        if (r) {
          await db
            .update(accountingRules)
            .set({ usageCount: r.usageCount + 1, rejectedCount: r.rejectedCount + 1 })
            .where(eq(accountingRules.id, r.id));
        }
      }
      rejectedCount++;
      results.push({ suggestionId: sug.id, status: "REJECTED" });
      continue;
    }

    // Impedir aprovação em lote cega se houver avisos críticos (conta inactiva / período fechado)
    const warnings = Array.isArray(sug.warningsJson) ? (sug.warningsJson as string[]) : [];
    const hasBlockingWarning = warnings.some(
      (w) => w.includes("inactiva") || w.includes("Período fechado") || w.includes("agregação")
    );
    if (hasBlockingWarning) {
      results.push({
        suggestionId: sug.id,
        status: "BLOCKED",
        error: `Bloqueada para revisão manual: ${warnings.join(" | ")}`,
      });
      continue;
    }

    const [doc] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, sug.documentId))
      .limit(1);
    const linesRaw = Array.isArray(sug.suggestedLinesJson)
      ? (sug.suggestedLinesJson as Array<{
          accountId: string;
          description: string;
          debitMinor: number;
          creditMinor: number;
        }>)
      : [];

    try {
      const entry = await createJournalEntry(db, ctx, {
        companyId: sug.companyId,
        periodId: sug.periodId,
        journalId: sug.suggestedJournalId,
        entryDate: doc?.docDate ?? new Date().toISOString().slice(0, 10),
        description: sug.suggestedDescription,
        sourceDocumentId: sug.documentId,
        lines: linesRaw.map((l) => ({
          accountId: l.accountId,
          description: l.description,
          sourceDocumentId: sug.documentId,
          debitMinor: l.debitMinor,
          creditMinor: l.creditMinor,
        })),
      });

      let finalStatus: "APPROVED_DRAFT" | "APPROVED_POSTED" = "APPROVED_DRAFT";
      if (input.decision === "APPROVE_POST") {
        await postJournalEntry(db, ctx, entry.id);
        finalStatus = "APPROVED_POSTED";
      }

      await db
        .update(entrySuggestions)
        .set({
          status: finalStatus,
          reviewedBy: ctx.user.id,
          reviewedAt: new Date(),
          resultingEntryId: entry.id,
        })
        .where(eq(entrySuggestions.id, sug.id));

      if (sug.ruleId) {
        const [r] = await db
          .select()
          .from(accountingRules)
          .where(eq(accountingRules.id, sug.ruleId))
          .limit(1);
        if (r) {
          await db
            .update(accountingRules)
            .set({ usageCount: r.usageCount + 1, approvedCount: r.approvedCount + 1 })
            .where(eq(accountingRules.id, r.id));
        }
      }

      await recordAudit(db, {
        workspaceId: ctx.workspace.id,
        companyId: sug.companyId,
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        action: "SUGGESTION_APPROVED",
        entityType: "entry_suggestion",
        entityId: sug.id,
        summary: `Sugestão ${sug.id} aprovada (${finalStatus}) → Lançamento #${entry.entryNumber} (regra v${sug.ruleVersion}).`,
        after: {
          suggestionId: sug.id,
          ruleId: sug.ruleId,
          ruleVersion: sug.ruleVersion,
          documentId: sug.documentId,
          resultingEntryId: entry.id,
          decision: input.decision,
        },
      });

      acceptedCount++;
      results.push({ suggestionId: sug.id, status: finalStatus, entryId: entry.id });
    } catch (err) {
      results.push({
        suggestionId: sug.id,
        status: "ERROR",
        error: err instanceof Error ? err.message : "Erro ao gerar lançamento.",
      });
    }
  }

  if (acceptedCount > 0) {
    await recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      eventType: "SUGGESTION_ACCEPTED",
      itemCount: acceptedCount,
      metadata: { decision: input.decision },
    });
  }
  if (rejectedCount > 0) {
    await recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      eventType: "SUGGESTION_REJECTED",
      itemCount: rejectedCount,
    });
  }

  return { acceptedCount, rejectedCount, results };
}
