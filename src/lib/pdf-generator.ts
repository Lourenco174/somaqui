/**
 * Gerador PDF 1.4 determinístico em TypeScript puro (sem dependências nativas).
 * Estilo Google Docs Clean Paper: folha branca nítida, cabeçalho minimalista com acento
 * Google Blue (#0B57D0), tabelas arejadas (#E8F0FE), cartões KPI limpos (#F8FAFD) e
 * blocos de assinatura dupla prontos para arquivo ou submissão profissional.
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

// Paleta Google Docs Clean Paper / Material Design 3
const GOOGLE_BLUE: [number, number, number] = [0.043, 0.341, 0.816]; // #0B57D0
const GOOGLE_ON_CONTAINER: [number, number, number] = [0.0, 0.114, 0.208]; // #001D35
const GOOGLE_INK: [number, number, number] = [0.122, 0.122, 0.122]; // #1F1F1F
const GOOGLE_MUTED: [number, number, number] = [0.267, 0.278, 0.275]; // #444746
const GOOGLE_SUBTLE: [number, number, number] = [0.373, 0.388, 0.408]; // #5F6368
const GOOGLE_SURFACE: [number, number, number] = [0.973, 0.980, 0.992]; // #F8FAFD
const GOOGLE_TABLE_HDR: [number, number, number] = [0.910, 0.941, 0.996]; // #E8F0FE
const GOOGLE_TOTAL_ROW: [number, number, number] = [0.941, 0.957, 0.976]; // #F0F4F9
const GOOGLE_ALT_ROW: [number, number, number] = [0.988, 0.992, 0.998]; // #FCFDFE
const GOOGLE_OUTLINE: [number, number, number] = [0.855, 0.863, 0.878]; // #DADCE0
const GOOGLE_DIVIDER: [number, number, number] = [0.910, 0.918, 0.929]; // #E8EAED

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
    const [r, g, b] = opts.color ?? GOOGLE_INK;
    cmds.push(
      `BT ${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${x.toFixed(1)} ${yPos.toFixed(1)} Tm (${toWinAnsiHexOrEscaped(text)}) Tj ET`
    );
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

  const drawLine = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: [number, number, number] = GOOGLE_OUTLINE,
    width = 0.6
  ) => {
    cmds.push(
      `${color[0].toFixed(3)} ${color[1].toFixed(3)} ${color[2].toFixed(3)} RG ${width.toFixed(1)} w ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`
    );
  };

  const drawHeader = (isFirstPage: boolean) => {
    if (isFirstPage) {
      // Cabeçalho limpo estilo Google Docs Clean Paper (fundo branco + acento #0B57D0)
      drawText("SOMAQUI", marginX, y - 10, { size: 10, bold: true, color: GOOGLE_BLUE });
      const tag = "CONTABILIDADE MULTIEMPRESA · ANGOLA";
      const tagX = marginX + contentW - estimateTextWidth(tag, 7.5);
      drawText(tag, Math.max(marginX + 80, tagX), y - 10, { size: 7.5, color: GOOGLE_SUBTLE });

      drawText(truncateToWidth(doc.title, contentW, 13.5, true), marginX, y - 28, {
        size: 13.5,
        bold: true,
        color: GOOGLE_INK,
      });

      let curY = y - 42;
      const subParts = [
        doc.companyName ? `Entidade: ${doc.companyName}` : null,
        doc.companyNif ? `NIF: ${doc.companyNif}` : null,
        doc.periodLabel ? `Período: ${doc.periodLabel}` : null,
      ].filter(Boolean);
      if (subParts.length > 0) {
        drawText(truncateToWidth(subParts.join("  |  "), contentW, 8.5), marginX, curY, {
          size: 8.5,
          color: GOOGLE_MUTED,
        });
        curY -= 12;
      }
      if (doc.subtitle) {
        drawText(truncateToWidth(doc.subtitle, contentW, 8), marginX, curY, {
          size: 8,
          color: GOOGLE_SUBTLE,
        });
        curY -= 11;
      }

      // Linha de assinatura visual Google Blue (#0B57D0)
      drawLine(marginX, curY - 2, marginX + contentW, curY - 2, GOOGLE_BLUE, 1.5);
      y = curY - 14;
    } else {
      drawText(`${doc.title}${doc.companyName ? ` — ${doc.companyName}` : ""}`, marginX, y - 10, {
        size: 8.5,
        bold: true,
        color: GOOGLE_SUBTLE,
      });
      drawLine(marginX, y - 16, marginX + contentW, y - 16, GOOGLE_OUTLINE, 0.6);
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
      drawText(section.text, marginX, y - 12, { size: 10.5, bold: true, color: GOOGLE_BLUE });
      drawLine(marginX, y - 16, marginX + contentW, y - 16, [0.824, 0.890, 0.988], 1.0);
      y -= 24;
      continue;
    }

    if (section.type === "paragraph" && section.text) {
      const lines = wrapText(section.text, contentW, 9);
      ensureSpace(lines.length * 12 + 6);
      for (const line of lines) {
        drawText(line, marginX, y - 9, { size: 9, color: GOOGLE_MUTED });
        y -= 12;
      }
      y -= 4;
      continue;
    }

    if (section.type === "notice" && section.text) {
      const lines = wrapText(section.text, contentW - 18, 8);
      const boxH = lines.length * 11 + 12;
      ensureSpace(boxH + 6);
      drawRect(marginX, y - boxH, contentW, boxH, [0.996, 0.969, 0.878], [0.949, 0.788, 0.298]);
      let ly = y - 13;
      for (const line of lines) {
        drawText(line, marginX + 9, ly, { size: 8, color: [0.478, 0.310, 0.004] });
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
          drawRect(bx, y - boxH, boxW, boxH, GOOGLE_SURFACE, GOOGLE_OUTLINE);
          drawText(truncateToWidth(kpi.label, boxW - 12, 7.5), bx + 7, y - 13, {
            size: 7.5,
            color: GOOGLE_SUBTLE,
          });
          drawText(truncateToWidth(kpi.value, boxW - 12, 10.5, true), bx + 7, y - 28, {
            size: 10.5,
            bold: true,
            color: GOOGLE_INK,
          });
          if (kpi.hint) {
            drawText(truncateToWidth(kpi.hint, boxW - 12, 7), bx + 7, y - 39, {
              size: 7,
              color: GOOGLE_SUBTLE,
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
        const hdrH = 19;
        drawRect(marginX, y - hdrH, contentW, hdrH, GOOGLE_TABLE_HDR);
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
          drawText(text, Math.max(cx + 2, tx), y - 13, {
            size: 8,
            bold: true,
            color: GOOGLE_ON_CONTAINER,
          });
          cx += w;
        });
        drawLine(marginX, y - hdrH, marginX + contentW, y - hdrH, [0.761, 0.906, 1.0], 0.8);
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
          drawRect(marginX, y - rowH, contentW, rowH, GOOGLE_TOTAL_ROW);
        } else if (rIdx % 2 === 1) {
          drawRect(marginX, y - rowH, contentW, rowH, GOOGLE_ALT_ROW);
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
          drawText(fitted, Math.max(cx + 2, tx), y - 11, {
            size: 8,
            bold,
            color: bold ? GOOGLE_ON_CONTAINER : GOOGLE_INK,
          });
          cx += w;
        });
        drawLine(marginX, y - rowH, marginX + contentW, y - rowH, GOOGLE_DIVIDER, 0.5);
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
        drawLine(bx, y - 24, bx + blockW, y - 24, GOOGLE_SUBTLE, 0.7);
        drawText(sig.role, bx, y - 36, { size: 8, bold: true, color: GOOGLE_INK });
        drawText(sig.name || "____________________________", bx, y - 47, {
          size: 8,
          color: GOOGLE_MUTED,
        });
        if (sig.credential) {
          drawText(sig.credential, bx, y - 57, { size: 7.5, color: GOOGLE_SUBTLE });
        }
      });
      y -= 66;
    }
  }

  pushPage();

  // Adiciona rodapé limpo com número de página em todas as páginas
  const totalPages = pages.length;
  const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const footerBase =
    doc.footerNote ??
    "SOMAQUI · Um produto DISRUPTA · Documento contabilístico/fiscal sujeito a validação profissional.";

  for (let p = 0; p < totalPages; p++) {
    const pCmds = pages[p];
    const fy = 22;
    pCmds.push(
      `${GOOGLE_OUTLINE[0].toFixed(3)} ${GOOGLE_OUTLINE[1].toFixed(3)} ${GOOGLE_OUTLINE[2].toFixed(3)} RG 0.5 w ${marginX.toFixed(1)} ${(fy + 10).toFixed(1)} m ${(marginX + contentW).toFixed(1)} ${(fy + 10).toFixed(1)} l S`
    );
    const leftText = `${footerBase} (${generatedAt})`;
    pCmds.push(
      `BT /F1 7 Tf ${GOOGLE_SUBTLE[0].toFixed(3)} ${GOOGLE_SUBTLE[1].toFixed(3)} ${GOOGLE_SUBTLE[2].toFixed(3)} rg 1 0 0 1 ${marginX.toFixed(1)} ${fy.toFixed(1)} Tm (${toWinAnsiHexOrEscaped(truncateToWidth(leftText, contentW - 80, 7))}) Tj ET`
    );
    const pageLabel = `Página ${p + 1} de ${totalPages}`;
    const px = marginX + contentW - estimateTextWidth(pageLabel, 7);
    pCmds.push(
      `BT /F1 7 Tf ${GOOGLE_SUBTLE[0].toFixed(3)} ${GOOGLE_SUBTLE[1].toFixed(3)} ${GOOGLE_SUBTLE[2].toFixed(3)} rg 1 0 0 1 ${px.toFixed(1)} ${fy.toFixed(1)} Tm (${toWinAnsiHexOrEscaped(pageLabel)}) Tj ET`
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
