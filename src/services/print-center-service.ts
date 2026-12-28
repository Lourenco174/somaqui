import { and, asc, desc, eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  financialStatementNotes,
  fixedAssets,
  industrialTaxFilings,
  journalEntries,
  journals,
  payrollRuns,
  taxWithholdingItems,
} from "@/db/schema";
import { assertCompanyAccess, type AuthContext } from "@/lib/auth";

export interface PrintCenterPeriod {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  fiscalYear: number;
  status: string;
  closedAt: string | null;
  postedEntriesCount: number;
}

export interface PrintCenterFiscalYear {
  year: number;
  totalPeriods: number;
  closedPeriods: number;
  isYearClosed: boolean;
  postedEntriesCount: number;
  hasIndustrialTaxFiling: boolean;
}

export interface PrintCenterProcessedMonthlyClose {
  periodId: string;
  periodName: string;
  fiscalYear: number;
  startDate: string;
  endDate: string;
  closedAt: string | null;
  postedEntriesCount: number;
}

export interface PrintCenterProcessedPayrollRun {
  id: string;
  periodId: string;
  periodName: string;
  fiscalYear: number;
  status: string;
  employeeCount: number;
  totalGrossMinor: number;
  totalIrtMinor: number;
  totalInssEmployeeMinor: number;
  totalInssEmployerMinor: number;
  totalNetMinor: number;
  createdAt: string;
}

export interface PrintCenterProcessedIndustrialTax {
  id: string;
  fiscalYear: number;
  regime: string;
  status: string;
  taxableProfitMinor: number;
  payableOrRefundableMinor: number;
  updatedAt: string;
}

export interface PrintCenterProcessedNotes {
  periodId: string;
  periodName: string;
  fiscalYear: number;
  totalNotes: number;
  editedNotes: number;
  updatedAt: string;
}

export interface PrintCenterProcessedWithholding {
  periodId: string;
  periodName: string;
  fiscalYear: number;
  itemCount: number;
  totalWithholdingMinor: number;
  totalVatCaptiveMinor: number;
}

export interface PrintCenterData {
  company: {
    id: string;
    name: string;
    nif: string;
    status: string;
    currency: string;
  };
  periods: PrintCenterPeriod[];
  fiscalYears: PrintCenterFiscalYear[];
  processed: {
    monthlyCloses: PrintCenterProcessedMonthlyClose[];
    annualCloses: PrintCenterFiscalYear[];
    payrollRuns: PrintCenterProcessedPayrollRun[];
    industrialTaxFilings: PrintCenterProcessedIndustrialTax[];
    savedNotes: PrintCenterProcessedNotes[];
    withholdings: PrintCenterProcessedWithholding[];
    fixedAssets: {
      count: number;
      activeCount: number;
      disposedCount: number;
      totalCostMinor: number;
      totalNetBookValueMinor: number;
    };
  };
  accounts: Array<{ id: string; code: string; name: string }>;
  journals: Array<{ id: string; code: string; name: string }>;
}

function parseFiscalYear(startDate: string): number {
  const parsed = Number(startDate.slice(0, 4));
  return Number.isFinite(parsed) && parsed >= 1900 && parsed <= 2200
    ? parsed
    : new Date().getFullYear();
}

