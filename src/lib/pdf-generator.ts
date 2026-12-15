/**
 * Gerador PDF 1.4 determinístico em TypeScript puro (sem dependências nativas).
 * Suporta caracteres portugueses (WinAnsiEncoding / Latin-1), paginação automática,
 * cabeçalhos institucionais, tabelas alinhadas, blocos KPI e secções de assinatura.
 */

export interface PdfTableColumn {
  header: string;
  width: number; // pontos (largura útil A4 retrato = 515pt, paisagem = 762pt)
  align?: "left" | "right" | "center";
}

export interface PdfSection {
  type: "heading" | "paragraph" | "table" | "kpis" | "spacer" | "signatures" | "notice";
  text?: string;
  columns?: PdfTableColumn[];
  rows?: Array<Array<string | { text: string; bold?: boolean }>>;
  kpis?: Array<{ label: string; value: string; hint?: string }>;
  signatures?: Array<{ role: string; name: string; credential?: string }>;
  height?: number;
}

export interface PdfDocumentInput {
  title: string;
  subtitle?: string;
  companyName?: string;
  companyNif?: string;
  periodLabel?: string;
  footerNote?: string;
  orientation?: "portrait" | "landscape";
  sections: PdfSection[];
}

function toWinAnsiHexOrEscaped(input: string): string {
  // Normaliza caracteres Unicode fora de WinAnsi para equivalentes seguros PT-AO
  const normalized = input
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, "*")
    .replace(/\u00A0/g, " ")
    .replace(/\u20AC/g, "EUR")
    .replace(/[\r\n\t]+/g, " ");

  let out = "";
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (code === 0x28) out += "\\(";
    else if (code === 0x29) out += "\\)";
    else if (code === 0x5c) out += "\\\\";
    else if (code >= 0x20 && code <= 0x7e) out += normalized[i];
    else if (code >= 0xa0 && code <= 0xff) {
      out += "\\" + code.toString(8).padStart(3, "0");
    } else {
      out += "?";
    }
  }
  return out;
}

function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  const factor = bold ? 0.56 : 0.52;
  return text.length * fontSize * factor;
}

