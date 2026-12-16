import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import jsQR from "jsqr";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { formatKz } from "@/lib/money";

export type ExtractionMethod =
  | "QR_AGT"
  | "PDF_TEXT"
  | "OCR_TESSERACT"
  | "OCR_VISION"
  | "TEXT_PARSER"
  | "FILENAME_HEURISTIC";

export interface ExtractedInvoiceFields {
  supplierNif: { value: string | null; confidence: number };
  supplierName: { value: string | null; confidence: number };
  invoiceNumber: { value: string | null; confidence: number };
  series: { value: string | null; confidence: number };
  issueDate: { value: string | null; confidence: number };
  baseMinor: { value: number | null; confidence: number };
  vatRatePct: { value: number | null; confidence: number };
  vatMinor: { value: number | null; confidence: number };
  totalMinor: { value: number | null; confidence: number };
  suggestedWithholding: string | null;
  arithmeticMismatch: boolean;
  arithmeticNote: string;
  overallConfidence: number;
  extractionMethod: ExtractionMethod;
  fieldsNeedingReview: string[];
  rawTextPreview?: string;
  ocrTimedOut?: boolean;
}

export function parseKzNumberToMinor(raw: string): number | null {
  if (!raw) return null;
  // Limpa espaços (incluindo NBSP/narrow NBSP/thin space), apóstrofos, símbolos monetários e ruído OCR
  let clean = raw
    .replace(/[\u00A0\u202F\u2009\u2007\s']+/g, "")
    .replace(/(?:KZ|AOA|AKZ)/gi, "")
    .replace(/[^0-9.,]/g, "")
    .replace(/[.,]+$/, "");
  if (!clean) return null;

  // Caso formato PT/AO ou EN com ambos separadores: 1.055.000,00 ou 1,055,000.00
  if (clean.includes(",") && clean.includes(".")) {
    if (clean.lastIndexOf(",") > clean.lastIndexOf(".")) {
      const parts = clean.replace(/\./g, "").split(",");
      if (parts.length === 2) {
        clean = `${parts[0]}.${parts[1]}`;
      } else if (parts[parts.length - 1].length <= 2) {
        clean = `${parts.slice(0, -1).join("")}.${parts[parts.length - 1]}`;
      } else {
        clean = parts.join("");
      }
    } else {
      const parts = clean.replace(/,/g, "").split(".");
      if (parts.length === 2) {
        clean = `${parts[0]}.${parts[1]}`;
      } else if (parts[parts.length - 1].length <= 2) {
        clean = `${parts.slice(0, -1).join("")}.${parts[parts.length - 1]}`;
      } else {
        clean = parts.join("");
      }
    }
  } else if (clean.includes(",")) {
    // 100000,00 vs 114,000 (milhar) vs 114,000,00 (OCR) vs 114000,000 (3 decimais)
    const parts = clean.split(",");
    if (parts.length === 2) {
      if (parts[1].length <= 2) {
        clean = `${parts[0]}.${parts[1]}`;
      } else if (
        parts[1].length === 3 &&
        parts[0].length >= 1 &&
        parts[0].length <= 3 &&
        !/^0+$/.test(parts[0])
      ) {
        clean = `${parts[0]}${parts[1]}`;
      } else {
        clean = `${parts[0]}.${parts[1]}`;
      }
    } else if (
      parts[parts.length - 1].length <= 2 &&
      parts.slice(1, -1).every((p) => p.length === 3)
    ) {
      clean = `${parts.slice(0, -1).join("")}.${parts[parts.length - 1]}`;
    } else {
      clean = parts.join("");
    }
  } else if (clean.includes(".")) {
    // Pontos de milhar (ex.: 1.055.000 ou 114.000) vs ponto decimal (ex.: 114000.00 ou 114000.000)
    const parts = clean.split(".");
    if (parts.length === 2) {
      if (parts[1].length <= 2) {
        clean = `${parts[0]}.${parts[1]}`;
      } else if (
        parts[1].length === 3 &&
        parts[0].length >= 1 &&
        parts[0].length <= 3 &&
        !/^0+$/.test(parts[0])
      ) {
        clean = `${parts[0]}${parts[1]}`;
      } else {
        clean = `${parts[0]}.${parts[1]}`;
      }
    } else if (
      parts[parts.length - 1].length <= 2 &&
      parts.slice(1, -1).every((p) => p.length === 3)
    ) {
      clean = `${parts.slice(0, -1).join("")}.${parts[parts.length - 1]}`;
    } else if (parts.slice(1).every((p) => p.length === 3)) {
      clean = parts.join("");
    } else {
      clean = `${parts.slice(0, -1).join("")}.${parts[parts.length - 1]}`;
    }
  }

  const n = Number(clean);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/**
 * Tenta descodificar um QR Code real a partir dos pixéis de uma imagem PNG ou JPEG.
 */
export function decodeQrFromImageBuffer(buffer: Buffer, mimeType: string): string | null {
  try {
    let data: Uint8ClampedArray;
    let width: number;
    let height: number;

    if (mimeType === "image/png") {
      const parsed = PNG.sync.read(buffer);
      data = new Uint8ClampedArray(parsed.data.buffer, parsed.data.byteOffset, parsed.data.byteLength);
      width = parsed.width;
      height = parsed.height;
    } else if (mimeType === "image/jpeg" || mimeType === "image/jpg") {
      const parsed = jpeg.decode(buffer, { useTArray: true });
      data = new Uint8ClampedArray(parsed.data.buffer, parsed.data.byteOffset, parsed.data.byteLength);
      width = parsed.width;
      height = parsed.height;
    } else {
      return null;
    }

    const code = jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
    return code?.data?.trim() || null;
  } catch {
    return null;
  }
}

const WIN_ANSI_HIGH_MAP: Record<number, string> = {
  0x80: "€",
  0x82: "‚",
  0x84: "„",
  0x85: "…",
  0x91: "‘",
  0x92: "’",
  0x93: "“",
  0x94: "”",
  0x95: "•",
  0x96: "–",
  0x97: "—",
};

function decodeWinAnsiCode(code: number): string {
  if (code >= 0x80 && code <= 0x9f) {
    return WIN_ANSI_HIGH_MAP[code] ?? " ";
  }
  return String.fromCharCode(code);
}

/**
 * Descodifica uma string literal PDF `(...)` respeitando parênteses aninhados,
 * escapes (`\(`, `\)`, `\\`, `\n`, `\r`, `\t`) e códigos octais WinAnsi (`\347`).
 */
function readPdfLiteralString(src: string, openParenIdx: number): { value: string; nextIdx: number } {
  let out = "";
  let depth = 1;
  let i = openParenIdx + 1;
  const len = src.length;

  while (i < len && depth > 0) {
    const ch = src[i];
    if (ch === "\\") {
      i++;
      if (i >= len) break;
      const esc = src[i];
      if (esc === "\r") {
        if (src[i + 1] === "\n") i++;
        i++;
      } else if (esc === "\n") {
        i++;
      } else if (esc === "n") {
        out += "\n";
        i++;
      } else if (esc === "r") {
        out += "\r";
        i++;
      } else if (esc === "t") {
        out += "\t";
        i++;
      } else if (esc === "b") {
        out += "\b";
        i++;
      } else if (esc === "f") {
        out += "\f";
        i++;
      } else if (esc >= "0" && esc <= "7") {
        let oct = esc;
        if (i + 1 < len && src[i + 1] >= "0" && src[i + 1] <= "7") {
          oct += src[i + 1];
          i++;
          if (i + 1 < len && src[i + 1] >= "0" && src[i + 1] <= "7") {
            oct += src[i + 1];
            i++;
          }
        }
        out += decodeWinAnsiCode(parseInt(oct, 8) & 0xff);
        i++;
      } else {
        out += esc;
        i++;
      }
    } else if (ch === "(") {
      depth++;
      out += "(";
      i++;
    } else if (ch === ")") {
      depth--;
      if (depth > 0) out += ")";
      i++;
    } else {
      const code = src.charCodeAt(i);
      out += code >= 0x80 && code <= 0x9f ? decodeWinAnsiCode(code) : ch;
      i++;
    }
  }
  return { value: out, nextIdx: i };
}

function isReadablePdfLine(line: string): boolean {
  if (!line || line.length < 2) return false;
  let printable = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || c === 0x20ac || c === 0x2013 || c === 0x2014) {
      printable++;
    }
  }
  return printable / line.length >= 0.85 && /[A-Za-z0-9]/.test(line);
}

/**
 * Extrai linhas de texto directamente de um content stream PDF (operadores `Tj`, `TJ`, `'`, `"`),
 * sem aplicar recorte de `MediaBox` (ao contrário de `pdf.js` `getTextContent()`, que descarta
 * glifos cujo `x` ultrapasse a margem direita da página).
 */
function extractLinesFromPdfContentStream(content: string): string[] {
  const lines: string[] = [];
  let curLine = "";
  let lastStr: string | null = null;
  let lastArrayText: string | null = null;
  const recentNums: number[] = [];
  let lastTmY: number | null = null;

  const flushLine = () => {
    const norm = curLine.replace(/[\u00A0\u202F\u2009\u2007\t ]+/g, " ").trim();
    if (isReadablePdfLine(norm)) {
      lines.push(norm);
    }
    curLine = "";
  };

  let i = 0;
  const len = content.length;

  while (i < len) {
    const ch = content[i];

    // Ignora comentários PDF
    if (ch === "%") {
      while (i < len && content[i] !== "\n" && content[i] !== "\r") i++;
      continue;
    }

    // Espaços em branco
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\0") {
      i++;
      continue;
    }

    // String literal (...)
    if (ch === "(") {
      const { value, nextIdx } = readPdfLiteralString(content, i);
      lastStr = value;
      i = nextIdx;
      continue;
    }

    // Array [...] (ex.: argumentos de TJ)
    if (ch === "[") {
      i++;
      let arrText = "";
      let depth = 1;
      while (i < len && depth > 0) {
        const ac = content[i];
        if (ac === "(") {
          const { value, nextIdx } = readPdfLiteralString(content, i);
          arrText += value;
          i = nextIdx;
        } else if (ac === "[") {
          depth++;
          i++;
        } else if (ac === "]") {
          depth--;
          i++;
        } else if (ac === "<") {
          // Hex string ou dict dentro do array
          const close = content.indexOf(">", i + 1);
          i = close === -1 ? len : close + 1;
        } else if (ac === "-" || ac === "+" || (ac >= "0" && ac <= "9") || ac === ".") {
          let j = i + 1;
          while (j < len && ((content[j] >= "0" && content[j] <= "9") || content[j] === ".")) j++;
          const num = Number(content.slice(i, j));
          // Deslocamento horizontal negativo significativo em TJ representa espaço entre palavras
          if (Number.isFinite(num) && num <= -180 && arrText.length > 0 && !/\s$/.test(arrText)) {
            arrText += " ";
          }
          i = j;
        } else {
          i++;
        }
      }
      lastArrayText = arrText;
      continue;
    }

    // Dicionário << ... >> ou hex string <...>
    if (ch === "<") {
      if (content[i + 1] === "<") {
        const close = content.indexOf(">>", i + 2);
        i = close === -1 ? len : close + 2;
      } else {
        const close = content.indexOf(">", i + 1);
        i = close === -1 ? len : close + 1;
      }
      continue;
    }

    // Nome PDF /Font
    if (ch === "/") {
      i++;
      while (i < len && !/[\s()<>[\]{}/%]/.test(content[i])) i++;
      continue;
    }

    // Número
    if (ch === "-" || ch === "+" || ch === "." || (ch >= "0" && ch <= "9")) {
      let j = i + 1;
      while (j < len && ((content[j] >= "0" && content[j] <= "9") || content[j] === ".")) j++;
      const num = Number(content.slice(i, j));
      if (Number.isFinite(num)) {
        recentNums.push(num);
        if (recentNums.length > 6) recentNums.shift();
      }
      i = j;
      continue;
    }

    // Operadores de aspas simples/duplas (' e ")
    if (ch === "'" || ch === '"') {
      flushLine();
      if (lastStr !== null) {
        curLine += lastStr;
        lastStr = null;
      }
      i++;
      continue;
    }

    // Operador textual (BT, ET, Tj, TJ, Td, TD, Tm, T*, etc.)
    let j = i;
    while (j < len && !/[\s()<>[\]{}/%]/.test(content[j])) j++;
    const op = content.slice(i, j);
    i = j;

    if (op === "BT") {
      flushLine();
      lastTmY = null;
      recentNums.length = 0;
    } else if (op === "ET") {
      flushLine();
      lastTmY = null;
      recentNums.length = 0;
    } else if (op === "T*") {
      flushLine();
    } else if (op === "Td" || op === "TD") {
      const ty = recentNums.length >= 2 ? recentNums[recentNums.length - 1] : 0;
      const tx = recentNums.length >= 2 ? recentNums[recentNums.length - 2] : 0;
      if (Math.abs(ty) > 0.5) {
        flushLine();
      } else if (tx > 2 && curLine.length > 0 && !/\s$/.test(curLine)) {
        curLine += " ";
      }
      recentNums.length = 0;
    } else if (op === "Tm") {
      if (recentNums.length >= 6) {
        const y = recentNums[recentNums.length - 1];
        if (lastTmY !== null && Math.abs(y - lastTmY) > 1.5) {
          flushLine();
        } else if (lastTmY !== null && curLine.length > 0 && !/\s$/.test(curLine)) {
          curLine += " ";
        }
        lastTmY = y;
      }
      recentNums.length = 0;
    } else if (op === "Tj") {
      if (lastStr !== null) {
        curLine += lastStr;
        lastStr = null;
      }
    } else if (op === "TJ") {
      if (lastArrayText !== null) {
        curLine += lastArrayText;
        lastArrayText = null;
      }
    } else if (op === "Tf") {
      recentNums.length = 0;
    }
  }

  flushLine();
  return lines;
}

