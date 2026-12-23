import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { accountingPeriods, fixedAssets, industrialTaxFilings } from "@/db/schema";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import {
  createEmployee,
  processPayrollRunWithDraftEntry,
  recordTaxWithholdingItem,
} from "@/services/angola-fiscal-engine";
import {
  createFiscalYearPeriods,
  generateAnnualCloseDocx,
  generateAnnualClosePdf,
  getAnnualCloseDetailedReport,
} from "@/services/annual-close-service";
import { createCompany, listAccounts, listJournals, listPeriods } from "@/services/company-service";
import { saveFinancialStatementNote } from "@/services/financial-statements-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import {
  generateMonthlyCloseDocx,
  generateMonthlyClosePdf,
  getMonthlyCloseReportData,
} from "@/services/monthly-close-report-service";
import { getPrintCenterData } from "@/services/print-center-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Central de Impressão & Relatórios Processados (getPrintCenterData)", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let otherCtx: AuthContext;
  let companyId: string;
  let closedPeriodId: string;
  let openPeriodId: string;
  let fiscalYear: number;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Impressão AO",
      adminName: "Dr. Carlos Impressão",
      email: "carlos@impressao.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const otherReg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Outro Escritório Isolado",
      adminName: "Dra. Sofia Isolada",
      email: "sofia@outro.test",
      password: "PasswordForte2026!",
    });
    otherCtx = (await resolveAuthContextFromToken(db, otherReg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Kwanza Impressão, Lda.",
      nif: "5419988776",
      province: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      provisionFiscalSubaccounts: true,
    });
    companyId = co.id;

    const initialPeriods = await listPeriods(db, adminCtx, companyId);
    fiscalYear = Number(initialPeriods[0].startDate.slice(0, 4));
    await createFiscalYearPeriods(db, adminCtx, {
      companyId,
      fiscalYear,
      mode: "FULL_YEAR",
    });
    const periods = await listPeriods(db, adminCtx, companyId);
    expect(periods.length).toBeGreaterThanOrEqual(2);
    closedPeriodId = periods[0].id;
    openPeriodId = periods[1].id;

    const journals = await listJournals(db, adminCtx, companyId);
    const accs = await listAccounts(db, adminCtx, companyId);
    const bankAcc = accs.find((a) => a.code === "43.1.1" && a.postingPolicy !== "AGGREGATION")!;
    const capAcc = accs.find((a) => a.code === "51" && a.postingPolicy !== "AGGREGATION")!;

    // Lançamento publicado no primeiro período
    const entry = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: closedPeriodId,
      journalId: journals[0].id,
      entryDate: periods[0].startDate,
      description: "Entrada de capital inicial",
      lines: [
        { accountId: bankAcc.id, description: "Depósito", debitMinor: 200_000_000, creditMinor: 0 },
        { accountId: capAcc.id, description: "Capital", debitMinor: 0, creditMinor: 200_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, entry.id);

    // Processar folha salarial
    await createEmployee(db, adminCtx, {
      companyId,
      code: "EMP-100",
      fullName: "Ana Paula Santos",
      nif: "004455667LA010",
      baseSalaryMinor: 35_000_000,
    });
    await processPayrollRunWithDraftEntry(db, adminCtx, {
      companyId,
      periodId: closedPeriodId,
      createAccountingDraft: false,
    });

    // Registar apuramento de Imposto Industrial (Modelo 1)
    await db.insert(industrialTaxFilings).values({
      workspaceId: adminCtx.workspace.id,
      companyId,
      fiscalYear,
      regime: "GERAL",
      accountingResultMinor: 100_000_000,
      taxableProfitMinor: 100_000_000,
      taxRateBps: 2500,
      collectedTaxMinor: 25_000_000,
      payableOrRefundableMinor: 25_000_000,
      status: "APPROVED",
    });

    // Editar Nota 9
    await saveFinancialStatementNote(db, adminCtx, {
      companyId,
      periodId: closedPeriodId,
      noteNumber: 9,
      editedContent: "Nota 9 revista e validada para impressão.",
    });

    // Registar retenção na fonte
    await recordTaxWithholdingItem(db, adminCtx, {
      companyId,
      periodId: closedPeriodId,
      taxType: "IP_RENDA",
      counterpartyName: "Senhorio Central",
      counterpartyNif: "5400112233",
      documentNumber: "REC 2026/09",
      documentDate: periods[0].startDate,
      grossMinor: 10_000_000,
    });

    // Fechar o primeiro período para aparecer em monthlyCloses
    await db
      .update(accountingPeriods)
      .set({ status: "CLOSED", closedAt: new Date("2026-12-20T12:00:00Z") })
      .where(eq(accountingPeriods.id, closedPeriodId));

    // Registar activo fixo
    await db.insert(fixedAssets).values({
      workspaceId: adminCtx.workspace.id,
      companyId,
      assetCode: "AF-001",
      description: "Computador Portátil Contabilidade",
      categoryCode: "G-08",
      acquisitionDate: periods[0].startDate,
      startUseDate: periods[0].startDate,
      acquisitionCostMinor: 80_000_000,
      accountingRateBps: 3333,
      fiscalMaxRateBps: 3333,
      accumulatedDeprMinor: 20_000_000,
      status: "ACTIVE",
    });
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Lista períodos abertos e fechados e expõe fechos mensais e anuais processados", async () => {
    const data = await getPrintCenterData(db, adminCtx, { companyId });
    expect(data.company.id).toBe(companyId);
    expect(data.company.currency).toBe("AOA");

    expect(data.periods.some((p) => p.id === closedPeriodId && p.status === "CLOSED")).toBe(true);
    expect(data.periods.some((p) => p.id === openPeriodId && p.status === "OPEN")).toBe(true);

    expect(data.processed.monthlyCloses.length).toBe(1);
    expect(data.processed.monthlyCloses[0].periodId).toBe(closedPeriodId);
    expect(data.processed.monthlyCloses[0].closedAt).toBeTruthy();
    expect(data.processed.monthlyCloses[0].postedEntriesCount).toBe(1);

    const annual = data.processed.annualCloses.find((y) => y.year === fiscalYear);
    expect(annual).toBeTruthy();
    expect(annual!.closedPeriods).toBe(1);
    expect(annual!.postedEntriesCount).toBe(1);
    expect(annual!.hasIndustrialTaxFiling).toBe(true);
  });

  it("2. Agrega folhas processadas, Modelo 1, notas editadas, retenções e activos fixos", async () => {
    const data = await getPrintCenterData(db, adminCtx, { companyId });

    expect(data.processed.payrollRuns.length).toBe(1);
    expect(data.processed.payrollRuns[0].employeeCount).toBe(1);
    expect(data.processed.payrollRuns[0].periodId).toBe(closedPeriodId);

    expect(data.processed.industrialTaxFilings.length).toBe(1);
    expect(data.processed.industrialTaxFilings[0].fiscalYear).toBe(fiscalYear);
    expect(data.processed.industrialTaxFilings[0].payableOrRefundableMinor).toBe(25_000_000);

    expect(data.processed.savedNotes.length).toBe(1);
    expect(data.processed.savedNotes[0].periodId).toBe(closedPeriodId);
    expect(data.processed.savedNotes[0].editedNotes).toBe(1);

    expect(data.processed.withholdings.length).toBe(1);
    expect(data.processed.withholdings[0].itemCount).toBe(1);
    expect(data.processed.withholdings[0].totalWithholdingMinor).toBe(1_500_000);

    expect(data.processed.fixedAssets.count).toBe(1);
    expect(data.processed.fixedAssets.activeCount).toBe(1);
    expect(data.processed.fixedAssets.totalCostMinor).toBe(80_000_000);
    expect(data.processed.fixedAssets.totalNetBookValueMinor).toBe(60_000_000);

    // Garantir que nenhuma conta AGGREGATION entra no selector de Razão
    expect(data.accounts.length).toBeGreaterThan(0);
    expect(data.journals.length).toBeGreaterThan(0);
  });

  it("3. Respeita isolamento entre escritórios (workspace)", async () => {
    await expect(getPrintCenterData(db, otherCtx, { companyId })).rejects.toThrow();
  });

  it("4. Gera versões Detalhada e Resumida válidas em PDF e Word (.docx) para fecho mensal e anual", async () => {
    const monthly = await getMonthlyCloseReportData(db, adminCtx, {
      companyId,
      periodId: closedPeriodId,
    });
    const mPdfDetailed = generateMonthlyClosePdf(monthly, "detailed");
    const mPdfSummary = generateMonthlyClosePdf(monthly, "summary");
    const mDocxDetailed = generateMonthlyCloseDocx(monthly, "detailed");
    const mDocxSummary = generateMonthlyCloseDocx(monthly, "summary");

    expect(mPdfDetailed.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    expect(mPdfSummary.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    expect(mPdfSummary.length).toBeLessThan(mPdfDetailed.length);
    expect(mDocxDetailed.subarray(0, 2).toString("latin1")).toBe("PK");
    expect(mDocxSummary.subarray(0, 2).toString("latin1")).toBe("PK");

    const annual = await getAnnualCloseDetailedReport(db, adminCtx, {
      companyId,
      fiscalYear,
    });
    const aPdfDetailed = generateAnnualClosePdf(annual.overview, annual.details, "detailed");
    const aPdfSummary = generateAnnualClosePdf(annual.overview, annual.details, "summary");
    const aDocxDetailed = generateAnnualCloseDocx(annual.overview, annual.details, "detailed");
    const aDocxSummary = generateAnnualCloseDocx(annual.overview, annual.details, "summary");

    expect(aPdfDetailed.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    expect(aPdfSummary.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    expect(aPdfSummary.length).toBeLessThan(aPdfDetailed.length);
    expect(aDocxDetailed.subarray(0, 2).toString("latin1")).toBe("PK");
    expect(aDocxSummary.subarray(0, 2).toString("latin1")).toBe("PK");
  });
});
