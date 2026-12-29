import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  auditLogs,
  chartVersions,
  companies,
  documents,
  journalEntries,
  journalEntryLines,
  journals,
  tasks,
} from "@/db/schema";
import { assertCompanyAccess, getAccessibleCompanyIds, type AuthContext } from "@/lib/auth";
import {
  extractEntryTechnicalType,
  sanitizeEntryDescriptionForDisplay,
} from "@/lib/audit-labels";
import { NotFoundError } from "@/lib/errors";
import { comparePgcCodes, getOfficialPgcDataset, PGC_CLASS_LABELS } from "@/lib/pgc-catalog";
import { pickDefaultPeriod } from "@/lib/periods";

// Lançamentos oficiais no razão/diário/balancete:
// Tanto POSTED quanto REVERSED permanecem nos livros (o lançamento de estorno POSTED anula o efeito líquido de forma auditável).
const LEDGER_EFFECTIVE_STATUSES = ["POSTED", "REVERSED"] as const;

export type TrialBalanceMode = "analytical" | "razao";

export interface TrialBalanceSubaccountRow {
  accountId: string;
  code: string;
  name: string;
  classCode: string;
  level: number;
  type: string;
  isOfficial: boolean;
  postingPolicy: string;
  validationStatus: string;
  openingDebitMinor: number;
  openingCreditMinor: number;
  periodDebitMinor: number;
  periodCreditMinor: number;
  closingDebitMinor: number;
  closingCreditMinor: number;
}

export interface TrialBalanceRow extends TrialBalanceSubaccountRow {
  subaccountsCount?: number;
  subaccounts?: TrialBalanceSubaccountRow[];
}

export interface TrialBalanceClassSummaryRow {
  classCode: string;
  classLabel: string;
  accountsCount: number;
  openingDebitMinor: number;
  openingCreditMinor: number;
  periodDebitMinor: number;
  periodCreditMinor: number;
  closingDebitMinor: number;
  closingCreditMinor: number;
}

export function parseTrialBalanceMode(raw: string | null | undefined): TrialBalanceMode {
  const normalized = (raw ?? "").trim().toLowerCase();
  if (
    normalized === "razao" ||
    normalized === "razão" ||
    normalized === "ledger" ||
    normalized === "synthetic" ||
    normalized === "sintetico" ||
    normalized === "sintético" ||
    normalized === "general" ||
    normalized === "geral"
  ) {
    return "razao";
  }
  return "analytical";
}

function resolveRazaoCode(
  acc: { code: string; parentCode: string | null; level: number },
  accountByCode: Map<string, { code: string; parentCode: string | null; level: number }>
): string {
  const trimmed = acc.code.trim();
  if (/^\d{2}(\.|$)/.test(trimmed)) {
    return trimmed.slice(0, 2);
  }
  const visited = new Set<string>([trimmed]);
  let currentParent = acc.parentCode?.trim() || null;
  while (currentParent && !visited.has(currentParent)) {
    visited.add(currentParent);
    const parentAcc = accountByCode.get(currentParent);
    if (!parentAcc) break;
    const pCode = parentAcc.code.trim();
    if (parentAcc.level === 2 || /^\d{2}$/.test(pCode)) {
      return pCode;
    }
    currentParent = parentAcc.parentCode?.trim() || null;
  }
  return trimmed;
}