/**
 * Percorre streams PDF (não comprimidos e `/FlateDecode`) para extrair linhas textuais completas
 * sem truncamento pela caixa `MediaBox`.
 */
function extractRawPdfTextLines(buffer: Buffer): string[] {
  const MAX_STREAM_INFLATE = 2 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
  const lines: string[] = [];
  let totalInspected = 0;
  let searchFrom = 0;
  const streamTok = Buffer.from("stream");
  const endStreamTok = Buffer.from("endstream");

  while (searchFrom < buffer.length && totalInspected < MAX_TOTAL_BYTES) {
    const sIdx = buffer.indexOf(streamTok, searchFrom);
    if (sIdx === -1) break;

    // Ignora correspondências dentro de "endstream"
    if (sIdx >= 3 && buffer.subarray(sIdx - 3, sIdx).toString("latin1") === "end") {
      searchFrom = sIdx + 6;
      continue;
    }

    let dataStart = sIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (buffer[dataStart] === 0x0a) {
      dataStart += 1;
    } else {
      searchFrom = sIdx + 6;
      continue;
    }

    const eIdx = buffer.indexOf(endStreamTok, dataStart);
    if (eIdx === -1) break;
    searchFrom = eIdx + 9;

    const dictHeader = buffer.subarray(Math.max(0, sIdx - 512), sIdx).toString("latin1");
    // Salta streams binários (imagens, fontes incorporadas, tabelas XRef, object streams)
    if (
      /\/Subtype\s*\/Image\b/i.test(dictHeader) ||
      /\/Type\s*\/(?:XRef|ObjStm)\b/i.test(dictHeader) ||
      /\/Length1\b/i.test(dictHeader) ||
      /\/(?:DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)\b/i.test(dictHeader)
    ) {
      continue;
    }

    let dataEnd = eIdx;
    if (dataEnd > dataStart && buffer[dataEnd - 1] === 0x0a) dataEnd--;
    if (dataEnd > dataStart && buffer[dataEnd - 1] === 0x0d) dataEnd--;
    if (dataEnd <= dataStart) continue;

    const rawSlice = buffer.subarray(dataStart, dataEnd);
    let content = "";

    if (/\/FlateDecode\b|\/Fl\b/i.test(dictHeader)) {
      try {
        const inflated = zlib.inflateSync(rawSlice, { maxOutputLength: MAX_STREAM_INFLATE });
        content = inflated.toString("latin1");
      } catch {
        try {
          const inflated = zlib.inflateRawSync(rawSlice, { maxOutputLength: MAX_STREAM_INFLATE });
          content = inflated.toString("latin1");
        } catch {
          continue;
        }
      }
    } else {
      if (rawSlice.length > MAX_STREAM_INFLATE) continue;
      content = rawSlice.toString("latin1");
    }

    totalInspected += content.length;
    if (!content.includes("Tj") && !content.includes("TJ") && !content.includes("BT")) {
      continue;
    }
    lines.push(...extractLinesFromPdfContentStream(content));
  }

  // Fallback para PDFs minimalistas sem delimitador `stream` válido
  if (lines.length === 0) {
    const latin = buffer.subarray(0, 200_000).toString("latin1");
    if (latin.includes("Tj") || latin.includes("TJ")) {
      lines.push(...extractLinesFromPdfContentStream(latin));
    }
  }

  return lines;
}

