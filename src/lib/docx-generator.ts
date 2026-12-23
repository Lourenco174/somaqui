import zlib from "node:zlib";
import type { PdfDocumentInput, PdfSection, PdfTableColumn } from "@/lib/pdf-generator";

export type DocxSection = PdfSection & { pageBreakBefore?: boolean };

export interface DocxDocumentInput extends Omit<PdfDocumentInput, "sections"> {
  sections: DocxSection[];
}

// Paleta Google Docs Clean Paper / Material Design 3
const HEX_BLUE = "0B57D0";
const HEX_ON_CONTAINER = "001D35";
const HEX_INK = "1F1F1F";
const HEX_MUTED = "444746";
const HEX_SUBTLE = "5F6368";
const HEX_SURFACE = "F8FAFD";
const HEX_TABLE_HDR = "E8F0FE";
const HEX_TOTAL_ROW = "F0F4F9";
const HEX_ALT_ROW = "FAFBFD";
const HEX_OUTLINE = "DADCE0";
const HEX_DIVIDER = "E8EAED";
const HEX_BORDER_HDR = "C2E7FF";
const HEX_NOTICE_BG = "FEF7E0";
const HEX_NOTICE_BORDER = "F9AB00";

function escapeXml(value: string): string {
  // Remove caracteres de controlo inválidos em XML 1.0 (preserva \t, \n, \r)
  const sanitized = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  return sanitized
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlTextRun(
  text: string,
  opts: {
    bold?: boolean;
    italic?: boolean;
    color?: string;
    sizeHalfPt?: number; // 20 = 10pt, 22 = 11pt, 18 = 9pt
    font?: string;
  } = {}
): string {
  const font = opts.font ?? "Calibri";
  const color = opts.color ?? HEX_INK;
  const size = opts.sizeHalfPt ?? 19;
  const rPr = [
    `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>`,
    opts.bold ? "<w:b/><w:bCs/>" : "",
    opts.italic ? "<w:i/><w:iCs/>" : "",
    `<w:color w:val="${color}"/>`,
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
  ].join("");

  const parts = text.split(/\r?\n/);
  const content = parts
    .map((part, idx) => {
      const br = idx > 0 ? "<w:br/>" : "";
      return `${br}<w:t xml:space="preserve">${escapeXml(part)}</w:t>`;
    })
    .join("");
  return `<w:r><w:rPr>${rPr}</w:rPr>${content}</w:r>`;
}

function normalizeColumnWidths(columns: PdfTableColumn[], totalTwips: number): number[] {
  const raw = columns.map((c) => Math.max(20, c.width || 80));
  const sum = raw.reduce((s, v) => s + v, 0) || 1;
  const scaled = raw.map((w) => Math.max(360, Math.round((w / sum) * totalTwips)));
  const diff = totalTwips - scaled.reduce((s, v) => s + v, 0);
  if (scaled.length > 0 && diff !== 0) {
    // Ajusta a coluna mais larga para somar exactamente totalTwips
    let maxIdx = 0;
    for (let i = 1; i < scaled.length; i++) {
      if (scaled[i] > scaled[maxIdx]) maxIdx = i;
    }
    scaled[maxIdx] = Math.max(360, scaled[maxIdx] + diff);
  }
  return scaled;
}

function alignToWord(align?: "left" | "right" | "center"): string {
  if (align === "right") return "right";
  if (align === "center") return "center";
  return "left";
}

function renderHeading(text: string, pageBreakBefore?: boolean): string {
  const pb = pageBreakBefore ? "<w:pageBreakBefore/>" : "";
  return `<w:p><w:pPr>${pb}<w:keepNext/><w:spacing w:before="220" w:after="100"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="${HEX_BORDER_HDR}"/></w:pBdr></w:pPr>${xmlTextRun(
    text,
    { bold: true, color: HEX_BLUE, sizeHalfPt: 23 }
  )}</w:p>`;
}

function renderParagraph(text: string, pageBreakBefore?: boolean): string {
  const pb = pageBreakBefore ? "<w:pageBreakBefore/>" : "";
  const paragraphs = text.split(/\r?\n/);
  return paragraphs
    .map(
      (line, idx) =>
        `<w:p><w:pPr>${idx === 0 ? pb : ""}<w:spacing w:before="40" w:after="80" w:line="260" w:lineRule="auto"/></w:pPr>${xmlTextRun(
          line,
          { color: HEX_INK, sizeHalfPt: 18 }
        )}</w:p>`
    )
    .join("");
}

function renderNotice(text: string, contentWidthTwips: number, pageBreakBefore?: boolean): string {
  const pb = pageBreakBefore ? `<w:p><w:r><w:br w:type="page"/></w:r></w:p>` : "";
  return `${pb}<w:tbl>
  <w:tblPr>
    <w:tblW w:w="${contentWidthTwips}" w:type="dxa"/>
    <w:tblLayout w:type="fixed"/>
    <w:tblBorders>
      <w:top w:val="single" w:sz="4" w:space="0" w:color="FDE293"/>
      <w:left w:val="single" w:sz="24" w:space="0" w:color="${HEX_NOTICE_BORDER}"/>
      <w:bottom w:val="single" w:sz="4" w:space="0" w:color="FDE293"/>
      <w:right w:val="single" w:sz="4" w:space="0" w:color="FDE293"/>
    </w:tblBorders>
    <w:tblCellMar>
      <w:top w:w="100" w:type="dxa"/>
      <w:left w:w="160" w:type="dxa"/>
      <w:bottom w:w="100" w:type="dxa"/>
      <w:right w:w="160" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
  <w:tblGrid><w:gridCol w:w="${contentWidthTwips}"/></w:tblGrid>
  <w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc>
    <w:tcPr><w:tcW w:w="${contentWidthTwips}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${HEX_NOTICE_BG}"/></w:tcPr>
    <w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>${xmlTextRun(text, { color: "5F370E", sizeHalfPt: 17 })}</w:p>
  </w:tc></w:tr>
</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="80"/></w:pPr></w:p>`;
}

function renderKpis(
  kpis: Array<{ label: string; value: string; hint?: string }>,
  contentWidthTwips: number,
  pageBreakBefore?: boolean
): string {
  if (kpis.length === 0) return "";
  const pb = pageBreakBefore ? `<w:p><w:r><w:br w:type="page"/></w:r></w:p>` : "";
  const cols = kpis.length;
  const colW = Math.floor(contentWidthTwips / cols);
  const grid = kpis
    .map((_, i) => `<w:gridCol w:w="${i === cols - 1 ? contentWidthTwips - colW * (cols - 1) : colW}"/>`)
    .join("");

  const cells = kpis
    .map((k, i) => {
      const w = i === cols - 1 ? contentWidthTwips - colW * (cols - 1) : colW;
      const hint = k.hint
        ? `<w:p><w:pPr><w:spacing w:before="20" w:after="0"/></w:pPr>${xmlTextRun(k.hint, { color: HEX_SUBTLE, sizeHalfPt: 14 })}</w:p>`
        : "";
      return `<w:tc>
        <w:tcPr>
          <w:tcW w:w="${w}" w:type="dxa"/>
          <w:shd w:val="clear" w:color="auto" w:fill="${HEX_SURFACE}"/>
          <w:tcBorders>
            <w:top w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
            <w:left w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
            <w:bottom w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
            <w:right w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
          </w:tcBorders>
          <w:tcMar>
            <w:top w:w="90" w:type="dxa"/>
            <w:left w:w="120" w:type="dxa"/>
            <w:bottom w:w="90" w:type="dxa"/>
            <w:right w:w="120" w:type="dxa"/>
          </w:tcMar>
          <w:vAlign w:val="center"/>
        </w:tcPr>
        <w:p><w:pPr><w:spacing w:before="0" w:after="30"/></w:pPr>${xmlTextRun(k.label, { color: HEX_SUBTLE, sizeHalfPt: 15 })}</w:p>
        <w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>${xmlTextRun(k.value, { bold: true, color: HEX_ON_CONTAINER, sizeHalfPt: 20 })}</w:p>
        ${hint}
      </w:tc>`;
    })
    .join("");

  return `${pb}<w:tbl>
  <w:tblPr>
    <w:tblW w:w="${contentWidthTwips}" w:type="dxa"/>
    <w:tblLayout w:type="fixed"/>
    <w:tblBorders>
      <w:top w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
      <w:left w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
      <w:bottom w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
      <w:right w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
      <w:insideV w:val="single" w:sz="4" w:space="0" w:color="${HEX_OUTLINE}"/>
    </w:tblBorders>
  </w:tblPr>
  <w:tblGrid>${grid}</w:tblGrid>
  <w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>
</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="100"/></w:pPr></w:p>`;
}

function renderTable(
  columns: PdfTableColumn[],
  rows: Array<Array<string | { text: string; bold?: boolean }>>,
  contentWidthTwips: number,
  pageBreakBefore?: boolean
): string {
  if (columns.length === 0) return "";
  const pb = pageBreakBefore ? `<w:p><w:r><w:br w:type="page"/></w:r></w:p>` : "";
  const colWidths = normalizeColumnWidths(columns, contentWidthTwips);
  const grid = colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join("");
  const fontSize = columns.length >= 8 ? 14 : columns.length >= 6 ? 15 : 16;

  const headerCells = columns
    .map(
      (col, idx) => `<w:tc>
      <w:tcPr>
        <w:tcW w:w="${colWidths[idx]}" w:type="dxa"/>
        <w:shd w:val="clear" w:color="auto" w:fill="${HEX_TABLE_HDR}"/>
        <w:vAlign w:val="center"/>
      </w:tcPr>
      <w:p><w:pPr><w:jc w:val="${alignToWord(col.align)}"/><w:spacing w:before="20" w:after="20"/></w:pPr>${xmlTextRun(
        col.header,
        { bold: true, color: HEX_ON_CONTAINER, sizeHalfPt: fontSize }
      )}</w:p>
    </w:tc>`
    )
    .join("");

  const bodyRows = rows
    .map((row, rIdx) => {
      const normalizedCells = columns.map((_, cIdx) => {
        const raw = row[cIdx];
        if (typeof raw === "string") return { text: raw, bold: false };
        if (raw && typeof raw === "object") return { text: raw.text ?? "", bold: Boolean(raw.bold) };
        return { text: "", bold: false };
      });
      const nonEmpty = normalizedCells.filter((c) => c.text.trim() !== "");
      const isRowBold = nonEmpty.length > 0 && nonEmpty.every((c) => c.bold);
      const isSectionLike =
        normalizedCells.length > 1 &&
        normalizedCells[0].bold &&
        normalizedCells.slice(1).every((c) => c.text.trim() === "");

      const fill = isRowBold
        ? HEX_TOTAL_ROW
        : rIdx % 2 === 1
        ? HEX_ALT_ROW
        : "FFFFFF";

      const cellsXml = normalizedCells
        .map(
          (cell, cIdx) => `<w:tc>
          <w:tcPr>
            <w:tcW w:w="${colWidths[cIdx]}" w:type="dxa"/>
            <w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>
            ${
              isRowBold
                ? `<w:tcBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="${HEX_BLUE}"/><w:bottom w:val="single" w:sz="8" w:space="0" w:color="${HEX_BLUE}"/></w:tcBorders>`
                : ""
            }
            <w:vAlign w:val="center"/>
          </w:tcPr>
          <w:p><w:pPr><w:jc w:val="${alignToWord(columns[cIdx]?.align)}"/><w:spacing w:before="20" w:after="20"/></w:pPr>${xmlTextRun(
            cell.text,
            {
              bold: cell.bold,
              color: isSectionLike ? HEX_BLUE : isRowBold ? HEX_ON_CONTAINER : HEX_INK,
              sizeHalfPt: fontSize,
            }
          )}</w:p>
        </w:tc>`
        )
        .join("");

      return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellsXml}</w:tr>`;
    })
    .join("");

  return `${pb}<w:tbl>
  <w:tblPr>
    <w:tblW w:w="${contentWidthTwips}" w:type="dxa"/>
    <w:tblLayout w:type="fixed"/>
    <w:tblBorders>
      <w:top w:val="single" w:sz="6" w:space="0" w:color="${HEX_BORDER_HDR}"/>
      <w:left w:val="none"/>
      <w:bottom w:val="single" w:sz="6" w:space="0" w:color="${HEX_OUTLINE}"/>
      <w:right w:val="none"/>
      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="${HEX_DIVIDER}"/>
      <w:insideV w:val="none"/>
    </w:tblBorders>
    <w:tblCellMar>
      <w:top w:w="55" w:type="dxa"/>
      <w:left w:w="80" w:type="dxa"/>
      <w:bottom w:w="55" w:type="dxa"/>
      <w:right w:w="80" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
  <w:tblGrid>${grid}</w:tblGrid>
  <w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${headerCells}</w:tr>
  ${bodyRows}
</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="100"/></w:pPr></w:p>`;
}

function renderSignatures(
  signatures: Array<{ role: string; name: string; credential?: string }>,
  contentWidthTwips: number
): string {
  if (signatures.length === 0) return "";
  const count = signatures.length;
  const colW = Math.floor(contentWidthTwips / count);
  const grid = signatures
    .map((_, i) => `<w:gridCol w:w="${i === count - 1 ? contentWidthTwips - colW * (count - 1) : colW}"/>`)
    .join("");

  const cells = signatures
    .map((sig, i) => {
      const w = i === count - 1 ? contentWidthTwips - colW * (count - 1) : colW;
      const cred = sig.credential
        ? `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="10" w:after="0"/></w:pPr>${xmlTextRun(sig.credential, { color: HEX_SUBTLE, sizeHalfPt: 15 })}</w:p>`
        : "";
      return `<w:tc>
        <w:tcPr>
          <w:tcW w:w="${w}" w:type="dxa"/>
          <w:tcMar>
            <w:top w:w="220" w:type="dxa"/>
            <w:left w:w="220" w:type="dxa"/>
            <w:bottom w:w="60" w:type="dxa"/>
            <w:right w:w="220" w:type="dxa"/>
          </w:tcMar>
        </w:tcPr>
        <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="240" w:after="60"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${HEX_SUBTLE}"/></w:pBdr></w:pPr></w:p>
        <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="10"/></w:pPr>${xmlTextRun(sig.role, { bold: true, color: HEX_INK, sizeHalfPt: 17 })}</w:p>
        <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/></w:pPr>${xmlTextRun(sig.name, { color: HEX_MUTED, sizeHalfPt: 16 })}</w:p>
        ${cred}
      </w:tc>`;
    })
    .join("");

  return `<w:p><w:pPr><w:spacing w:before="160" w:after="40"/></w:pPr></w:p>
<w:tbl>
  <w:tblPr>
    <w:tblW w:w="${contentWidthTwips}" w:type="dxa"/>
    <w:tblLayout w:type="fixed"/>
    <w:tblBorders>
      <w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>
      <w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>
    </w:tblBorders>
  </w:tblPr>
  <w:tblGrid>${grid}</w:tblGrid>
  <w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>
</w:tbl>`;
}

// ============================================================================
// Empacotador ZIP mínimo (Deflate + CRC32 IEEE) usando bytes UTF-8 exactos
// ============================================================================
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed);
    const crc = crc32(uncompressed);

    // Local File Header (30 bytes + name)
    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0); // signature
    localHdr.writeUInt16LE(20, 4); // version needed (2.0)
    localHdr.writeUInt16LE(0x0800, 6); // general purpose bit flag (UTF-8)
    localHdr.writeUInt16LE(8, 8); // compression method: deflate
    localHdr.writeUInt16LE(0, 10); // mod time
    localHdr.writeUInt16LE(0x5421, 12); // mod date
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compressed.length, 18);
    localHdr.writeUInt32LE(uncompressed.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28); // extra len

    localParts.push(localHdr, nameBuf, compressed);

    // Central Directory File Header (46 bytes + name)
    const cdHdr = Buffer.alloc(46);
    cdHdr.writeUInt32LE(0x02014b50, 0); // signature
    cdHdr.writeUInt16LE(20, 4); // version made by
    cdHdr.writeUInt16LE(20, 6); // version needed
    cdHdr.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdHdr.writeUInt16LE(8, 10); // deflate
    cdHdr.writeUInt16LE(0, 12); // mod time
    cdHdr.writeUInt16LE(0x5421, 14); // mod date
    cdHdr.writeUInt32LE(crc, 16);
    cdHdr.writeUInt32LE(compressed.length, 20);
    cdHdr.writeUInt32LE(uncompressed.length, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt16LE(0, 30); // extra len
    cdHdr.writeUInt16LE(0, 32); // comment len
    cdHdr.writeUInt16LE(0, 34); // disk number start
    cdHdr.writeUInt16LE(0, 36); // internal attrs
    cdHdr.writeUInt32LE(0, 38); // external attrs
    cdHdr.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(cdHdr, nameBuf);

    offset += localHdr.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk num
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDir, eocd]);
}

/**
 * Gera um ficheiro Microsoft Word (.docx) real e 100% editável (OpenXML ECMA-376)
 * sem dependências nativas. Suporta A4 retrato e paisagem, cabeçalhos, rodapés com
 * numeração de páginas, KPIs, tabelas repetíveis, quebras de página e assinaturas.
 */
export function generateDocxBuffer(input: DocxDocumentInput): Buffer {
  const isLandscape = input.orientation === "landscape";
  const pageW = isLandscape ? 16838 : 11906;
  const pageH = isLandscape ? 11906 : 16838;
  const margin = isLandscape ? 907 : 1134; // ~1.6cm landscape / 2cm portrait
  const contentWidth = pageW - margin * 2;

  const metaParts: string[] = [];
  if (input.companyName) metaParts.push(`Entidade: ${input.companyName}`);
  if (input.companyNif) metaParts.push(`NIF: ${input.companyNif}`);
  if (input.periodLabel) metaParts.push(`Período: ${input.periodLabel}`);
  metaParts.push(
    `Emitido em ${new Intl.DateTimeFormat("pt-AO", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date())}`
  );

  // Cabeçalho principal da folha (editável)
  const titleBlock = [
    `<w:p><w:pPr><w:spacing w:before="0" w:after="40"/></w:pPr>${xmlTextRun("SOMAQUI · Contabilidade Multiempresa Angola", {
      bold: true,
      color: HEX_BLUE,
      sizeHalfPt: 15,
    })}</w:p>`,
    `<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr>${xmlTextRun(input.title, {
      bold: true,
      color: HEX_ON_CONTAINER,
      sizeHalfPt: 30,
    })}</w:p>`,
    input.subtitle
      ? `<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr>${xmlTextRun(input.subtitle, {
          color: HEX_MUTED,
          sizeHalfPt: 18,
        })}</w:p>`
      : "",
    `<w:p><w:pPr><w:spacing w:before="0" w:after="160"/><w:pBdr><w:bottom w:val="single" w:sz="18" w:space="6" w:color="${HEX_BLUE}"/></w:pBdr></w:pPr>${xmlTextRun(
      metaParts.join("  ·  "),
      { color: HEX_SUBTLE, sizeHalfPt: 16 }
    )}</w:p>`,
  ].join("");

  const bodyParts: string[] = [titleBlock];

  for (const section of input.sections) {
    if (section.type === "heading" && section.text) {
      bodyParts.push(renderHeading(section.text, section.pageBreakBefore));
    } else if (section.type === "paragraph" && section.text) {
      bodyParts.push(renderParagraph(section.text, section.pageBreakBefore));
    } else if (section.type === "notice" && section.text) {
      bodyParts.push(renderNotice(section.text, contentWidth, section.pageBreakBefore));
    } else if (section.type === "kpis" && section.kpis) {
      bodyParts.push(renderKpis(section.kpis, contentWidth, section.pageBreakBefore));
    } else if (section.type === "table" && section.columns && section.rows) {
      bodyParts.push(
        renderTable(section.columns, section.rows, contentWidth, section.pageBreakBefore)
      );
    } else if (section.type === "signatures" && section.signatures) {
      bodyParts.push(renderSignatures(section.signatures, contentWidth));
    } else if (section.type === "spacer") {
      const twips = Math.max(40, Math.round((section.height ?? 12) * 14));
      bodyParts.push(`<w:p><w:pPr><w:spacing w:before="${twips}" w:after="0"/></w:pPr></w:p>`);
    }
  }

  const headerText = [input.companyName, input.companyNif ? `NIF ${input.companyNif}` : "", input.title]
    .filter(Boolean)
    .join("  ·  ");
  const footerLeft = input.footerNote ?? "SOMAQUI · Um produto DISRUPTA · Documento editável (.docx)";

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:color w:val="${HEX_INK}"/>
        <w:sz w:val="19"/><w:szCs w:val="19"/>
        <w:lang w:val="pt-PT"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr><w:spacing w:after="60" w:line="250" w:lineRule="auto"/></w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
</w:styles>`;

  const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:pPr><w:jc w:val="right"/><w:spacing w:after="40"/><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="2" w:color="${HEX_DIVIDER}"/></w:pBdr></w:pPr>${xmlTextRun(
    headerText,
    { color: HEX_SUBTLE, sizeHalfPt: 14 }
  )}</w:p>
</w:hdr>`;

  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:spacing w:before="40"/>
      <w:pBdr><w:top w:val="single" w:sz="4" w:space="2" w:color="${HEX_DIVIDER}"/></w:pBdr>
      <w:tabs><w:tab w:val="right" w:pos="${contentWidth}"/></w:tabs>
    </w:pPr>
    ${xmlTextRun(footerLeft, { color: HEX_SUBTLE, sizeHalfPt: 14 })}
    <w:r><w:tab/></w:r>
    ${xmlTextRun("Página ", { color: HEX_SUBTLE, sizeHalfPt: 14 })}
    <w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="${HEX_SUBTLE}"/><w:sz w:val="14"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="${HEX_SUBTLE}"/><w:sz w:val="14"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="${HEX_SUBTLE}"/><w:sz w:val="14"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>
    ${xmlTextRun(" de ", { color: HEX_SUBTLE, sizeHalfPt: 14 })}
    <w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="${HEX_SUBTLE}"/><w:sz w:val="14"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="${HEX_SUBTLE}"/><w:sz w:val="14"/></w:rPr><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="${HEX_SUBTLE}"/><w:sz w:val="14"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>
  </w:p>
</w:ftr>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyParts.join("\n")}
    <w:sectPr>
      <w:headerReference w:type="default" r:id="rId2"/>
      <w:footerReference w:type="default" r:id="rId3"/>
      <w:pgSz w:w="${pageW}" w:h="${pageH}"${isLandscape ? ' w:orient="landscape"' : ""}/>
      <w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="450" w:footer="450" w:gutter="0"/>
      <w:titlePg/>
    </w:sectPr>
  </w:body>
</w:document>`;

  return buildZipBuffer([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypesXml, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRelsXml, "utf8") },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(docRelsXml, "utf8") },
    { name: "word/styles.xml", data: Buffer.from(stylesXml, "utf8") },
    { name: "word/header1.xml", data: Buffer.from(headerXml, "utf8") },
    { name: "word/footer1.xml", data: Buffer.from(footerXml, "utf8") },
    { name: "word/document.xml", data: Buffer.from(documentXml, "utf8") },
  ]);
}
