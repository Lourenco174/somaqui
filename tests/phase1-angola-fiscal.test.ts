import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ValidationError } from "@/lib/errors";
import {
  addTaxLossCarryforward,
  applyProRataRule,
  calculateAndSaveIndustrialTax,
  calculateEmployeePayrollLine,
  calculateServiceInvoiceTaxSplit,
  createEmployee,
  generatePayrollPdfReport,
  generateVatSettlementDraft,
  getIndustrialTaxWithholdingCreditSuggestion,
  getVatPeriodSummary,
  processPayrollRunWithDraftEntry,
  reconcileAgtVatPrefill,
  recordTaxWithholdingItem,
  resolveEffectiveVatRateBps,
} from "@/services/angola-fiscal-engine";
import {
  createEInvoiceSeries,
  createFixedAsset,
  disposeFixedAsset,
  exportInventoryReport,
  getEInvoiceReadiness,
  prepareEInvoiceBatch,
  runMonthlyDepreciationDraft,
  upsertInventoryItem,
} from "@/services/assets-einvoice-service";
import { createCompany, listAccounts, listJournals, listPeriods } from "@/services/company-service";
import {
  exportFinancialStatementFile,
  generateResultClosingDraft,
  getAccountBalanceSnapshots,
  getBalanceSheetReport,
  getCashFlowReport,
  getIncomeStatementReport,
  getOrGenerateFinancialNotes,
  saveFinancialStatementNote,
} from "@/services/financial-statements-service";
import { convertToAoaWithFxDifference, upsertExchangeRate } from "@/services/fx-service";
import { createJournalEntry, getJournalEntryDetail, postJournalEntry } from "@/services/ledger-service";
import {
  getActiveTaxRuleSet,
  type InssRuleSet,
  type IrtRuleSet,
  type IvaRuleSet,
  type WithholdingsRuleSet,
} from "@/services/tax-rules-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Fase 1 — Conformidade Fiscal Angola (2026–2027) e Demonstrações Financeiras PGCA", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let companyId: string;
  let periodId: string;
  let journalId: string;
  let accByCode: Map<string, string>;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Fiscal Angola 2026",
      adminName: "Dra. Margarida Fiscalista",
      email: "margarida@fiscal-ao.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Kwanza Serviços Técnicos, Lda.",
      nif: "5408001234",
      province: "Luanda",
      municipality: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      caePrincipal: "69200",
      accountantName: "Margarida Contabilista",
      ocpcaNumber: "OCPCA-2026-009",
      provisionFiscalSubaccounts: true,
    });
    companyId = co.id;

    const periods = await listPeriods(db, adminCtx, companyId);
    periodId = periods[0].id;
    const js = await listJournals(db, adminCtx, companyId);
    journalId = js[0].id;

    const accs = await listAccounts(db, adminCtx, companyId);
    accByCode = new Map(accs.map((a) => [a.code, a.id]));
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Cálculos fiscais IRT OGE 2026 (Lei n.º 14/25) + INSS (3%/8%) a partir de tabelas versionadas", async () => {
    const irtSet = await getActiveTaxRuleSet<IrtRuleSet>(db, "IRT", "2026-06-30");
    const inssSet = await getActiveTaxRuleSet<InssRuleSet>(db, "INSS", "2026-06-30");

    // Critério A: Salário bruto 300.000 Kz (sem subsídios)
    const c300 = calculateEmployeePayrollLine(irtSet.rules, inssSet.rules, {
      baseSalaryMinor: 30_000_000, // 300.000,00 Kz
      foodAllowanceMinor: 0,
      transportAllowanceMinor: 0,
      familyAllowanceMinor: 0,
      otherTaxableMinor: 0,
    });
    expect(c300.inssEmployeeMinor).toBe(900_000); // 9.000 Kz
    expect(c300.irtTaxableMinor).toBe(29_100_000); // 291.000 Kz
    expect(c300.irtMinor).toBe(4_763_000); // 47.630 Kz
    expect(c300.netSalaryMinor).toBe(24_337_000); // 243.370 Kz
    expect(c300.inssEmployerMinor).toBe(2_400_000); // 24.000 Kz

    // Critério B: Salário bruto 150.000 Kz -> IRT = 0 Kz
    const c150 = calculateEmployeePayrollLine(irtSet.rules, inssSet.rules, {
      baseSalaryMinor: 15_000_000,
      foodAllowanceMinor: 0,
      transportAllowanceMinor: 0,
      familyAllowanceMinor: 0,
      otherTaxableMinor: 0,
    });
    expect(c150.irtMinor).toBe(0);

    // Critério C: Alimentação 40.000 Kz + Transporte 30.000 Kz -> apenas 10.000 Kz entram na matéria IRT; ambos entram no INSS
    const cSub = calculateEmployeePayrollLine(irtSet.rules, inssSet.rules, {
      baseSalaryMinor: 20_000_000, // 200.000 Kz
      foodAllowanceMinor: 4_000_000, // 40.000 Kz (excesso = 10.000 Kz)
      transportAllowanceMinor: 3_000_000, // 30.000 Kz (excesso = 0 Kz)
      familyAllowanceMinor: 0,
      otherTaxableMinor: 0,
    });
    expect(cSub.foodTaxableMinor).toBe(1_000_000); // 10.000 Kz
    expect(cSub.transportTaxableMinor).toBe(0);
    expect(cSub.inssBaseMinor).toBe(27_000_000); // 200k + 40k + 30k = 270.000 Kz (ambos entram na base INSS)
    expect(cSub.irtTaxableMinor).toBe(20_000_000 + 1_000_000 - cSub.inssEmployeeMinor);

    // Critério D: Processamento completo gera lançamento equilibrado DRAFT e PDF válido
    await createEmployee(db, adminCtx, {
      companyId,
      code: "EMP-01",
      fullName: "João Manuel Silva",
      nif: "001234567LA041",
      baseSalaryMinor: 30_000_000,
    });
    const payroll = await processPayrollRunWithDraftEntry(db, adminCtx, {
      companyId,
      periodId,
      createAccountingDraft: true,
    });
    expect(payroll.run.totalIrtMinor).toBe(4_763_000);
    expect(payroll.run.totalNetMinor).toBe(24_337_000);
    expect(payroll.journalEntryId).toBeTruthy();

    const pdf = await generatePayrollPdfReport(db, adminCtx, {
      runId: payroll.run.id,
      mode: "MAPA_IRT_INSS",
    });
    expect(pdf.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
  });

  it("2. Serviço 1.000.000 Kz (IVA 14% + II 6,5% + IVA Cativo 50%) e Regime Especial Cabinda 1% / Anexo III 14%", async () => {
    const ivaSet = await getActiveTaxRuleSet<IvaRuleSet>(db, "IVA", "2026-06-30");
    const whSet = await getActiveTaxRuleSet<WithholdingsRuleSet>(db, "WITHHOLDINGS", "2026-06-30");

    // Serviço 1.000.000 Kz com IVA 14%, retenção II 6,5% e IVA cativo 50%
    const split = calculateServiceInvoiceTaxSplit(whSet.rules, {
      baseMinor: 100_000_000, // 1.000.000 Kz
      vatRateBps: 1400,
      applyIIWithholding: true,
      vatCaptiveRateBps: 5000,
    });
    expect(split.clientReceivableMinor).toBe(100_500_000); // Cliente 1.005.000 Kz
    expect(split.iiWithheldMinor).toBe(6_500_000); // II retido 65.000 Kz
    expect(split.vatCaptiveMinor).toBe(7_000_000); // IVA cativo 70.000 Kz
    expect(split.baseMinor).toBe(100_000_000); // Proveito 1.000.000 Kz
    expect(split.vatOutputMinor).toBe(14_000_000); // IVA liquidado 140.000 Kz
    expect(split.isBalanced).toBe(true);

    // Província de Cabinda aplica 1% IVA (excepto Anexo III a 14%)
    const cabindaStd = resolveEffectiveVatRateBps(ivaSet.rules, {
      province: "Cabinda",
      companyRegimeIva: "GERAL",
      category: "STANDARD",
    });
    expect(cabindaStd.rateBps).toBe(100);
    expect(cabindaStd.regionCode).toBe("AO-CAB");

    const cabindaAnnex3 = resolveEffectiveVatRateBps(ivaSet.rules, {
      province: "Cabinda",
      companyRegimeIva: "GERAL",
      category: "ANEXO_III",
    });
    expect(cabindaAnnex3.rateBps).toBe(1400);

    // Pró-rata: 98% = 100% dedutível
    const pr = applyProRataRule(ivaSet.rules, 1_000_000, 98, 100);
    expect(pr.applied98PercentRule).toBe(true);
    expect(pr.deductibleMinor).toBe(1_000_000);

    // Auto-faturação alerta prazo 5 dias + IP Renda 15% + IAC 15%/10%
    const autoFat = await recordTaxWithholdingItem(db, adminCtx, {
      companyId,
      periodId,
      taxType: "AUTO_FATURACAO",
      regime: "GOODS",
      counterpartyName: "Produtor Local",
      counterpartyNif: "001122334LA012",
      documentNumber: "AF 2026/01",
      documentDate: "2026-06-10",
      grossMinor: 50_000_000,
    });
    expect(autoFat.item.withholdingRateBps).toBe(200);
    expect(autoFat.item.withholdingMinor).toBe(1_000_000);
    expect(autoFat.item.selfBillingDeadline).toBe("2026-06-15");

    const ipRent = await recordTaxWithholdingItem(db, adminCtx, {
      companyId,
      periodId,
      taxType: "IP_RENDA",
      counterpartyName: "Senhorio Edifício",
      counterpartyNif: "5409998887",
      documentNumber: "REC 2026/06",
      documentDate: "2026-06-12",
      grossMinor: 20_000_000,
    });
    expect(ipRent.item.withholdingRateBps).toBe(1500);
    expect(ipRent.item.withholdingMinor).toBe(3_000_000);
  });

  it("3. Demonstrações Financeiras PGCA (Balanço, DR, DFC, Notas, Apuramento) + PDF/XLSX/CSV + DP IVA", async () => {
    const periods = await listPeriods(db, adminCtx, companyId);
    const today = periods[0].startDate;

    // Lançamento 1: Subscrição e entrada de capital (43.1.1 / 51)
    const e1 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: today,
      description: "Integralização de capital social",
      lines: [
        { accountId: accByCode.get("43.1.1")!, description: "Depósito BAI", debitMinor: 500_000_000, creditMinor: 0 },
        { accountId: accByCode.get("51")!, description: "Capital social", debitMinor: 0, creditMinor: 500_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, e1.id);

    // Lançamento 2: Prestação de serviços 1.000.000 Kz + IVA 14% (31.1.2.1 / 62.1.1 / 34.5.3.1.1)
    const e2 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: today,
      description: "Factura de prestação de serviços FT 2026/001",
      lines: [
        { accountId: accByCode.get("31.1.2.1")!, description: "Cliente A", debitMinor: 114_000_000, creditMinor: 0 },
        { accountId: accByCode.get("62.1.1")!, description: "Serviços prestados", debitMinor: 0, creditMinor: 100_000_000 },
        { accountId: accByCode.get("34.5.3.1.1")!, description: "IVA Liquidado 14%", debitMinor: 0, creditMinor: 14_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, e2.id);

    // Lançamento 3: Compra com IVA dedutível (75.2.19 + 34.5.2.3 / 43.1.1)
    const e3 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: today,
      description: "Fornecimentos e serviços externos",
      lines: [
        { accountId: accByCode.get("75.2.19")!, description: "Serviços técnicos", debitMinor: 30_000_000, creditMinor: 0 },
        { accountId: accByCode.get("34.5.2.3")!, description: "IVA Dedutível 14%", debitMinor: 4_200_000, creditMinor: 0 },
        { accountId: accByCode.get("43.1.1")!, description: "Pagamento banco", debitMinor: 0, creditMinor: 34_200_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, e3.id);

    // Balanço Patrimonial equilibrado
    const bs = await getBalanceSheetReport(db, adminCtx, { companyId, periodId });
    expect(bs.summary.isBalanced).toBe(true);
    expect(bs.summary.totalActivoMinor).toBe(bs.summary.totalCpPassivoMinor);
    expect(bs.summary.totalActivoMinor).toBeGreaterThan(0);

    // Demonstração de Resultados por Natureza e por Funções
    const drNat = await getIncomeStatementReport(db, adminCtx, { companyId, periodId, mode: "NATURE" });
    const drFun = await getIncomeStatementReport(db, adminCtx, { companyId, periodId, mode: "FUNCTION" });
    expect(drNat.summary.volumeNegociosMinor).toBe(100_000_000);
    expect(drNat.summary.resultadoLiquidoMinor).toBe(70_000_000);
    expect(drFun.summary.resultadoLiquidoMinor).toBe(70_000_000);

    // Fluxos de Caixa Indirecto e Directo (reconciliados com diff = 0)
    const dfcInd = await getCashFlowReport(db, adminCtx, { companyId, periodId, method: "INDIRECT" });
    const dfcDir = await getCashFlowReport(db, adminCtx, { companyId, periodId, method: "DIRECT" });
    expect(dfcInd.summary.closingCashMinor).toBe(465_800_000);
    expect(dfcDir.summary.closingCashMinor).toBe(465_800_000);
    expect(dfcInd.summary.reconciliationDiffMinor).toBe(0);
    expect(dfcDir.summary.reconciliationDiffMinor).toBe(0);

    // Notas às Contas Oficiais PGCA (1–49) editáveis com versionamento
    const notes = await getOrGenerateFinancialNotes(db, adminCtx, { companyId, periodId });
    expect(notes.notes.length).toBe(49);
    const savedNote = await saveFinancialStatementNote(db, adminCtx, {
      companyId,
      periodId,
      noteNumber: 1,
      editedContent: "Nota 1 revista pelo contabilista certificado.",
    });
    expect(savedNote.version).toBe(1);

    // Exportação PDF, Excel (.xlsx) e CSV
    const pdfExp = await exportFinancialStatementFile({
      title: bs.title,
      company: bs.company,
      periodLabel: bs.periodLabel,
      unit: "AOA",
      lines: bs.lines,
      format: "pdf",
    });
    expect(pdfExp.buffer.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    const xlsxExp = await exportFinancialStatementFile({
      title: drNat.title,
      company: drNat.company,
      periodLabel: drNat.periodLabel,
      unit: "THOUSANDS",
      lines: drNat.lines,
      format: "xlsx",
    });
    expect(xlsxExp.buffer.length).toBeGreaterThan(2000);

    // DP IVA + rascunho de apuramento + reconciliação AGT
    const vatSum = await getVatPeriodSummary(db, adminCtx, { companyId, periodId });
    expect(vatSum.modelo7.ivaLiquidado3453Minor).toBe(14_000_000);
    expect(vatSum.modelo7.ivaDedutivel3452Minor).toBe(4_200_000);
    expect(vatSum.modelo7.ivaAPagar34561Minor).toBe(9_800_000);
    const vatDraft = await generateVatSettlementDraft(db, adminCtx, { companyId, periodId });
    expect(vatDraft.entry.status).toBe("DRAFT");

    const agtRec = await reconcileAgtVatPrefill(db, adminCtx, {
      companyId,
      periodId,
      sourceFilename: "agt-prefill.csv",
      agtLines: [
        {
          nif: "5409990001",
          supplierOrCustomerName: "Fornecedor Fantasma",
          docNumber: "FT 2026/999",
          docDate: today,
          baseMinor: 10_000_000,
          vatMinor: 1_400_000,
          totalMinor: 11_400_000,
        },
      ],
    });
    expect(agtRec.results[0].status).toBe("FALTA_NA_CONTABILIDADE");

    // Fecho automático das Classes 6/7 -> 88
    const closing = await generateResultClosingDraft(db, adminCtx, { companyId, periodId });
    expect(closing.netProfitMinor).toBe(70_000_000);
    expect(closing.entry.status).toBe("DRAFT");
  });

  it("4. Activos Fixos (DP 207/15), Imposto Industrial Modelo 1, Câmbio BNA, E-Fatura (≤30) e Inventários", async () => {
    const periods = await listPeriods(db, adminCtx, companyId);
    const startDate = periods[0].startDate;

    // Activo fixo com taxa contabilística > limite fiscal DP 207/15 gera aviso e excesso não dedutível
    const assetRes = await createFixedAsset(db, adminCtx, {
      companyId,
      assetCode: "IMOB-001",
      description: "Servidor Dell PowerEdge",
      categoryCode: "G-06", // Equipamento informático: máx. 33.33%
      acquisitionDate: startDate,
      startUseDate: startDate,
      acquisitionCostMinor: 120_000_000, // 1.200.000 Kz
      accountingRateBps: 5000, // 50% > 33,33%
    });
    expect(assetRes.fiscalWarning).toContain("excede o limite fiscal máximo");

    const depr = await runMonthlyDepreciationDraft(db, adminCtx, { companyId, periodId });
    expect(depr.processedAssets).toBe(1);
    expect(depr.totalExcessNonDeductibleMinor).toBeGreaterThan(0);

    const disposed = await disposeFixedAsset(db, adminCtx, {
      assetId: assetRes.asset.id,
      disposalDate: periods[0].endDate,
      disposalProceedsMinor: 130_000_000,
    });
    expect(disposed.resultKind).toBe("MAIS_VALIA");
    expect(disposed.gainLossMinor).toBeGreaterThan(0);

    // Imposto Industrial Modelo 1 com prejuízo reportável (5 anos) + tributações autónomas
    await addTaxLossCarryforward(db, adminCtx, {
      companyId,
      originYear: new Date().getFullYear() - 1,
      originalLossMinor: 10_000_000,
    });
    const ii = await calculateAndSaveIndustrialTax(db, adminCtx, {
      companyId,
      fiscalYear: new Date().getFullYear(),
      adjustments: {
        finesAndPenaltiesMinor: 2_000_000,
        undocumentedExpensesMinor: 5_000_000, // 4% = 200.000 Kz
      },
      createDraftEntryInPeriodId: periodId,
    });
    expect(ii.filing.priorLossesAppliedMinor).toBe(10_000_000);
    expect(ii.filing.autonomousTaxMinor).toBe(200_000);
    expect(ii.filing.journalEntryId).toBeTruthy();

    // Multi-moeda BNA + diferenças de câmbio (66/76)
    await upsertExchangeRate(db, adminCtx, {
      rateDate: "2026-06-01",
      currencyCode: "USD",
      rateToAoa: 900,
    });
    await upsertExchangeRate(db, adminCtx, {
      rateDate: "2026-06-30",
      currencyCode: "USD",
      rateToAoa: 920,
    });
    const fx = await convertToAoaWithFxDifference(db, adminCtx.workspace.id, {
      currencyCode: "USD",
      foreignAmountMinor: 100_000, // 1.000 USD
      bookingDate: "2026-06-01",
      settlementOrCloseDate: "2026-06-30",
    });
    expect(fx.bookedAoaMinor).toBe(90_000_000);
    expect(fx.revaluedAoaMinor).toBe(92_000_000);
    expect(fx.fxDifferenceMinor).toBe(2_000_000);
    expect(fx.suggestedPgcAccount).toBe("66.2.1");

    // Faturação Eletrónica DE 683/25: rejeita >30 faturas por lote e não alega homologação com SW=0
    await createEInvoiceSeries(db, adminCtx, { companyId, seriesCode: "FT2026", docType: "FT" });
    const readiness = await getEInvoiceReadiness(db, adminCtx, companyId);
    expect(readiness.hasValidAgtCertification).toBe(false);

    const tooMany = Array.from({ length: 31 }, (_, i) => ({
      number: `FT2026/${i + 1}`,
      issueDate: startDate,
      customerNif: "5401112223",
      customerName: "Cliente",
      netMinor: 10_000_000,
      vatMinor: 1_400_000,
      grossMinor: 11_400_000,
    }));
    await expect(
      prepareEInvoiceBatch(db, adminCtx, { companyId, seriesCode: "FT2026", invoices: tooMany })
    ).rejects.toThrow(ValidationError);

    // Inventários Circular 05/2026: Declaração de inexistência PDF e export XML
    const noInvPdf = await exportInventoryReport(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      format: "no_inventory_pdf",
    });
    expect("buffer" in noInvPdf && noInvPdf.buffer && noInvPdf.buffer.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");

    await upsertInventoryItem(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      productCode: "ART-01",
      description: "Papel A4 Resma",
      category: "M",
      unitOfMeasure: "UN",
      quantity: 100,
      unitCostMinor: 450_000,
    });
    const invXml = await exportInventoryReport(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      format: "xml",
    });
    expect("buffer" in invXml && invXml.buffer && invXml.buffer.toString("utf-8")).toContain("<ProductCode>ART-01</ProductCode>");
  });

  it("5. Folha Salarial PGCA (Empregado 72.2/72.5.2/36.1.2/34.9.1/34.3 vs Órgão Social 72.1/72.5.1/36.1.1) e pré-preenchimento 6,5% (34.1.1/34.1.3) no Mod. 1", async () => {
    // Empresa criada SEM provisionFiscalSubaccounts para validar criação automática de 34.9.1 sob 34.9
    const co2 = await createCompany(db, adminCtx, {
      name: "Benguela Indústria PGCA, Lda.",
      nif: "5408005678",
      province: "Benguela",
      municipality: "Benguela",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      provisionFiscalSubaccounts: false,
    });
    const [p2] = await listPeriods(db, adminCtx, co2.id);
    const [j2] = await listJournals(db, adminCtx, co2.id);

    const accsBefore = await listAccounts(db, adminCtx, co2.id);
    expect(accsBefore.some((a) => a.code === "34.9.1")).toBe(false);

    // 1. Apenas colaborador normal (padrão roleType = "EMPLOYEE")
    await createEmployee(db, adminCtx, {
      companyId: co2.id,
      code: "EMP-100",
      fullName: "Carla Empregada",
      baseSalaryMinor: 30_000_000, // 300.000 Kz
    });

    const runEmpOnly = await processPayrollRunWithDraftEntry(db, adminCtx, {
      companyId: co2.id,
      periodId: p2.id,
      createAccountingDraft: true,
    });
    expect(runEmpOnly.journalEntryId).toBeTruthy();

    const detailEmpOnly = await getJournalEntryDetail(db, adminCtx, runEmpOnly.journalEntryId!);
    const byCodeEmp = new Map(detailEmpOnly.lines.map((l) => [l.accountCode, l]));

    expect(byCodeEmp.get("72.2")?.debitMinor).toBe(30_000_000);
    expect(byCodeEmp.get("72.5.2")?.debitMinor).toBe(2_400_000);
    expect(byCodeEmp.get("36.1.2")?.creditMinor).toBe(24_337_000);
    expect(byCodeEmp.get("34.9.1")?.creditMinor).toBe(3_300_000); // 3% (9k) + 8% (24k) = 33k
    expect(byCodeEmp.get("34.3")?.creditMinor).toBe(4_763_000);
    expect(byCodeEmp.has("72.1")).toBe(false);
    expect(byCodeEmp.has("72.5.1")).toBe(false);
    expect(byCodeEmp.has("36.1.1")).toBe(false);
    expect(byCodeEmp.has("34.9")).toBe(false);

    // Confirmar que 34.9.1 foi criada automaticamente sob parentCode "34.9"
    const accsAfter = await listAccounts(db, adminCtx, co2.id);
    const acc3491 = accsAfter.find((a) => a.code === "34.9.1");
    expect(acc3491?.parentCode).toBe("34.9");

    // 2. Adicionar membro de Órgão Social (roleType = "BOARD_MEMBER") -> folha mista separa 72.2 vs 72.1
    await createEmployee(db, adminCtx, {
      companyId: co2.id,
      code: "GER-001",
      fullName: "António Administrador",
      roleType: "BOARD_MEMBER",
      baseSalaryMinor: 50_000_000, // 500.000 Kz
    });

    const runMixed = await processPayrollRunWithDraftEntry(db, adminCtx, {
      companyId: co2.id,
      periodId: p2.id,
      createAccountingDraft: true,
    });
    const detailMixed = await getJournalEntryDetail(db, adminCtx, runMixed.journalEntryId!);
    const byCodeMixed = new Map(detailMixed.lines.map((l) => [l.accountCode, l]));

    expect(byCodeMixed.get("72.2")?.debitMinor).toBe(30_000_000);
    expect(byCodeMixed.get("72.1")?.debitMinor).toBe(50_000_000);
    expect(byCodeMixed.get("72.5.2")?.debitMinor).toBe(2_400_000);
    expect(byCodeMixed.get("72.5.1")?.debitMinor).toBe(4_000_000);
    expect(byCodeMixed.get("36.1.2")?.creditMinor).toBe(24_337_000);
    expect(byCodeMixed.get("36.1.1")?.creditMinor).toBeGreaterThan(0);
    expect(byCodeMixed.get("34.9.1")?.creditMinor).toBe(8_800_000); // 11% de 800k = 88k
    expect(byCodeMixed.get("34.3")?.creditMinor).toBeGreaterThan(4_763_000);

    // 3. Pré-preenchimento do Crédito Retenções 6,5% suportadas (34.1.1 + 34.1.3, excluindo 34.1.2 e 34.1.4)
    const co2Map = new Map(accsAfter.map((a) => [a.code, a.id]));
    const fy = Number(p2.startDate.slice(0, 4));

    const retEntry = await createJournalEntry(db, adminCtx, {
      companyId: co2.id,
      periodId: p2.id,
      journalId: j2.id,
      entryDate: p2.startDate,
      description: "Retenção 6,5% suportada em serviços + pagamento provisório",
      lines: [
        { accountId: co2Map.get("34.1.1")!, description: "Retenção 6,5% suportada (34.1.1)", debitMinor: 6_500_000, creditMinor: 0 },
        { accountId: co2Map.get("34.1.3")!, description: "Retenção 6,5% suportada (34.1.3)", debitMinor: 3_250_000, creditMinor: 0 },
        { accountId: co2Map.get("34.1.2")!, description: "Pagamento provisório 2% (não é 6,5%)", debitMinor: 2_000_000, creditMinor: 0 },
        { accountId: co2Map.get("34.1.4")!, description: "Retenção a entregar (passivo)", debitMinor: 0, creditMinor: 1_500_000 },
        { accountId: co2Map.get("43.1.1")!, description: "Contrapartida bancária", debitMinor: 0, creditMinor: 10_250_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, retEntry.id);

    const suggestion = await getIndustrialTaxWithholdingCreditSuggestion(db, adminCtx, {
      companyId: co2.id,
      fiscalYear: fy,
    });
    expect(suggestion.suggestedWithholdingsCreditMinor).toBe(9_750_000); // 65.000 + 32.500 = 97.500 Kz
    expect(suggestion.accounts.map((a) => a.code)).toEqual(["34.1.1", "34.1.3"]);
  });

  it("8. Regressão somaqui.online: apuramento de IVA zera exactamente 34.5.3.1 e 34.5.2.3 sem criar 34.5.3.1.1", async () => {
    const coVat = await createCompany(db, adminCtx, {
      name: "EMPRESA TESTE IVA EXACTA, Lda.",
      nif: "5001531328",
      province: "Luanda",
      municipality: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      provisionFiscalSubaccounts: false,
    });
    const periodsVat = await listPeriods(db, adminCtx, coVat.id);
    const pVat = periodsVat[0];
    const jVat = (await listJournals(db, adminCtx, coVat.id))[0];
    const accsBefore = await listAccounts(db, adminCtx, coVat.id);
    const mapBefore = new Map(accsBefore.map((a) => [a.code, a.id]));

    expect(mapBefore.has("34.5.3.1.1")).toBe(false);
    expect(mapBefore.has("34.5.3.1")).toBe(true);
    expect(mapBefore.has("34.5.2.3")).toBe(true);

    // Venda: 11.400.000 = 10.000.000 + IVA 1.400.000 (na conta 34.5.3.1)
    const sale = await createJournalEntry(db, adminCtx, {
      companyId: coVat.id,
      periodId: pVat.id,
      journalId: jVat.id,
      entryDate: pVat.startDate,
      description: "Venda 10M + IVA 1,4M em 34.5.3.1",
      lines: [
        { accountId: mapBefore.get("43.1.1")!, description: "Recebimento banco", debitMinor: 1_140_000_000, creditMinor: 0 },
        { accountId: mapBefore.get("62.1.1")!, description: "Serviços prestados", debitMinor: 0, creditMinor: 1_000_000_000 },
        { accountId: mapBefore.get("34.5.3.1")!, description: "IVA Liquidado 14%", debitMinor: 0, creditMinor: 140_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, sale.id);

    // Compra: 5.700.000 = 5.000.000 + IVA dedutível 700.000 (na conta 34.5.2.3)
    const purchase = await createJournalEntry(db, adminCtx, {
      companyId: coVat.id,
      periodId: pVat.id,
      journalId: jVat.id,
      entryDate: pVat.startDate,
      description: "Compra 5M + IVA 700k em 34.5.2.3",
      lines: [
        { accountId: mapBefore.get("75.2.19")!, description: "Serviços fornecedor", debitMinor: 500_000_000, creditMinor: 0 },
        { accountId: mapBefore.get("34.5.2.3")!, description: "IVA Dedutível 14%", debitMinor: 70_000_000, creditMinor: 0 },
        { accountId: mapBefore.get("43.1.1")!, description: "Pagamento banco", debitMinor: 0, creditMinor: 570_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, purchase.id);

    // Apuramento de IVA: gera rascunho e lança
    const draft = await generateVatSettlementDraft(db, adminCtx, {
      companyId: coVat.id,
      periodId: pVat.id,
    });
    await postJournalEntry(db, adminCtx, draft.entry.id);

    // 1. Não pode ter criado 34.5.3.1.1
    const accsAfter = await listAccounts(db, adminCtx, coVat.id);
    expect(accsAfter.some((a) => a.code === "34.5.3.1.1")).toBe(false);

    // 2. Linhas do apuramento usam exactamente 34.5.3.1 e 34.5.2.3 (nunca 34.5.2.1 nem 34.5.3.1.1)
    const detail = await getJournalEntryDetail(db, adminCtx, draft.entry.id);
    const byCode = new Map(detail.lines.map((l) => [l.accountCode, l]));
    expect(byCode.get("34.5.3.1")?.debitMinor).toBe(140_000_000);
    expect(byCode.get("34.5.2.3")?.creditMinor).toBe(70_000_000);
    expect(byCode.get("34.5.6.1")?.creditMinor).toBe(70_000_000);
    expect(byCode.has("34.5.2.1")).toBe(false);
    expect(byCode.has("34.5.3.1.1")).toBe(false);

    // 3. Saldos finais das contas transitórias de IVA devem ser exactamente 0
    const snaps = await getAccountBalanceSnapshots(
      db,
      adminCtx.workspace.id,
      coVat.id,
      pVat.startDate,
      pVat.endDate
    );
    const snapByCode = new Map(snaps.map((s) => [s.code, s.closingNetMinor]));
    expect(snapByCode.get("34.5.3.1") ?? 0).toBe(0);
    expect(snapByCode.get("34.5.2.3") ?? 0).toBe(0);
    expect(snapByCode.get("34.5.2.1") ?? 0).toBe(0);
    expect(snapByCode.get("34.5.5.1") ?? 0).toBe(0);
    expect(snapByCode.get("34.5.6.1")).toBe(-70_000_000); // 700 000 Kz a crédito

    // 4. Balanço: Activo 5.700.000 = Capital Próprio 5.000.000 + IVA a Pagar 700.000
    const bs = await getBalanceSheetReport(db, adminCtx, {
      companyId: coVat.id,
      periodId: pVat.id,
    });
    expect(bs.summary.isBalanced).toBe(true);
    expect(bs.summary.totalActivoMinor).toBe(570_000_000);
    expect(bs.summary.totalCpPassivoMinor).toBe(570_000_000);
    expect(bs.summary.totalCapitalProprioMinor).toBe(500_000_000);
    expect(bs.summary.totalPassivoMinor).toBe(70_000_000);
  });
});
