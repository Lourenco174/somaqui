import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { generatePdfBuffer, measurePdfTextWidth } from "@/lib/pdf-generator";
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

  it("5. PDF alinha exactamente números à direita independentemente do comprimento", () => {
    const values = ["0,00 Kz", "50,00 Kz", "1 250 000,00 Kz", "99 999 999,99 Kz"];
    const pdf = generatePdfBuffer({
      title: "Teste de Alinhamento Numérico",
      companyName: "Empresa Teste, Lda.",
      companyNif: "5409001122",
      sections: [
        {
          type: "table",
          columns: [
            { header: "Descrição", width: 355, align: "left" },
            { header: "Valor (AOA)", width: 160, align: "right" },
          ],
          rows: values.map((v, i) => [`Linha ${i + 1}`, v]),
        },
      ],
    });

    const pages = extractPdfTextCommands(pdf);
    expect(pages.length).toBe(1);
    const numCmds = pages[0].filter((it) => values.includes(it.text));
    expect(numCmds.length).toBe(values.length);

    const expectedRightEdge = 40 + 515 - 4; // marginX + contentW - rightPadding = 551
    for (const cmd of numCmds) {
      expect(Math.abs(cmd.rightX - expectedRightEdge)).toBeLessThanOrEqual(0.3);
    }
  });

  it("6. PDF nunca deixa texto sair fora da página (títulos, headings, tabelas, assinaturas, pág. 2+)", () => {
    const pageW = 595;
    const marginX = 40;
    const pdf = generatePdfBuffer({
      title:
        "Anexo Completo às Demonstrações Financeiras — PGCA (Decreto n.º 82/01) & Normas Internacionais IAS/IFRS em Angola",
      subtitle:
        "Subtítulo propositadamente longo com letras largas WWWWWWWMMMMMMM para validar quebra automática dentro das margens A4",
      companyName: "Sociedade Industrial e Comercial de Construção Civil de Luanda, S.A.",
      companyNif: "5401234567",
      periodLabel: "Exercício 2026 — Janeiro a Dezembro",
      sections: [
        {
          type: "heading",
          text: "Nota 18 — Imposto sobre lucros, resultado líquido e acontecimentos subsequentes [PGCA 87 e 88 · IAS 12, IAS 10, IAS 29]",
        },
        {
          type: "paragraph",
          text: "WWWWWWWWMMMMMMMMWWWWWWWWMMMMMMMM texto longo de auditoria contabilística em Angola com palavras extensas como INCONSTITUCIONALISSIMAMENTE e descrições detalhadas das operações sujeitas a Imposto Industrial, IVA, IRT e retenções na fonte.",
        },
        {
          type: "notice",
          text: "ATENÇÃO: Este aviso legal extenso deve quebrar correctamente dentro da caixa amarela sem nunca ultrapassar a margem direita da folha A4 em nenhuma das páginas geradas pelo motor PDF.",
        },
        {
          type: "kpis",
          kpis: [
            { label: "Volume de Negócios Consolidado", value: "999 999 999 999,00 Kz", hint: "Exercício completo 2026" },
            { label: "Resultado Líquido Após Imposto", value: "125 450 000,00 Kz", hint: "Margem operacional" },
            { label: "Liquidez Corrente", value: "2,45", hint: "Acima do benchmark" },
            { label: "Conformidade IAS/IFRS", value: "94%", hint: "16 de 17 normas" },
          ],
        },
        {
          type: "table",
          columns: [
            { header: "Código PGCA", width: 68, align: "left" },
            { header: "Designação Completa da Rubrica Contabilística", width: 257, align: "left" },
            { header: "Período N (AOA)", width: 95, align: "right" },
            { header: "Período N-1 (AOA)", width: 95, align: "right" },
          ],
          rows: Array.from({ length: 48 }, (_, i) => [
            `75.2.${i + 1}`,
            `Fornecimentos e serviços externos — prestação técnica especializada e manutenção industrial ref. ${i + 1} (Luanda/Benguela)`,
            `${(i + 1) * 125},00 Kz`,
            `${(i + 1) * 100},00 Kz`,
          ]),
        },
        {
          type: "signatures",
          signatures: [
            {
              role: "A Administração / Gerência Executiva da Sociedade",
              name: "Eng.º António Manuel da Silva Fernandes e Vasconcelos",
              credential: "Administrador-Delegado · NIF 5401234567 · Luanda, Angola",
            },
            {
              role: "O Contabilista Certificado Responsável (OCPCA)",
              name: "Dr.ª Maria da Conceição Baptista dos Santos",
              credential: "Membro Efectivo OCPCA n.º 1234567890-AO",
            },
          ],
        },
      ],
    });

    const pages = extractPdfTextCommands(pdf);
    expect(pages.length).toBeGreaterThanOrEqual(2);

    for (const pageItems of pages) {
      for (const item of pageItems) {
        expect(item.x).toBeGreaterThanOrEqual(marginX - 0.5);
        expect(item.rightX).toBeLessThanOrEqual(pageW - marginX + 1.0);
      }
    }
  });

  it("7. PDF ajusta fonte em números grandes sem truncar dígitos com '...'", () => {
    const bigValue = "125 000 000,00 Kz";
    const pdf = generatePdfBuffer({
      title: "Teste Coluna Estreita",
      sections: [
        {
          type: "table",
          columns: [
            { header: "Rubrica", width: 447, align: "left" },
            { header: "Total", width: 68, align: "right" },
          ],
          rows: [["Total Geral", bigValue]],
        },
      ],
    });

    const pages = extractPdfTextCommands(pdf);
    const numCmd = pages[0].find((it) => it.text === bigValue);
    expect(numCmd).toBeDefined();
    expect(numCmd!.fontSize).toBeLessThan(8);
    expect(numCmd!.text).not.toContain("...");
    expect(Math.abs(numCmd!.rightX - (40 + 515 - 4))).toBeLessThanOrEqual(0.3);
  });
});
