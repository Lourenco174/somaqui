import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { exportInventoryReport, upsertInventoryItem } from "@/services/assets-einvoice-service";
import { createCompany } from "@/services/company-service";
import { exportFinancialStatementFile, getBalanceSheetReport } from "@/services/financial-statements-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Exportações PDF (A4) e Microsoft Excel (.xlsx) — Google Workspace Clean", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let companyId: string;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Exportações Test",
      adminName: "Contabilista Teste",
      email: "exports@somaqui.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Kwanza Exportações, Lda.",
      nif: "5409001122",
      province: "Luanda",
      municipality: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
    });
    companyId = co.id;
  });

  afterAll(async () => {
    await closeDb?.();
  });

  it("1. generateExcelBuffer gera .xlsx válido com estilo Google Workspace Clean e totais numéricos", async () => {
    const buffer = await generateExcelBuffer({
      sheetName: "Balancete Teste",
      title: "Balancete de Verificação (PGCA)",
      subtitle: "Valores em Kwanzas (AOA)",
      companyName: "Kwanza Exportações, Lda.",
      companyNif: "5409001122",
      periodLabel: "Dezembro 2026",
      columns: [
        { header: "Código", key: "code", width: 12 },
        { header: "Conta", key: "name", width: 32 },
        { header: "Saldo (AOA)", key: "amount", width: 20, align: "right", numFmt: AOA_NUM_FMT },
      ],
      rows: [
        { code: "43.1.1", name: "Banco BAI AOA", amount: minorToExcelNumber(15_000_000) },
        { code: "51", name: "Capital Social", amount: minorToExcelNumber(15_000_000) },
      ],
      totalsRow: {
        code: "TOTAL",
        name: "Totais Gerais",
        amount: minorToExcelNumber(30_000_000),
      },
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(buffer) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Balancete Teste");
    expect(ws).toBeDefined();

    // Título Google Blue (#1A73E8) + fonte Arial
    const titleCell = ws!.getRow(1).getCell(1);
    expect(titleCell.value).toBe("Balancete de Verificação (PGCA)");
    expect(titleCell.font?.name).toBe("Arial");
    expect(titleCell.font?.color?.argb).toBe("FF1A73E8");

    // Cabeçalho da tabela na linha 4 com fundo #1A73E8
    const hdrCell = ws!.getRow(4).getCell(1);
    expect(hdrCell.value).toBe("Código");
    expect((hdrCell.fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe("FF1A73E8");

    // Valores numéricos reais e formato AOA
    const dataRow = ws!.getRow(5);
    expect(dataRow.getCell(3).value).toBe(150_000);
    expect(dataRow.getCell(3).numFmt).toBe(AOA_NUM_FMT);

    // Linha de totais com tint Google Blue #E8F0FE
    const totCell = ws!.getRow(7).getCell(3);
    expect(totCell.value).toBe(300_000);
    expect((totCell.fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe("FFE8F0FE");

    // Rodapé DISRUPTA
    const footerCell = ws!.getRow(9).getCell(1);
    expect(String(footerCell.value)).toContain("SOMAQUI · Um produto DISRUPTA");
  });

  it("2. generatePdfBuffer gera PDF 1.4 válido com marca SOMAQUI / DISRUPTA", () => {
    const pdf = generatePdfBuffer({
      title: "Mapa de Teste Legal",
      companyName: "Kwanza Exportações, Lda.",
      companyNif: "5409001122",
      periodLabel: "2026",
      sections: [
        {
          type: "kpis",
          kpis: [{ label: "Total", value: "150 000,00 Kz" }],
        },
        {
          type: "table",
          columns: [
            { header: "Item", width: 350 },
            { header: "Valor", width: 165, align: "right" },
          ],
          rows: [["Serviços", "150 000,00 Kz"]],
        },
      ],
    });

    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("SOMAQUI");
    expect(text).toContain("DISRUPTA");
  });

  it("3. exportFinancialStatementFile gera Excel estilizado Google Workspace Clean", async () => {
    const bs = await getBalanceSheetReport(db, adminCtx, { companyId });
    const xlsxExp = await exportFinancialStatementFile({
      title: bs.title,
      company: bs.company,
      periodLabel: bs.periodLabel,
      unit: "AOA",
      lines: bs.lines,
      format: "xlsx",
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(xlsxExp.buffer) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Demonstração");
    expect(ws).toBeDefined();
    expect(ws!.getRow(1).getCell(1).font?.color?.argb).toBe("FF1A73E8");
    expect((ws!.getRow(4).getCell(1).fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe("FF1A73E8");
  });

  it("4. exportInventoryReport gera Mapa de Inventários em PDF e Excel (.xlsx)", async () => {
    await upsertInventoryItem(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      productCode: "MERC-01",
      description: "Computador Portátil Empresarial",
      category: "M",
      unitOfMeasure: "UN",
      quantity: 4,
      unitCostMinor: 45_000_000,
    });

    const pdfExp = await exportInventoryReport(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      format: "pdf",
    });
    expect("buffer" in pdfExp && pdfExp.buffer).toBeTruthy();
    if ("buffer" in pdfExp && pdfExp.buffer) {
      expect(pdfExp.buffer.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
      expect(pdfExp.contentType).toBe("application/pdf");
    }

    const xlsxExp = await exportInventoryReport(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
      format: "xlsx",
    });
    expect("buffer" in xlsxExp && xlsxExp.buffer).toBeTruthy();
    if ("buffer" in xlsxExp && xlsxExp.buffer) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(new Uint8Array(xlsxExp.buffer) as unknown as ArrayBuffer);
      const ws = wb.getWorksheet("Inventário 2026");
      expect(ws).toBeDefined();
      expect(ws!.getRow(5).getCell(2).value).toBe("MERC-01");
      expect(ws!.getRow(5).getCell(8).value).toBe(1_800_000);
      expect(ws!.getRow(6).getCell(8).value).toBe(1_800_000);
    }
  });
});