export async function getPrintCenterData(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string }
): Promise<PrintCenterData> {
  const company = await assertCompanyAccess(db, ctx, params.companyId);
  const wsId = ctx.workspace.id;
  const companyId = params.companyId;

  const [
    periodRows,
    postedEntryRows,
    payrollRows,
    industrialTaxRows,
    noteRows,
    withholdingRows,
    assetRows,
    accountRows,
    journalRows,
  ] = await Promise.all([
    db
      .select({
        id: accountingPeriods.id,
        name: accountingPeriods.name,
        startDate: accountingPeriods.startDate,
        endDate: accountingPeriods.endDate,
        status: accountingPeriods.status,
        closedAt: accountingPeriods.closedAt,
      })
      .from(accountingPeriods)
      .where(
        and(eq(accountingPeriods.workspaceId, wsId), eq(accountingPeriods.companyId, companyId))
      )
      .orderBy(desc(accountingPeriods.startDate)),

    db
      .select({
        id: journalEntries.id,
        periodId: journalEntries.periodId,
      })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, wsId),
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.status, "POSTED")
        )
      ),

    db
      .select({
        id: payrollRuns.id,
        periodId: payrollRuns.periodId,
        status: payrollRuns.status,
        employeeCount: payrollRuns.employeeCount,
        totalGrossMinor: payrollRuns.totalGrossMinor,
        totalIrtMinor: payrollRuns.totalIrtMinor,
        totalInssEmployeeMinor: payrollRuns.totalInssEmployeeMinor,
        totalInssEmployerMinor: payrollRuns.totalInssEmployerMinor,
        totalNetMinor: payrollRuns.totalNetMinor,
        createdAt: payrollRuns.createdAt,
      })
      .from(payrollRuns)
      .where(and(eq(payrollRuns.workspaceId, wsId), eq(payrollRuns.companyId, companyId)))
      .orderBy(desc(payrollRuns.createdAt)),

    db
      .select({
        id: industrialTaxFilings.id,
        fiscalYear: industrialTaxFilings.fiscalYear,
        regime: industrialTaxFilings.regime,
        status: industrialTaxFilings.status,
        taxableProfitMinor: industrialTaxFilings.taxableProfitMinor,
        payableOrRefundableMinor: industrialTaxFilings.payableOrRefundableMinor,
        updatedAt: industrialTaxFilings.updatedAt,
      })
      .from(industrialTaxFilings)
      .where(
        and(
          eq(industrialTaxFilings.workspaceId, wsId),
          eq(industrialTaxFilings.companyId, companyId)
        )
      )
      .orderBy(desc(industrialTaxFilings.fiscalYear)),

    db
      .select({
        periodId: financialStatementNotes.periodId,
        editedContent: financialStatementNotes.editedContent,
        updatedAt: financialStatementNotes.updatedAt,
      })
      .from(financialStatementNotes)
      .where(
        and(
          eq(financialStatementNotes.workspaceId, wsId),
          eq(financialStatementNotes.companyId, companyId)
        )
      ),

    db
      .select({
        periodId: taxWithholdingItems.periodId,
        withholdingMinor: taxWithholdingItems.withholdingMinor,
        vatCaptiveMinor: taxWithholdingItems.vatCaptiveMinor,
      })
      .from(taxWithholdingItems)
      .where(
        and(
          eq(taxWithholdingItems.workspaceId, wsId),
          eq(taxWithholdingItems.companyId, companyId)
        )
      ),

    db
      .select({
        id: fixedAssets.id,
        status: fixedAssets.status,
        acquisitionCostMinor: fixedAssets.acquisitionCostMinor,
        accumulatedDeprMinor: fixedAssets.accumulatedDeprMinor,
      })
      .from(fixedAssets)
      .where(and(eq(fixedAssets.workspaceId, wsId), eq(fixedAssets.companyId, companyId))),

    db
      .select({
        id: accounts.id,
        code: accounts.code,
        name: accounts.name,
        postingPolicy: accounts.postingPolicy,
      })
      .from(accounts)
      .where(
        and(
          eq(accounts.workspaceId, wsId),
          eq(accounts.companyId, companyId),
          eq(accounts.isActive, true)
        )
      )
      .orderBy(asc(accounts.code)),

    db
      .select({
        id: journals.id,
        code: journals.code,
        name: journals.name,
      })
      .from(journals)
      .where(and(eq(journals.workspaceId, wsId), eq(journals.companyId, companyId)))
      .orderBy(asc(journals.code)),
  ]);

  const postedCountByPeriod = new Map<string, number>();
  for (const entry of postedEntryRows) {
    postedCountByPeriod.set(entry.periodId, (postedCountByPeriod.get(entry.periodId) ?? 0) + 1);
  }

  const periods: PrintCenterPeriod[] = periodRows.map((p) => ({
    id: p.id,
    name: p.name,
    startDate: p.startDate,
    endDate: p.endDate,
    fiscalYear: parseFiscalYear(p.startDate),
    status: p.status,
    closedAt: p.closedAt ? p.closedAt.toISOString() : null,
    postedEntriesCount: postedCountByPeriod.get(p.id) ?? 0,
  }));

  const periodById = new Map<string, PrintCenterPeriod>(periods.map((p) => [p.id, p]));
  const industrialYears = new Set(industrialTaxRows.map((r) => r.fiscalYear));

  const yearAgg = new Map<
    number,
    { totalPeriods: number; closedPeriods: number; postedEntriesCount: number }
  >();
  for (const p of periods) {
    const cur = yearAgg.get(p.fiscalYear) ?? {
      totalPeriods: 0,
      closedPeriods: 0,
      postedEntriesCount: 0,
    };
    cur.totalPeriods += 1;
    if (p.status === "CLOSED") cur.closedPeriods += 1;
    cur.postedEntriesCount += p.postedEntriesCount;
    yearAgg.set(p.fiscalYear, cur);
  }
  for (const yr of industrialYears) {
    if (!yearAgg.has(yr)) {
      yearAgg.set(yr, { totalPeriods: 0, closedPeriods: 0, postedEntriesCount: 0 });
    }
  }

  const fiscalYears: PrintCenterFiscalYear[] = [...yearAgg.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, agg]) => ({
      year,
      totalPeriods: agg.totalPeriods,
      closedPeriods: agg.closedPeriods,
      isYearClosed: agg.totalPeriods > 0 && agg.closedPeriods === agg.totalPeriods,
      postedEntriesCount: agg.postedEntriesCount,
      hasIndustrialTaxFiling: industrialYears.has(year),
    }));

  const monthlyCloses: PrintCenterProcessedMonthlyClose[] = periods
    .filter((p) => p.status === "CLOSED")
    .map((p) => ({
      periodId: p.id,
      periodName: p.name,
      fiscalYear: p.fiscalYear,
      startDate: p.startDate,
      endDate: p.endDate,
      closedAt: p.closedAt,
      postedEntriesCount: p.postedEntriesCount,
    }));

  const annualCloses: PrintCenterFiscalYear[] = fiscalYears.filter(
    (y) => y.closedPeriods > 0 || y.postedEntriesCount > 0
  );

  const enrichedPayrolls: PrintCenterProcessedPayrollRun[] = payrollRows.map((r) => {
    const p = periodById.get(r.periodId);
    return {
      id: r.id,
      periodId: r.periodId,
      periodName: p?.name ?? "Período",
      fiscalYear: p?.fiscalYear ?? parseFiscalYear(r.createdAt.toISOString()),
      status: r.status,
      employeeCount: r.employeeCount,
      totalGrossMinor: r.totalGrossMinor,
      totalIrtMinor: r.totalIrtMinor,
      totalInssEmployeeMinor: r.totalInssEmployeeMinor,
      totalInssEmployerMinor: r.totalInssEmployerMinor,
      totalNetMinor: r.totalNetMinor,
      createdAt: r.createdAt.toISOString(),
    };
  });

  const enrichedIndustrialTax: PrintCenterProcessedIndustrialTax[] = industrialTaxRows.map((r) => ({
    id: r.id,
    fiscalYear: r.fiscalYear,
    regime: r.regime,
    status: r.status,
    taxableProfitMinor: r.taxableProfitMinor,
    payableOrRefundableMinor: r.payableOrRefundableMinor,
    updatedAt: r.updatedAt.toISOString(),
  }));

  const notesAgg = new Map<
    string,
    { totalNotes: number; editedNotes: number; updatedAt: Date }
  >();
  for (const n of noteRows) {
    const cur = notesAgg.get(n.periodId) ?? {
      totalNotes: 0,
      editedNotes: 0,
      updatedAt: n.updatedAt,
    };
    cur.totalNotes += 1;
    if (n.editedContent && n.editedContent.trim().length > 0) cur.editedNotes += 1;
    if (n.updatedAt.getTime() > cur.updatedAt.getTime()) cur.updatedAt = n.updatedAt;
    notesAgg.set(n.periodId, cur);
  }
  const savedNotes: PrintCenterProcessedNotes[] = [...notesAgg.entries()]
    .sort((a, b) => b[1].updatedAt.getTime() - a[1].updatedAt.getTime())
    .map(([periodId, agg]) => {
      const p = periodById.get(periodId);
      return {
        periodId,
        periodName: p?.name ?? "Período",
        fiscalYear: p?.fiscalYear ?? parseFiscalYear(agg.updatedAt.toISOString()),
        totalNotes: agg.totalNotes,
        editedNotes: agg.editedNotes,
        updatedAt: agg.updatedAt.toISOString(),
      };
    });

  const whAgg = new Map<
    string,
    { itemCount: number; totalWithholdingMinor: number; totalVatCaptiveMinor: number }
  >();
  for (const w of withholdingRows) {
    const cur = whAgg.get(w.periodId) ?? {
      itemCount: 0,
      totalWithholdingMinor: 0,
      totalVatCaptiveMinor: 0,
    };
    cur.itemCount += 1;
    cur.totalWithholdingMinor += w.withholdingMinor;
    cur.totalVatCaptiveMinor += w.vatCaptiveMinor;
    whAgg.set(w.periodId, cur);
  }
  const withholdings: PrintCenterProcessedWithholding[] = [...whAgg.entries()]
    .map(([periodId, agg]) => {
      const p = periodById.get(periodId);
      return {
        periodId,
        periodName: p?.name ?? "Período",
        fiscalYear: p?.fiscalYear ?? new Date().getFullYear(),
        itemCount: agg.itemCount,
        totalWithholdingMinor: agg.totalWithholdingMinor,
        totalVatCaptiveMinor: agg.totalVatCaptiveMinor,
      };
    })
    .sort((a, b) => b.fiscalYear - a.fiscalYear || b.periodName.localeCompare(a.periodName));

  let activeAssetsCount = 0;
  let disposedAssetsCount = 0;
  let totalCostMinor = 0;
  let totalNetBookValueMinor = 0;
  for (const a of assetRows) {
    if (a.status === "DISPOSED") {
      disposedAssetsCount += 1;
      continue;
    }
    if (a.status === "ACTIVE") activeAssetsCount += 1;
    totalCostMinor += a.acquisitionCostMinor;
    totalNetBookValueMinor += Math.max(0, a.acquisitionCostMinor - a.accumulatedDeprMinor);
  }

  return {
    company: {
      id: company.id,
      name: company.name,
      nif: company.nif,
      status: company.status,
      currency: company.defaultCurrency,
    },
    periods,
    fiscalYears,
    processed: {
      monthlyCloses,
      annualCloses,
      payrollRuns: enrichedPayrolls,
      industrialTaxFilings: enrichedIndustrialTax,
      savedNotes,
      withholdings,
      fixedAssets: {
        count: assetRows.length,
        activeCount: activeAssetsCount,
        disposedCount: disposedAssetsCount,
        totalCostMinor,
        totalNetBookValueMinor,
      },
    },
    accounts: accountRows
      .filter((a) => a.postingPolicy !== "AGGREGATION")
      .map((a) => ({ id: a.id, code: a.code, name: a.name })),
    journals: journalRows,
  };
}
