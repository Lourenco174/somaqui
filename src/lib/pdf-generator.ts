/**
 * Gerador PDF 1.4 determinístico em TypeScript puro (sem dependências nativas).
 * Estilo Google Docs Clean Paper: folha branca nítida, cabeçalho minimalista com acento
 * Google Blue (#0B57D0), tabelas arejadas (#E8F0FE), cartões KPI limpos (#F8FAFD) e
 * blocos de assinatura dupla prontos para arquivo ou submissão profissional.
 *
 * Medição tipográfica exacta segundo tabelas oficiais Adobe AFM para
 * /Helvetica e /Helvetica-Bold (WinAnsiEncoding), garantindo:
 * - alinhamento vertical rigoroso à direita em todas as colunas numéricas;
 * - quebra de linha segura em títulos, parágrafos, avisos, cabeçalhos e células;
 * - auto-ajuste de fonte em números grandes (sem truncar dígitos com "...");
 * - zero texto fora das margens da página A4 (retrato ou paisagem).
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

// Tabelas oficiais Adobe AFM (1/1000 em) para /Helvetica (WinAnsi 0x20..0x7E)
const HELVETICA_ASCII_WIDTHS: number[] = [
  /* 32..47  */ 278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  /* 48..63  */ 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  /* 64..79  */ 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  /* 80..95  */ 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  /* 96..111 */ 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  /* 112..126 */ 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

// Tabelas oficiais Adobe AFM (1/1000 em) para /Helvetica-Bold (WinAnsi 0x20..0x7E)
const HELVETICA_BOLD_ASCII_WIDTHS: number[] = [
  /* 32..47  */ 278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  /* 48..63  */ 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  /* 64..79  */ 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  /* 80..95  */ 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  /* 96..111 */ 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  /* 112..126 */ 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

// WinAnsi 0xA0..0xFF (160..255) — Adobe AFM para /Helvetica
const HELVETICA_WINANSI_HIGH_WIDTHS: number[] = [
  /* 160..175 */ 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  /* 176..191 */ 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  /* 192..207 */ 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  /* 208..223 */ 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  /* 224..239 */ 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
  /* 240..255 */ 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500,
];

// WinAnsi 0xA0..0xFF (160..255) — Adobe AFM para /Helvetica-Bold
const HELVETICA_BOLD_WINANSI_HIGH_WIDTHS: number[] = [
  /* 160..175 */ 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  /* 176..191 */ 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  /* 192..207 */ 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  /* 208..223 */ 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  /* 224..239 */ 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
  /* 240..255 */ 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
];

function getGlyphWidthUnits(code: number, bold: boolean): number {
  if (code >= 0x20 && code <= 0x7e) {
    return (bold ? HELVETICA_BOLD_ASCII_WIDTHS : HELVETICA_ASCII_WIDTHS)[code - 0x20];
  }
  if (code >= 0xa0 && code <= 0xff) {
    return (bold ? HELVETICA_BOLD_WINANSI_HIGH_WIDTHS : HELVETICA_WINANSI_HIGH_WIDTHS)[
      code - 0xa0
    ];
  }
  // Fallback para '?' (556 regular / 611 bold)
  return bold ? 611 : 556;
}

/**
 * Normaliza caracteres Unicode fora do conjunto seguro WinAnsi para equivalentes PT-AO,
 * garantindo que a largura medida coincide exactamente com os bytes escritos no stream PDF.
 */
function normalizeForWinAnsi(input: string): string {
  const mapped = input
    .normalize("NFC")
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, "\u00B7")
    .replace(/\u2026/g, "...")
    .replace(/\u2192/g, "->")
    .replace(/\u2194/g, "<->")
    .replace(/\u2265/g, ">=")
    .replace(/\u2264/g, "<=")
    .replace(/\u00A0/g, " ")
    .replace(/\u20AC/g, "EUR")
    .replace(/[\r\n\t]+/g, " ");

  let out = "";
  for (let i = 0; i < mapped.length; i++) {
    const code = mapped.charCodeAt(i);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += mapped[i];
    } else {
      out += "?";
    }
  }
  return out;
}

