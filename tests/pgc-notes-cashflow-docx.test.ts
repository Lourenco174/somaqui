import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { generateAnnualCloseDocx, getAnnualCloseDetailedReport } from "@/services/annual-close-service";
import { createCompany, listAccounts, listJournals, listPeriods } from "@/services/company-service";
import {
  exportComparativeTrialBalanceFile,
  exportFinancialNotesFile,
  exportFinancialStatementFile,
  exportFullAnnualReportPackage,
  getBalanceSheetReport,
  getCashFlowReport,
  getComparativeTrialBalance,
  getIncomeStatementReport,
  getOrGenerateFinancialNotes,
  resetFinancialStatementNotes,
  saveFinancialStatementNote,
} from "@/services/financial-statements-service";
import {
  exportIfrsComplianceFile,
  getIfrsAngolaComplianceReport,
} from "@/services/ifrs-angola-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import { generateMonthlyCloseDocx, getMonthlyCloseReportData } from "@/services/monthly-close-report-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

async function inspectDocx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const contentTypes = await zip.file("[Content_Types].xml")?.async("string");
  const documentXml = await zip.file("word/document.xml")?.async("string");
  expect(contentTypes).toBeTruthy();
  expect(contentTypes).toContain("wordprocessingml.document.main+xml");
  expect(documentXml).toBeTruthy();
  expect(zip.file("word/styles.xml")).toBeTruthy();
  expect(zip.file("word/header1.xml")).toBeTruthy();
  expect(zip.file("word/footer1.xml")).toBeTruthy();
  return documentXml!;
}