export async function getJournalReport(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId?: string;
    fiscalYear?: number;
    journalId?: string;
    accountId?: string;
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);

  const conditions = [
    eq(journalEntries.workspaceId, ctx.workspace.id),
    eq(journalEntries.companyId, params.companyId),
    eq(journalEntryLines.workspaceId, ctx.workspace.id),
    eq(journalEntryLines.companyId, params.companyId),
    inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
  ];
  if (params.periodId) {
    conditions.push(eq(journalEntries.periodId, params.periodId));
  } else if (
    params.fiscalYear &&
    Number.isInteger(params.fiscalYear) &&
    params.fiscalYear >= 2000 &&
    params.fiscalYear <= 2100
  ) {
    conditions.push(gte(journalEntries.entryDate, `${params.fiscalYear}-01-01`));
    conditions.push(lte(journalEntries.entryDate, `${params.fiscalYear}-12-31`));
  }
  if (params.journalId) conditions.push(eq(journalEntries.journalId, params.journalId));
  if (params.accountId) conditions.push(eq(journalEntryLines.accountId, params.accountId));

  const rawRows = await db
    .select({
      entryId: journalEntries.id,
      entryNumber: journalEntries.entryNumber,
      entryDate: journalEntries.entryDate,
      entryStatus: journalEntries.status,
      entryDescription: journalEntries.description,
      journalCode: journals.code,
      journalName: journals.name,
      periodName: accountingPeriods.name,
      lineId: journalEntryLines.id,
      lineNumber: journalEntryLines.lineNumber,
      lineDate: journalEntryLines.lineDate,
      lineDescription: journalEntryLines.description,
      accountId: accounts.id,
      accountCode: accounts.code,
      accountName: accounts.name,
      debitMinor: journalEntryLines.debitMinor,
      creditMinor: journalEntryLines.creditMinor,
      sourceDocumentId: journalEntryLines.sourceDocumentId,
      sourceDocumentNumber: documents.docNumber,
      sourceDocumentType: documents.docType,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
    .innerJoin(journals, eq(journalEntries.journalId, journals.id))
    .innerJoin(accountingPeriods, eq(journalEntries.periodId, accountingPeriods.id))
    .leftJoin(
      documents,
      and(
        eq(journalEntryLines.sourceDocumentId, documents.id),
        eq(documents.workspaceId, ctx.workspace.id),
        eq(documents.companyId, params.companyId)
      )
    )
    .where(and(...conditions))
    .orderBy(
      asc(journalEntries.entryDate),
      asc(journalEntries.entryNumber),
      asc(journalEntryLines.lineNumber)
    );

  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  for (const r of rawRows) {
    totalDebitMinor += r.debitMinor;
    totalCreditMinor += r.creditMinor;
  }

  const rows = rawRows.map((r) => ({
    ...r,
    entryTechnicalType: extractEntryTechnicalType(r.entryDescription),
    entryDescription: sanitizeEntryDescriptionForDisplay(r.entryDescription),
    lineDescription: sanitizeEntryDescriptionForDisplay(r.lineDescription),
  }));

  return {
    rows,
    totals: {
      totalDebitMinor,
      totalCreditMinor,
      isBalanced: totalDebitMinor === totalCreditMinor,
    },
  };
}

export async function getAccountLedger(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    accountId: string;
    periodId?: string;
    fiscalYear?: number;
    journalId?: string;
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);

  const [account] = await db
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.id, params.accountId),
        eq(accounts.companyId, params.companyId),
        eq(accounts.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!account) throw new NotFoundError("Conta não encontrada nesta empresa.");

  const companyAccounts = await db
    .select({ id: accounts.id, code: accounts.code })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, params.companyId),
        eq(accounts.workspaceId, ctx.workspace.id)
      )
    );

  const accountCodePrefix = `${account.code}.`;
  const targetAccountIds = companyAccounts
    .filter((a) => a.id === account.id || a.code.startsWith(accountCodePrefix))
    .map((a) => a.id);
  if (!targetAccountIds.includes(account.id)) {
    targetAccountIds.push(account.id);
  }
  const isAggregated = targetAccountIds.length > 1;

  let startDate: string | null = null;
  let endDate: string | null = null;
  let periodName: string | null = null;

  if (params.periodId) {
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
    if (!period) throw new NotFoundError("Período não encontrado nesta empresa.");
    startDate = period.startDate;
    endDate = period.endDate;
    periodName = period.name;
  } else if (
    params.fiscalYear &&
    Number.isInteger(params.fiscalYear) &&
    params.fiscalYear >= 2000 &&
    params.fiscalYear <= 2100
  ) {
    startDate = `${params.fiscalYear}-01-01`;
    endDate = `${params.fiscalYear}-12-31`;
    periodName = `Exercício ${params.fiscalYear}`;
  }

  // Saldo de abertura: todos os movimentos publicados anteriores à data de início do período
  let openingDebitMinor = 0;
  let openingCreditMinor = 0;
  if (startDate) {
    const priorRows = await db
      .select({
        debitMinor: journalEntryLines.debitMinor,
        creditMinor: journalEntryLines.creditMinor,
      })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, params.companyId),
          eq(journalEntryLines.workspaceId, ctx.workspace.id),
          eq(journalEntryLines.companyId, params.companyId),
          inArray(journalEntryLines.accountId, targetAccountIds),
          inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
          lt(journalEntries.entryDate, startDate)
        )
      );

    for (const r of priorRows) {
      openingDebitMinor += r.debitMinor;
      openingCreditMinor += r.creditMinor;
    }
  }

  const openingNetMinor = openingDebitMinor - openingCreditMinor; // >0 devedor, <0 credor

  const moveConditions = [
    eq(journalEntries.workspaceId, ctx.workspace.id),
    eq(journalEntries.companyId, params.companyId),
    eq(journalEntryLines.workspaceId, ctx.workspace.id),
    eq(journalEntryLines.companyId, params.companyId),
    inArray(journalEntryLines.accountId, targetAccountIds),
    inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
  ];
  if (startDate && endDate) {
    moveConditions.push(gte(journalEntries.entryDate, startDate));
    moveConditions.push(lte(journalEntries.entryDate, endDate));
  }
  if (params.journalId) {
    moveConditions.push(eq(journalEntries.journalId, params.journalId));
  }

  const rawMovements = await db
    .select({
      entryId: journalEntries.id,
      entryNumber: journalEntries.entryNumber,
      entryDate: journalEntries.entryDate,
      entryStatus: journalEntries.status,
      entryDescription: journalEntries.description,
      journalCode: journals.code,
      lineId: journalEntryLines.id,
      lineDescription: journalEntryLines.description,
      accountCode: accounts.code,
      accountName: accounts.name,
      debitMinor: journalEntryLines.debitMinor,
      creditMinor: journalEntryLines.creditMinor,
      sourceDocumentId: journalEntryLines.sourceDocumentId,
      sourceDocumentNumber: documents.docNumber,
      sourceDocumentType: documents.docType,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
    .innerJoin(journals, eq(journalEntries.journalId, journals.id))
    .leftJoin(
      documents,
      and(
        eq(journalEntryLines.sourceDocumentId, documents.id),
        eq(documents.workspaceId, ctx.workspace.id),
        eq(documents.companyId, params.companyId)
      )
    )
    .where(and(...moveConditions))
    .orderBy(
      asc(journalEntries.entryDate),
      asc(journalEntries.entryNumber),
      asc(journalEntryLines.lineNumber)
    );

  let runningNetMinor = openingNetMinor;
  let periodDebitMinor = 0;
  let periodCreditMinor = 0;

  const movements = rawMovements.map((m) => {
    periodDebitMinor += m.debitMinor;
    periodCreditMinor += m.creditMinor;
    runningNetMinor += m.debitMinor - m.creditMinor;
    return {
      ...m,
      entryTechnicalType: extractEntryTechnicalType(m.entryDescription),
      entryDescription: sanitizeEntryDescriptionForDisplay(m.entryDescription),
      lineDescription: sanitizeEntryDescriptionForDisplay(m.lineDescription),
      runningBalanceMinor: runningNetMinor,
    };
  });

  return {
    account,
    isAggregated,
    includedAccountsCount: targetAccountIds.length,
    periodName,
    opening: {
      debitMinor: openingNetMinor > 0 ? openingNetMinor : 0,
      creditMinor: openingNetMinor < 0 ? Math.abs(openingNetMinor) : 0,
      netMinor: openingNetMinor,
    },
    movements,
    totals: {
      periodDebitMinor,
      periodCreditMinor,
      closingDebitMinor: runningNetMinor > 0 ? runningNetMinor : 0,
      closingCreditMinor: runningNetMinor < 0 ? Math.abs(runningNetMinor) : 0,
      closingNetMinor: runningNetMinor,
    },
  };
}

export async function getTrialBalance(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId?: string;
    fiscalYear?: number;
    journalId?: string;
    mode?: TrialBalanceMode;
    includeZeroAccounts?: boolean;
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const mode: TrialBalanceMode = params.mode ?? "analytical";
  const includeZeroAccounts = Boolean(params.includeZeroAccounts);

  let startDate: string | null = null;
  let endDate: string | null = null;
  let period: { id: string; name: string; startDate: string; endDate: string; status: string } | null =
    null;

  if (params.periodId) {
    const [p] = await db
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
    if (!p) throw new NotFoundError("Período contabilístico não encontrado.");
    period = { id: p.id, name: p.name, startDate: p.startDate, endDate: p.endDate, status: p.status };
    startDate = p.startDate;
    endDate = p.endDate;
  } else if (
    params.fiscalYear &&
    Number.isInteger(params.fiscalYear) &&
    params.fiscalYear >= 2000 &&
    params.fiscalYear <= 2100
  ) {
    startDate = `${params.fiscalYear}-01-01`;
    endDate = `${params.fiscalYear}-12-31`;
  }

  const [companyRow, companyAccounts] = await Promise.all([
    db
      .select({
        id: companies.id,
        sectorRegime: companies.sectorRegime,
        chartVersionId: companies.chartVersionId,
      })
      .from(companies)
      .where(and(eq(companies.id, params.companyId), eq(companies.workspaceId, ctx.workspace.id)))
      .limit(1),
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, params.companyId)))
      .orderBy(asc(accounts.code)),
  ]);

  companyAccounts.sort((a, b) => comparePgcCodes(a.code, b.code));

  let chartVersionMeta: {
    code: string;
    name: string;
    sourceDiploma: string;
    validationStatus: string;
  } | null = null;
  if (companyRow[0]?.chartVersionId) {
    const [cv] = await db
      .select({
        code: chartVersions.code,
        name: chartVersions.name,
        sourceDiploma: chartVersions.sourceDiploma,
        validationStatus: chartVersions.validationStatus,
      })
      .from(chartVersions)
      .where(eq(chartVersions.id, companyRow[0].chartVersionId))
      .limit(1);
    chartVersionMeta = cv ?? null;
  }

  const lineConditions = [
    eq(journalEntries.workspaceId, ctx.workspace.id),
    eq(journalEntries.companyId, params.companyId),
    eq(journalEntryLines.workspaceId, ctx.workspace.id),
    eq(journalEntryLines.companyId, params.companyId),
    inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
  ];
  if (endDate) {
    lineConditions.push(lte(journalEntries.entryDate, endDate));
  }
  if (params.journalId) {
    lineConditions.push(eq(journalEntries.journalId, params.journalId));
  }

  const allLines = await db
    .select({
      accountId: journalEntryLines.accountId,
      entryDate: journalEntries.entryDate,
      debitMinor: journalEntryLines.debitMinor,
      creditMinor: journalEntryLines.creditMinor,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .where(and(...lineConditions));

  const accTotals = new Map<
    string,
    { openD: number; openC: number; moveD: number; moveC: number }
  >();

  for (const l of allLines) {
    const bucket = accTotals.get(l.accountId) ?? { openD: 0, openC: 0, moveD: 0, moveC: 0 };
    if (startDate && l.entryDate < startDate) {
      bucket.openD += l.debitMinor;
      bucket.openC += l.creditMinor;
    } else {
      bucket.moveD += l.debitMinor;
      bucket.moveC += l.creditMinor;
    }
    accTotals.set(l.accountId, bucket);
  }

  const analyticalRows: TrialBalanceSubaccountRow[] = [];

  for (const acc of companyAccounts) {
    const t = accTotals.get(acc.id);
    if (!t) {
      if (!includeZeroAccounts) continue;
      if (!acc.isActive || acc.postingPolicy === "AGGREGATION") continue;
      analyticalRows.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        classCode: acc.classCode,
        level: acc.level,
        type: acc.type,
        isOfficial: acc.isOfficial,
        postingPolicy: acc.postingPolicy,
        validationStatus: acc.validationStatus,
        openingDebitMinor: 0,
        openingCreditMinor: 0,
        periodDebitMinor: 0,
        periodCreditMinor: 0,
        closingDebitMinor: 0,
        closingCreditMinor: 0,
      });
      continue;
    }
    const openNet = t.openD - t.openC;
    const openingDebitMinor = openNet > 0 ? openNet : 0;
    const openingCreditMinor = openNet < 0 ? Math.abs(openNet) : 0;

    const closeNet = openNet + t.moveD - t.moveC;
    const closingDebitMinor = closeNet > 0 ? closeNet : 0;
    const closingCreditMinor = closeNet < 0 ? Math.abs(closeNet) : 0;

    if (
      !includeZeroAccounts &&
      openingDebitMinor === 0 &&
      openingCreditMinor === 0 &&
      t.moveD === 0 &&
      t.moveC === 0 &&
      closingDebitMinor === 0 &&
      closingCreditMinor === 0
    ) {
      continue;
    }

    analyticalRows.push({
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      classCode: acc.classCode,
      level: acc.level,
      type: acc.type,
      isOfficial: acc.isOfficial,
      postingPolicy: acc.postingPolicy,
      validationStatus: acc.validationStatus,
      openingDebitMinor,
      openingCreditMinor,
      periodDebitMinor: t.moveD,
      periodCreditMinor: t.moveC,
      closingDebitMinor,
      closingCreditMinor,
    });
  }

  let rows: TrialBalanceRow[];

  if (mode === "razao") {
    const accountByCode = new Map(companyAccounts.map((a) => [a.code, a]));
    const officialByCode = new Map(getOfficialPgcDataset().accounts.map((a) => [a.code, a]));
    const razaoBuckets = new Map<
      string,
      {
        openD: number;
        openC: number;
        moveD: number;
        moveC: number;
        subaccounts: TrialBalanceSubaccountRow[];
      }
    >();

    for (const sub of analyticalRows) {
      const acc = accountByCode.get(sub.code);
      const t = accTotals.get(sub.accountId) ?? { openD: 0, openC: 0, moveD: 0, moveC: 0 };
      const razaoCode = acc ? resolveRazaoCode(acc, accountByCode) : sub.code;
      const bucket = razaoBuckets.get(razaoCode) ?? {
        openD: 0,
        openC: 0,
        moveD: 0,
        moveC: 0,
        subaccounts: [],
      };
      bucket.openD += t.openD;
      bucket.openC += t.openC;
      bucket.moveD += t.moveD;
      bucket.moveC += t.moveC;
      bucket.subaccounts.push(sub);
      razaoBuckets.set(razaoCode, bucket);
    }

    rows = [];
    for (const [razaoCode, bucket] of razaoBuckets.entries()) {
      bucket.subaccounts.sort((a, b) => comparePgcCodes(a.code, b.code));
      const firstSub = bucket.subaccounts[0];
      const companyRazaoAcc = accountByCode.get(razaoCode);
      const officialRazaoAcc = officialByCode.get(razaoCode);

      const openNet = bucket.openD - bucket.openC;
      const openingDebitMinor = openNet > 0 ? openNet : 0;
      const openingCreditMinor = openNet < 0 ? Math.abs(openNet) : 0;

      const closeNet = openNet + bucket.moveD - bucket.moveC;
      const closingDebitMinor = closeNet > 0 ? closeNet : 0;
      const closingCreditMinor = closeNet < 0 ? Math.abs(closeNet) : 0;

      const unvalidatedSub = bucket.subaccounts.find((s) => s.validationStatus !== "VALIDATED");
      const validationStatus = unvalidatedSub ? unvalidatedSub.validationStatus : "VALIDATED";

      rows.push({
        accountId: companyRazaoAcc?.id ?? firstSub.accountId,
        code: companyRazaoAcc?.code ?? officialRazaoAcc?.code ?? razaoCode,
        name: companyRazaoAcc?.name ?? officialRazaoAcc?.name ?? firstSub.name,
        classCode:
          companyRazaoAcc?.classCode ??
          officialRazaoAcc?.classCode ??
          (razaoCode.length > 0 && /^[0-9]/.test(razaoCode) ? razaoCode[0] : firstSub.classCode),
        level: 2,
        type: companyRazaoAcc?.type ?? officialRazaoAcc?.type ?? firstSub.type,
        isOfficial: companyRazaoAcc?.isOfficial ?? Boolean(officialRazaoAcc),
        postingPolicy:
          companyRazaoAcc?.postingPolicy ?? (officialRazaoAcc ? "AGGREGATION" : firstSub.postingPolicy),
        validationStatus,
        openingDebitMinor,
        openingCreditMinor,
        periodDebitMinor: bucket.moveD,
        periodCreditMinor: bucket.moveC,
        closingDebitMinor,
        closingCreditMinor,
        subaccountsCount: bucket.subaccounts.length,
        subaccounts: bucket.subaccounts,
      });
    }

    rows.sort((a, b) => comparePgcCodes(a.code, b.code));
  } else {
    rows = analyticalRows;
  }

  let sumOpenDebit = 0;
  let sumOpenCredit = 0;
  let sumMoveDebit = 0;
  let sumMoveCredit = 0;
  let sumCloseDebit = 0;
  let sumCloseCredit = 0;

  const classMap = new Map<string, TrialBalanceClassSummaryRow>();
  for (const r of rows) {
    sumOpenDebit += r.openingDebitMinor;
    sumOpenCredit += r.openingCreditMinor;
    sumMoveDebit += r.periodDebitMinor;
    sumMoveCredit += r.periodCreditMinor;
    sumCloseDebit += r.closingDebitMinor;
    sumCloseCredit += r.closingCreditMinor;

    const cc = r.classCode || (/^[0-9]/.test(r.code) ? r.code[0] : "");
    const existing = classMap.get(cc) ?? {
      classCode: cc,
      classLabel: PGC_CLASS_LABELS[cc] ?? (cc ? `Classe ${cc}` : "Outras"),
      accountsCount: 0,
      openingDebitMinor: 0,
      openingCreditMinor: 0,
      periodDebitMinor: 0,
      periodCreditMinor: 0,
      closingDebitMinor: 0,
      closingCreditMinor: 0,
    };
    existing.accountsCount += 1;
    existing.openingDebitMinor += r.openingDebitMinor;
    existing.openingCreditMinor += r.openingCreditMinor;
    existing.periodDebitMinor += r.periodDebitMinor;
    existing.periodCreditMinor += r.periodCreditMinor;
    existing.closingDebitMinor += r.closingDebitMinor;
    existing.closingCreditMinor += r.closingCreditMinor;
    classMap.set(cc, existing);
  }

  const classSummary = Array.from(classMap.values()).sort((a, b) =>
    a.classCode.localeCompare(b.classCode)
  );

  const pendingValidationCount = analyticalRows.filter(
    (r) => r.validationStatus !== "VALIDATED"
  ).length;

  return {
    mode,
    period,
    chartVersion: chartVersionMeta,
    validationSummary: {
      usedAccountsCount: analyticalRows.length,
      pendingValidationCount,
      allUsedAccountsValidated: analyticalRows.length > 0 && pendingValidationCount === 0,
      complianceDisclaimer: null as string | null,
    },
    classSummary,
    rows,
    totals: {
      openingDebitMinor: sumOpenDebit,
      openingCreditMinor: sumOpenCredit,
      periodDebitMinor: sumMoveDebit,
      periodCreditMinor: sumMoveCredit,
      closingDebitMinor: sumCloseDebit,
      closingCreditMinor: sumCloseCredit,
      isReconciled:
        sumOpenDebit === sumOpenCredit &&
        sumMoveDebit === sumMoveCredit &&
        sumCloseDebit === sumCloseCredit,
    },
  };
}