/**
 * Recompõe linhas truncadas pela caixa `MediaBox` em `unpdf`/`pdf.js` usando as linhas
 * completas lidas directamente do content stream do mesmo PDF (sem inventar nem duplicar texto).
 */
function mergeUnpdfWithUnclippedStreamText(unpdfText: string, rawLines: string[]): string {
  if (rawLines.length === 0) return unpdfText;

  const normFullUnpdf = unpdfText.replace(/[^\S\n]+/g, " ");
  const missingRawLines = rawLines.filter((r) => r.length >= 6 && !normFullUnpdf.includes(r));
  if (missingRawLines.length === 0) return unpdfText;

  const unpdfLines = unpdfText.replace(/\r\n/g, "\n").split("\n");
  const patchedLines = unpdfLines.map((origLine) => {
    const normU = origLine.replace(/[^\S\n]+/g, " ").trim();
    if (normU.length < 6) return origLine;

    // 1. Linha inteira recortada na margem direita: `rawLine` começa exactamente por `normU`
    let bestFull: string | null = null;
    for (const r of missingRawLines) {
      if (r.startsWith(normU) && r.length > normU.length) {
        if (!bestFull || r.length > bestFull.length) bestFull = r;
      }
    }
    if (bestFull) return bestFull;

    // 2. Fim de linha recortado onde `unpdf` concatenou prefixo anterior com um `Tj` recortado no fim
    let bestTailReplacement: { startIdx: number; replacement: string } | null = null;
    for (const r of missingRawLines) {
      const maxOverlap = Math.min(normU.length, r.length - 1);
      for (let overlap = maxOverlap; overlap >= 6; overlap--) {
        const startIdx = normU.length - overlap;
        // Exige fronteira de palavra no início da sobreposição para evitar falsos positivos
        if (startIdx > 0 && !/\s/.test(normU[startIdx - 1])) continue;
        const suffix = normU.slice(startIdx);
        if (r.startsWith(suffix)) {
          if (!bestTailReplacement || overlap > normU.length - bestTailReplacement.startIdx) {
            bestTailReplacement = { startIdx, replacement: r };
          }
          break;
        }
      }
    }
    if (bestTailReplacement) {
      return normU.slice(0, bestTailReplacement.startIdx) + bestTailReplacement.replacement;
    }

    // 3. `unpdf` isolou o fragmento final numa linha própria (ex.: "Total 114") que existe no meio de uma `rawLine` completa
    let bestContains: string | null = null;
    for (const r of missingRawLines) {
      const idx = r.indexOf(normU);
      if (idx > 0 && /\s/.test(r[idx - 1]) && idx + normU.length < r.length) {
        const candidate = r.slice(idx);
        if (!bestContains || candidate.length > bestContains.length) {
          bestContains = candidate;
        }
      }
    }
    if (bestContains) return bestContains;

    return origLine;
  });

  return patchedLines.join("\n");
}