describe("Notas às Contas PGCA (1–49 + IFRS 50–52), DFC Oficial e Exportações Editáveis (.docx)", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let companyId: string;
  let periodId: string;
  let periodStart: string;
  let fiscalYear: number;
  let journalId: string;
  let accByCode: Map<string, string>;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório PGCA Completo",
      adminName: "Dra. Carla Contabilista",
      email: "carla@pgca-notas.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Kwanza Distribuição, Lda.",
      nif: "5411223344",
      province: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      caePrincipal: "46900",
      accountantName: "Carla Mendes",
      ocpcaNumber: "OCPCA-2026-888",
      provisionFiscalSubaccounts: true,
    });
    companyId = co.id;

    const periods = await listPeriods(db, adminCtx, companyId);
    periodId = periods[0].id;
    periodStart = periods[0].startDate;
    fiscalYear = Number(periodStart.slice(0, 4));
    journalId = (await listJournals(db, adminCtx, companyId))[0].id;
    const companyAccounts = await listAccounts(db, adminCtx, companyId);
    accByCode = new Map(companyAccounts.map((a) => [a.code, a.id]));
    const postableAccounts = companyAccounts.filter(
      (a) => a.isActive && a.postingPolicy !== "AGGREGATION"
    );

    const mustAcc = (prefixes: string[]) => {
      for (const p of prefixes) {
        const exact = postableAccounts.find((a) => a.code === p);
        if (exact) return exact.id;
        const found = postableAccounts.find((a) => a.code.startsWith(`${p}.`));
        if (found) return found.id;
      }
      throw new Error(`Conta movimentável não encontrada para prefixos: ${prefixes.join(", ")}`);
    };

    const post = async (desc: string, lines: Array<{ code: string[]; d?: number; c?: number }>) => {
      const entry = await createJournalEntry(db, adminCtx, {
        companyId,
        periodId,
        journalId,
        entryDate: periodStart,
        description: desc,
        lines: lines.map((l) => ({
          accountId: mustAcc(l.code),
          description: desc,
          debitMinor: l.d ?? 0,
          creditMinor: l.c ?? 0,
        })),
      });
      await postJournalEntry(db, adminCtx, entry.id);
    };

    // 1. Capital social realizado (Financiamento +)
    await post("Subscrição e realização de capital", [
      { code: ["43.1.1", "43.1"], d: 500_000_000 },
      { code: ["51"], c: 500_000_000 },
    ]);

    // 2. Venda a pronto com IVA 14% (Operacional multi-linha +)
    await post("Venda a pronto com IVA 14%", [
      { code: ["43.1.1", "43.1"], d: 114_000_000 },
      { code: ["62.1.1", "62.1"], c: 100_000_000 },
      { code: ["34.5.3.1.1", "34.5.3"], c: 14_000_000 },
    ]);

    // 3. Compra/FSE a pronto com IVA dedutível 14% (Operacional multi-linha -)
    await post("Pagamento FSE com IVA dedutível", [
      { code: ["75.2.19", "75.2"], d: 20_000_000 },
      { code: ["34.5.2.3", "34.5.2"], d: 2_800_000 },
      { code: ["43.1.1", "43.1"], c: 22_800_000 },
    ]);

    // 4. Aquisição de imobilizado corpóreo a pronto (Investimento -)
    await post("Compra de equipamento administrativo", [
      { code: ["11.5.1", "11.5"], d: 80_000_000 },
      { code: ["43.1.1", "43.1"], c: 80_000_000 },
    ]);

    // 5. Amortização do exercício (não-caixa)
    await post("Amortização mensal equipamento", [
      { code: ["73.1.5", "73.1"], d: 5_000_000 },
      { code: ["18.1.5", "18.1"], c: 5_000_000 },
    ]);

    // 6. Empréstimo bancário MLP recebido (Financiamento +)
    await post("Recebimento empréstimo bancário MLP", [
      { code: ["43.1.1", "43.1"], d: 100_000_000 },
      { code: ["33.1.1", "33.1"], c: 100_000_000 },
    ]);

    // 7. Salários pagos a pessoal (Operacional -)
    await post("Pagamento salários líquidos", [
      { code: ["72.2.1", "72.2"], d: 15_000_000 },
      { code: ["43.1.1", "43.1"], c: 15_000_000 },
    ]);

    // 8. Lançamentos completos para testar a Nota 9 (muito além de Clientes!)
    await post("Facturação a crédito clientes correntes", [
      { code: ["31.1.2.1", "31.1"], d: 40_000_000 },
      { code: ["61.3.1", "61.3"], c: 40_000_000 },
    ]);
    await post("Transferência cliente para cobrança duvidosa", [
      { code: ["31.8.1", "31.8"], d: 10_000_000 },
      { code: ["31.1.2.1", "31.1"], c: 10_000_000 },
    ]);
    await post("Constituição de provisão para clientes duvidosos", [
      { code: ["78.1.1", "78.1"], d: 4_000_000 },
      { code: ["38.1.1", "38.1"], c: 4_000_000 },
    ]);
    await post("Adiantamento a fornecedores (32.9)", [
      { code: ["32.9.1", "32.9"], d: 6_000_000 },
      { code: ["43.1.1", "43.1"], c: 6_000_000 },
    ]);
    await post("Empréstimo/adiantamento a sócio (35.1)", [
      { code: ["35.1.1", "35.1"], d: 8_000_000 },
      { code: ["43.1.1", "43.1"], c: 8_000_000 },
    ]);
    await post("Adiantamento salarial a colaborador (36.3)", [
      { code: ["36.3.1", "36.3"], d: 2_000_000 },
      { code: ["45.1.1", "45.1"], c: 2_000_000 },
    ]);
    await post("Adiantamento venda imobilizado LP (37.2 -> ANC.5)", [
      { code: ["37.2.1", "37.2"], d: 12_000_000 },
      { code: ["43.1.1", "43.1"], c: 12_000_000 },
    ]);
    await post("Outros valores a receber correntes (37.9)", [
      { code: ["37.9.1", "37.9"], d: 3_000_000 },
      { code: ["43.1.1", "43.1"], c: 3_000_000 },
    ]);
    // Cliente credor (adiantamento) — NÃO pode compensar com Nota 9, deve ir para Nota 20!
    await post("Adiantamento recebido de cliente (31.9)", [
      { code: ["43.1.1", "43.1"], d: 5_000_000 },
      { code: ["31.9.1", "31.9"], c: 5_000_000 },
    ]);
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Balanço Patrimonial PGCA está perfeitamente equilibrado e alinhado às Notas Oficiais", async () => {
    const bs = await getBalanceSheetReport(db, adminCtx, { companyId, periodId });
    expect(bs.summary.isBalanced).toBe(true);
    expect(bs.summary.differenceMinor).toBe(0);
    expect(bs.lines.find((l) => l.code === "ANC.5")?.noteRef).toBe("Nota 9");
    expect(bs.lines.find((l) => l.code === "AC.2")?.noteRef).toBe("Nota 9");
    expect(bs.lines.find((l) => l.code === "PC.1")?.noteRef).toBe("Nota 20");
    expect(bs.lines.find((l) => l.code === "CP.1")?.noteRef).toBe("Nota 12");
    expect(bs.lines.find((l) => l.code === "CP.4")?.noteRef).toBe("Nota 35");
  });

  it("2. Nota 9 decompõe Não Corrente + Corrente (Clientes, 32.9, 34, 35, 36, 37, 38) e reconcilia com o Balanço", async () => {
    const [bs, notesRes] = await Promise.all([
      getBalanceSheetReport(db, adminCtx, { companyId, periodId }),
      getOrGenerateFinancialNotes(db, adminCtx, { companyId, periodId, framework: "PGCA" }),
    ]);

    expect(notesRes.notes.length).toBe(49);
    const nota9 = notesRes.notes.find((n) => n.noteNumber === 9)!;
    expect(nota9).toBeTruthy();
    expect(nota9.title).toBe("Outros activos não correntes e contas a receber");
    // Regra oficial de materialidade (Dec. 82/01 sec. 5.2): >= 10% do Total do Activo
    const t91 = nota9.tables[0];
    expect(t91.columns?.length).toBe(5);
    expect(t91.matrixRows?.length).toBeGreaterThan(8);
    const totalRow = t91.matrixRows![t91.matrixRows!.length - 1];
    expect(nota9.isMaterial).toBe(
      Math.abs(Number(totalRow.net)) >= Math.abs(bs.summary.totalActivoMinor) * 0.1
    );
    // Deve conter 3 quadros: 9.1 (Bruto/Provisões/Líquido), 9.2 (Movimentos da 38), 9.3 (Subcontas)
    expect(nota9.tables.length).toBe(3);

    const anc5 = bs.lines.find((l) => l.code === "ANC.5")!.currentMinor;
    const ac2 = bs.lines.find((l) => l.code === "AC.2")!.currentMinor;
    expect(totalRow.net).toBe(anc5 + ac2);

    // Quadro 9.2 de movimentos das provisões 38
    const t92 = nota9.tables[1];
    expect(t92.title).toContain("38");
    const t92Total = t92.matrixRows![t92.matrixRows!.length - 1];
    expect(t92Total.closing).toBe(4_000_000);

    // Narrativa menciona todas as naturezas + não compensação de 31.9
    expect(nota9.effectiveContent).toContain("Fornecedores devedores");
    expect(nota9.effectiveContent).toContain("Participantes/participadas");
    expect(nota9.effectiveContent).toContain("Pessoal");
    expect(nota9.effectiveContent).toContain("Nota 20");

    // Nota 20 deve incluir os 50.000,00 Kz de adiantamento de cliente (31.9) sem compensar
    const nota20 = notesRes.notes.find((n) => n.noteNumber === 20)!;
    expect(nota20.tables.length).toBeGreaterThanOrEqual(2);
    expect(nota20.tables[0].rows.some((r) => r.code === "31.9" && r.currentMinor === 5_000_000)).toBe(true);
  });

  it("3. Notas PGCA_IFRS geram 52 notas e permitem editar/repor até à Nota 52", async () => {
    const res = await getOrGenerateFinancialNotes(db, adminCtx, {
      companyId,
      periodId,
      framework: "PGCA_IFRS",
    });
    expect(res.notes.length).toBe(52);
    expect(res.notes.find((n) => n.noteNumber === 50)?.category).toBe("IFRS");
    expect(res.notes.find((n) => n.noteNumber === 52)?.ifrsRefs).toContain("IFRS 16");

    await saveFinancialStatementNote(db, adminCtx, {
      companyId,
      periodId,
      noteNumber: 52,
      editedContent: "Nota 52 editada para contratos de arrendamento.",
    });
    const afterEdit = await getOrGenerateFinancialNotes(db, adminCtx, {
      companyId,
      periodId,
      framework: "PGCA_IFRS",
    });
    expect(afterEdit.notes.find((n) => n.noteNumber === 52)?.isCustomized).toBe(true);

    await resetFinancialStatementNotes(db, adminCtx, { companyId, periodId, noteNumber: 52 });
    const afterReset = await getOrGenerateFinancialNotes(db, adminCtx, {
      companyId,
      periodId,
      framework: "PGCA_IFRS",
    });
    expect(afterReset.notes.find((n) => n.noteNumber === 52)?.isCustomized).toBe(false);
  });

  it("4. Fluxo de Caixa (Directo e Indirecto) reconcilia com diferença exacta = 0,00 Kz e Nota 47", async () => {
    const [dfcInd, dfcDir, notesRes] = await Promise.all([
      getCashFlowReport(db, adminCtx, { companyId, periodId, method: "INDIRECT" }),
      getCashFlowReport(db, adminCtx, { companyId, periodId, method: "DIRECT" }),
      getOrGenerateFinancialNotes(db, adminCtx, { companyId, periodId, framework: "PGCA" }),
    ]);

    expect(dfcInd.summary.reconciliationDiffMinor).toBe(0);
    expect(dfcInd.summary.isReconciled).toBe(true);
    expect(dfcDir.summary.reconciliationDiffMinor).toBe(0);
    expect(dfcDir.summary.isReconciled).toBe(true);
    expect(dfcInd.summary.closingCashMinor).toBe(dfcDir.summary.closingCashMinor);

    // Venda a pronto (114M com IVA) + Adiantamento recebido de cliente 31.9 (5M) = 119M
    const recCli = dfcDir.lines.find((l) => l.code === "DFCD.1")?.currentMinor;
    expect(recCli).toBe(119_000_000);
    // Compra/FSE a pronto (22.8M com IVA) + Adiantamento a fornecedores 32.9 (6M) = -28.8M
    const pagForn = dfcDir.lines.find((l) => l.code === "DFCD.2")?.currentMinor;
    expect(pagForn).toBe(-28_800_000);
    // Nota 47 reconcilia exactamente com o saldo de fecho da DFC
    const nota47 = notesRes.notes.find((n) => n.noteNumber === 47)!;
    const t47 = nota47.tables[0];
    expect(t47.matrixRows![t47.matrixRows!.length - 1].closing).toBe(dfcInd.summary.closingCashMinor);
  });

  it("5. Exportações Word (.docx) são ZIP OpenXML válidos e editáveis em todos os relatórios", async () => {
    const [bs, dfcDir, notesRes, compTb, ifrs, monthly, annual] = await Promise.all([
      getBalanceSheetReport(db, adminCtx, { companyId, periodId }),
      getCashFlowReport(db, adminCtx, { companyId, periodId, method: "DIRECT" }),
      getOrGenerateFinancialNotes(db, adminCtx, { companyId, periodId, framework: "PGCA_IFRS" }),
      getComparativeTrialBalance(db, adminCtx, { companyId, periodId }),
      getIfrsAngolaComplianceReport(db, adminCtx, { companyId, periodId }),
      getMonthlyCloseReportData(db, adminCtx, { companyId, periodId }),
      getAnnualCloseDetailedReport(db, adminCtx, { companyId, fiscalYear }),
    ]);

    const bsDocx = await exportFinancialStatementFile({
      title: bs.title,
      company: bs.company,
      periodLabel: bs.periodLabel,
      unit: "AOA",
      lines: bs.lines,
      format: "docx",
    });
    expect(await inspectDocx(bsDocx.buffer)).toContain("Balanço Patrimonial");

    const dfcDocx = await exportFinancialStatementFile({
      title: dfcDir.title,
      company: dfcDir.company,
      periodLabel: dfcDir.periodLabel,
      unit: "AOA",
      lines: dfcDir.lines,
      format: "docx",
    });
    expect(await inspectDocx(dfcDocx.buffer)).toContain("Fluxos de Caixa");

    const notesDocx = await exportFinancialNotesFile({
      company: notesRes.company,
      periodLabel: notesRes.periodLabel,
      framework: "PGCA_IFRS",
      notes: notesRes.notes,
      filterMode: "ACTIVE",
      format: "docx",
    });
    const notesXml = await inspectDocx(notesDocx.buffer);
    expect(notesXml).toContain("Nota 9");
    expect(notesXml).toContain("Outros activos não correntes e contas a receber");

    const tbDocx = await exportComparativeTrialBalanceFile({
      company: compTb.company,
      periodLabel: compTb.periodLabel,
      stage: compTb.stage,
      rows: compTb.rows,
      format: "docx",
    });
    expect(await inspectDocx(tbDocx.buffer)).toContain("Balancete Comparativo");

    const pkgDocx = await exportFullAnnualReportPackage(db, adminCtx, {
      companyId,
      periodId,
      framework: "PGCA",
      format: "docx",
    });
    const pkgXml = await inspectDocx(pkgDocx.buffer);
    expect(pkgXml).toContain("Relatório e Contas");
    expect(pkgXml).toContain("Método Directo");
    expect(pkgXml).toContain("Método Indirecto");
    expect(pkgXml).toContain("Nota 47");

    const ifrsDocx = await exportIfrsComplianceFile(ifrs, "docx");
    expect(await inspectDocx(ifrsDocx.buffer)).toContain("IAS/IFRS");

    const monthlyDocx = generateMonthlyCloseDocx(monthly);
    expect(await inspectDocx(monthlyDocx)).toContain("Demonstração de Fluxos de Caixa");

    const annualDocx = generateAnnualCloseDocx(annual.overview, annual.details);
    expect(await inspectDocx(annualDocx)).toContain("Demonstração de Fluxos de Caixa Anual");
  });
});
