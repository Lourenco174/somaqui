import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { measurePdfTextWidth } from "@/lib/pdf-generator";
import {
  createFiscalYearPeriods,
  executeAnnualClose,
  generateAnnualClosePdf,
  getAnnualCloseDetailedReport,
  runAnnualResultClosing,
} from "@/services/annual-close-service";
import {
  closePeriod,
  createCompany,
  listAccounts,
  listJournals,
  listPeriods,
} from "@/services/company-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import {
  generateMonthlyCloseExcel,
  generateMonthlyClosePdf,
  getMonthlyCloseReportData,
} from "@/services/monthly-close-report-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

function extractPdfTextCommands(pdfBuf: Buffer) {
  const raw = pdfBuf.toString("latin1");
  const streams: string[] = [];
  const streamRe = /stream\n([\s\S]*?)\nendstream/g;
  let sm: RegExpExecArray | null;
  while ((sm = streamRe.exec(raw)) !== null) {
    streams.push(sm[1]);
  }

  const decodePdfLiteral = (lit: string): string => {
    let out = "";
    for (let i = 0; i < lit.length; i++) {
      if (lit[i] === "\\" && i + 1 < lit.length) {
        const next = lit[i + 1];
        if (next === "(" || next === ")" || next === "\\") {
          out += next;
          i += 1;
        } else if (/[0-7]{3}/.test(lit.slice(i + 1, i + 4))) {
          out += String.fromCharCode(parseInt(lit.slice(i + 1, i + 4), 8));
          i += 3;
        } else {
          out += next;
          i += 1;
        }
      } else {
        out += lit[i];
      }
    }
    return out;
  };

  const cmdRe =
    /BT\s+\/(F[12])\s+([\d.]+)\s+Tf\s+[\d.\s]+rg\s+1 0 0 1\s+([\d.-]+)\s+([\d.-]+)\s+Tm\s+\(((?:\\.|[^\\)])*)\)\s+Tj\s+ET/g;

  return streams.map((stream) => {
    const items: Array<{
      bold: boolean;
      fontSize: number;
      x: number;
      y: number;
      text: string;
      rightX: number;
    }> = [];
    let cm: RegExpExecArray | null;
    while ((cm = cmdRe.exec(stream)) !== null) {
      const bold = cm[1] === "F2";
      const fontSize = Number(cm[2]);
      const x = Number(cm[3]);
      const y = Number(cm[4]);
      const text = decodePdfLiteral(cm[5]);
      items.push({
        bold,
        fontSize,
        x,
        y,
        text,
        rightX: x + measurePdfTextWidth(text, fontSize, bold),
      });
    }
    return items;
  });
}

function assertPortraitMargins(pdfBuf: Buffer, label: string) {
  const pages = extractPdfTextCommands(pdfBuf);
  expect(pages.length, `${label} deve gerar pelo menos 1 página`).toBeGreaterThanOrEqual(1);
  for (let p = 0; p < pages.length; p++) {
    for (const item of pages[p]) {
      expect(
        item.x,
        `${label} pág.${p + 1}: "${item.text}" começa fora da margem esquerda (x=${item.x})`
      ).toBeGreaterThanOrEqual(39);
      expect(
        item.rightX,
        `${label} pág.${p + 1}: "${item.text}" ultrapassa margem direita (rightX=${item.rightX.toFixed(2)})`
      ).toBeLessThanOrEqual(556);
    }
  }
  return pages
    .flat()
    .map((i) => i.text)
    .join(" ");
}

