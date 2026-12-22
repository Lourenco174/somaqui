import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import {
  createCompany,
  createPeriod,
  listAccounts,
  listJournals,
} from "@/services/company-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import {
  getAccountLedger,
  getTrialBalance,
  parseTrialBalanceMode,
} from "@/services/report-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Balancete do Razão (PGCA — Contas Principais de 2 Dígitos)", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;

  let companyId: string;
  let periodOctId: string;
  let periodNovId: string;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Balancete Razão",
      adminName: "Contabilista Razão",
      email: "razao@somaqui.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Kwanza Industrial, S.A.",
      nif: "5403334455",
      defaultCurrency: "AOA",
      seedStarterChart: true,
    });
    companyId = co.id;

    const pOct = await createPeriod(db, adminCtx, {
      companyId,
      name: "Outubro 2026",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
    });
    periodOctId = pOct.id;

    const pNov = await createPeriod(db, adminCtx, {
      companyId,
      name: "Novembro 2026",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });
    periodNovId = pNov.id;

    const accs = await listAccounts(db, adminCtx, companyId);
    const journals = await listJournals(db, adminCtx, companyId);
    const journalId = journals[0].id;
    const byCode = (code: string) => {
      const found = accs.find((a) => a.code === code);
      if (!found) throw new Error(`Conta PGCA não encontrada: ${code}`);
      return found.id;
    };

    // Outubro: Abertura de capital repartida por duas subcontas bancárias (43.1.1 e 43.1.2)
    const entryOpen = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: periodOctId,
      journalId,
      entryDate: "2026-10-05",
      description: "Integralização de capital em duas contas bancárias",
      lines: [
        { accountId: byCode("43.1.1"), description: "Banco BAI AOA", debitMinor: 1_500_000_00, creditMinor: 0 },
        { accountId: byCode("43.1.2"), description: "Banco BFA AOA", debitMinor: 500_000_00, creditMinor: 0 },
        { accountId: byCode("51"), description: "Capital social", debitMinor: 0, creditMinor: 2_000_000_00 },
      ],
    });
    await postJournalEntry(db, adminCtx, entryOpen.id);

    // Novembro: Movimentos em múltiplas subcontas da conta 34 (Estado: 34.5.1.1 IVA Dedutível vs 34.5.3.1 IVA Liquidado)
    // e movimentos em 43.1.1 / 43.1.2
    const entryPurchase = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: periodNovId,
      journalId,
      entryDate: "2026-11-10",
      description: "Aquisição de serviços com IVA dedutível",
      lines: [
        { accountId: byCode("75.2.19"), description: "Outros fornecimentos", debitMinor: 714_285_71, creditMinor: 0 },
        { accountId: byCode("34.5.1.1"), description: "IVA dedutível - existências/serviços", debitMinor: 100_000_00, creditMinor: 0 },
        { accountId: byCode("43.1.1"), description: "Pagamento via BAI", debitMinor: 0, creditMinor: 814_285_71 },
      ],
    });
    await postJournalEntry(db, adminCtx, entryPurchase.id);

    const entrySale = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: periodNovId,
      journalId,
      entryDate: "2026-11-20",
      description: "Prestação de serviços com IVA liquidado",
      lines: [
        { accountId: byCode("43.1.2"), description: "Recebimento via BFA", debitMinor: 1_140_000_00, creditMinor: 0 },
        { accountId: byCode("62.1.1"), description: "Serviços principais", debitMinor: 0, creditMinor: 1_000_000_00 },
        { accountId: byCode("34.5.3.1"), description: "IVA liquidado - operações gerais", debitMinor: 0, creditMinor: 140_000_00 },
      ],
    });
    await postJournalEntry(db, adminCtx, entrySale.id);
  });

  afterAll(async () => {
    await closeDb?.();
  });

  it("1. parseTrialBalanceMode reconhece todos os aliases de Razão e faz fallback para analytical", () => {
    expect(parseTrialBalanceMode("razao")).toBe("razao");
    expect(parseTrialBalanceMode("razão")).toBe("razao");
    expect(parseTrialBalanceMode("RAZÃO")).toBe("razao");
    expect(parseTrialBalanceMode("sintetico")).toBe("razao");
    expect(parseTrialBalanceMode("sintético")).toBe("razao");
    expect(parseTrialBalanceMode("synthetic")).toBe("razao");
    expect(parseTrialBalanceMode("ledger")).toBe("razao");
    expect(parseTrialBalanceMode("general")).toBe("razao");
    expect(parseTrialBalanceMode("geral")).toBe("razao");

    expect(parseTrialBalanceMode("analytical")).toBe("analytical");
    expect(parseTrialBalanceMode("analitico")).toBe("analytical");
    expect(parseTrialBalanceMode("")).toBe("analytical");
    expect(parseTrialBalanceMode(null)).toBe("analytical");
    expect(parseTrialBalanceMode(undefined)).toBe("analytical");
    expect(parseTrialBalanceMode("desconhecido")).toBe("analytical");
  });

  it("2. Agrega subcontas nas contas principais de 2 dígitos PGCA mantendo equilíbrio e resumo por Classe", async () => {
    const [tbAnalytical, tbRazao] = await Promise.all([
      getTrialBalance(db, adminCtx, { companyId, periodId: periodNovId, mode: "analytical" }),
      getTrialBalance(db, adminCtx, { companyId, periodId: periodNovId, mode: "razao" }),
    ]);

    expect(tbAnalytical.mode).toBe("analytical");
    expect(tbRazao.mode).toBe("razao");

    // Equilíbrio aritmético perfeito em ambos
    expect(tbAnalytical.totals.isReconciled).toBe(true);
    expect(tbRazao.totals.isReconciled).toBe(true);

    // Movimentos do período são idênticos entre Analítico e Razão
    expect(tbRazao.totals.periodDebitMinor).toBe(tbAnalytical.totals.periodDebitMinor);
    expect(tbRazao.totals.periodCreditMinor).toBe(tbAnalytical.totals.periodCreditMinor);

    // Conta 34 agrega 34.5.1.1 (Débito 100 000 Kz) e 34.5.3.1 (Crédito 140 000 Kz) num saldo credor líquido de 40 000 Kz
    const row34 = tbRazao.rows.find((r) => r.code === "34");
    expect(row34).toBeDefined();
    expect(row34!.periodDebitMinor).toBe(100_000_00);
    expect(row34!.periodCreditMinor).toBe(140_000_00);
    expect(row34!.closingDebitMinor).toBe(0);
    expect(row34!.closingCreditMinor).toBe(40_000_00);
    expect(row34!.subaccountsCount).toBe(2);
    expect(row34!.subaccounts?.map((s) => s.code)).toEqual(["34.5.1.1", "34.5.3.1"]);

    // Conta 43 agrega 43.1.1 e 43.1.2 preservando saldo de abertura de 2 000 000 Kz e movimentos de Novembro
    const row43 = tbRazao.rows.find((r) => r.code === "43");
    expect(row43).toBeDefined();
    expect(row43!.openingDebitMinor).toBe(2_000_000_00);
    expect(row43!.openingCreditMinor).toBe(0);
    expect(row43!.periodDebitMinor).toBe(1_140_000_00);
    expect(row43!.periodCreditMinor).toBe(814_285_71);
    expect(row43!.closingDebitMinor).toBe(2_325_714_29);
    expect(row43!.closingCreditMinor).toBe(0);
    expect(row43!.subaccountsCount).toBe(2);
    expect(row43!.subaccounts?.map((s) => s.code)).toEqual(["43.1.1", "43.1.2"]);

    // Equação horizontal válida em todas as linhas do Razão
    for (const r of tbRazao.rows) {
      const openNet = r.openingDebitMinor - r.openingCreditMinor;
      const closeNet = r.closingDebitMinor - r.closingCreditMinor;
      expect(openNet + r.periodDebitMinor - r.periodCreditMinor).toBe(closeNet);
    }

    // Validação conta o número total de subcontas analíticas agregadas
    expect(tbRazao.validationSummary.usedAccountsCount).toBe(tbAnalytical.rows.length);

    // Soma do Resumo por Classe igual aos totais gerais do Balancete do Razão
    const sumClass = (key: keyof (typeof tbRazao.classSummary)[number]) =>
      tbRazao.classSummary.reduce((acc, c) => acc + Number(c[key]), 0);
    expect(sumClass("openingDebitMinor")).toBe(tbRazao.totals.openingDebitMinor);
    expect(sumClass("openingCreditMinor")).toBe(tbRazao.totals.openingCreditMinor);
    expect(sumClass("periodDebitMinor")).toBe(tbRazao.totals.periodDebitMinor);
    expect(sumClass("periodCreditMinor")).toBe(tbRazao.totals.periodCreditMinor);
    expect(sumClass("closingDebitMinor")).toBe(tbRazao.totals.closingDebitMinor);
    expect(sumClass("closingCreditMinor")).toBe(tbRazao.totals.closingCreditMinor);
  });

  it("3. getAccountLedger consolida movimentos de todas as subcontas quando consultado pela conta de 2 dígitos", async () => {
    const accs = await listAccounts(db, adminCtx, companyId);
    const acc34 = accs.find((a) => a.code === "34")!;
    const acc43 = accs.find((a) => a.code === "43")!;

    const tbRazao = await getTrialBalance(db, adminCtx, {
      companyId,
      periodId: periodNovId,
      mode: "razao",
    });

    const ledger34 = await getAccountLedger(db, adminCtx, {
      companyId,
      accountId: acc34.id,
      periodId: periodNovId,
    });
    expect(ledger34.isAggregated).toBe(true);
    expect(ledger34.includedAccountsCount).toBeGreaterThan(1);
    expect(ledger34.movements.length).toBe(2);
    expect(ledger34.movements.map((m) => m.accountCode).sort()).toEqual(["34.5.1.1", "34.5.3.1"]);
    const row34 = tbRazao.rows.find((r) => r.code === "34")!;
    expect(ledger34.totals.closingCreditMinor).toBe(row34.closingCreditMinor);
    expect(ledger34.totals.closingDebitMinor).toBe(row34.closingDebitMinor);

    const ledger43 = await getAccountLedger(db, adminCtx, {
      companyId,
      accountId: acc43.id,
      periodId: periodNovId,
    });
    expect(ledger43.isAggregated).toBe(true);
    expect(ledger43.opening.debitMinor).toBe(2_000_000_00);
    const row43 = tbRazao.rows.find((r) => r.code === "43")!;
    expect(ledger43.totals.closingDebitMinor).toBe(row43.closingDebitMinor);
  });

  it("4. Gera PDF 1.4 e Excel (.xlsx) válidos para o Balancete do Razão com Resumo por Classe", async () => {
    const report = await getTrialBalance(db, adminCtx, {
      companyId,
      periodId: periodNovId,
      mode: "razao",
    });

    const pdf = generatePdfBuffer({
      title: "Balancete do Razão (PGCA)",
      subtitle: "Decreto n.º 82/01 · Contas Principais de 2 Dígitos · Valores em Kwanzas (AOA)",
      companyName: "Kwanza Industrial, S.A.",
      companyNif: "5403334455",
      periodLabel: "Novembro 2026",
      footerNote: "SOMAQUI · Um produto DISRUPTA · Balancete do Razão",
      orientation: "landscape",
      sections: [
        {
          type: "kpis",
          kpis: [
            { label: "Contas do Razão", value: String(report.rows.length) },
            { label: "Subcontas Agregadas", value: String(report.validationSummary.usedAccountsCount) },
            { label: "Movimentos Débito", value: formatKz(report.totals.periodDebitMinor) },
            { label: "Equilíbrio", value: report.totals.isReconciled ? "Equilibrado" : "Divergente" },
          ],
        },
        {
          type: "table",
          columns: [
            { header: "Código", width: 56 },
            { header: "Conta do Razão", width: 196 },
            { header: "Ab. Débito", width: 85, align: "right" },
            { header: "Ab. Crédito", width: 85, align: "right" },
            { header: "Mov. Débito", width: 85, align: "right" },
            { header: "Mov. Crédito", width: 85, align: "right" },
            { header: "Saldo Dev.", width: 85, align: "right" },
            { header: "Saldo Cred.", width: 85, align: "right" },
          ],
          rows: report.rows.map((r) => [
            r.code,
            r.name,
            formatKz(r.openingDebitMinor, { showCurrency: false }),
            formatKz(r.openingCreditMinor, { showCurrency: false }),
            formatKz(r.periodDebitMinor, { showCurrency: false }),
            formatKz(r.periodCreditMinor, { showCurrency: false }),
            formatKz(r.closingDebitMinor, { showCurrency: false }),
            formatKz(r.closingCreditMinor, { showCurrency: false }),
          ]),
        },
        {
          type: "heading",
          text: "Resumo por Classe (PGCA — Classes 1 a 8)",
        },
        {
          type: "table",
          columns: [
            { header: "Classe", width: 56 },
            { header: "Designação da Classe", width: 196 },
            { header: "Ab. Débito", width: 85, align: "right" },
            { header: "Ab. Crédito", width: 85, align: "right" },
            { header: "Mov. Débito", width: 85, align: "right" },
            { header: "Mov. Crédito", width: 85, align: "right" },
            { header: "Saldo Dev.", width: 85, align: "right" },
            { header: "Saldo Cred.", width: 85, align: "right" },
          ],
          rows: report.classSummary.map((c) => [
            `Classe ${c.classCode}`,
            c.classLabel.replace(/^Classe\s+\d+\s+—\s+/, ""),
            formatKz(c.openingDebitMinor, { showCurrency: false }),
            formatKz(c.openingCreditMinor, { showCurrency: false }),
            formatKz(c.periodDebitMinor, { showCurrency: false }),
            formatKz(c.periodCreditMinor, { showCurrency: false }),
            formatKz(c.closingDebitMinor, { showCurrency: false }),
            formatKz(c.closingCreditMinor, { showCurrency: false }),
          ]),
        },
      ],
    });
    expect(pdf.subarray(0, 8).toString("ascii")).toBe("%PDF-1.4");
    expect(pdf.length).toBeGreaterThan(1000);

    const xlsx = await generateExcelBuffer({
      sheetName: "Balancete do Razão",
      title: "Balancete do Razão (PGCA — Contas Principais)",
      subtitle: "Contas principais de 2 dígitos · Valores em Kwanzas (AOA)",
      companyName: "Kwanza Industrial, S.A.",
      companyNif: "5403334455",
      periodLabel: "Novembro 2026",
      columns: [
        { header: "Classe", key: "classCode", width: 9, align: "center" },
        { header: "Código", key: "code", width: 12 },
        { header: "Conta do Razão", key: "name", width: 34 },
        { header: "Subcontas", key: "subaccounts", width: 11, align: "center" },
        { header: "Natureza", key: "type", width: 14, align: "center" },
        { header: "Abertura Déb. (AOA)", key: "opD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
        { header: "Abertura Créd. (AOA)", key: "opC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
        { header: "Mov. Débito (AOA)", key: "perD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
        { header: "Mov. Crédito (AOA)", key: "perC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
        { header: "Saldo Devedor (AOA)", key: "clD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
        { header: "Saldo Credor (AOA)", key: "clC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
      ],
      rows: report.rows.map((r) => ({
        classCode: r.classCode,
        code: r.code,
        name: r.name,
        subaccounts: r.subaccountsCount ?? 1,
        type: r.type,
        opD: minorToExcelNumber(r.openingDebitMinor),
        opC: minorToExcelNumber(r.openingCreditMinor),
        perD: minorToExcelNumber(r.periodDebitMinor),
        perC: minorToExcelNumber(r.periodCreditMinor),
        clD: minorToExcelNumber(r.closingDebitMinor),
        clC: minorToExcelNumber(r.closingCreditMinor),
      })),
      totalsRow: {
        classCode: "",
        code: "TOTAL",
        name: "Totais Gerais do Balancete do Razão (AOA)",
        subaccounts: report.validationSummary.usedAccountsCount,
        type: "",
        opD: minorToExcelNumber(report.totals.openingDebitMinor),
        opC: minorToExcelNumber(report.totals.openingCreditMinor),
        perD: minorToExcelNumber(report.totals.periodDebitMinor),
        perC: minorToExcelNumber(report.totals.periodCreditMinor),
        clD: minorToExcelNumber(report.totals.closingDebitMinor),
        clC: minorToExcelNumber(report.totals.closingCreditMinor),
      },
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(xlsx) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Balancete do Razão");
    expect(ws).toBeDefined();
    expect(ws!.getRow(1).getCell(1).value).toBe("Balancete do Razão (PGCA — Contas Principais)");
    expect(ws!.getRow(4).getCell(2).value).toBe("Código");
    expect(ws!.getRow(4).getCell(3).value).toBe("Conta do Razão");
  });
});
