import ExcelJS from "exceljs";

export interface ExcelColumnSpec {
  header: string;
  key: string;
  width?: number;
  align?: "left" | "center" | "right";
  numFmt?: string;
}

export interface ExcelSheetInput {
  sheetName: string;
  title: string;
  subtitle?: string;
  companyName?: string;
  companyNif?: string;
  periodLabel?: string;
  columns: ExcelColumnSpec[];
  rows: Array<Record<string, string | number | null | undefined>>;
  totalsRow?: Record<string, string | number | null | undefined>;
}

/**
 * Gera um ficheiro Microsoft Excel (.xlsx) real e formatado com cabeçalho oficial SOMAQUI,
 * valores numéricos reais em Kwanzas (AOA), linha de totais destacada e autofiltro.
 */
export async function generateExcelBuffer(input: ExcelSheetInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "SOMAQUI · DISRUPTA";
  wb.created = new Date();

  const safeSheetName = input.sheetName.replace(/[\\/*?:[\]]/g, " ").trim().slice(0, 31) || "Mapa";
  const ws = wb.addWorksheet(safeSheetName);

  const colCount = Math.max(1, input.columns.length);

  // Pré-calcula larguras de colunas para permitir wrapText e altura dinâmica nas linhas
  const resolvedWidths = input.columns.map((spec) => {
    if (spec.width) return spec.width;
    let maxLen = spec.header.length;
    for (const r of input.rows) {
      const s = String(r[spec.key] ?? "");
      if (s.length > maxLen) maxLen = s.length;
    }
    if (input.totalsRow) {
      const t = String(input.totalsRow[spec.key] ?? "");
      if (t.length > maxLen) maxLen = t.length;
    }
    return Math.min(52, Math.max(12, maxLen + 4));
  });

  // Linha 1: Título principal (Google Workspace Clean)
  const titleRow = ws.addRow([input.title]);
  titleRow.font = { name: "Arial", size: 14, bold: true, color: { argb: "FF1A73E8" } };
  titleRow.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
  titleRow.height = 24;
  if (colCount > 1) {
    ws.mergeCells(1, 1, 1, colCount);
  }

  // Linha 2: Metadados da empresa / período
  const metaParts: string[] = [];
  if (input.companyName) metaParts.push(`Empresa: ${input.companyName}`);
  if (input.companyNif) metaParts.push(`NIF: ${input.companyNif}`);
  if (input.periodLabel) metaParts.push(`Período: ${input.periodLabel}`);
  if (input.subtitle) metaParts.push(input.subtitle);
  metaParts.push(
    `Emitido em ${new Intl.DateTimeFormat("pt-AO", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date())}`
  );

  const metaRow = ws.addRow([metaParts.join("  ·  ")]);
  metaRow.font = { name: "Arial", size: 10, color: { argb: "FF5F6368" } };
  metaRow.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
  metaRow.height = 18;
  if (colCount > 1) {
    ws.mergeCells(2, 1, 2, colCount);
  }

  // Linha 3: Espaçador
  ws.addRow([]);

  // Linha 4: Cabeçalho da tabela
  const headerRowIndex = 4;
  const hdrRow = ws.addRow(input.columns.map((c) => c.header));
  hdrRow.height = 22;
  hdrRow.eachCell((cell, colNumber) => {
    const spec = input.columns[colNumber - 1];
    cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1A73E8" },
    };
    cell.alignment = {
      vertical: "middle",
      horizontal: spec?.align ?? "left",
      wrapText: true,
    };
    cell.border = {
      top: { style: "thin", color: { argb: "FF1557B0" } },
      bottom: { style: "thin", color: { argb: "FF1557B0" } },
      left: { style: "thin", color: { argb: "FF4285F4" } },
      right: { style: "thin", color: { argb: "FF4285F4" } },
    };
  });

  // Dados
  input.rows.forEach((r, idx) => {
    const values = input.columns.map((c) => {
      const val = r[c.key];
      return val === undefined || val === null ? "" : val;
    });
    const row = ws.addRow(values);
    let maxWrappedLines = 1;
    input.columns.forEach((spec, ci) => {
      if (spec.align === "right") return;
      const val = r[spec.key];
      if (typeof val !== "string" || !val) return;
      const charsPerLine = Math.max(8, resolvedWidths[ci] - 2);
      const lineCount = val
        .split(/\r?\n/)
        .reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / charsPerLine)), 0);
      if (lineCount > maxWrappedLines) maxWrappedLines = lineCount;
    });
    row.height = Math.max(20, Math.min(64, maxWrappedLines * 14.5 + 6));
    const isAlt = idx % 2 === 1;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const spec = input.columns[colNumber - 1];
      cell.font = { name: "Arial", size: 10, color: { argb: "FF202124" } };
      cell.alignment = {
        vertical: "middle",
        horizontal: spec?.align ?? (typeof cell.value === "number" ? "right" : "left"),
        wrapText: spec?.align !== "right",
      };
      if (spec?.numFmt && typeof cell.value === "number") {
        cell.numFmt = spec.numFmt;
      }
      if (isAlt) {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF8F9FA" },
        };
      }
      cell.border = {
        bottom: { style: "thin", color: { argb: "FFDADCE0" } },
      };
    });
  });

  // Linha de TOTAIS (opcional)
  if (input.totalsRow) {
    const totalValues = input.columns.map((c) => {
      const val = input.totalsRow?.[c.key];
      return val === undefined || val === null ? "" : val;
    });
    const totRow = ws.addRow(totalValues);
    totRow.height = 22;
    totRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const spec = input.columns[colNumber - 1];
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF202124" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFE8F0FE" },
      };
      cell.alignment = {
        vertical: "middle",
        horizontal: spec?.align ?? (typeof cell.value === "number" ? "right" : "left"),
        wrapText: spec?.align !== "right",
      };
      if (spec?.numFmt && typeof cell.value === "number") {
        cell.numFmt = spec.numFmt;
      }
      cell.border = {
        top: { style: "thin", color: { argb: "FF1A73E8" } },
        bottom: { style: "double", color: { argb: "FF1A73E8" } },
      };
    });
  }

  // Rodapé institucional
  ws.addRow([]);
  const footRow = ws.addRow(["SOMAQUI · Um produto DISRUPTA · Valores em Kwanzas (AOA)"]);
  footRow.font = { name: "Arial", size: 9, italic: true, color: { argb: "FF5F6368" } };
  footRow.alignment = { vertical: "middle", horizontal: "left" };
  if (colCount > 1) {
    ws.mergeCells(footRow.number, 1, footRow.number, colCount);
  }

  // Larguras de colunas
  resolvedWidths.forEach((width, i) => {
    ws.getColumn(i + 1).width = width;
  });

  // Congelar cabeçalho e activar filtro
  ws.views = [{ state: "frozen", ySplit: headerRowIndex }];
  if (input.rows.length > 0) {
    ws.autoFilter = {
      from: { row: headerRowIndex, column: 1 },
      to: { row: headerRowIndex + input.rows.length, column: colCount },
    };
  }

  const raw = await wb.xlsx.writeBuffer();
  return Buffer.from(raw);
}

export function minorToExcelNumber(minor: number): number {
  return Math.round(minor) / 100;
}

export const AOA_NUM_FMT = "#,##0.00";