/**
 * Extrai texto real de ficheiros PDF (streams comprimidos FlateDecode, fontes WinAnsi/UTF-16)
 * usando `unpdf` (100% compatível com Node.js 22 e Vercel serverless) e recompõe eventuais
 * linhas recortadas pela margem direita `MediaBox` a partir do content stream original.
 */
export async function extractTextFromPdfBuffer(buffer: Buffer): Promise<string> {
  const rawLines = extractRawPdfTextLines(buffer);

  try {
    const { extractText } = await import("unpdf");
    const result = await extractText(new Uint8Array(buffer), { mergePages: true });
    const text = Array.isArray(result.text) ? result.text.join("\n") : String(result.text ?? "");
    if (text.trim().length > 0) {
      return mergeUnpdfWithUnclippedStreamText(text, rawLines);
    }
  } catch {
    // fallback para leitura directa dos streams PDF textuais abaixo
  }

  if (rawLines.length > 0) {
    return rawLines.join("\n");
  }

  // Fallback final para PDFs simples não estruturados
  const latin = buffer.toString("latin1");
  const literalMatches = Array.from(latin.matchAll(/\(([^()\\]{2,240})\)\s*Tj/g)).map((m) => m[1]);
  if (literalMatches.length > 0) {
    return literalMatches.join(" ");
  }
  return latin.slice(0, 60_000);
}

const OCR_HARD_TIMEOUT_MS = 9_000;

function resolvePorLangPath(): string | undefined {
  const candidates = [
    path.join(process.cwd(), "node_modules", "@tesseract.js-data", "por", "4.0.0"),
    path.resolve(__dirname, "..", "..", "node_modules", "@tesseract.js-data", "por", "4.0.0"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "por.traineddata.gz"))) {
      return dir;
    }
  }
  return undefined;
}

/**
 * Executa OCR real em português sobre imagens PNG/JPEG/WEBP usando Tesseract.js (WASM)
 * com os dados de língua `por` empacotados localmente em `node_modules/@tesseract.js-data/por`.
 *
 * Impõe um timeout duro (9s) sobre TODO o ciclo (`createWorker` + `recognize`) e encerra o worker
 * sem bloquear a resposta, garantindo que o upload nunca fica preso em ambiente serverless.
 */
export async function extractTextWithTesseract(
  buffer: Buffer,
  timeoutMs: number = OCR_HARD_TIMEOUT_MS
): Promise<{ text: string; confidence: number; timedOut?: boolean } | null> {
  const langPath = resolvePorLangPath();
  if (!langPath) {
    // Evita tentar descarregar 15 MB de CDN externa em serverless e travar o pedido
    return null;
  }

  let activeWorker: any = null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const terminateQuietly = (w: any) => {
    if (!w) return;
    try {
      Promise.resolve(w.terminate()).catch(() => {});
    } catch {
      // ignora erro de encerramento do worker
    }
  };

  const workPromise = (async (): Promise<{ text: string; confidence: number } | null> => {
    try {
      const { createWorker } = await import("tesseract.js");
      const cachePath = path.join(os.tmpdir(), "somaqui-tess-cache");
      if (!fs.existsSync(cachePath)) {
        fs.mkdirSync(cachePath, { recursive: true });
      }

      const w = await createWorker("por", 1, {
        langPath,
        cachePath,
        gzip: true,
        logger: () => {},
        errorHandler: () => {},
      });

      if (timedOut) {
        terminateQuietly(w);
        return null;
      }
      activeWorker = w;

      const res = (await w.recognize(buffer)) as any;
      terminateQuietly(w);
      activeWorker = null;

      if (timedOut || !res?.data?.text) return null;

      return {
        text: String(res.data.text),
        confidence: Math.max(0, Math.min(100, Math.round(Number(res.data.confidence ?? 75)))),
      };
    } catch {
      terminateQuietly(activeWorker);
      activeWorker = null;
      return null;
    }
  })();

  const timeoutPromise = new Promise<{ text: string; confidence: number; timedOut: true }>(
    (resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        terminateQuietly(activeWorker);
        activeWorker = null;
        resolve({ text: "", confidence: 0, timedOut: true });
      }, timeoutMs);
    }
  );

  try {
    return await Promise.race([workPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Motor opcional de Vision IA (quando OPENAI_API_KEY está configurado no servidor).
 */
async function extractTextWithOpenAiVision(
  buffer: Buffer,
  mimeType: string
): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!mimeType.startsWith("image/")) return null;
  try {
    const dataUrl = `data:${mimeType};base64,${buffer.toString("base64")}`;
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0,
        max_tokens: 500,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Transcreve fielmente todo o texto visível nesta factura angolana (NIF, Fornecedor, N.º Factura, Data, Base Tributável, IVA e Total). Não inventes campos ausentes.",
              },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const content = json?.choices?.[0]?.message?.content;
    return typeof content === "string" && content.trim().length > 0 ? content.trim() : null;
  } catch {
    return null;
  }
}

const PT_MONTH_MAP: Record<string, string> = {
  jan: "01",
  janeiro: "01",
  fev: "02",
  fevereiro: "02",
  mar: "03",
  marco: "03",
  "março": "03",
  abr: "04",
  abril: "04",
  mai: "05",
  maio: "05",
  jun: "06",
  junho: "06",
  jul: "07",
  julho: "07",
  ago: "08",
  agosto: "08",
  set: "09",
  setembro: "09",
  out: "10",
  outubro: "10",
  nov: "11",
  novembro: "11",
  dez: "12",
  dezembro: "12",
};

function extractRawDate(input: string): string | null {
  const iso = input.match(
    /(?<!\d)(20\d{2})\s*[-\/.]\s*(0?[1-9]|1[0-2])\s*[-\/.]\s*(0?[1-9]|[12]\d|3[01])(?!\d)/
  );
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  }
  const pt = input.match(
    /(?<!\d)(0?[1-9]|[12]\d|3[01])\s*[-\/.]\s*(0?[1-9]|1[0-2])\s*[-\/.]\s*(20\d{2})(?!\d)/
  );
  if (pt) {
    return `${pt[3]}-${pt[2].padStart(2, "0")}-${pt[1].padStart(2, "0")}`;
  }
  const written = input.match(
    /\b(0?[1-9]|[12]\d|3[01])\s+(?:de\s+)?(janeiro|jan|fevereiro|fev|mar[çc]o|mar|abril|abr|maio|mai|junho|jun|julho|jul|agosto|ago|setembro|set|outubro|out|novembro|nov|dezembro|dez)\.?\s+(?:de\s+)?(20\d{2})\b/i
  );
  if (written) {
    const m = PT_MONTH_MAP[written[2].toLowerCase()];
    if (m) return `${written[3]}-${m}-${written[1].padStart(2, "0")}`;
  }
  return null;
}