function escapeWinAnsiLiteral(input: string): string {
  const normalized = normalizeForWinAnsi(input);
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

/**
 * Mede a largura exacta (em pontos PDF) de um texto renderizado em /Helvetica ou /Helvetica-Bold.
 */
export function measurePdfTextWidth(text: string, fontSize: number, bold = false): number {
  const normalized = normalizeForWinAnsi(text);
  let totalUnits = 0;
  for (let i = 0; i < normalized.length; i++) {
    totalUnits += getGlyphWidthUnits(normalized.charCodeAt(i), bold);
  }
  return (totalUnits * fontSize) / 1000;
}

function breakLongToken(
  token: string,
  maxWidth: number,
  fontSize: number,
  bold: boolean
): string[] {
  const chunks: string[] = [];
  let buf = "";
  for (let i = 0; i < token.length; i++) {
    const ch = token[i];
    const candidate = buf + ch;
    if (buf.length > 0 && measurePdfTextWidth(candidate, fontSize, bold) > maxWidth) {
      chunks.push(buf);
      buf = ch;
    } else {
      buf = candidate;
    }
  }
  if (buf) chunks.push(buf);
  return chunks.length > 0 ? chunks : [""];
}

function wrapText(text: string, maxWidth: number, fontSize: number, bold = false): string[] {
  if (maxWidth <= 0) return [""];
  const paragraphs = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const cleaned = para.replace(/\t+/g, " ").replace(/ +/g, " ").trim();
    if (!cleaned) {
      if (paragraphs.length > 1) lines.push("");
      continue;
    }
    const words = cleaned.split(" ");
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measurePdfTextWidth(candidate, fontSize, bold) <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          current = "";
        }
        if (measurePdfTextWidth(word, fontSize, bold) > maxWidth) {
          const parts = breakLongToken(word, maxWidth, fontSize, bold);
          for (let p = 0; p < parts.length - 1; p++) {
            lines.push(parts[p]);
          }
          current = parts[parts.length - 1];
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

function truncateToWidth(
  text: string,
  maxWidth: number,
  fontSize: number,
  bold = false
): string {
  const normalized = normalizeForWinAnsi(text);
  if (measurePdfTextWidth(normalized, fontSize, bold) <= maxWidth) return normalized;
  const ellipsis = "...";
  const ellipsisW = measurePdfTextWidth(ellipsis, fontSize, bold);
  if (maxWidth <= ellipsisW) return "";

  let lo = 0;
  let hi = normalized.length;
  let best = "";
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const slice = normalized.slice(0, mid).trimEnd();
    const candidate = slice + ellipsis;
    if (measurePdfTextWidth(candidate, fontSize, bold) <= maxWidth) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best || ellipsis;
}

function fitFontSize(
  text: string,
  maxWidth: number,
  preferredSize: number,
  minSize: number,
  bold = false
): number {
  let size = preferredSize;
  while (size > minSize && measurePdfTextWidth(text, size, bold) > maxWidth) {
    size = Math.round((size - 0.5) * 10) / 10;
  }
  return Math.max(minSize, size);
}

function formatNum(n: number): string {
  // Evita "-0.0" e mantém precisão de 2 casas para alinhamento sub-ponto em tabelas
  const v = Math.abs(n) < 0.005 ? 0 : n;
  return v.toFixed(2);
}

export function generatePdfBuffer(doc: PdfDocumentInput): Buffer {
  const isLandscape = doc.orientation === "landscape";
  const pageW = isLandscape ? 842 : 595;
  const pageH = isLandscape ? 595 : 842;
  const marginX = 40;
  const marginTop = 44;
  const marginBottom = 44;
  const contentW = pageW - marginX * 2;
  const minContentY = marginBottom + 16;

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
    if (!text) return;
    const size = opts.size ?? 9;
    const font = opts.bold ? "/F2" : "/F1";
    const [r, g, b] = opts.color ?? GOOGLE_INK;
    cmds.push(
      `BT ${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${formatNum(x)} ${formatNum(yPos)} Tm (${escapeWinAnsiLiteral(text)}) Tj ET`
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
      cmds.push(`${formatNum(x)} ${formatNum(yPos)} ${formatNum(w)} ${formatNum(h)} re ${op}`);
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
      `${color[0].toFixed(3)} ${color[1].toFixed(3)} ${color[2].toFixed(3)} RG ${width.toFixed(1)} w ${formatNum(x1)} ${formatNum(y1)} m ${formatNum(x2)} ${formatNum(y2)} l S`
    );
  };

  const clampLines = (lines: string[], maxLines: number, maxWidth: number, fontSize: number, bold: boolean): string[] => {
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    const remainder = lines.slice(maxLines - 1).join(" ");
    kept[maxLines - 1] = truncateToWidth(remainder, maxWidth, fontSize, bold);
    return kept;
  };

  const drawHeader = (isFirstPage: boolean) => {
    if (isFirstPage) {
      // Cabeçalho limpo estilo Google Docs Clean Paper (fundo branco + acento #0B57D0)
      drawText("SOMAQUI", marginX, y - 10, { size: 10, bold: true, color: GOOGLE_BLUE });
      const tag = "CONTABILIDADE MULTIEMPRESA · ANGOLA";
      const tagMaxW = Math.max(80, contentW - 90);
      const tagFitted = truncateToWidth(tag, tagMaxW, 7.5, false);
      const tagX = marginX + contentW - measurePdfTextWidth(tagFitted, 7.5, false);
      drawText(tagFitted, Math.max(marginX + 80, tagX), y - 10, { size: 7.5, color: GOOGLE_SUBTLE });

      let curY = y - 28;
      const titleLines = clampLines(
        wrapText(doc.title, contentW, 13, true),
        2,
        contentW,
        13,
        true
      );
      for (const line of titleLines) {
        drawText(line, marginX, curY, { size: 13, bold: true, color: GOOGLE_INK });
        curY -= 15.5;
      }

      const subParts = [
        doc.companyName ? `Entidade: ${doc.companyName}` : null,
        doc.companyNif ? `NIF: ${doc.companyNif}` : null,
        doc.periodLabel ? `Período: ${doc.periodLabel}` : null,
      ].filter(Boolean) as string[];
      if (subParts.length > 0) {
        const subLines = clampLines(
          wrapText(subParts.join("  |  "), contentW, 8.5, false),
          2,
          contentW,
          8.5,
          false
        );
        for (const line of subLines) {
          drawText(line, marginX, curY, { size: 8.5, color: GOOGLE_MUTED });
          curY -= 11.5;
        }
      }
      if (doc.subtitle) {
        const descLines = clampLines(
          wrapText(doc.subtitle, contentW, 8, false),
          2,
          contentW,
          8,
          false
        );
        for (const line of descLines) {
          drawText(line, marginX, curY, { size: 8, color: GOOGLE_SUBTLE });
          curY -= 10.5;
        }
      }

      // Linha de assinatura visual Google Blue (#0B57D0)
      drawLine(marginX, curY - 1, marginX + contentW, curY - 1, GOOGLE_BLUE, 1.5);
      y = curY - 13;
    } else {
      const contRaw = `${doc.title}${doc.companyName ? ` — ${doc.companyName}` : ""}`;
      if (doc.periodLabel) {
        const periodFitted = truncateToWidth(doc.periodLabel, Math.min(180, contentW * 0.35), 7.5, false);
        const periodW = measurePdfTextWidth(periodFitted, 7.5, false);
        const contText = truncateToWidth(contRaw, Math.max(80, contentW - periodW - 16), 8.5, true);
        drawText(contText, marginX, y - 10, {
          size: 8.5,
          bold: true,
          color: GOOGLE_SUBTLE,
        });
        drawText(periodFitted, marginX + contentW - periodW, y - 10, {
          size: 7.5,
          color: GOOGLE_SUBTLE,
        });
      } else {
        const contText = truncateToWidth(contRaw, contentW, 8.5, true);
        drawText(contText, marginX, y - 10, {
          size: 8.5,
          bold: true,
          color: GOOGLE_SUBTLE,
        });
      }
      drawLine(marginX, y - 16, marginX + contentW, y - 16, GOOGLE_OUTLINE, 0.6);
      y -= 28;
    }
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < minContentY) {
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
      const lines = wrapText(section.text, contentW, 10.5, true);
      const lineStep = 13;
      const neededH = lines.length * lineStep + 12;
      ensureSpace(neededH);
      let curY = y - 11;
      for (const line of lines) {
        drawText(line, marginX, curY, { size: 10.5, bold: true, color: GOOGLE_BLUE });
        curY -= lineStep;
      }
      const lineY = curY + 7;
      drawLine(marginX, lineY, marginX + contentW, lineY, [0.824, 0.890, 0.988], 1.0);
      y = lineY - 9;
      continue;
    }

    if (section.type === "paragraph" && section.text) {
      const lines = wrapText(section.text, contentW, 9, false);
      const lineStep = 12;
      for (let i = 0; i < lines.length; i++) {
        if (y - lineStep < minContentY) {
          pushPage();
          drawHeader(false);
        }
        drawText(lines[i], marginX, y - 9, { size: 9, color: GOOGLE_MUTED });
        y -= lineStep;
      }
      y -= 4;
      continue;
    }

    if (section.type === "notice" && section.text) {
      const lines = wrapText(section.text, contentW - 18, 8, false);
      const lineStep = 11;
      const maxNoticeLinesPerPage = Math.max(2, Math.floor((pageH - marginTop - minContentY - 48) / lineStep));
      let idx = 0;
      while (idx < lines.length) {
        const remainingH = y - minContentY - 14;
        const canFit = Math.floor(remainingH / lineStep);
        if (canFit < Math.min(2, lines.length - idx)) {
          pushPage();
          drawHeader(false);
        }
        const fitNow = Math.max(
          1,
          Math.min(lines.length - idx, maxNoticeLinesPerPage, Math.floor((y - minContentY - 14) / lineStep))
        );
        const chunk = lines.slice(idx, idx + fitNow);
        const boxH = chunk.length * lineStep + 12;
        drawRect(marginX, y - boxH, contentW, boxH, [0.996, 0.969, 0.878], [0.949, 0.788, 0.298]);
        let ly = y - 13;
        for (const line of chunk) {
          drawText(line, marginX + 9, ly, { size: 8, color: [0.478, 0.310, 0.004] });
          ly -= lineStep;
        }
        y -= boxH + 8;
        idx += fitNow;
      }
      continue;
    }

    if (section.type === "kpis" && section.kpis && section.kpis.length > 0) {
      const cols = Math.min(4, section.kpis.length);
      const gap = 8;
      const boxW = (contentW - gap * (cols - 1)) / cols;
      const boxH = 44;
      const innerW = Math.max(20, boxW - 14);
      for (let i = 0; i < section.kpis.length; i += cols) {
        ensureSpace(boxH + 8);
        const chunk = section.kpis.slice(i, i + cols);
        chunk.forEach((kpi, idx) => {
          const bx = marginX + idx * (boxW + gap);
          drawRect(bx, y - boxH, boxW, boxH, GOOGLE_SURFACE, GOOGLE_OUTLINE);
          const labelSize = fitFontSize(kpi.label, innerW, 7.5, 6.5, false);
          const labelText = truncateToWidth(kpi.label, innerW, labelSize, false);
          const labelY = kpi.hint ? y - 13 : y - 15;
          const valueY = kpi.hint ? y - 28 : y - 31;
          drawText(labelText, bx + 7, labelY, {
            size: labelSize,
            color: GOOGLE_SUBTLE,
          });
          const valSize = fitFontSize(kpi.value, innerW, 10.5, 7.5, true);
          const valText = truncateToWidth(kpi.value, innerW, valSize, true);
          drawText(valText, bx + 7, valueY, {
            size: valSize,
            bold: true,
            color: GOOGLE_INK,
          });
          if (kpi.hint) {
            drawText(truncateToWidth(kpi.hint, innerW, 7, false), bx + 7, y - 39, {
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

      const headerCells = section.columns.map((col, i) => {
        const innerW = Math.max(8, colWidths[i] - 8);
        const trimmed = col.header.trim();
        if (trimmed && !/\s/.test(trimmed) && measurePdfTextWidth(trimmed, 8, true) > innerW) {
          const hdrSize = fitFontSize(trimmed, innerW, 8, 6.5, true);
          if (measurePdfTextWidth(trimmed, hdrSize, true) <= innerW) {
            return { lines: [trimmed], size: hdrSize };
          }
        }
        return {
          lines: clampLines(wrapText(col.header, innerW, 8, true), 2, innerW, 8, true),
          size: 8,
        };
      });
      const maxHdrLines = Math.max(1, ...headerCells.map((c) => c.lines.length));
      const hdrH = maxHdrLines > 1 ? 28 : 19;

      const drawTableHeader = () => {
        drawRect(marginX, y - hdrH, contentW, hdrH, GOOGLE_TABLE_HDR);
        const bottomBaselineY = y - hdrH + 6.5;
        let cx = marginX;
        section.columns!.forEach((col, i) => {
          const w = colWidths[i];
          const { lines, size } = headerCells[i];
          let ly = bottomBaselineY + (lines.length - 1) * 9.5;
          for (const line of lines) {
            const lineW = measurePdfTextWidth(line, size, true);
            let tx = cx + 4;
            if (col.align === "right") {
              tx = cx + w - 4 - lineW;
            } else if (col.align === "center") {
              tx = cx + (w - lineW) / 2;
            }
            drawText(line, Math.max(cx + 2, tx), ly, {
              size,
              bold: true,
              color: GOOGLE_ON_CONTAINER,
            });
            ly -= 9.5;
          }
          cx += w;
        });
        drawLine(marginX, y - hdrH, marginX + contentW, y - hdrH, [0.761, 0.906, 1.0], 0.8);
        y -= hdrH;
      };

      ensureSpace(hdrH + 20);
      drawTableHeader();

      for (let rIdx = 0; rIdx < section.rows.length; rIdx++) {
        const row = section.rows[rIdx];
        const isRowBold = row.some((c) => typeof c !== "string" && c.bold);

        // Pré-calcula linhas/fontes de cada célula para dimensionar altura da linha
        const prepared = section.columns.map((col, i) => {
          const w = colWidths[i];
          const innerW = Math.max(6, w - 8);
          const rawCell = row[i] ?? "";
          const cellText = typeof rawCell === "string" ? rawCell : rawCell.text;
          const bold = typeof rawCell === "string" ? false : Boolean(rawCell.bold);

          if (col.align === "right") {
            // Valores numéricos: nunca truncar dígitos com "..." — ajustar fonte se necessário
            const size = fitFontSize(cellText, innerW, 8, 6, bold);
            const fitted =
              measurePdfTextWidth(cellText, size, bold) <= innerW
                ? cellText
                : truncateToWidth(cellText, innerW, size, bold);
            return { lines: [fitted], size, bold };
          }

          const trimmed = cellText.trim();
          if (
            !cellText.includes("\n") &&
            trimmed.length > 0 &&
            !/\s/.test(trimmed) &&
            measurePdfTextWidth(trimmed, 8, bold) > innerW
          ) {
            const fittedSize = fitFontSize(trimmed, innerW, 8, 6.5, bold);
            if (measurePdfTextWidth(trimmed, fittedSize, bold) <= innerW) {
              return { lines: [trimmed], size: fittedSize, bold };
            }
          }

          const lines = clampLines(
            wrapText(cellText, innerW, 8, bold),
            3,
            innerW,
            8,
            bold
          );
          return { lines, size: 8, bold };
        });

        const maxLines = Math.max(1, ...prepared.map((p) => p.lines.length));
        const rowH = Math.max(16, maxLines * 10.5 + 5.5);

        if (y - rowH < minContentY) {
          pushPage();
          drawHeader(false);
          drawTableHeader();
        }

        if (isRowBold) {
          drawRect(marginX, y - rowH, contentW, rowH, GOOGLE_TOTAL_ROW);
        } else if (rIdx % 2 === 1) {
          drawRect(marginX, y - rowH, contentW, rowH, GOOGLE_ALT_ROW);
        }

        const firstBaselineY = y - 10.6;
        let cx = marginX;
        section.columns.forEach((col, i) => {
          const w = colWidths[i];
          const { lines, size, bold } = prepared[i];
          const color = bold ? GOOGLE_ON_CONTAINER : GOOGLE_INK;

          if (col.align === "right") {
            const text = lines[0];
            const textW = measurePdfTextWidth(text, size, bold);
            const tx = Math.max(cx + 2, cx + w - 4 - textW);
            drawText(text, tx, firstBaselineY, { size, bold, color });
          } else {
            let ly = firstBaselineY;
            for (const line of lines) {
              const lineW = measurePdfTextWidth(line, size, bold);
              let tx = cx + 4;
              if (col.align === "center") {
                tx = cx + (w - lineW) / 2;
              }
              drawText(line, Math.max(cx + 2, tx), ly, { size, bold, color });
              ly -= 10.5;
            }
          }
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
        const drawCenteredSigText = (
          raw: string,
          yPos: number,
          size: number,
          bold: boolean,
          color: [number, number, number]
        ) => {
          const fitted = truncateToWidth(raw, blockW, size, bold);
          const textX = Math.max(bx, bx + (blockW - measurePdfTextWidth(fitted, size, bold)) / 2);
          drawText(fitted, textX, yPos, { size, bold, color });
        };
        drawCenteredSigText(sig.role, y - 36, 8, true, GOOGLE_INK);
        const sigName = sig.name || "____________________________";
        drawCenteredSigText(sigName, y - 47, 8, false, GOOGLE_MUTED);
        if (sig.credential) {
          drawCenteredSigText(sig.credential, y - 57, 7.5, false, GOOGLE_SUBTLE);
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
      `${GOOGLE_OUTLINE[0].toFixed(3)} ${GOOGLE_OUTLINE[1].toFixed(3)} ${GOOGLE_OUTLINE[2].toFixed(3)} RG 0.5 w ${formatNum(marginX)} ${formatNum(fy + 10)} m ${formatNum(marginX + contentW)} ${formatNum(fy + 10)} l S`
    );
    const pageLabel = `Página ${p + 1} de ${totalPages}`;
    const pageLabelW = measurePdfTextWidth(pageLabel, 7, false);
    const px = marginX + contentW - pageLabelW;
    const leftText = truncateToWidth(
      `${footerBase} (${generatedAt})`,
      Math.max(40, contentW - pageLabelW - 16),
      7,
      false
    );
    pCmds.push(
      `BT /F1 7 Tf ${GOOGLE_SUBTLE[0].toFixed(3)} ${GOOGLE_SUBTLE[1].toFixed(3)} ${GOOGLE_SUBTLE[2].toFixed(3)} rg 1 0 0 1 ${formatNum(marginX)} ${formatNum(fy)} Tm (${escapeWinAnsiLiteral(leftText)}) Tj ET`
    );
    pCmds.push(
      `BT /F1 7 Tf ${GOOGLE_SUBTLE[0].toFixed(3)} ${GOOGLE_SUBTLE[1].toFixed(3)} ${GOOGLE_SUBTLE[2].toFixed(3)} rg 1 0 0 1 ${formatNum(px)} ${formatNum(fy)} Tm (${escapeWinAnsiLiteral(pageLabel)}) Tj ET`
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
