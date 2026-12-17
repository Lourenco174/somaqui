import ExcelJS from "exceljs";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { auditLogs } from "@/db/schema";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ConflictError } from "@/lib/errors";
import {
  createFiscalYearPeriods,
  executeAnnualClose,
  generateAnnualCloseExcel,
  generateAnnualClosePdf,
  getAnnualCloseOverview,
  openNextFiscalYearAndTransferResult,
  runAnnualResultClosing,
} from "@/services/annual-close-service";
import { createCompany, listAccounts, listJournals, listPeriods } from "@/services/company-service";
import { getBalanceSheetReport } from "@/services/financial-statements-service";
import { createJournalEntry, getJournalEntryDetail, postJournalEntry } from "@/services/ledger-service";
import { getTrialBalance } from "@/services/report-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Fecho Anual / Encerramento de Exercício (PGCA Angola)", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let companyId: string;
  let journalId: string;
  let accByCode: Map<string, string>;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Fecho Anual Test",
      adminName: "Dr. João Contabilista",
      email: "fecho-anual@somaqui.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Luanda Horizonte Comércio, Lda.",
      nif: "5407778899",
      province: "Luanda",
      municipality: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      accountantName: "Dr. João Contabilista",
      ocpcaNumber: "OCPCA-2026-101",
      provisionFiscalSubaccounts: true,
    });
    companyId = co.id;

    const js = await listJournals(db, adminCtx, companyId);
    journalId = js[0].id;

    const accs = await listAccounts(db, adminCtx, companyId);
    accByCode = new Map(accs.map((a) => [a.code, a.id]));
  });

  afterAll(async () => {
    await closeDb?.();
  });

  it("1. createFiscalYearPeriods cria os 12 meses de 2026 de forma idempotente", async () => {
    const first = await createFiscalYearPeriods(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      mode: "FULL_YEAR",
    });
    expect(first.createdPeriods.length + first.skippedCount).toBe(12);

    const periods2026 = (await listPeriods(db, adminCtx, companyId)).filter((p) =>
      p.startDate.startsWith("2026-")
    );
    expect(periods2026.length).toBe(12);

    const second = await createFiscalYearPeriods(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      mode: "FULL_YEAR",
    });
    expect(second.createdPeriods.length).toBe(0);
    expect(second.skippedCount).toBe(12);
  });

  it("2. getAnnualCloseOverview agrega vários meses e detecta bloqueadores (rascunhos e 6/7/87 abertos)", async () => {
    const periods = await listPeriods(db, adminCtx, companyId);
    const jan = periods.find((p) => p.startDate === "2026-01-01")!;
    const jun = periods.find((p) => p.startDate === "2026-06-01")!;

    // Receita em Janeiro: 2.000.000,00 Kz
    const e1 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: jan.id,
      journalId,
      entryDate: "2026-01-15",
      description: "Prestação de serviços Janeiro",
      lines: [
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 200_000_000, creditMinor: 0 },
        { accountId: accByCode.get("62.1.1")!, description: "Serviços", debitMinor: 0, creditMinor: 200_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, e1.id);

    // Despesa em Junho: 600.000,00 Kz
    const e2 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: jun.id,
      journalId,
      entryDate: "2026-06-20",
      description: "Fornecimentos externos Junho",
      lines: [
        { accountId: accByCode.get("75.2.19")!, description: "Serviços", debitMinor: 60_000_000, creditMinor: 0 },
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 0, creditMinor: 60_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, e2.id);

    // Rascunho pendente para testar bloqueio
    const draft = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: jun.id,
      journalId,
      entryDate: "2026-06-25",
      description: "Imposto estimado pendente de revisão",
      lines: [
        { accountId: (accByCode.get("87.1") ?? accByCode.get("87"))!, description: "Imposto s/ lucro", debitMinor: 35_000_000, creditMinor: 0 },
        { accountId: (accByCode.get("34.1.1") ?? accByCode.get("34.1"))!, description: "Estado II", debitMinor: 0, creditMinor: 35_000_000 },
      ],
    });

    const ovBlocked = await getAnnualCloseOverview(db, adminCtx, { companyId, fiscalYear: 2026 });
    expect(ovBlocked.annualState).toBe("BLOCKED");
    expect(ovBlocked.canCloseYear).toBe(false);
    expect(ovBlocked.summary.unpostedEntries).toBe(1);
    expect(ovBlocked.summary.revenueMinor).toBe(200_000_000);
    expect(ovBlocked.summary.expenseMinor).toBe(60_000_000);
    expect(ovBlocked.openResultAccounts.length).toBe(2); // 62.1.1 e 75.2.19

    // Publicar rascunho -> passa a incluir 87.1 (140M - 35M = 105M líquido)
    await postJournalEntry(db, adminCtx, draft.id);
    const ovPosted = await getAnnualCloseOverview(db, adminCtx, { companyId, fiscalYear: 2026 });
    expect(ovPosted.summary.unpostedEntries).toBe(0);
    expect(ovPosted.summary.taxMinor).toBe(35_000_000);
    expect(ovPosted.summary.netResultMinor).toBe(105_000_000);
    expect(ovPosted.openResultAccounts.length).toBe(3); // 62.1.1, 75.2.19 e 87.1
  });

  it("3. runAnnualResultClosing encerra Classes 6, 7 e 87 para a Conta 88 em 31/12 e evita duplicados", async () => {
    const res = await runAnnualResultClosing(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      autoPost: true,
    });
    expect(res.posted).toBe(true);
    expect(res.closedAccountsCount).toBe(3);
    expect(res.netProfitMinor).toBe(105_000_000);
    expect(res.entry.entryDate).toBe("2026-12-31");
    expect(res.entry.description).toContain("[APURAMENTO_RESULTADOS]");

    const ov = await getAnnualCloseOverview(db, adminCtx, { companyId, fiscalYear: 2026 });
    expect(ov.openResultAccounts.length).toBe(0);
    expect(ov.annualState).toBe("READY");
    expect(ov.canCloseYear).toBe(true);
    expect(ov.account88NetMinor).toBe(-105_000_000); // saldo credor em 88

    // Segunda tentativa deve falhar sem duplicar lançamento
    await expect(
      runAnnualResultClosing(db, adminCtx, { companyId, fiscalYear: 2026, autoPost: true })
    ).rejects.toThrow();
  });

  it("4. executeAnnualClose fecha os 12 períodos de 2026 e grava auditoria ANNUAL_CLOSE_COMPLETED", async () => {
    const closed = await executeAnnualClose(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      confirmCompanyId: companyId,
    });
    expect(closed.closedCount).toBe(12);

    const ov = await getAnnualCloseOverview(db, adminCtx, { companyId, fiscalYear: 2026 });
    expect(ov.annualState).toBe("CLOSED");
    expect(ov.summary.periodsClosed).toBe(12);
    expect(ov.summary.periodsOpen).toBe(0);

    const audits = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.companyId, companyId), eq(auditLogs.action, "ANNUAL_CLOSE_COMPLETED"))
      );
    expect(audits.length).toBe(1);

    // Nova execução falha porque todos os períodos já estão fechados
    await expect(
      executeAnnualClose(db, adminCtx, {
        companyId,
        fiscalYear: 2026,
        confirmCompanyId: companyId,
      })
    ).rejects.toThrow(ConflictError);
  });

  it("5. openNextFiscalYearAndTransferResult abre 2027 e transfere 88 -> 81 em 01/01/2027", async () => {
    const res = await openNextFiscalYearAndTransferResult(db, adminCtx, {
      companyId,
      fromFiscalYear: 2026,
      createAllMonths: true,
      transfer88To81: true,
      autoPost: true,
    });
    expect(res.nextFiscalYear).toBe(2027);
    expect(res.createdPeriods.length).toBe(12);
    expect(res.transferPosted).toBe(true);
    expect(res.transferEntry).toBeTruthy();

    const detail = await getJournalEntryDetail(db, adminCtx, res.transferEntry.id);
    expect(detail.entryDate).toBe("2027-01-01");
    expect(detail.description).toContain("[TRANSF_RESULTADO_81]");
    expect(detail.totalDebitMinor).toBe(105_000_000);
    expect(detail.totalCreditMinor).toBe(105_000_000);

    const ov2026 = await getAnnualCloseOverview(db, adminCtx, { companyId, fiscalYear: 2026 });
    expect(ov2026.account88NetMinor).toBe(0);
    expect(ov2026.nextYearPeriods.length).toBe(12);
  });

  it("6. Gera Dossiê Anual PDF e Excel + suporta fiscalYear no Balancete e Demonstrações", async () => {
    const ov = await getAnnualCloseOverview(db, adminCtx, { companyId, fiscalYear: 2026 });
    const pdf = generateAnnualClosePdf(ov);
    expect(pdf.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    expect(pdf.toString("latin1")).toContain("DISRUPTA");

    const xlsx = await generateAnnualCloseExcel(ov);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(xlsx) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Fecho Anual 2026");
    expect(ws).toBeDefined();
    expect(ws!.getRow(1).getCell(1).font?.color?.argb).toBe("FF1A73E8");

    const tbAnnual = await getTrialBalance(db, adminCtx, { companyId, fiscalYear: 2026 });
    expect(tbAnnual.totals.isReconciled).toBe(true);

    const bsAnnual = await getBalanceSheetReport(db, adminCtx, { companyId, fiscalYear: 2026 });
    expect(bsAnnual.periodLabel).toBe("Exercício 2026");
    expect(bsAnnual.summary.isBalanced).toBe(true);
  });
});