function extractDateFromText(input: string): string | null {
  // Preferir data explicitamente rotulada (ex.: "Data: 10/12/2026" ou "Data de Emissão: ...")
  const labeled = input.match(
    /(?:DATA(?:\s+DE\s+EMISS[AÃ]O|\s+DOC(?:UMENTO)?|\s+FACTURA|\s+FATURA)?|EMISS[AÃ]O)\s*[:\-]?\s*([^\n]{6,28})/i
  );
  if (labeled) {
    const d = extractRawDate(labeled[1]);
    if (d) return d;
  }
  return extractRawDate(input);
}

function splitCsvRow(line: string, sep: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isStrictMoneyCell(cell: string): boolean {
  const c = cell.replace(/[\u00A0\s]+/g, "").replace(/(?:KZ|AOA|AKZ)/gi, "");
  return /^[+-]?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?$/.test(c) || /^[+-]?\d+(?:[.,]\d{1,2})?$/.test(c);
}

/**
 * Parser dedicado para ficheiros CSV (com ou sem cabeçalho, separador `;`, `,` ou tab).
 * Ex.: `2026-12-10;ENDE;114000` extrai Data=`2026-12-10`, Fornecedor=`ENDE`, Total=`114 000,00 Kz`.
 */
export function parseStructuredCsvInvoice(
  rawText: string,
  filename: string
): ExtractedInvoiceFields | null {
  const clean = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  const lines = clean
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const first = lines[0];
  const sep = first.includes(";") ? ";" : first.includes("\t") ? "\t" : first.includes(",") ? "," : null;
  if (!sep) return null;

  const firstCells = splitCsvRow(first, sep);
  if (firstCells.length < 2) return null;

  const looksLikeHeader = firstCells.some((c) =>
    /^(data|date|emiss[aã]o|fornecedor|entidade|cliente|descri[çc][aã]o|nif|contribuinte|factura|fatura|documento|doc|base|iva|valor|total|montante)$/i.test(
      c.trim()
    )
  );

  const headerCells = looksLikeHeader ? firstCells.map((c) => c.toLowerCase().trim()) : [];
  const dataLines = looksLikeHeader ? lines.slice(1) : lines;
  if (dataLines.length === 0) return null;

  const row = splitCsvRow(dataLines[0], sep);

  let supplierNif: string | null = null;
  let supplierName: string | null = null;
  let invoiceNumber: string | null = null;
  let series: string | null = null;
  let issueDate: string | null = null;
  let baseMinor: number | null = null;
  let vatMinor: number | null = null;
  let totalMinor: number | null = null;
  let vatRatePct: number | null = null;

  // 1. Mapeamento por cabeçalho quando existe linha de cabeçalho
  if (headerCells.length > 0) {
    headerCells.forEach((h, idx) => {
      const val = (row[idx] ?? "").trim();
      if (!val) return;
      if (!issueDate && /(data|date|emiss)/.test(h)) {
        issueDate = extractDateFromText(val);
      } else if (!supplierNif && /(nif|contribuinte|tax)/.test(h)) {
        const m = val.match(/(5\d{9}|\d{9}[A-Z]{2}\d{3}|\d{10})/i);
        if (m) supplierNif = m[1].toUpperCase();
      } else if (!invoiceNumber && /(factura|fatura|doc|numero|n\.?º|ref)/.test(h)) {
        invoiceNumber = val.toUpperCase();
        series = invoiceNumber.split(/[\/-]/)[0]?.trim() ?? null;
      } else if (!supplierName && /(fornecedor|entidade|cliente|emitente|nome|descri)/.test(h)) {
        supplierName = val;
      } else if (baseMinor === null && /(base|subtotal|liquido|iliquido)/.test(h)) {
        baseMinor = parseKzNumberToMinor(val);
      } else if (vatMinor === null && /\biva\b/.test(h)) {
        vatMinor = parseKzNumberToMinor(val);
      } else if (totalMinor === null && /(total|valor|montante|amount|debito|credito)/.test(h)) {
        totalMinor = parseKzNumberToMinor(val);
      }
    });
  }

  // 2. Inferência segura célula a célula para colunas sem cabeçalho (ex.: 2026-12-10;ENDE;114000)
  const numericCandidates: number[] = [];
  for (const rawCell of row) {
    const cell = rawCell.trim();
    if (!cell) continue;

    if (!issueDate) {
      const d = extractDateFromText(cell);
      if (d) {
        issueDate = d;
        continue;
      }
    }

    if (!supplierNif && /^(?:5\d{9}|\d{9}[A-Z]{2}\d{3})$/i.test(cell)) {
      supplierNif = cell.toUpperCase();
      continue;
    }

    if (!invoiceNumber && /^(?:FT|FR|FA|NC|ND|VD|REC)\s?[A-Z0-9]{0,8}[\/-]\d{1,8}$/i.test(cell)) {
      invoiceNumber = cell.replace(/\s+/g, " ").toUpperCase();
      series = invoiceNumber.split(/[\/-]/)[0]?.trim() ?? null;
      continue;
    }

    if (isStrictMoneyCell(cell)) {
      const m = parseKzNumberToMinor(cell);
      if (m !== null) numericCandidates.push(m);
      continue;
    }

    if (!supplierName && /[A-Za-zÀ-ÿ]{2,}/.test(cell) && !/^(?:AOA|KZ|USD|EUR)$/i.test(cell)) {
      supplierName = cell.slice(0, 80);
    }
  }

  if (totalMinor === null && numericCandidates.length > 0) {
    if (numericCandidates.length === 1) {
      totalMinor = numericCandidates[0];
    } else {
      // Quando há vários montantes numa linha sem cabeçalho, o maior corresponde ao total
      totalMinor = Math.max(...numericCandidates);
    }
  }

  // Fallback de NIF/factura a partir do nome de ficheiro se não constarem na linha CSV
  if (!supplierNif) {
    const fnNif = filename.match(/(5\d{9}|\d{9}[A-Z]{2}\d{3})/i);
    if (fnNif) supplierNif = fnNif[1].toUpperCase();
  }
  if (!invoiceNumber) {
    const fnDoc = filename.match(/\b((?:FT|FR|FA|NC|ND|VD|REC)[\s_-]*\d{4}[\/_-]\d{1,8})\b/i);
    if (fnDoc) {
      invoiceNumber = fnDoc[1].replace(/_/g, " ").toUpperCase();
      series = invoiceNumber.split(/[\/-]/)[0]?.trim() ?? null;
    }
  }

  if (baseMinor === null && totalMinor !== null && vatMinor !== null && totalMinor >= vatMinor) {
    baseMinor = totalMinor - vatMinor;
  } else if (vatMinor === null && totalMinor !== null && baseMinor !== null && totalMinor >= baseMinor) {
    vatMinor = totalMinor - baseMinor;
  } else if (totalMinor === null && baseMinor !== null && vatMinor !== null) {
    totalMinor = baseMinor + vatMinor;
  }

  if (vatRatePct === null && baseMinor && baseMinor > 0 && vatMinor !== null) {
    const inferred = Math.round((vatMinor / baseMinor) * 100);
    if ([0, 1, 5, 7, 14].includes(inferred)) vatRatePct = inferred;
  }

  const baseConf = 86;
  const fieldConf = (v: unknown) => (v !== null && v !== "" ? baseConf : 0);
  const fieldsNeedingReview: string[] = [];
  if (!supplierNif) fieldsNeedingReview.push("NIF do fornecedor");
  if (!invoiceNumber) fieldsNeedingReview.push("N.º da factura");
  if (!issueDate) fieldsNeedingReview.push("Data de emissão");
  if (totalMinor === null) fieldsNeedingReview.push("Valor total");

  const populatedCount = [supplierNif, invoiceNumber, issueDate, totalMinor].filter(
    (v) => v !== null
  ).length;
  const overallConfidence = Math.round((populatedCount / 4) * baseConf);

  return {
    supplierNif: { value: supplierNif, confidence: fieldConf(supplierNif) },
    supplierName: { value: supplierName, confidence: fieldConf(supplierName) },
    invoiceNumber: { value: invoiceNumber, confidence: fieldConf(invoiceNumber) },
    series: { value: series, confidence: fieldConf(series) },
    issueDate: { value: issueDate, confidence: fieldConf(issueDate) },
    baseMinor: { value: baseMinor, confidence: fieldConf(baseMinor) },
    vatRatePct: { value: vatRatePct, confidence: fieldConf(vatRatePct) },
    vatMinor: { value: vatMinor, confidence: fieldConf(vatMinor) },
    totalMinor: { value: totalMinor, confidence: fieldConf(totalMinor) },
    suggestedWithholding: null,
    arithmeticMismatch: false,
    arithmeticNote: "Sem divergência aritmética detectada.",
    overallConfidence,
    extractionMethod: "TEXT_PARSER",
    fieldsNeedingReview,
    rawTextPreview: clean.slice(0, 600) || undefined,
  };
}

/**
 * Parser estruturado de facturas angolanas (AGT/PGCA) a partir de texto extraído
 * por QR Code, PDF, Tesseract OCR ou Vision IA. Nunca inventa campos inexistentes.
 */
export function parseInvoiceFieldsFromText(
  rawText: string,
  filename: string,
  sourceMethod: ExtractionMethod,
  engineConfidence?: number
): ExtractedInvoiceFields {
  let supplierNif: string | null = null;
  let supplierName: string | null = null;
  let invoiceNumber: string | null = null;
  let series: string | null = null;
  let issueDate: string | null = null;
  let baseMinor: number | null = null;
  let vatMinor: number | null = null;
  let totalMinor: number | null = null;
  let vatRatePct: number | null = null;
  let method: ExtractionMethod = sourceMethod;

  // 1. Primeiro verifica QR Code estruturado AGT/AT (A:NIF*...*F:AAAAMMDD*G:DOC*N:IVA*O:TOTAL)
  const qrMatch = rawText.match(/A:([0-9A-Z]{9,14})\*[^\r\n]{10,450}/);
  if (qrMatch) {
    method = "QR_AGT";
    const pairs = Object.fromEntries(
      qrMatch[0]
        .split("*")
        .map((seg) => {
          const idx = seg.indexOf(":");
          return idx > 0 ? [seg.slice(0, idx).trim(), seg.slice(idx + 1).trim()] : ["", ""];
        })
        .filter(([k]) => Boolean(k))
    );
    supplierNif = pairs.A ?? null;
    invoiceNumber = pairs.G ?? null;
    if (invoiceNumber) {
      series = invoiceNumber.split("/")[0]?.trim() ?? null;
    }
    if (pairs.F && /^\d{8}$/.test(pairs.F)) {
      issueDate = `${pairs.F.slice(0, 4)}-${pairs.F.slice(4, 6)}-${pairs.F.slice(6, 8)}`;
    }
    if (pairs.N) vatMinor = parseKzNumberToMinor(pairs.N);
    if (pairs.O) totalMinor = parseKzNumberToMinor(pairs.O);
    if (totalMinor !== null && vatMinor !== null) {
      baseMinor = Math.max(0, totalMinor - vatMinor);
    }
  }

  // 2. Extracção textual robusta sobre o texto real (PDF / OCR / TXT) + fallback de nome de ficheiro
  const textClean = rawText.slice(0, 80_000).replace(/\r\n/g, "\n");
  const searchable = `${textClean}\n${filename}`;
  const lines = textClean
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (!supplierNif) {
    const nifM =
      searchable.match(
        /(?:NIF|N\.?I\.?F\.?|CONTRIBUINTE)[^0-9A-Z]{0,12}(5\d{9}|\d{9}[A-Z]{2}\d{3}|\d{10})/i
      ) || searchable.match(/\b(5\d{9})\b/);
    if (nifM) {
      supplierNif = nifM[1].toUpperCase();
    }
  }

  if (!supplierName) {
    const supM = textClean.match(
      /(?:FORNECEDOR|EMITENTE|RAZ[AÃ]O\s*SOCIAL|DENOMINA[CÇ][AÃ]O|EMPRESA)\s*[:\-]\s*([^\n]{3,80})/i
    );
    if (supM) {
      supplierName = supM[1].replace(/\s+NIF.*$/i, "").trim();
    } else if (lines.length > 0 && sourceMethod !== "FILENAME_HEURISTIC") {
      // Primeira linha com designação societária angolana típica (ignora linhas CSV delimitadas)
      const corpLine = lines.find(
        (l) =>
          !l.includes(";") &&
          !l.includes("\t") &&
          /(?:LDA\.?|S\.?A\.?|SOCIEDADE|COM[EÉ]RCIO|SERVI[CÇ]OS|ENDE|UNITEL|ZAP|ANGOLA\s+TELECOM|EPAL|SONANGOL)/i.test(
            l
          ) &&
          !/^(?:FACTURA|FATURA|RECIBO|NIF|DATA|TOTAL|IVA)/i.test(l)
      );
      if (corpLine && corpLine.length <= 80) {
        supplierName = corpLine;
      }
    }
  }

  if (!invoiceNumber) {
    const docM =
      searchable.match(
        /(?:FACTURA|FATURA|DOC(?:UMENTO)?|RECIBO)\s*(?:N\.?[º°o]?|NUM(?:ERO)?)?\s*[:#\-]?\s*((?:FT|FR|FA|NC|ND|VD|REC|PP)?\s*[A-Z0-9]{0,8}\/\d{1,8})/i
      ) ||
      searchable.match(/\b((?:FT|FR|FA|NC|ND|VD|REC)\s?[A-Z0-9]{0,8}\/\d{1,8})\b/i) ||
      searchable.match(/\b((?:FT|FR|FA|NC|ND|VD|REC)[\s-]+\d{4}[\/-]\d{1,8})\b/i);
    if (docM) {
      invoiceNumber = docM[1].replace(/\s+/g, " ").trim().toUpperCase();
      series = invoiceNumber.split(/[\/-]/)[0]?.trim() ?? null;
    }
  }

  if (!issueDate) {
    issueDate = extractDateFromText(searchable);
  }

  // Rejunta números quebrados por quebra de linha após etiqueta monetária quando a continuação começa por 0xx (ex.: "Total 114\n000,00")
  const textForAmounts = textClean.replace(
    /(\b(?:TOTAL|BASE|IVA|SUB-?TOTAL)\b[^\n]{0,30}\b\d{1,3})\s*\n\s*(0\d{2}(?:[.,]\d{1,2})?\b)/gi,
    "$1 $2"
  );

  // Número monetário sem atravessar quebras de linha nem engolir percentagens/outros valores adjacentes
  // Suporta espaços Unicode (NBSP, narrow NBSP \u202F, thin space \u2009), múltiplos espaços e separadores PT/AO/EN
  const hSpace = "[ \\t\\u00A0\\u202F\\u2009\\u2007]";
  const thouSep = `(?:${hSpace}+|${hSpace}*[.,']${hSpace}*)`;
  const numPattern = `([0-9]{1,3}(?:${thouSep}[0-9]{3})+(?:[.,][0-9]{1,3})?|[0-9]+(?:[.,][0-9]{1,3})?)`;
  const curOpt = `(?:\\(?\\s*(?:KZ|AOA|AKZ)\\s*\\)?)?`;

  if (baseMinor === null) {
    const baseM = textForAmounts.match(
      new RegExp(
        `(?:\\bBASE\\s*(?:TRIBUT[AÁ]VEL|IMPON[IÍ]VEL)?\\b|\\bSUB-?TOTAL\\b|VALOR\\s*(?:L[IÍ]QUIDO|BASE|IL[IÍ]QUIDO)|INCID[EÊ]NCIA)\\s*${curOpt}\\s*[:\\-]?\\s*${curOpt}\\s*${numPattern}`,
        "i"
      )
    );
    if (baseM) baseMinor = parseKzNumberToMinor(baseM[1]);
  }

  if (vatMinor === null) {
    const vatM = textForAmounts.match(
      new RegExp(
        `(?:\\bIVA\\b|IMPOSTO\\s+SOBRE\\s+VALOR\\s+ACRESCENTADO)\\s*(?:\\(?\\s*(14|7|5|1|0)(?:[.,]0+)?\\s*%\\s*\\)?)?\\s*${curOpt}\\s*[:\\-]?\\s*${curOpt}\\s*${numPattern}`,
        "i"
      )
    );
    if (vatM) {
      if (vatM[1]) vatRatePct = Number(vatM[1]);
      vatMinor = parseKzNumberToMinor(vatM[2]);
    }
  }

  if (totalMinor === null) {
    // Preferir "TOTAL A PAGAR" / "TOTAL GERAL", depois início de linha, depois "Total <valor>" inline (excluindo "Subtotal")
    const totalQual = `(?:\\s*(?:c\\/\\s*IVA|com\\s+IVA|em\\s+(?:KZ|AOA|AKZ)))?\\s*${curOpt}\\s*[:\\-]?\\s*${curOpt}\\s*`;
    const totM =
      textForAmounts.match(
        new RegExp(
          `(?:\\bTOTAL\\s*(?:A\\s*PAGAR|GERAL|FACTURA|FATURA|DOCUMENTO|L[IÍ]QUIDO|BRUTO))${totalQual}${numPattern}`,
          "i"
        )
      ) ||
      textForAmounts.match(
        new RegExp(`(?:^|\\n)\\s*TOTAL${totalQual}${numPattern}`, "im")
      ) ||
      textForAmounts.match(
        new RegExp(`(?<!SUB[\\s-]{0,3})\\bTOTAL\\b${totalQual}${numPattern}`, "i")
      );
    if (totM) totalMinor = parseKzNumberToMinor(totM[1]);
  }

  // Completar relação aritmética exacta quando 2 de 3 componentes monetários existem claramente
  if (baseMinor === null && totalMinor !== null && vatMinor !== null && totalMinor >= vatMinor) {
    baseMinor = totalMinor - vatMinor;
  } else if (vatMinor === null && totalMinor !== null && baseMinor !== null && totalMinor >= baseMinor) {
    vatMinor = totalMinor - baseMinor;
  } else if (totalMinor === null && baseMinor !== null && vatMinor !== null) {
    totalMinor = baseMinor + vatMinor;
  }

  if (vatRatePct === null && baseMinor && baseMinor > 0 && vatMinor !== null) {
    const inferred = Math.round((vatMinor / baseMinor) * 100);
    if ([0, 1, 5, 7, 14].includes(inferred)) vatRatePct = inferred;
  }

  let arithmeticMismatch = false;
  let arithmeticNote = "Sem divergência aritmética detectada.";
  if (baseMinor !== null && vatMinor !== null && totalMinor !== null) {
    const diff = Math.abs(baseMinor + vatMinor - totalMinor);
    if (diff > 100) {
      arithmeticMismatch = true;
      arithmeticNote = `Divergência aritmética: Base (${formatKz(baseMinor)}) + IVA (${formatKz(
        vatMinor
      )}) = ${formatKz(baseMinor + vatMinor)}, diferente do Total (${formatKz(totalMinor)}).`;
    }
  }

  const isServiceHint = /SERVI[CÇ]O|CONSULTORIA|HONOR[AÁ]RIO|MANUTEN[CÇ][AÃ]O|AUDITORIA|ASSESSORIA/i.test(
    `${textClean.slice(0, 15_000)} ${filename}`
  );
  const suggestedWithholding =
    isServiceHint && (baseMinor ?? totalMinor ?? 0) >= 2_000_000
      ? "Possível retenção II 6,5% (serviço ≥ 20.000 Kz) — confirme enquadramento legal."
      : null;

  const hasAnyParsed =
    supplierNif !== null ||
    invoiceNumber !== null ||
    issueDate !== null ||
    totalMinor !== null ||
    baseMinor !== null;

  if (method === "FILENAME_HEURISTIC" && hasAnyParsed && textClean.trim().length > 0) {
    method = "TEXT_PARSER";
  }

  const baseConf =
    method === "QR_AGT"
      ? 96
      : method === "OCR_VISION"
      ? 92
      : method === "PDF_TEXT"
      ? 90
      : method === "OCR_TESSERACT"
      ? Math.max(72, Math.min(94, engineConfidence ?? 84))
      : method === "TEXT_PARSER"
      ? 84
      : 35;

  const fieldConf = (v: unknown) => (v !== null && v !== "" ? baseConf : 0);

  const fieldsNeedingReview: string[] = [];
  if (!supplierNif) fieldsNeedingReview.push("NIF do fornecedor");
  if (!invoiceNumber) fieldsNeedingReview.push("N.º da factura");
  if (!issueDate) fieldsNeedingReview.push("Data de emissão");
  if (totalMinor === null) fieldsNeedingReview.push("Valor total");
  if (arithmeticMismatch) fieldsNeedingReview.push("Divergência aritmética Base+IVA≠Total");

  const populatedCount = [supplierNif, invoiceNumber, issueDate, totalMinor].filter(
    (v) => v !== null
  ).length;
  const overallConfidence = Math.round((populatedCount / 4) * baseConf);

  return {
    supplierNif: { value: supplierNif, confidence: fieldConf(supplierNif) },
    supplierName: { value: supplierName, confidence: fieldConf(supplierName) },
    invoiceNumber: { value: invoiceNumber, confidence: fieldConf(invoiceNumber) },
    series: { value: series, confidence: fieldConf(series) },
    issueDate: { value: issueDate, confidence: fieldConf(issueDate) },
    baseMinor: { value: baseMinor, confidence: fieldConf(baseMinor) },
    vatRatePct: { value: vatRatePct, confidence: fieldConf(vatRatePct) },
    vatMinor: { value: vatMinor, confidence: fieldConf(vatMinor) },
    totalMinor: { value: totalMinor, confidence: fieldConf(totalMinor) },
    suggestedWithholding,
    arithmeticMismatch,
    arithmeticNote,
    overallConfidence,
    extractionMethod: method,
    fieldsNeedingReview,
    rawTextPreview: textClean.trim().slice(0, 600) || undefined,
  };
}

/**
 * Pipeline assíncrono real de extracção documental:
 * 1. Imagens (PNG/JPEG/WEBP): tenta QR Code real (`jsQR`) → Vision IA (se chave configurada) → OCR Tesseract Português (`@tesseract.js-data/por`).
 * 2. PDF (`application/pdf`): extrai texto real via `unpdf` (e descodifica QR AGT textual se presente).
 * 3. TXT / CSV / XML: leitura directa UTF-8 + detecção de QR AGT ou texto estruturado.
 */
export async function extractInvoiceMetadataAsync(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<ExtractedInvoiceFields> {
  const mime = (mimeType || "").toLowerCase();

  // 1. Ficheiros de texto / XML / CSV
  if (
    mime === "text/csv" ||
    filename.toLowerCase().endsWith(".csv") ||
    mime === "text/plain" ||
    mime.includes("xml")
  ) {
    const text = buffer.toString("utf-8");
    const isCsv =
      mime === "text/csv" ||
      filename.toLowerCase().endsWith(".csv") ||
      (!text.includes("<") && !/A:[0-9A-Z]{9,14}\*/.test(text) && text.trim().split(/\r?\n/)[0]?.includes(";"));
    if (isCsv) {
      const parsedCsv = parseStructuredCsvInvoice(text, filename);
      if (parsedCsv) return parsedCsv;
    }
    return parseInvoiceFieldsFromText(text, filename, "TEXT_PARSER");
  }

  // 2. PDF: extracção real de texto embebido via unpdf
  if (mime === "application/pdf" || filename.toLowerCase().endsWith(".pdf")) {
    const pdfText = await extractTextFromPdfBuffer(buffer);
    if (pdfText.trim().length > 0) {
      return parseInvoiceFieldsFromText(pdfText, filename, "PDF_TEXT");
    }
    return parseInvoiceFieldsFromText("", filename, "FILENAME_HEURISTIC");
  }

  // 3. Imagens (PNG / JPEG / WEBP): QR Code real → Vision IA opcional → OCR Tesseract PT real (timeout duro 9s)
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(filename)) {
    const qrText = decodeQrFromImageBuffer(buffer, mime);
    if (qrText) {
      const parsedQr = parseInvoiceFieldsFromText(qrText, filename, "QR_AGT", 96);
      if (parsedQr.overallConfidence >= 70) {
        return parsedQr;
      }
    }

    const visionText = await extractTextWithOpenAiVision(buffer, mime);
    if (visionText) {
      const combined = qrText ? `${qrText}\n${visionText}` : visionText;
      return parseInvoiceFieldsFromText(combined, filename, "OCR_VISION", 92);
    }

    const ocr = await extractTextWithTesseract(buffer);
    if (ocr && !ocr.timedOut && ocr.text.trim().length > 0) {
      const combined = qrText ? `${qrText}\n${ocr.text}` : ocr.text;
      return parseInvoiceFieldsFromText(combined, filename, "OCR_TESSERACT", ocr.confidence);
    }

    if (qrText) {
      return parseInvoiceFieldsFromText(qrText, filename, "QR_AGT", 90);
    }

    if (ocr?.timedOut) {
      const fallback = parseInvoiceFieldsFromText("", filename, "FILENAME_HEURISTIC");
      fallback.ocrTimedOut = true;
      fallback.fieldsNeedingReview.push(
        "OCR de imagem atingiu o limite rápido (ficheiro guardado — reveja os campos)"
      );
      return fallback;
    }
  }

  return parseInvoiceFieldsFromText("", filename, "FILENAME_HEURISTIC");
}
