import fs from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import {
  extractEntryTechnicalType,
  formatAccountTypePt,
  formatAuditActionLabel,
  formatAuditEntityLabel,
  formatEntryStatusPt,
  sanitizeAuditSummary,
  sanitizeEntryDescriptionForDisplay,
  sanitizeSaftNoticeForUi,
} from "@/lib/audit-labels";
import { generateDocxBuffer } from "@/lib/docx-generator";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { buildCsv } from "@/lib/format";
import { formatKz, minorToCsvDecimal } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { pickDefaultReportPeriod } from "@/lib/periods";
import { resolveLegacyReportRoute } from "@/lib/report-routes";
import {
  closePeriod,
  createCompany,
  createPeriod,
  listAccounts,
  listJournals,
  listPeriods,
} from "@/services/company-service";
import { createDocument } from "@/services/document-task-service";
import { getBalanceSheetReport } from "@/services/financial-statements-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import { getAccountLedger, getJournalReport, getTrialBalance } from "@/services/report-service";
import { buildAndValidateSaftAo } from "@/services/saft-ao-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Reorganização de Relatórios (/relatorios) — Critérios de Aceitação 3, 4, 5, 6 e 7", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let companyId: string;
  let companyName: string;
  let companyNif: string;
  let nov2026Id: string;
  let dec2026Id: string;
  let dec2027Id: string;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Relatórios UX",
      adminName: "Dra. Sofia Contabilista",
      email: "sofia@relatorios-ux.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "EMPRESA TESTE RELATORIOS, Lda.",
      nif: "5409200111",
      province: "Luanda",
      municipality: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      provisionFiscalSubaccounts: true,
    });
    companyId = co.id;
    companyName = co.name;
    companyNif = co.nif;

    const existingPeriods = await listPeriods(db, adminCtx, companyId);
    const nov2026 =
      existingPeriods.find((p) => p.startDate === "2026-11-01") ??
      (await createPeriod(db, adminCtx, {
        companyId,
        name: "Novembro 2026",
        startDate: "2026-11-01",
        endDate: "2026-11-30",
      }));
    const dec2026 =
      existingPeriods.find((p) => p.startDate === "2026-12-01") ??
      (await createPeriod(db, adminCtx, {
        companyId,
        name: "Dezembro 2026",
        startDate: "2026-12-01",
        endDate: "2026-12-31",
      }));
    const dec2027 =
      existingPeriods.find((p) => p.startDate === "2027-12-01") ??
      (await createPeriod(db, adminCtx, {
        companyId,
        name: "Dezembro 2027",
        startDate: "2027-12-01",
        endDate: "2027-12-31",
      }));
    nov2026Id = nov2026.id;
    dec2026Id = dec2026.id;
    dec2027Id = dec2027.id;

    const js = await listJournals(db, adminCtx, companyId);
    const journal = js[0];
    const accs = await listAccounts(db, adminCtx, companyId);
    const byCode = new Map(accs.map((a) => [a.code, a.id]));

    // Documento de origem ligado ao lançamento com IVA a pagar (34.5.6.1)
    const srcDoc = await createDocument(db, adminCtx, {
      companyId,
      periodId: nov2026.id,
      docType: "FT",
      docNumber: "FT 2026/101",
      docDate: "2026-11-15",
      description: "Prestação de serviços de consultoria",
      amountMinor: 114_000_000,
    });

    // Capital inicial em Nov 2026
    const cap = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: nov2026.id,
      journalId: journal.id,
      entryDate: "2026-11-02",
      description: "Entrada de capital social",
      lines: [
        { accountId: byCode.get("43.1.1")!, description: "Depósito", debitMinor: 500_000_000, creditMinor: 0 },
        { accountId: byCode.get("51")!, description: "Capital social", debitMinor: 0, creditMinor: 500_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, cap.id);

    // Lançamento de venda com IVA em 34.5.6.1 ligado ao documento de origem
    const sale = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: nov2026.id,
      journalId: journal.id,
      entryDate: "2026-11-15",
      description: "Factura consultoria FT 2026/101",
      sourceDocumentId: srcDoc.id,
      lines: [
        { accountId: byCode.get("31.1.2.1")!, description: "Cliente nacional", debitMinor: 114_000_000, creditMinor: 0 },
        { accountId: byCode.get("62.1.1")!, description: "Prestação de serviços", debitMinor: 0, creditMinor: 100_000_000 },
        { accountId: byCode.get("34.5.6.1")!, description: "IVA a pagar", debitMinor: 0, creditMinor: 14_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, sale.id);

    // Lançamento que abre e fecha 71.1 no mesmo mês (saldo zero no fecho) + despesa em Dez 2026
    const decEntry = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: dec2026.id,
      journalId: journal.id,
      entryDate: "2026-12-10",
      description: "Pagamento de serviços externos",
      lines: [
        { accountId: byCode.get("75.2.19")!, description: "Serviços externos", debitMinor: 20_000_000, creditMinor: 0 },
        { accountId: byCode.get("43.1.1")!, description: "Banco", debitMinor: 0, creditMinor: 20_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, decEntry.id);

    // Fechar Novembro 2026 para validar default inteligente
    await closePeriod(db, adminCtx, nov2026.id, {
      overrideBlockers: true,
      overrideReason: "Fecho de teste automatizado",
    });
  });

  afterAll(async () => {
    await closeDb();
  });

  it("Critério 3 — Exportações Word, PDF, Excel e CSV mantêm os mesmos valores e equilíbrio", async () => {
    const tb = await getTrialBalance(db, adminCtx, {
      companyId,
      periodId: nov2026Id,
      includeZeroAccounts: false,
    });
    expect(tb.totals.isReconciled).toBe(true);
    expect(tb.totals.periodDebitMinor).toBe(tb.totals.periodCreditMinor);
    expect(tb.totals.closingDebitMinor).toBe(tb.totals.closingCreditMinor);

    // Excel (.xlsx) válido e com Débito === Crédito
    const xlsx = await generateExcelBuffer({
      sheetName: "Balancete",
      title: "Balancete",
      companyName,
      companyNif,
      periodLabel: "Novembro 2026",
      columns: [
        { header: "Código", key: "code", width: 12 },
        { header: "Conta", key: "name", width: 32 },
        { header: "Débito", key: "d", width: 16, align: "right", numFmt: AOA_NUM_FMT },
        { header: "Crédito", key: "c", width: 16, align: "right", numFmt: AOA_NUM_FMT },
      ],
      rows: tb.rows.map((r) => ({
        code: r.code,
        name: r.name,
        d: minorToExcelNumber(r.periodDebitMinor),
        c: minorToExcelNumber(r.periodCreditMinor),
      })),
      totalsRow: {
        code: "TOTAL",
        name: "Totais",
        d: minorToExcelNumber(tb.totals.periodDebitMinor),
        c: minorToExcelNumber(tb.totals.periodCreditMinor),
      },
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    const lastRow = ws.lastRow!;
    expect(lastRow.getCell(3).value).toBe(lastRow.getCell(4).value);

    // Word (.docx) válido
    const docx = generateDocxBuffer({
      title: "Balancete",
      companyName,
      companyNif,
      periodLabel: "Novembro 2026",
      sections: [
        {
          type: "table",
          columns: [
            { header: "Código", width: 80 },
            { header: "Débito", width: 100, align: "right" },
            { header: "Crédito", width: 100, align: "right" },
          ],
          rows: tb.rows.map((r) => [
            r.code,
            formatKz(r.periodDebitMinor),
            formatKz(r.periodCreditMinor),
          ]),
        },
      ],
    });
    expect(docx.subarray(0, 2).toString("ascii")).toBe("PK");

    // PDF válido
    const pdf = generatePdfBuffer({
      title: "Balancete",
      companyName,
      companyNif,
      periodLabel: "Novembro 2026",
      sections: [{ type: "paragraph", text: `Total: ${formatKz(tb.totals.periodDebitMinor)}` }],
    });
    expect(pdf.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");

    // CSV válido
    const csv = buildCsv(
      ["Código", "Débito", "Crédito"],
      [
        ...tb.rows.map((r) => [
          r.code,
          minorToCsvDecimal(r.periodDebitMinor),
          minorToCsvDecimal(r.periodCreditMinor),
        ]),
        [
          "TOTAL",
          minorToCsvDecimal(tb.totals.periodDebitMinor),
          minorToCsvDecimal(tb.totals.periodCreditMinor),
        ],
      ]
    );
    expect(csv).toContain(minorToCsvDecimal(tb.totals.periodDebitMinor));
  });

  it("Critério 4 — Ausência de códigos técnicos nos rótulos e nos ecrãs de Relatórios", () => {
    expect(formatAuditActionLabel("ENTRY_CREATED")).toBe("Lançamento criado");
    expect(formatAuditActionLabel("SAFT_AO_VALIDATED")).toBe("SAF-T validado");
    expect(formatAuditActionLabel("UNKNOWN_XYZ_CODE")).toBe("Alteração registada");
    expect(formatAuditEntityLabel("journal_entry")).toBe("Lançamento");
    expect(formatAuditEntityLabel("company")).toBe("Empresa");

    const sanitized = sanitizeAuditSummary(
      "ENTRY_CREATED na entidade journal_entry (urn:OECD:StandardAuditFile-Tax:AO_1.01_01) SAFT_AO_VALIDATED"
    );
    expect(sanitized).not.toContain("ENTRY_CREATED");
    expect(sanitized).not.toContain("SAFT_AO_VALIDATED");
    expect(sanitized).not.toContain("journal_entry");
    expect(sanitized).not.toContain("urn:OECD");

    const uiFiles = [
      "src/app/(app)/relatorios/page.tsx",
      "src/components/financial-statements-panel.tsx",
      "src/components/ifrs-angola-panel.tsx",
    ];
    for (const rel of uiFiles) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf-8");
      expect(src, `${rel} não pode expor ENTRY_CREATED`).not.toContain("ENTRY_CREATED");
      expect(src, `${rel} não pode expor SAFT_AO_VALIDATED`).not.toContain("SAFT_AO_VALIDATED");
      expect(src, `${rel} não pode expor journal_entry`).not.toContain("journal_entry");
      expect(src, `${rel} não pode expor urn:OECD`).not.toContain("urn:OECD");
      expect(src, `${rel} não pode ter texto antigo de carregamento PGCA`).not.toContain(
        "A calcular convergência PGCA"
      );
      expect(src, `${rel} não pode ter texto antigo de validação SAF-T`).not.toContain(
        "A validar estrutura SAF-T"
      );
    }
  });

  it("Critérios 5 e 6 — 'Apurar Resultados' movido para Fecho e 'Métricas' movido para Equipa + redireccionamentos", () => {
    const relatoriosSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/(app)/relatorios/page.tsx"),
      "utf-8"
    );
    const fsPanelSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/financial-statements-panel.tsx"),
      "utf-8"
    );
    const fechoSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/(app)/fecho/page.tsx"),
      "utf-8"
    );
    const equipaSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/(app)/equipa/page.tsx"),
      "utf-8"
    );
    const shellSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/app-shell.tsx"),
      "utf-8"
    );

    // Critério 5
    expect(relatoriosSrc).not.toContain("Apurar Resultados");
    expect(fsPanelSrc).not.toContain("Apurar Resultados");
    expect(fechoSrc).toContain("Apurar Resultados");

    // Critério 6
    expect(relatoriosSrc).not.toContain("Telemetria de produtividade");
    expect(relatoriosSrc).not.toContain("/api/telemetry");
    expect(equipaSrc).toContain('id="metricas"');
    expect(equipaSrc).toContain("/api/telemetry");

    // Nome igual no menu lateral e título da página
    expect(shellSrc).toContain('label: "Relatórios"');
    expect(shellSrc).not.toContain('label: "Mapas & SAF-T"');

    // Redireccionamentos das rotas antigas
    expect(resolveLegacyReportRoute({ tab: "trial-balance" })).toMatchObject({ tab: "balancete", redirected: true });
    expect(resolveLegacyReportRoute({ tab: "financial-statements" })).toMatchObject({ tab: "demonstracoes", redirected: true });
    expect(resolveLegacyReportRoute({ tab: "cash-flow" })).toMatchObject({ tab: "demonstracoes", kind: "cash_flow_direct", redirected: true });
    expect(resolveLegacyReportRoute({ tab: "ledger" })).toMatchObject({ tab: "diario-razao", subview: "conta", redirected: true });
    expect(resolveLegacyReportRoute({ tab: "journal" })).toMatchObject({ tab: "diario-razao", subview: "diario", redirected: true });
    expect(resolveLegacyReportRoute({ tab: "saft" })).toMatchObject({ tab: "entregas-agt", redirected: true });
    expect(resolveLegacyReportRoute({ tab: "ifrs" })).toMatchObject({ tab: "normas-ifrs", redirected: true });
    expect(resolveLegacyReportRoute({ tab: "audit" })).toMatchObject({ tab: "historico", redirected: true });
    expect(resolveLegacyReportRoute({ tab: "telemetry" })).toMatchObject({ externalRedirect: "/equipa#metricas", redirected: true });
  });

  it("Critério 7 + Casos de teste (2026): período padrão inteligente, saldos idênticos com/sem contas zeradas, pesquisa 34.5.6.1, SAF-T e Balanço", async () => {
    // Período por defeito nunca salta para Dezembro 2027 quando estamos em Dezembro 2026
    const allPeriods = [
      { id: nov2026Id, companyId, startDate: "2026-11-01", endDate: "2026-11-30", status: "CLOSED" },
      { id: dec2026Id, companyId, startDate: "2026-12-01", endDate: "2026-12-31", status: "OPEN" },
      { id: dec2027Id, companyId, startDate: "2027-12-01", endDate: "2027-12-31", status: "OPEN" },
    ];
    expect(pickDefaultReportPeriod(allPeriods, companyId, "2026-12-28")?.id).toBe(dec2026Id);
    expect(pickDefaultReportPeriod(allPeriods, companyId, "2027-01-15")?.id).toBe(nov2026Id);

    // Balancete Nov 2026: com e sem contas zeradas produzem exactamente os mesmos totais
    const tbFiltered = await getTrialBalance(db, adminCtx, {
      companyId,
      periodId: nov2026Id,
      includeZeroAccounts: false,
    });
    const tbAll = await getTrialBalance(db, adminCtx, {
      companyId,
      periodId: nov2026Id,
      includeZeroAccounts: true,
    });
    expect(tbAll.rows.length).toBeGreaterThan(tbFiltered.rows.length);
    expect(tbFiltered.rows.some((r) => r.code === "71.1")).toBe(false);
    expect(tbFiltered.totals).toEqual(tbAll.totals);

    // Tarefa 3: encontrar lançamentos da conta 34.5.6.1 (IVA a pagar) com documento de origem
    const accs = await listAccounts(db, adminCtx, companyId);
    const acc34561 = accs.find((a) => a.code === "34.5.6.1")!;
    const journal34561 = await getJournalReport(db, adminCtx, {
      companyId,
      periodId: nov2026Id,
      accountId: acc34561.id,
    });
    expect(journal34561.rows.length).toBe(1);
    expect(journal34561.rows[0].creditMinor).toBe(14_000_000);
    expect(journal34561.rows[0].sourceDocumentNumber).toBe("FT 2026/101");

    // Tarefa 4: validar SAF-T de 2026
    const saft = await buildAndValidateSaftAo(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      mode: "validate",
    });
    expect(saft.ok).toBe(true);
    expect(saft.summary.isBalanced).toBe(true);

    // Balanço de Dezembro 2026 equilibrado (Activo === Capital Próprio + Passivo)
    const bs = await getBalanceSheetReport(db, adminCtx, {
      companyId,
      periodId: dec2026Id,
    });
    expect(bs.summary.isBalanced).toBe(true);
    expect(bs.summary.totalActivoMinor).toBe(bs.summary.totalCpPassivoMinor);

    // Diário e Razão: filtro "Todo o ano" (fiscalYear) vs mês específico (periodId)
    const journalAll2026 = await getJournalReport(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
    });
    const journalDec2026 = await getJournalReport(db, adminCtx, {
      companyId,
      periodId: dec2026Id,
    });
    const journalAll2027 = await getJournalReport(db, adminCtx, {
      companyId,
      fiscalYear: 2027,
    });
    expect(journalAll2026.rows.length).toBeGreaterThan(journalDec2026.rows.length);
    expect(journalAll2027.rows.length).toBe(0);

    // Sanitizador de avisos SAF-T remove termos técnicos / ingleses
    const saftClean = sanitizeSaftNoticeForUi(
      'Endereço não preenchido (AddressDetail). <CompanyID> usa NIF. SoftwareValidationNumber="0". <ProductCompanyTaxID> em SOMAQUI_PRODUCER_NIF. XSD SAFTAO1.01_01.xsd (POSTED) ENTRY_CREATED'
    );
    expect(saftClean).not.toContain("AddressDetail");
    expect(saftClean).not.toContain("CompanyID");
    expect(saftClean).not.toContain("SoftwareValidationNumber");
    expect(saftClean).not.toContain("ProductCompanyTaxID");
    expect(saftClean).not.toContain("SOMAQUI_PRODUCER_NIF");
    expect(saftClean).not.toContain("SAFTAO1.01_01.xsd");
    expect(saftClean).not.toContain("POSTED");
    expect(saftClean).not.toContain("ENTRY_CREATED");

    // Painel IAS/IFRS sem abreviações nem códigos internos
    const ifrsPanelSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/ifrs-angola-panel.tsx"),
      "utf-8"
    );
    expect(ifrsPanelSrc).toContain("Normas internacionais (IAS/IFRS)");
    expect(ifrsPanelSrc).toContain("Acção necessária");
    expect(ifrsPanelSrc).not.toContain("Acção req.");
  });

  it("Critério 5 — Códigos entre colchetes e termos técnicos ocultos no Diário, Razão, Balancete, exportações e Histórico sem alterar lançamentos publicados", async () => {
    const js = await listJournals(db, adminCtx, companyId);
    const journal = js[0];
    const accs = await listAccounts(db, adminCtx, companyId);
    const byCode = new Map(accs.map((a) => [a.code, a.id]));

    // Inserir lançamentos publicados com códigos legados entre colchetes
    const legacy1 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: dec2026Id,
      journalId: journal.id,
      entryDate: "2026-12-20",
      description: "[AMORTIZACAO_ABATE] Amortização até abate — IMOB-LEG-01",
      lines: [
        { accountId: byCode.get("73.1.5")!, description: "[AMORTIZACAO_ABATE] Quota mensal", debitMinor: 500_000, creditMinor: 0 },
        { accountId: byCode.get("18.1.5")!, description: "Amortização acumulada", debitMinor: 0, creditMinor: 500_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, legacy1.id);

    const legacy2 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: dec2026Id,
      journalId: journal.id,
      entryDate: "2026-12-21",
      description: "[ABATE_ACTIVO] Abate de IMOB-LEG-01 — Obsolescência",
      lines: [
        { accountId: byCode.get("18.1.5")!, description: "Anulação acumulada", debitMinor: 500_000, creditMinor: 0 },
        { accountId: byCode.get("11.5")!, description: "[ENTRY_CREATED] Baixa do bem", debitMinor: 0, creditMinor: 500_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, legacy2.id);

    // Diário e Razão devolvem descrições limpas, mantendo entryTechnicalType separado
    const jr = await getJournalReport(db, adminCtx, { companyId, periodId: dec2026Id });
    const l1Rows = jr.rows.filter((r) => r.entryId === legacy1.id);
    const l2Rows = jr.rows.filter((r) => r.entryId === legacy2.id);
    expect(l1Rows.length).toBeGreaterThan(0);
    expect(l2Rows.length).toBeGreaterThan(0);
    expect(l1Rows[0].entryTechnicalType).toBe("AMORTIZACAO_ABATE");
    expect(l2Rows[0].entryTechnicalType).toBe("ABATE_ACTIVO");
    for (const r of [...l1Rows, ...l2Rows]) {
      expect(r.entryDescription).not.toMatch(/\[[A-Z0-9_ -]+\]/);
      expect(r.lineDescription).not.toMatch(/\[[A-Z0-9_ -]+\]/);
      expect(r.entryDescription).not.toContain("ABATE_ACTIVO");
      expect(r.entryDescription).not.toContain("AMORTIZACAO_ABATE");
      expect(r.lineDescription).not.toContain("ENTRY_CREATED");
    }

    const lr = await getAccountLedger(db, adminCtx, {
      companyId,
      accountId: byCode.get("18.1.5")!,
      periodId: dec2026Id,
    });
    for (const m of lr.movements) {
      expect(m.entryDescription).not.toMatch(/\[[A-Z0-9_ -]+\]/);
      expect(m.lineDescription).not.toMatch(/\[[A-Z0-9_ -]+\]/);
    }
    expect(lr.movements.some((m) => m.entryTechnicalType === "AMORTIZACAO_ABATE")).toBe(true);

    // Histórico e sanitizadores
    expect(extractEntryTechnicalType("[ABATE_ACTIVO] Abate de bem")).toBe("ABATE_ACTIVO");
    expect(sanitizeEntryDescriptionForDisplay("[ENTRY_CREATED] Teste")).toBe("Teste");
    expect(sanitizeAuditSummary("[ABATE_ACTIVO] ENTRY_CREATED em journal_entry")).not.toMatch(/\[|ENTRY_CREATED|journal_entry/);
    expect(formatEntryStatusPt("POSTED")).toBe("Publicado");
    expect(formatAccountTypePt("ASSET")).toBe("Activo");

    // Verificar que a base de dados NÃO foi alterada (lançamento publicado permanece imutável)
    const { journalEntries } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [dbRow] = await db.select().from(journalEntries).where(eq(journalEntries.id, legacy2.id));
    expect(dbRow.description).toBe("[ABATE_ACTIVO] Abate de IMOB-LEG-01 — Obsolescência");

    // Verificar exportações (CSV, Excel, PDF, DOCX) construídas a partir do relatório sanitizado
    const csv = buildCsv(
      ["Estado", "Natureza", "Descrição"],
      jr.rows.map((r) => [
        formatEntryStatusPt(r.entryStatus),
        formatAccountTypePt("ASSET"),
        sanitizeEntryDescriptionForDisplay(r.lineDescription || r.entryDescription),
      ])
    );
    expect(csv).not.toContain("[ABATE_ACTIVO]");
    expect(csv).not.toContain("[AMORTIZACAO_ABATE]");
    expect(csv).not.toContain("[ENTRY_CREATED]");
    expect(csv).not.toContain("POSTED");
    expect(csv).not.toContain("ASSET");

    const xlsx = await generateExcelBuffer({
      sheetName: "Diário",
      title: "Diário Geral",
      companyName,
      companyNif,
      columns: [
        { header: "Descrição", key: "desc", width: 40 },
        { header: "Estado", key: "status", width: 14 },
      ],
      rows: jr.rows.map((r) => ({
        desc: sanitizeEntryDescriptionForDisplay(r.lineDescription || r.entryDescription),
        status: formatEntryStatusPt(r.entryStatus),
      })),
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
    const sheetText: string[] = [];
    wb.worksheets[0].eachRow((row) => sheetText.push(String(row.values)));
    const joinedXlsx = sheetText.join(" ");
    expect(joinedXlsx).not.toContain("[ABATE_ACTIVO]");
    expect(joinedXlsx).not.toContain("[AMORTIZACAO_ABATE]");
    expect(joinedXlsx).not.toContain("[ENTRY_CREATED]");
    expect(joinedXlsx).not.toContain("POSTED");

    const docx = generateDocxBuffer({
      title: "Diário Geral",
      companyName,
      companyNif,
      sections: [
        {
          type: "table",
          columns: [{ header: "Descrição", width: 240 }],
          rows: jr.rows.map((r) => [sanitizeEntryDescriptionForDisplay(r.entryDescription)]),
        },
      ],
    });
    expect(docx.subarray(0, 2).toString("ascii")).toBe("PK");

    const pdf = generatePdfBuffer({
      title: "Diário Geral",
      companyName,
      companyNif,
      sections: jr.rows.map((r) => ({
        type: "paragraph" as const,
        text: sanitizeEntryDescriptionForDisplay(r.entryDescription),
      })),
    });
    const pdfLatin = pdf.subarray(0, pdf.length).toString("latin1");
    expect(pdfLatin).toContain("%PDF-1.4");
    expect(pdfLatin).not.toContain("ABATE_ACTIVO");
    expect(pdfLatin).not.toContain("AMORTIZACAO_ABATE");
    expect(pdfLatin).not.toContain("ENTRY_CREATED");
  });
});