export async function getDashboardOverview(
  db: AppDb,
  ctx: AuthContext,
  opts?: { companyId?: string }
) {
  let accessibleIds: string[];
  if (opts?.companyId) {
    await assertCompanyAccess(db, ctx, opts.companyId);
    accessibleIds = [opts.companyId];
  } else {
    accessibleIds = await getAccessibleCompanyIds(db, ctx);
  }
  if (accessibleIds.length === 0) {
    return {
      counts: {
        docsToProcess: 0,
        docsDuplicates: 0,
        pendingTasks: 0,
        overdueTasks: 0,
        entriesAwaitingReview: 0,
        openPeriods: 0,
        activeCompanies: 0,
      },
      companiesCloseStatus: [],
      urgentTasks: [],
      entriesToReview: [],
      recentActivity: [],
    };
  }

  const auditFilter =
    opts?.companyId || (!ctx.allCompanies && ctx.role !== "ADMIN")
      ? and(eq(auditLogs.workspaceId, ctx.workspace.id), inArray(auditLogs.companyId, accessibleIds))
      : and(
          eq(auditLogs.workspaceId, ctx.workspace.id),
          or(inArray(auditLogs.companyId, accessibleIds), isNull(auditLogs.companyId))!
        );

  const [wsCompanies, wsDocs, wsTasks, wsEntries, wsPeriods, recentAudit] = await Promise.all([
    db
      .select()
      .from(companies)
      .where(
        and(eq(companies.workspaceId, ctx.workspace.id), inArray(companies.id, accessibleIds))
      )
      .orderBy(asc(companies.name)),
    db
      .select({
        id: documents.id,
        companyId: documents.companyId,
        status: documents.status,
        duplicateOfDocumentId: documents.duplicateOfDocumentId,
        duplicateReviewedAt: documents.duplicateReviewedAt,
      })
      .from(documents)
      .where(
        and(eq(documents.workspaceId, ctx.workspace.id), inArray(documents.companyId, accessibleIds))
      ),
    db
      .select({
        id: tasks.id,
        companyId: tasks.companyId,
        title: tasks.title,
        dueDate: tasks.dueDate,
        status: tasks.status,
        priority: tasks.priority,
      })
      .from(tasks)
      .where(
        and(eq(tasks.workspaceId, ctx.workspace.id), inArray(tasks.companyId, accessibleIds))
      )
      .orderBy(asc(tasks.dueDate)),
    db
      .select({
        id: journalEntries.id,
        companyId: journalEntries.companyId,
        periodId: journalEntries.periodId,
        entryNumber: journalEntries.entryNumber,
        entryDate: journalEntries.entryDate,
        description: journalEntries.description,
        status: journalEntries.status,
        totalDebitMinor: journalEntries.totalDebitMinor,
      })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          inArray(journalEntries.companyId, accessibleIds)
        )
      )
      .orderBy(desc(journalEntries.createdAt)),
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.workspaceId, ctx.workspace.id),
          inArray(accountingPeriods.companyId, accessibleIds)
        )
      )
      .orderBy(desc(accountingPeriods.startDate)),
    db
      .select()
      .from(auditLogs)
      .where(auditFilter)
      .orderBy(desc(auditLogs.createdAt))
      .limit(12),
  ]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const companyMap = new Map(wsCompanies.map((c) => [c.id, c]));

  const docsToProcess = wsDocs.filter((d) => d.status !== "POSTED");
  const docsDuplicates = wsDocs.filter((d) => d.duplicateOfDocumentId && !d.duplicateReviewedAt);
  const pendingTasks = wsTasks.filter((t) => t.status !== "DONE");
  const overdueTasks = pendingTasks.filter((t) => t.dueDate && t.dueDate < todayIso);
  const entriesAwaitingReview = wsEntries.filter((e) => e.status === "SUBMITTED");
  const openPeriods = wsPeriods.filter((p) => p.status === "OPEN");

  // Estado de fecho por empresa activa
  const companiesCloseStatus = wsCompanies
    .filter((c) => c.status === "ACTIVE")
    .map((c) => {
      const cPeriods = wsPeriods.filter((p) => p.companyId === c.id);
      const latestOpen = pickDefaultPeriod(cPeriods);
      const cPendingDocs = docsToProcess.filter((d) => d.companyId === c.id).length;
      const cDups = docsDuplicates.filter((d) => d.companyId === c.id).length;
      const cPendingTasks = pendingTasks.filter((t) => t.companyId === c.id).length;
      const cAwaitingEntries = entriesAwaitingReview.filter((e) => e.companyId === c.id).length;

      let closeState: "BLOCKED" | "IN_PROGRESS" | "READY" | "CLOSED" = "READY";
      if (!latestOpen || latestOpen.status === "CLOSED") {
        closeState = "CLOSED";
      } else if (cDups > 0 || cPendingDocs > 0) {
        closeState = "BLOCKED";
      } else if (cAwaitingEntries > 0 || cPendingTasks > 0) {
        closeState = "IN_PROGRESS";
      }

      return {
        companyId: c.id,
        companyName: c.name,
        nif: c.nif,
        currentPeriodId: latestOpen?.id ?? null,
        currentPeriodName: latestOpen?.name ?? "Sem período",
        currentPeriodStatus: latestOpen?.status ?? null,
        pendingDocs: cPendingDocs,
        duplicateAlerts: cDups,
        pendingTasks: cPendingTasks,
        awaitingReview: cAwaitingEntries,
        closeState,
      };
    });

  return {
    counts: {
      docsToProcess: docsToProcess.length,
      docsDuplicates: docsDuplicates.length,
      pendingTasks: pendingTasks.length,
      overdueTasks: overdueTasks.length,
      entriesAwaitingReview: entriesAwaitingReview.length,
      openPeriods: openPeriods.length,
      activeCompanies: wsCompanies.filter((c) => c.status === "ACTIVE").length,
    },
    companiesCloseStatus,
    urgentTasks: pendingTasks.slice(0, 6).map((t) => ({
      ...t,
      companyName: companyMap.get(t.companyId)?.name ?? "Empresa",
    })),
    entriesToReview: entriesAwaitingReview.slice(0, 6).map((e) => ({
      ...e,
      companyName: companyMap.get(e.companyId)?.name ?? "Empresa",
    })),
    recentActivity: recentAudit,
  };
}