describe("Relatórios Detalhados de Fecho Mensal e Anual (PDF A4 Imprimível)", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let otherCtx: AuthContext;
  let companyId: string;
  let journalId: string;
  let accByCode: Map<string, string>;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Relatórios Fecho",
      adminName: "Dra. Helena Contabilista",
      email: "relatorios-fecho@somaqui.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const otherReg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Outro Escritório Isolado",
      adminName: "Outro Utilizador",
      email: "outro-fecho@somaqui.test",
      password: "PasswordForte2026!",
    });
    otherCtx = (await resolveAuthContextFromToken(db, otherReg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Kwanza Fechos & Auditoria, Lda.",
      nif: "5408889900",
      province: "Luanda",
      municipality: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      accountantName: "Dra. Helena Contabilista",
      ocpcaNumber: "OCPCA-2026-205",
      provisionFiscalSubaccounts: true,
    });
    companyId = co.id;

    const js = await listJournals(db, adminCtx, companyId);
    journalId = js[0].id;

    const accs = await listAccounts(db, adminCtx, companyId);
    accByCode = new Map(accs.map((a) => [a.code, a.id]));

    await createFiscalYearPeriods(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      mode: "FULL_YEAR",
    });
  });

  afterAll(async () => {
    await closeDb?.();
  });

  it("1. Gera relatório detalhado de fecho mensal (PDF A4 e Excel) com todas as secções e geometria válida", async () => {
    const periods = await listPeriods(db, adminCtx, companyId);
    const jan = periods.find((p) => p.startDate === "2026-01-01")!;

    // Receita: 1.500.000,00 Kz
    const e1 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: jan.id,
      journalId,
      entryDate: "2026-01-12",
      description: "Factura serviços consultoria Janeiro",
      lines: [
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 150_000_000, creditMinor: 0 },
        { accountId: accByCode.get("62.1.1")!, description: "Serviços", debitMinor: 0, creditMinor: 150_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, e1.id);

    // Despesa: 400.000,00 Kz
    const e2 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: jan.id,
      journalId,
      entryDate: "2026-01-20",
      description: "Renda escritório Janeiro",
      lines: [
        { accountId: accByCode.get("75.2.19")!, description: "Renda", debitMinor: 40_000_000, creditMinor: 0 },
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 0, creditMinor: 40_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, e2.id);

    // Fechar Janeiro 2026
    await closePeriod(db, adminCtx, jan.id);

    const report = await getMonthlyCloseReportData(db, adminCtx, {
      companyId,
      periodId: jan.id,
    });
    expect(report.period.status).toBe("CLOSED");
    expect(report.summary.trialBalanceBalanced).toBe(true);
    expect(report.summary.entriesPosted).toBe(2);
    expect(report.auditTrail.some((a) => a.action === "PERIOD_CLOSED")).toBe(true);

    const pdf = generateMonthlyClosePdf(report);
    const rawPdf = pdf.toString("latin1");
    expect(rawPdf.startsWith("%PDF-1.4")).toBe(true);
    expect(rawPdf.trimEnd().endsWith("%%EOF")).toBe(true);

    const fullText = assertPortraitMargins(pdf, "Fecho Mensal Jan/2026");
    expect(fullText).toContain("Kwanza Fechos & Auditoria, Lda.");
    expect(fullText).toContain("5408889900");
    expect(fullText).toContain("Janeiro 2026");
    expect(fullText).toContain("Resumo Executivo");
    expect(fullText).toContain("Checklist de Validação");
    expect(fullText).toContain("Demonstração de Resultados");
    expect(fullText).toContain("Balanço Patrimonial");
    expect(fullText).toContain("IVA (Modelo 7)");
    expect(fullText).toContain("Balancete de Verificação Detalhado");
    expect(fullText).toContain("Relação de Lançamentos Publicados");
    expect(fullText).toContain("Registo de Auditoria");
    expect(fullText).toContain("Factura serviços consultoria Janeiro");
    expect(fullText).toContain("DISRUPTA");
    expect(fullText).toContain("OCPCA-2026-205");

    // Excel
    const xlsx = await generateMonthlyCloseExcel(report);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(xlsx) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Fecho Mensal");
    expect(ws).toBeDefined();
    expect(ws!.getRow(1).getCell(1).font?.color?.argb).toBe("FF1A73E8");
  });

  it("2. Inclui aviso e motivo auditado quando o período é fechado com override de Admin", async () => {
    const periods = await listPeriods(db, adminCtx, companyId);
    const feb = periods.find((p) => p.startDate === "2026-02-01")!;

    // Cria rascunho para forçar bloqueio
    await createJournalEntry(db, adminCtx, {
      companyId,
      periodId: feb.id,
      journalId,
      entryDate: "2026-02-10",
      description: "Rascunho pendente Fevereiro",
      lines: [
        { accountId: accByCode.get("75.2.19")!, description: "Despesa", debitMinor: 5_000_000, creditMinor: 0 },
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 0, creditMinor: 5_000_000 },
      ],
    });

    await closePeriod(db, adminCtx, feb.id, {
      overrideBlockers: true,
      overrideReason: "Fecho provisório autorizado pela gerência para auditoria externa",
    });

    const report = await getMonthlyCloseReportData(db, adminCtx, {
      companyId,
      periodId: feb.id,
    });
    expect(report.overrideInfo).toBeTruthy();
    expect(report.overrideInfo?.overrideReason).toContain("auditoria externa");

    const pdf = generateMonthlyClosePdf(report);
    const fullText = assertPortraitMargins(pdf, "Fecho Mensal Override Fev/2026");
    expect(fullText).toContain("FECHO EXCEPCIONAL");
    expect(fullText).toContain("auditoria externa");
  });

  it("3. Garante isolamento multi-tenant no relatório de fecho mensal", async () => {
    const periods = await listPeriods(db, adminCtx, companyId);
    const jan = periods.find((p) => p.startDate === "2026-01-01")!;

    await expect(
      getMonthlyCloseReportData(db, otherCtx, { companyId, periodId: jan.id })
    ).rejects.toThrow(NotFoundError);
  });

  it("4. Gera relatório PDF válido mesmo num período sem movimentos", async () => {
    const periods = await listPeriods(db, adminCtx, companyId);
    const mar = periods.find((p) => p.startDate === "2026-03-01")!;

    const report = await getMonthlyCloseReportData(db, adminCtx, {
      companyId,
      periodId: mar.id,
    });
    expect(report.entries.length).toBe(0);

    const pdf = generateMonthlyClosePdf(report);
    const fullText = assertPortraitMargins(pdf, "Fecho Mensal Sem Movimentos Mar/2026");
    expect(fullText).toContain("Março 2026");
    expect(fullText).toContain("Pré-visualização");
    expect(fullText).toContain("Sem lançamentos publicados");
  });

  it("5. Gera relatório detalhado de fecho anual (PDF A4) com todas as secções e geometria válida", async () => {
    // Apura resultados e encerra todos os restantes períodos de 2026 (override porque Fev teve 1 rascunho)
    await runAnnualResultClosing(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      autoPost: true,
    });

    await executeAnnualClose(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      confirmCompanyId: companyId,
      overrideBlockers: true,
      overrideReason: "Encerramento anual autorizado para validação do dossiê PDF",
    });

    const { overview, details } = await getAnnualCloseDetailedReport(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
    });

    expect(overview.annualState).toBe("CLOSED");
    expect(details.monthlyBreakdown.length).toBe(12);
    expect(details.auditTrail.length).toBeGreaterThanOrEqual(1);

    const pdf = generateAnnualClosePdf(overview, details);
    const rawPdf = pdf.toString("latin1");
    expect(rawPdf.startsWith("%PDF-1.4")).toBe(true);
    expect(rawPdf.trimEnd().endsWith("%%EOF")).toBe(true);

    const fullText = assertPortraitMargins(pdf, "Fecho Anual Detalhado 2026");
    expect(fullText).toContain("Relatório Detalhado de Fecho Anual");
    expect(fullText).toContain("Kwanza Fechos & Auditoria, Lda.");
    expect(fullText).toContain("Demonstração de Resultados Anual");
    expect(fullText).toContain("Balanço Patrimonial de Encerramento");
    expect(fullText).toContain("Evolução Mensal");
    expect(fullText).toContain("Apuramento de Resultados");
    expect(fullText).toContain("Balancete Anual Consolidado");
    expect(fullText).toContain("Checklist de Encerramento Anual");
    expect(fullText).toContain("Registo de Auditoria");
    expect(fullText).toContain("DISRUPTA");
  });
});
