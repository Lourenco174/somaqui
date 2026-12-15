import fs from "fs";
import os from "os";
import path from "path";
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
  // Limpa espaços, NBSP, símbolos monetários e ruído OCR nas pontas
  let clean = raw
    .replace(/[\u00A0\s]+/g, "")
    .replace(/(?:KZ|AOA|AKZ)/gi, "")
    .replace(/[^0-9.,]/g, "");
  if (!clean) return null;

  // Caso formato PT/AO: 1.055.000,00 ou 100.000,00
  if (clean.includes(",") && clean.includes(".")) {
    if (clean.lastIndexOf(",") > clean.lastIndexOf(".")) {
      clean = clean.replace(/\./g, "").replace(",", ".");
    } else {
      clean = clean.replace(/,/g, "");
    }
  } else if (clean.includes(",")) {
    // 100000,00 ou 100,000 (se 3 dígitos após vírgula sem outra decimal, pode ser milhar)
    const parts = clean.split(",");
    if (parts.length === 2 && parts[1].length <= 2) {
      clean = `${parts[0]}.${parts[1]}`;
    } else {
      clean = clean.replace(/,/g, "");
    }
  } else {
    // Pontos de milhar (ex.: 1.055.000) vs ponto decimal (ex.: 114000.00)
    clean = clean.replace(/\.(?=\d{3}(?:[.,]|$))/g, "");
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

/**
 * Extrai texto real de ficheiros PDF (streams comprimidos FlateDecode, fontes WinAnsi/UTF-16)
 * usando `unpdf` (100% compatível com Node.js 22 e Vercel serverless).
 */
export async function extractTextFromPdfBuffer(buffer: Buffer): Promise<string> {
  try {
    const { extractText } = await import("unpdf");
    const result = await extractText(new Uint8Array(buffer), { mergePages: true });
    const text = Array.isArray(result.text) ? result.text.join("\n") : String(result.text ?? "");
    if (text.trim().length > 0) return text;
  } catch {
    // fallback para leitura de streams PDF textuais abaixo
  }

  // Fallback seguro para PDFs simples não comprimidos
  const latin = buffer.toString("latin1");
  const literalMatches = Array.from(latin.matchAll(/\(([^()\\]{2,180})\)\s*Tj/g)).map((m) => m[1]);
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

  // Número monetário sem atravessar quebras de linha nem engolir percentagens/outros valores adjacentes
  const numPattern =
    "([0-9]{1,3}(?:[ .,\\u00A0][0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)";

  if (baseMinor === null) {
    const baseM = textClean.match(
      new RegExp(
        `(?:\\bBASE\\s*(?:TRIBUT[AÁ]VEL|IMPON[IÍ]VEL)?\\b|\\bSUB-?TOTAL\\b|VALOR\\s*(?:L[IÍ]QUIDO|BASE|IL[IÍ]QUIDO)|INCID[EÊ]NCIA)\\s*[:\\-]?\\s*(?:KZ|AOA)?\\s*${numPattern}`,
        "i"
      )
    );
    if (baseM) baseMinor = parseKzNumberToMinor(baseM[1]);
  }

  if (vatMinor === null) {
    const vatM = textClean.match(
      new RegExp(
        `(?:\\bIVA\\b|IMPOSTO\\s+SOBRE\\s+VALOR\\s+ACRESCENTADO)\\s*(?:\\(?\\s*(14|7|5|1|0)(?:[.,]0+)?\\s*%\\s*\\)?)?\\s*[:\\-]?\\s*(?:KZ|AOA)?\\s*${numPattern}`,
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
    const totM =
      textClean.match(
        new RegExp(
          `(?:\\bTOTAL\\s*(?:A\\s*PAGAR|GERAL|FACTURA|FATURA|DOCUMENTO|L[IÍ]QUIDO|BRUTO))\\s*[:\\-]?\\s*(?:KZ|AOA)?\\s*${numPattern}`,
          "i"
        )
      ) ||
      textClean.match(
        new RegExp(`(?:^|\\n)\\s*TOTAL\\s*[:\\-]?\\s*(?:KZ|AOA)?\\s*${numPattern}`, "im")
      ) ||
      textClean.match(
        new RegExp(`(?<!SUB[\\s-]?)\\bTOTAL\\b\\s*[:\\-]?\\s*(?:KZ|AOA)?\\s*${numPattern}`, "i")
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