function wrapText(text: string, maxWidth: number, fontSize: number, bold = false): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  if (words.length === 0 || (words.length === 1 && words[0] === "")) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, fontSize, bold) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (estimateTextWidth(word, fontSize, bold) > maxWidth) {
        const maxChars = Math.max(4, Math.floor(maxWidth / (fontSize * (bold ? 0.56 : 0.52))));
        let rest = word;
        while (rest.length > maxChars) {
          lines.push(rest.slice(0, maxChars));
          rest = rest.slice(maxChars);
        }
        current = rest;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function truncateToWidth(text: string, maxWidth: number, fontSize: number, bold = false): string {
  if (estimateTextWidth(text, fontSize, bold) <= maxWidth) return text;
  const charW = fontSize * (bold ? 0.56 : 0.52);
  const maxChars = Math.max(2, Math.floor(maxWidth / charW) - 1);
  return text.slice(0, maxChars) + "...";
}

export function generatePdfBuffer(doc: PdfDocumentInput): Buffer {
  const isLandscape = doc.orientation === "landscape";
  const pageW = isLandscape ? 842 : 595;
  const pageH = isLandscape ? 595 : 842;
  const marginX = 40;
  const marginTop = 44;
  const marginBottom = 44;
  const contentW = pageW - marginX * 2;

  const pages: string[][] = [];
  let cmds: string[] = [];
  let y = pageH - marginTop;

  const pushPage = () => {
    if (cmds.length > 0) pages.push(cmds);
    cmds = [];
    y = pageH - marginTop;
  };

  const drawText = (
    text: string,
    x: number,
    yPos: number,
    opts: { size?: number; bold?: boolean; color?: [number, number, number] } = {}
  ) => {
    const size = opts.size ?? 9;
    const font = opts.bold ? "/F2" : "/F1";
    const [r, g, b] = opts.color ?? [0.09, 0.14, 0.23];
    cmds.push(`BT ${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${x.toFixed(1)} ${yPos.toFixed(1)} Tm (${toWinAnsiHexOrEscaped(text)}) Tj ET`);
  };

  const drawRect = (
    x: number,
    yPos: number,
    w: number,
    h: number,
    fill?: [number, number, number],
    stroke?: [number, number, number]
  ) => {
    let op = "";
    if (fill) {
      cmds.push(`${fill[0].toFixed(3)} ${fill[1].toFixed(3)} ${fill[2].toFixed(3)} rg`);
      op = stroke ? "B" : "f";
    }
    if (stroke) {
      cmds.push(`${stroke[0].toFixed(3)} ${stroke[1].toFixed(3)} ${stroke[2].toFixed(3)} RG 0.6 w`);
      if (!op) op = "S";
    }
    if (op) {
      cmds.push(`${x.toFixed(1)} ${yPos.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re ${op}`);
    }
  };

  const drawLine = (x1: number, y1: number, x2: number, y2: number, color: [number, number, number] = [0.85, 0.84, 0.80]) => {
    cmds.push(`${color[0].toFixed(3)} ${color[1].toFixed(3)} ${color[2].toFixed(3)} RG 0.6 w ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`);
  };

  const drawHeader = (isFirstPage: boolean) => {
    if (isFirstPage) {
      drawRect(marginX, y - 54, contentW, 54, [0.09, 0.14, 0.23]);
      drawText("SOMAQUI", marginX + 14, y - 20, { size: 11, bold: true, color: [0.09, 0.72, 0.6] });
      drawText(truncateToWidth(doc.title, contentW - 110, 12, true), marginX + 82, y - 20, {
        size: 12,
        bold: true,
        color: [1, 1, 1],
      });
      const subParts = [
        doc.companyName ? `Entidade: ${doc.companyName}` : null,
        doc.companyNif ? `NIF: ${doc.companyNif}` : null,
        doc.periodLabel ? `Período: ${doc.periodLabel}` : null,
      ].filter(Boolean);
      if (subParts.length > 0) {
        drawText(truncateToWidth(subParts.join("  |  "), contentW - 28, 8.5), marginX + 14, y - 38, {
          size: 8.5,
          color: [0.85, 0.9, 0.96],
        });
      }
      if (doc.subtitle) {
        drawText(truncateToWidth(doc.subtitle, contentW - 28, 8), marginX + 14, y - 49, {
          size: 8,
          color: [0.7, 0.8, 0.88],
        });
      }
      y -= 68;
    } else {
      drawText(`${doc.title}${doc.companyName ? ` — ${doc.companyName}` : ""}`, marginX, y - 10, {
        size: 8.5,
        bold: true,
        color: [0.35, 0.4, 0.48],
      });
      drawLine(marginX, y - 16, marginX + contentW, y - 16);
      y -= 28;
    }
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < marginBottom + 16) {
      pushPage();
      drawHeader(false);
    }
  };

  drawHeader(true);

  for (const section of doc.sections) {
    if (section.type === "spacer") {
      y -= section.height ?? 12;
      continue;
    }

    if (section.type === "heading" && section.text) {
      ensureSpace(24);
      drawText(section.text, marginX, y - 12, { size: 11, bold: true, color: [0.09, 0.14, 0.23] });
      drawLine(marginX, y - 16, marginX + contentW, y - 16, [0.09, 0.72, 0.6]);
      y -= 24;
      continue;
    }

    if (section.type === "paragraph" && section.text) {
      const lines = wrapText(section.text, contentW, 9);
      ensureSpace(lines.length * 12 + 6);
      for (const line of lines) {
        drawText(line, marginX, y - 9, { size: 9, color: [0.22, 0.27, 0.35] });
        y -= 12;
      }
      y -= 4;
      continue;
    }

    if (section.type === "notice" && section.text) {
      const lines = wrapText(section.text, contentW - 18, 8);
      const boxH = lines.length * 11 + 12;
      ensureSpace(boxH + 6);
      drawRect(marginX, y - boxH, contentW, boxH, [0.99, 0.96, 0.89], [0.92, 0.8, 0.5]);
      let ly = y - 13;
      for (const line of lines) {
        drawText(line, marginX + 9, ly, { size: 8, color: [0.48, 0.32, 0.08] });
        ly -= 11;
      }
      y -= boxH + 8;
      continue;
    }

    if (section.type === "kpis" && section.kpis && section.kpis.length > 0) {
      const cols = Math.min(4, section.kpis.length);
      const gap = 8;
      const boxW = (contentW - gap * (cols - 1)) / cols;
      const boxH = 44;
      for (let i = 0; i < section.kpis.length; i += cols) {
        ensureSpace(boxH + 8);
        const chunk = section.kpis.slice(i, i + cols);
        chunk.forEach((kpi, idx) => {
          const bx = marginX + idx * (boxW + gap);
          drawRect(bx, y - boxH, boxW, boxH, [0.98, 0.97, 0.95], [0.89, 0.88, 0.84]);
          drawText(truncateToWidth(kpi.label, boxW - 12, 7.5), bx + 6, y - 13, {
            size: 7.5,
            color: [0.35, 0.4, 0.48],
          });
          drawText(truncateToWidth(kpi.value, boxW - 12, 10.5, true), bx + 6, y - 28, {
            size: 10.5,
            bold: true,
            color: [0.09, 0.14, 0.23],
          });
          if (kpi.hint) {
            drawText(truncateToWidth(kpi.hint, boxW - 12, 7), bx + 6, y - 39, {
              size: 7,
              color: [0.42, 0.47, 0.55],
            });
          }
        });
        y -= boxH + 8;
      }
      continue;
    }

    if (section.type === "table" && section.columns && section.rows) {
      const totalDefinedW = section.columns.reduce((s, c) => s + c.width, 0);
      const scale = totalDefinedW > 0 ? contentW / totalDefinedW : 1;
      const colWidths = section.columns.map((c) => c.width * scale);

      const drawTableHeader = () => {
        const hdrH = 18;
        drawRect(marginX, y - hdrH, contentW, hdrH, [0.94, 0.93, 0.9]);
        let cx = marginX;
        section.columns!.forEach((col, i) => {
          const w = colWidths[i];
          const text = truncateToWidth(col.header, w - 8, 8, true);
          let tx = cx + 4;
          if (col.align === "right") {
            tx = cx + w - 4 - estimateTextWidth(text, 8, true);
          } else if (col.align === "center") {
            tx = cx + (w - estimateTextWidth(text, 8, true)) / 2;
          }
          drawText(text, Math.max(cx + 2, tx), y - 12, { size: 8, bold: true });
          cx += w;
        });
        y -= hdrH;
      };

      ensureSpace(36);
      drawTableHeader();

      for (let rIdx = 0; rIdx < section.rows.length; rIdx++) {
        const row = section.rows[rIdx];
        const rowH = 16;
        if (y - rowH < marginBottom + 16) {
          pushPage();
          drawHeader(false);
          drawTableHeader();
        }
        const isRowBold = row.some((c) => typeof c !== "string" && c.bold);
        if (isRowBold) {
          drawRect(marginX, y - rowH, contentW, rowH, [0.93, 0.97, 0.96]);
        } else if (rIdx % 2 === 1) {
          drawRect(marginX, y - rowH, contentW, rowH, [0.99, 0.988, 0.98]);
        }
        let cx = marginX;
        section.columns.forEach((col, i) => {
          const w = colWidths[i];
          const rawCell = row[i] ?? "";
          const cellText = typeof rawCell === "string" ? rawCell : rawCell.text;
          const bold = typeof rawCell === "string" ? false : Boolean(rawCell.bold);
          const fitted = truncateToWidth(cellText, w - 8, 8, bold);
          let tx = cx + 4;
          if (col.align === "right") {
            tx = cx + w - 4 - estimateTextWidth(fitted, 8, bold);
          } else if (col.align === "center") {
            tx = cx + (w - estimateTextWidth(fitted, 8, bold)) / 2;
          }
          drawText(fitted, Math.max(cx + 2, tx), y - 11, { size: 8, bold });
          cx += w;
        });
        drawLine(marginX, y - rowH, marginX + contentW, y - rowH, [0.92, 0.91, 0.88]);
        y -= rowH;
      }
      y -= 8;
      continue;
    }

    if (section.type === "signatures" && section.signatures && section.signatures.length > 0) {
      ensureSpace(64);
      y -= 10;
      const count = section.signatures.length;
      const gap = 24;
      const blockW = (contentW - gap * (count - 1)) / count;
      section.signatures.forEach((sig, i) => {
        const bx = marginX + i * (blockW + gap);
        drawLine(bx, y - 24, bx + blockW, y - 24, [0.35, 0.4, 0.48]);
        drawText(sig.role, bx, y - 36, { size: 8, bold: true });
        drawText(sig.name || "____________________________", bx, y - 47, {
          size: 8,
          color: [0.3, 0.35, 0.42],
        });
        if (sig.credential) {
          drawText(sig.credential, bx, y - 57, { size: 7.5, color: [0.45, 0.5, 0.58] });
        }
      });
      y -= 66;
    }
  }

  pushPage();

  // Adiciona rodapé com número de página em todas as páginas
  const totalPages = pages.length;
  const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const footerBase =
    doc.footerNote ??
    "Emitido por Somaqui · Documento contabilístico/fiscal sujeito a validação profissional.";

  for (let p = 0; p < totalPages; p++) {
    const pCmds = pages[p];
    const fy = 22;
    pCmds.push(
      `0.850 0.840 0.800 RG 0.5 w ${marginX.toFixed(1)} ${(fy + 10).toFixed(1)} m ${(marginX + contentW).toFixed(1)} ${(fy + 10).toFixed(1)} l S`
    );
    const leftText = `${footerBase} (${generatedAt})`;
    pCmds.push(
      `BT /F1 7 Tf 0.450 0.500 0.580 rg 1 0 0 1 ${marginX.toFixed(1)} ${fy.toFixed(1)} Tm (${toWinAnsiHexOrEscaped(truncateToWidth(leftText, contentW - 80, 7))}) Tj ET`
    );
    const pageLabel = `Página ${p + 1} de ${totalPages}`;
    const px = marginX + contentW - estimateTextWidth(pageLabel, 7);
    pCmds.push(
      `BT /F1 7 Tf 0.450 0.500 0.580 rg 1 0 0 1 ${px.toFixed(1)} ${fy.toFixed(1)} Tm (${toWinAnsiHexOrEscaped(pageLabel)}) Tj ET`
    );
  }

  // Montagem dos objectos PDF 1.4
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Helvetica Regular, 4: Helvetica Bold
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  const pageObjNums: number[] = [];
  let nextObj = 5;
  for (let i = 0; i < totalPages; i++) {
    pageObjNums.push(nextObj);
    nextObj += 2;
  }
  objects.push(
    `2 0 obj\n<< /Type /Pages /Count ${totalPages} /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] >>\nendobj\n`
  );
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n"
  );
  objects.push(
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n"
  );

  for (let i = 0; i < totalPages; i++) {
    const pageNum = pageObjNums[i];
    const contentNum = pageNum + 1;
    const stream = pages[i].join("\n");
    const streamBytes = Buffer.byteLength(stream, "latin1");
    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentNum} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  const offsets: number[] = [0];
  let currentOffset = chunks[0].length;

  for (const obj of objects) {
    offsets.push(currentOffset);
    const buf = Buffer.from(obj, "latin1");
    chunks.push(buf);
    currentOffset += buf.length;
  }

  const xrefStart = currentOffset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, "latin1"));

  return Buffer.concat(chunks);
}
