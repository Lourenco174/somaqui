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
  docType?: { value: string | null; confidence: number };
  withholdingMinor?: { value: number | null; confidence: number };
  currency?: string;
  qrRaw?: string | null;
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

export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Lê a tag EXIF Orientation (0x0112) de um buffer JPEG (segmento APP1 Exif\0\0).
 * Devolve 1..8 (1 = normal).
 */
export function readJpegExifOrientation(buffer: Buffer): number {
  try {
    if (buffer.length < 14 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return 1;
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const segLen = buffer.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buffer.length) break;
      if (
        marker === 0xe1 &&
        segLen >= 16 &&
        buffer.subarray(offset + 2, offset + 8).toString("latin1") === "Exif\0\0"
      ) {
        const tiffStart = offset + 8;
        const byteOrder = buffer.subarray(tiffStart, tiffStart + 2).toString("latin1");
        const isLittle = byteOrder === "II";
        if (!isLittle && byteOrder !== "MM") return 1;
        const readU16 = (pos: number) =>
          isLittle ? buffer.readUInt16LE(pos) : buffer.readUInt16BE(pos);
        const readU32 = (pos: number) =>
          isLittle ? buffer.readUInt32LE(pos) : buffer.readUInt32BE(pos);

        if (readU16(tiffStart + 2) !== 0x002a) return 1;
        const ifdOffset = readU32(tiffStart + 4);
        const ifdStart = tiffStart + ifdOffset;
        if (ifdStart + 2 > buffer.length) return 1;
        const entryCount = readU16(ifdStart);
        for (let i = 0; i < entryCount; i++) {
          const entryPos = ifdStart + 2 + i * 12;
          if (entryPos + 12 > buffer.length) break;
          const tag = readU16(entryPos);
          if (tag === 0x0112) {
            const orient = readU16(entryPos + 8);
            return orient >= 1 && orient <= 8 ? orient : 1;
          }
        }
        return 1;
      }
      offset += segLen;
    }
    return 1;
  } catch {
    return 1;
  }
}

/**
 * Aplica orientação EXIF (1..8) a uma imagem RGBA.
 */
export function applyExifOrientation(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  orientation: number
): RgbaImage {
  if (orientation <= 1 || orientation > 8 || width <= 0 || height <= 0) {
    return { data: rgba, width, height };
  }

  const swap = orientation >= 5 && orientation <= 8;
  const outW = swap ? height : width;
  const outH = swap ? width : height;
  const out = new Uint8ClampedArray(outW * outH * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let nx = x;
      let ny = y;
      switch (orientation) {
        case 2: // flip H
          nx = width - 1 - x;
          ny = y;
          break;
        case 3: // 180
          nx = width - 1 - x;
          ny = height - 1 - y;
          break;
        case 4: // flip V
          nx = x;
          ny = height - 1 - y;
          break;
        case 5: // transpose
          nx = y;
          ny = x;
          break;
        case 6: // 90 CW
          nx = height - 1 - y;
          ny = x;
          break;
        case 7: // transverse
          nx = height - 1 - y;
          ny = width - 1 - x;
          break;
        case 8: // 270 CW (90 CCW)
          nx = y;
          ny = width - 1 - x;
          break;
      }
      const srcIdx = (y * width + x) * 4;
      const dstIdx = (ny * outW + nx) * 4;
      out[dstIdx] = rgba[srcIdx];
      out[dstIdx + 1] = rgba[srcIdx + 1];
      out[dstIdx + 2] = rgba[srcIdx + 2];
      out[dstIdx + 3] = rgba[srcIdx + 3];
    }
  }

  return { data: out, width: outW, height: outH };
}

function sniffImageKind(buffer: Buffer, mimeType: string): "png" | "jpeg" | null {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return "png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpeg";
  }
  const mime = (mimeType || "").toLowerCase();
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpeg";
  return null;
}

/**
 * Decodifica PNG/JPEG para RGBA com detecção por magic bytes e correcção EXIF automática.
 */
export function decodeImageToRgba(buffer: Buffer, mimeType: string): RgbaImage | null {
  try {
    const kind = sniffImageKind(buffer, mimeType);
    if (kind === "png") {
      const parsed = PNG.sync.read(buffer);
      const data = new Uint8ClampedArray(parsed.data.buffer, parsed.data.byteOffset, parsed.data.byteLength);
      // Copia segura se o buffer for sub-view partilhada
      return { data: new Uint8ClampedArray(data), width: parsed.width, height: parsed.height };
    }
    if (kind === "jpeg") {
      const orientation = readJpegExifOrientation(buffer);
      const parsed = jpeg.decode(buffer, {
        useTArray: true,
        tolerantDecoding: true,
        formatAsRGBA: true,
      });
      const raw = new Uint8ClampedArray(parsed.data.buffer, parsed.data.byteOffset, parsed.data.byteLength);
      return applyExifOrientation(new Uint8ClampedArray(raw), parsed.width, parsed.height, orientation);
    }
    return null;
  } catch {
    return null;
  }
}

export function resizeRgbaBilinear(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): RgbaImage {
  if (dstW === srcW && dstH === srcH) {
    return { data: src, width: srcW, height: srcH };
  }
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const xRatio = srcW > 1 && dstW > 1 ? (srcW - 1) / (dstW - 1) : 0;
  const yRatio = srcH > 1 && dstH > 1 ? (srcH - 1) / (dstH - 1) : 0;

  for (let y = 0; y < dstH; y++) {
    const sy = y * yRatio;
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;
    const fyInv = 1 - fy;

    for (let x = 0; x < dstW; x++) {
      const sx = x * xRatio;
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;
      const fxInv = 1 - fx;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const w00 = fxInv * fyInv;
      const w10 = fx * fyInv;
      const w01 = fxInv * fy;
      const w11 = fx * fy;

      const o = (y * dstW + x) * 4;
      out[o] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      out[o + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      out[o + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: dstW, height: dstH };
}

export function cropRgba(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  x: number,
  y: number,
  cropW: number,
  cropH: number
): RgbaImage {
  const sx = Math.max(0, Math.min(srcW - 1, Math.round(x)));
  const sy = Math.max(0, Math.min(srcH - 1, Math.round(y)));
  const cw = Math.max(1, Math.min(srcW - sx, Math.round(cropW)));
  const ch = Math.max(1, Math.min(srcH - sy, Math.round(cropH)));
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let row = 0; row < ch; row++) {
    const srcStart = ((sy + row) * srcW + sx) * 4;
    out.set(src.subarray(srcStart, srcStart + cw * 4), row * cw * 4);
  }
  return { data: out, width: cw, height: ch };
}

function toLuminanceArray(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const count = w * h;
  const lum = new Uint8Array(count);
  for (let i = 0, p = 0; p < count; i += 4, p++) {
    const a = rgba[i + 3];
    if (a < 128) {
      // Fundo transparente → branco
      lum[p] = 255;
    } else {
      lum[p] = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    }
  }
  return lum;
}

/**
 * Converte para escala de cinza com normalização de contraste (percentis 2%..98%)
 * e realce ligeiro de nitidez 3x3 (ideal para fotos de facturas com sombra).
 */
export function enhanceGrayscaleContrast(rgba: Uint8ClampedArray, w: number, h: number): RgbaImage {
  const lum = toLuminanceArray(rgba, w, h);
  const hist = new Uint32Array(256);
  for (let i = 0; i < lum.length; i++) hist[lum[i]]++;

  const total = lum.length;
  const lowTarget = Math.floor(total * 0.02);
  const highTarget = Math.floor(total * 0.98);
  let acc = 0;
  let pLow = 0;
  let pHigh = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      pLow = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= highTarget) {
      pHigh = v;
      break;
    }
  }

  const range = Math.max(20, pHigh - pLow);
  const stretched = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const val = Math.round(((lum[i] - pLow) * 255) / range);
    stretched[i] = val < 0 ? 0 : val > 255 ? 255 : val;
  }

  // Sharpening leve 3x3 (kernel centro=5, vizinhos=-1 suavizado a 35%)
  const out = new Uint8ClampedArray(total * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      let v = stretched[idx];
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const sharp =
          5 * stretched[idx] -
          stretched[idx - 1] -
          stretched[idx + 1] -
          stretched[idx - w] -
          stretched[idx + w];
        const blended = Math.round(v * 0.65 + sharp * 0.35);
        v = blended < 0 ? 0 : blended > 255 ? 255 : blended;
      }
      const o = idx * 4;
      out[o] = v;
      out[o + 1] = v;
      out[o + 2] = v;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * Binarização de Otsu (ideal para QR Codes de baixo contraste e talões térmicos desbotados).
 */
export function binarizeOtsu(rgba: Uint8ClampedArray, w: number, h: number): RgbaImage {
  const lum = toLuminanceArray(rgba, w, h);
  const hist = new Uint32Array(256);
  for (let i = 0; i < lum.length; i++) hist[lum[i]]++;

  const total = lum.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }

  const out = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total; i++) {
    const v = lum[i] <= threshold ? 0 : 255;
    const o = i * 4;
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }
  return { data: out, width: w, height: h };
}

export function encodeRgbaToPngBuffer(rgba: Uint8ClampedArray, width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  return PNG.sync.write(png);
}

function tryJsQr(img: RgbaImage): string | null {
  if (img.width < 16 || img.height < 16) return null;
  const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
  return code?.data?.trim() || null;
}

function fitWithin(img: RgbaImage, maxDim: number): RgbaImage {
  const longest = Math.max(img.width, img.height);
  if (longest <= maxDim) return img;
  const scale = maxDim / longest;
  return resizeRgbaBilinear(
    img.data,
    img.width,
    img.height,
    Math.max(1, Math.round(img.width * scale)),
    Math.max(1, Math.round(img.height * scale))
  );
}

/**
 * Descodificador multi-escala e multi-região de QR Code para imagens PNG/JPEG
 * (incluindo correcção EXIF, fotos grandes, 4 cantos + faixas topo/rodapé e binarização Otsu).
 */
export function decodeQrFromImageBuffer(buffer: Buffer, mimeType: string): string | null {
  const img = decodeImageToRgba(buffer, mimeType);
  if (!img) return null;

  const { width: w, height: h } = img;
  const longest = Math.max(w, h);

  // Passagem 1: imagem completa (directa ou redimensionada a 1200px e 800px)
  if (longest <= 1400) {
    const direct = tryJsQr(img);
    if (direct) return direct;
  } else {
    const r1200 = fitWithin(img, 1200);
    const res1200 = tryJsQr(r1200);
    if (res1200) return res1200;

    const r800 = fitWithin(img, 800);
    const res800 = tryJsQr(r800);
    if (res800) return res800;
  }

  // Passagem 2: versão Otsu-binarizada da imagem completa redimensionada
  const fullScaled = fitWithin(img, 1100);
  const fullBin = binarizeOtsu(fullScaled.data, fullScaled.width, fullScaled.height);
  const binRes = tryJsQr(fullBin);
  if (binRes) return binRes;

  // Passagem 3: 4 cantos (48% x 48%) + faixas superior/inferior (38% altura)
  const cw = Math.round(w * 0.48);
  const ch = Math.round(h * 0.48);
  const regions: RgbaImage[] = [
    cropRgba(img.data, w, h, w - cw, 0, cw, ch), // topo direito
    cropRgba(img.data, w, h, w - cw, h - ch, cw, ch), // fundo direito
    cropRgba(img.data, w, h, 0, h - ch, cw, ch), // fundo esquerdo
    cropRgba(img.data, w, h, 0, 0, cw, ch), // topo esquerdo
    cropRgba(img.data, w, h, 0, 0, w, Math.round(h * 0.38)), // faixa superior
    cropRgba(img.data, w, h, 0, Math.round(h * 0.62), w, Math.round(h * 0.38)), // faixa inferior
  ];

  const scaledRegions = regions.map((r) => fitWithin(r, 900));
  for (const r of scaledRegions) {
    const found = tryJsQr(r);
    if (found) return found;
  }

  // Passagem 4: versões binarizadas (Otsu) dos 4 cantos
  for (let i = 0; i < 4; i++) {
    const r = scaledRegions[i];
    const rBin = binarizeOtsu(r.data, r.width, r.height);
    const found = tryJsQr(rBin);
    if (found) return found;
  }

  return null;
}

/**
 * Extrai imagens embebidas (`/Subtype /Image`) de um PDF (JPEG `/DCTDecode` e FlateDecode RGB/Gray 8-bit)
 * para suportar leitura de QR Codes em PDFs e OCR em PDFs digitalizados (fotografias em PDF).
 */
export function extractEmbeddedImagesFromPdf(buffer: Buffer): Array<{ buffer: Buffer; mimeType: string; pixels: number }> {
  const MAX_IMAGES = 4;
  const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
  const MAX_INFLATE_BYTES = 16 * 1024 * 1024;
  const results: Array<{ buffer: Buffer; mimeType: string; pixels: number }> = [];
  const streamTok = Buffer.from("stream");
  const endStreamTok = Buffer.from("endstream");
  let searchFrom = 0;

  while (searchFrom < buffer.length && results.length < MAX_IMAGES * 2) {
    const sIdx = buffer.indexOf(streamTok, searchFrom);
    if (sIdx === -1) break;
    if (sIdx >= 3 && buffer.subarray(sIdx - 3, sIdx).toString("latin1") === "end") {
      searchFrom = sIdx + 6;
      continue;
    }

    let dataStart = sIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a) dataStart += 1;
    else {
      searchFrom = sIdx + 6;
      continue;
    }

    const eIdx = buffer.indexOf(endStreamTok, dataStart);
    if (eIdx === -1) break;
    searchFrom = eIdx + 9;

    const dictHeader = buffer.subarray(Math.max(0, sIdx - 768), sIdx).toString("latin1");
    if (!/\/Subtype\s*\/Image\b/i.test(dictHeader)) continue;

    let dataEnd = eIdx;
    if (dataEnd > dataStart && buffer[dataEnd - 1] === 0x0a) dataEnd--;
    if (dataEnd > dataStart && buffer[dataEnd - 1] === 0x0d) dataEnd--;
    if (dataEnd <= dataStart) continue;

    const rawSlice = buffer.subarray(dataStart, dataEnd);
    if (rawSlice.length > MAX_IMAGE_BYTES) continue;

    const wMatch = dictHeader.match(/\/Width\s+(\d+)/i);
    const hMatch = dictHeader.match(/\/Height\s+(\d+)/i);
    const width = wMatch ? Number(wMatch[1]) : 0;
    const height = hMatch ? Number(hMatch[1]) : 0;
    const pixels = width * height;

    if (/\/DCTDecode\b/i.test(dictHeader)) {
      results.push({
        buffer: Buffer.from(rawSlice),
        mimeType: "image/jpeg",
        pixels: pixels > 0 ? pixels : rawSlice.length * 4,
      });
      continue;
    }

    if (
      /\/FlateDecode\b|\/Fl\b/i.test(dictHeader) &&
      width >= 32 &&
      height >= 32 &&
      width <= 5000 &&
      height <= 5000 &&
      /\/BitsPerComponent\s+8\b/i.test(dictHeader)
    ) {
      const isRgb = /\/ColorSpace\s*\/DeviceRGB\b/i.test(dictHeader);
      const isGray = /\/ColorSpace\s*\/DeviceGray\b/i.test(dictHeader);
      if (!isRgb && !isGray) continue;

      try {
        const inflated = zlib.inflateSync(rawSlice, { maxOutputLength: MAX_INFLATE_BYTES });
        const channels = isRgb ? 3 : 1;
        const expectedLen = width * height * channels;
        if (inflated.length < expectedLen) continue;

        const rgba = new Uint8ClampedArray(width * height * 4);
        for (let p = 0; p < width * height; p++) {
          const o = p * 4;
          if (isRgb) {
            rgba[o] = inflated[p * 3];
            rgba[o + 1] = inflated[p * 3 + 1];
            rgba[o + 2] = inflated[p * 3 + 2];
          } else {
            const g = inflated[p];
            rgba[o] = g;
            rgba[o + 1] = g;
            rgba[o + 2] = g;
          }
          rgba[o + 3] = 255;
        }
        const pngBuf = encodeRgbaToPngBuffer(rgba, width, height);
        results.push({ buffer: pngBuf, mimeType: "image/png", pixels });
      } catch {
        // ignora imagem FlateDecode inválida
      }
    }
  }

  return results.sort((a, b) => b.pixels - a.pixels).slice(0, MAX_IMAGES);
}

/**
 * Pré-processa fotografias antes do Tesseract OCR:
 * - Corrige orientação EXIF
 * - Redimensiona fotos de telemóvel > 1800px (evita timeout) e amplia capturas pequenas < 700px
 * - Aplica melhoria de contraste apenas em JPEGs/fotos grandes, preservando PNGs nítidos.
 */
export function preprocessImageForOcr(
  buffer: Buffer,
  mimeType: string,
  opts: { forceBinarize?: boolean } = {}
): Buffer {
  const kind = sniffImageKind(buffer, mimeType);
  if (!kind) return buffer;

  const decoded = decodeImageToRgba(buffer, mimeType);
  if (!decoded) return buffer;

  let cur = decoded;
  const longest = Math.max(cur.width, cur.height);

  if (longest > 1800) {
    const scale = 1800 / longest;
    cur = resizeRgbaBilinear(
      cur.data,
      cur.width,
      cur.height,
      Math.max(1, Math.round(cur.width * scale)),
      Math.max(1, Math.round(cur.height * scale))
    );
  } else if (longest < 700) {
    const scale = 1100 / Math.max(1, longest);
    cur = resizeRgbaBilinear(
      cur.data,
      cur.width,
      cur.height,
      Math.max(1, Math.round(cur.width * scale)),
      Math.max(1, Math.round(cur.height * scale))
    );
  }

  if (opts.forceBinarize) {
    cur = binarizeOtsu(cur.data, cur.width, cur.height);
    return encodeRgbaToPngBuffer(cur.data, cur.width, cur.height);
  }

  const shouldEnhance = kind === "jpeg" || longest > 1800;
  if (shouldEnhance) {
    cur = enhanceGrayscaleContrast(cur.data, cur.width, cur.height);
    return encodeRgbaToPngBuffer(cur.data, cur.width, cur.height);
  }

  // PNG nítido e dentro da faixa ideal: devolve buffer original sem distorção
  return buffer;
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

    // Chaves { } fora de strings literais (evita loop infinito em operadores PDF)
    if (ch === "{" || ch === "}") {
      i++;
      continue;
    }

    // Operador textual (BT, ET, Tj, TJ, Td, TD, Tm, T*, etc.)
    let j = i;
    while (j < len && !/[\s()<>[\]{}/%]/.test(content[j])) j++;
    if (j === i) {
      i++;
      continue;
    }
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

  // Fallback para PDFs minimalistas sem delimitador `stream` válido (evita ler bytes binários de imagens!)
  if (lines.length === 0 && !/\/Subtype\s*\/Image\b/i.test(buffer.subarray(0, 200_000).toString("latin1"))) {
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

  // Fallback final para PDFs simples não estruturados (nunca devolve lixo binário de PDFs digitalizados!)
  const latin = buffer.toString("latin1");
  const literalMatches = Array.from(latin.matchAll(/\(([^()\\]{2,240})\)\s*Tj/g))
    .map((m) => m[1])
    .filter(isReadablePdfLine);
  if (literalMatches.length > 0) {
    return literalMatches.join(" ");
  }
  return "";
}

const OCR_HARD_TIMEOUT_MS = 15_000;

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

export interface InvoiceParseOptions {
  ownCompanyNif?: string;
  clientQrHint?: string | null;
}

function normalizeNifCompact(raw: string | null | undefined): string {
  return (raw ?? "").replace(/[^0-9A-Z]/gi, "").toUpperCase();
}

function extractStructuredQrPairs(rawText: string): { pairs: Record<string, string>; qrRaw: string } | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Formato JSON (ex.: {"nif":"5401234567","doc":"FT 2026/01","total":114000})
  const jsonStart = trimmed.indexOf("{");
  if (jsonStart >= 0) {
    const jsonEnd = trimmed.lastIndexOf("}");
    if (jsonEnd > jsonStart) {
      try {
        const obj = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          const pairs: Record<string, string> = {};
          const str = (v: unknown) => (v !== undefined && v !== null ? String(v).trim() : "");
          if (obj.nif || obj.supplierNif || obj.nifEmitente || obj.A) {
            pairs.A = str(obj.nif ?? obj.supplierNif ?? obj.nifEmitente ?? obj.A);
          }
          if (obj.buyerNif || obj.nifAdquirente || obj.B) {
            pairs.B = str(obj.buyerNif ?? obj.nifAdquirente ?? obj.B);
          }
          if (obj.docType || obj.tipo || obj.D) {
            pairs.D = str(obj.docType ?? obj.tipo ?? obj.D);
          }
          if (obj.date || obj.data || obj.issueDate || obj.F) {
            pairs.F = str(obj.date ?? obj.data ?? obj.issueDate ?? obj.F);
          }
          if (obj.doc || obj.numero || obj.invoiceNumber || obj.document || obj.G) {
            pairs.G = str(obj.doc ?? obj.numero ?? obj.invoiceNumber ?? obj.document ?? obj.G);
          }
          if (obj.base !== undefined || obj.baseTributavel !== undefined || obj.I7 !== undefined) {
            pairs.BASE = str(obj.base ?? obj.baseTributavel ?? obj.I7);
          }
          if (obj.iva !== undefined || obj.vat !== undefined || obj.N !== undefined) {
            pairs.N = str(obj.iva ?? obj.vat ?? obj.N);
          }
          if (obj.total !== undefined || obj.montante !== undefined || obj.O !== undefined) {
            pairs.O = str(obj.total ?? obj.montante ?? obj.O);
          }
          if (obj.supplier || obj.fornecedor || obj.name || obj.emitente) {
            pairs.NAME = str(obj.supplier ?? obj.fornecedor ?? obj.name ?? obj.emitente);
          }
          if (pairs.A || pairs.G || pairs.O) {
            return { pairs, qrRaw: trimmed.slice(jsonStart, jsonEnd + 1) };
          }
        }
      } catch {
        // não é JSON válido
      }
    }
  }

  // 2. Formato URL com parâmetros (ex.: https://agt.minfin.gov.ao/qr?nif=540...&doc=FT...&total=114000)
  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch) {
    try {
      const parsed = new URL(urlMatch[0]);
      const getAny = (...keys: string[]) => {
        for (const k of keys) {
          const val = parsed.searchParams.get(k) ?? parsed.searchParams.get(k.toLowerCase()) ?? parsed.searchParams.get(k.toUpperCase());
          if (val && val.trim()) return val.trim();
        }
        return "";
      };
      const pairs: Record<string, string> = {};
      const a = getAny("A", "nif", "supplierNif", "nifEmitente", "tin", "emitter");
      const b = getAny("B", "buyerNif", "nifAdquirente", "clienteNif");
      const d = getAny("D", "docType", "tipo");
      const f = getAny("F", "data", "date", "issueDate", "emissao");
      const g = getAny("G", "doc", "numero", "invoiceNumber", "docNumber", "num");
      const base = getAny("base", "subtotal", "I7", "taxable");
      const n = getAny("N", "iva", "vat", "imposto", "tax", "I8");
      const o = getAny("O", "total", "montante", "amount", "valor");
      const name = getAny("fornecedor", "supplier", "emitente", "nome");
      if (a) pairs.A = a;
      if (b) pairs.B = b;
      if (d) pairs.D = d;
      if (f) pairs.F = f;
      if (g) pairs.G = g;
      if (base) pairs.BASE = base;
      if (n) pairs.N = n;
      if (o) pairs.O = o;
      if (name) pairs.NAME = name;
      if (pairs.A || pairs.G || pairs.O) {
        return { pairs, qrRaw: urlMatch[0] };
      }
    } catch {
      // ignora URL inválida
    }
  }

  // 3. Formato AGT / AT chave:valor separado por *, ;, | ou quebra de linha
  const agtLineMatch = rawText.match(/A\s*:\s*([0-9A-Z]{9,14})\s*[*;|\r\n][\s\S]{6,520}/i);
  if (agtLineMatch) {
    const rawSegment = agtLineMatch[0].split(/\r?\n\s*\r?\n/)[0].slice(0, 600);
    const pairs: Record<string, string> = {};
    const tokens = rawSegment.split(/[*;|\r\n]+/);
    for (const seg of tokens) {
      const idx = seg.indexOf(":");
      if (idx <= 0) continue;
      const k = seg.slice(0, idx).trim().toUpperCase();
      const v = seg.slice(idx + 1).trim();
      if (!k || !v) continue;
      // Aceita apenas chaves curtas típicas AGT/AT (evita capturar linhas de texto comuns como "Fornecedor: X")
      if (/^[A-Z][0-9]?$/.test(k)) {
        pairs[k] = v;
      }
    }
    if (pairs.A && (pairs.F || pairs.G || pairs.O || pairs.N)) {
      return { pairs, qrRaw: rawSegment.trim() };
    }
  }

  return null;
}

/**
 * Parser estruturado de facturas angolanas (AGT/PGCA) a partir de texto extraído
 * por QR Code, PDF, Tesseract OCR ou Vision IA. Nunca inventa campos inexistentes.
 */
export function parseInvoiceFieldsFromText(
  rawText: string,
  filename: string,
  sourceMethod: ExtractionMethod,
  engineConfidence?: number,
  options: InvoiceParseOptions = {}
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
  let docType: string | null = null;
  let withholdingMinor: number | null = null;
  let qrRaw: string | null = null;
  let method: ExtractionMethod = sourceMethod;

  const ownNifCompact = normalizeNifCompact(options.ownCompanyNif);

  // 1. Primeiro verifica QR Code estruturado AGT/AT, URL ou JSON
  const qrParsed = extractStructuredQrPairs(rawText);
  if (qrParsed) {
    method = "QR_AGT";
    qrRaw = qrParsed.qrRaw;
    const { pairs } = qrParsed;
    if (pairs.A) {
      const cleanA = normalizeNifCompact(pairs.A);
      if (cleanA.length >= 9) supplierNif = cleanA;
    }
    if (pairs.NAME) supplierName = pairs.NAME;
    if (pairs.D) docType = pairs.D.toUpperCase().slice(0, 6);
    if (pairs.G) {
      invoiceNumber = pairs.G.replace(/\s+/g, " ").trim().toUpperCase();
      series = invoiceNumber.split(/[\/-]/)[0]?.trim() ?? null;
      if (!docType) {
        const dtM = invoiceNumber.match(/^(FT|FR|FA|FS|NC|ND|VD|REC|PP)\b/);
        if (dtM) docType = dtM[1];
      }
    }
    if (pairs.F) {
      if (/^\d{8}$/.test(pairs.F)) {
        issueDate = `${pairs.F.slice(0, 4)}-${pairs.F.slice(4, 6)}-${pairs.F.slice(6, 8)}`;
      } else {
        issueDate = extractRawDate(pairs.F);
      }
    }
    // Bases e IVA por taxa (I3/I5/I7 = bases; I4/I6/I8 = IVAs)
    const baseParts = [pairs.I3, pairs.I5, pairs.I7]
      .map((v) => (v ? parseKzNumberToMinor(v) : null))
      .filter((v): v is number => v !== null);
    const vatParts = [pairs.I4, pairs.I6, pairs.I8]
      .map((v) => (v ? parseKzNumberToMinor(v) : null))
      .filter((v): v is number => v !== null);

    if (pairs.BASE) baseMinor = parseKzNumberToMinor(pairs.BASE);
    else if (baseParts.length > 0) baseMinor = baseParts.reduce((s, n) => s + n, 0);

    if (pairs.N) vatMinor = parseKzNumberToMinor(pairs.N);
    else if (vatParts.length > 0) vatMinor = vatParts.reduce((s, n) => s + n, 0);

    if (pairs.O) totalMinor = parseKzNumberToMinor(pairs.O);
    if (baseMinor === null && totalMinor !== null && vatMinor !== null && totalMinor >= vatMinor) {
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

  // Normaliza apenas rótulos OCR comuns (sem alterar nomes de fornecedores nem números!)
  const textForLabels = textClean
    .replace(/\bN[\s.]*[1Il][\s.]*F\.?\b/g, "NIF")
    .replace(/\bT[0O]TAL\b/gi, "TOTAL")
    .replace(/\bFACTVRA\b/gi, "FACTURA")
    .replace(/\b[1Il]VA\b/g, "IVA");

  // Detecta moeda explícita (AOA por omissão em Angola)
  let currency = "AOA";
  if (/\bUSD\b|\bUS\$\b/i.test(textClean) && !/\b(?:KZ|AOA|AKZ)\b/i.test(textClean)) {
    currency = "USD";
  } else if (/\bEUR\b|€/i.test(textClean) && !/\b(?:KZ|AOA|AKZ)\b/i.test(textClean)) {
    currency = "EUR";
  }

  // NIF do fornecedor — ignora o NIF da própria empresa quando existem vários NIFs na factura
  if (!supplierNif) {
    const labeledMatches = Array.from(
      `${textForLabels}\n${filename}`.matchAll(
        /(?:NIF|CONTRIBUINTE)[^0-9A-Z]{0,14}((?:5[\s.]?\d{3}[\s.]?\d{3}[\s.]?\d{3})|(?:\d{9}[A-Z]{2}\d{3})|(?:\d{10}))/gi
      )
    ).map((m) => normalizeNifCompact(m[1]));

    const all5Matches = Array.from(
      searchable.matchAll(/\b(5\d{2}[\s.]?\d{3}[\s.]?\d{4}|5\d{9}|\d{9}[A-Z]{2}\d{3})\b/gi)
    ).map((m) => normalizeNifCompact(m[1]));

    const candidates = [...labeledMatches, ...all5Matches].filter((n) => n.length >= 10);
    const nonOwn = ownNifCompact
      ? candidates.find((n) => n !== ownNifCompact)
      : candidates[0];
    supplierNif = nonOwn ?? candidates[0] ?? null;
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
          /(?:LDA\.?|S\.?A\.?|SOCIEDADE|COM[EÉ]RCIO|SERVI[CÇ]OS|ENDE|UNITEL|ZAP|ANGOLA\s+TELECOM|EPAL|SONANGOL|PUMANGOL|TAAG|NCR|SISTEC)/i.test(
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
    const docSearch = `${textForLabels}\n${filename}`;
    const docM =
      docSearch.match(
        /(?:FACTURA|FATURA|DOC(?:UMENTO)?|RECIBO)\s*(?:N\.?[º°o]?|NUM(?:ERO)?)?\s*[:#\-]?\s*((?:FT|FR|FA|FS|NC|ND|VD|REC|PP)?\s*[A-Z0-9]{0,8}\/\d{1,8})/i
      ) ||
      docSearch.match(/\b((?:FT|FR|FA|FS|NC|ND|VD|REC)\s?[A-Z0-9]{0,8}\/\d{1,8})\b/i) ||
      docSearch.match(/\b((?:FT|FR|FA|FS|NC|ND|VD|REC)[\s-]+\d{4}[\/-]\d{1,8})\b/i);
    if (docM) {
      invoiceNumber = docM[1].replace(/\s+/g, " ").trim().toUpperCase();
      series = invoiceNumber.split(/[\/-]/)[0]?.trim() ?? null;
    }
  }

  if (!docType && invoiceNumber) {
    const dtM = invoiceNumber.match(/^(FT|FR|FA|FS|NC|ND|VD|REC|PP)\b/);
    if (dtM) docType = dtM[1];
  }

  if (!issueDate) {
    issueDate = extractDateFromText(searchable);
  }

  // Rejunta números quebrados por quebra de linha após etiqueta monetária quando a continuação começa por 0xx (ex.: "Total 114\n000,00")
  // E também permite rótulo numa linha e valor na linha seguinte (ex.: "Total a Pagar\n114.000,00 Kz")
  const textForAmounts = textForLabels
    .replace(
      /(\b(?:TOTAL|BASE|IVA|SUB-?TOTAL|RETEN[CÇ][AÃ]O)\b[^\n]{0,30}\b\d{1,3})\s*\n\s*(0\d{2}(?:[.,]\d{1,2})?\b)/gi,
      "$1 $2"
    );

  // Número monetário sem atravessar quebras de linha nem engolir percentagens/outros valores adjacentes
  // Suporta espaços Unicode (NBSP, narrow NBSP \u202F, thin space \u2009), múltiplos espaços e separadores PT/AO/EN
  const hSpace = "[ \\t\\u00A0\\u202F\\u2009\\u2007]";
  const thouSep = `(?:${hSpace}+|${hSpace}*[.,']${hSpace}*)`;
  const numPattern = `([0-9]{1,3}(?:${thouSep}[0-9]{3})+(?:[.,][0-9]{1,3})?|[0-9]+(?:[.,][0-9]{1,3})?)`;
  const curOpt = `(?:\\(?\\s*(?:KZ|AOA|AKZ|USD|EUR)\\s*\\)?)?`;
  const labelToValSep = `(?:\\s*${curOpt}\\s*[:\\-]?\\s*(?:\\n\\s*)?${curOpt}\\s*)`;

  if (baseMinor === null) {
    const baseM = textForAmounts.match(
      new RegExp(
        `(?:\\bBASE\\s*(?:TRIBUT[AÁ]VEL|IMPON[IÍ]VEL)?\\b|\\bSUB-?TOTAL\\b|VALOR\\s*(?:L[IÍ]QUIDO|BASE|IL[IÍ]QUIDO)|INCID[EÊ]NCIA)${labelToValSep}${numPattern}`,
        "i"
      )
    );
    if (baseM) baseMinor = parseKzNumberToMinor(baseM[1]);
  }

  if (vatMinor === null) {
    const vatM = textForAmounts.match(
      new RegExp(
        `(?:\\bIVA\\b|IMPOSTO\\s+SOBRE\\s+VALOR\\s+ACRESCENTADO)\\s*(?:\\(?\\s*(14|7|5|1|0)(?:[.,]0+)?\\s*%\\s*\\)?)?${labelToValSep}${numPattern}`,
        "i"
      )
    );
    if (vatM) {
      if (vatM[1]) vatRatePct = Number(vatM[1]);
      vatMinor = parseKzNumberToMinor(vatM[2]);
    }
  }

  if (withholdingMinor === null) {
    const retM = textForAmounts.match(
      new RegExp(
        `(?:RETEN[CÇ][AÃ]O(?:\\s+NA\\s+FONTE)?(?:\\s+(?:II|IP|IRT))?(?:\\s*\\(?\\s*6[.,]5\\s*%\\s*\\)?)?)${labelToValSep}${numPattern}`,
        "i"
      )
    );
    if (retM) {
      const parsedRet = parseKzNumberToMinor(retM[1]);
      if (parsedRet !== null && parsedRet > 0) withholdingMinor = parsedRet;
    }
  }

  if (totalMinor === null) {
    // Preferir "TOTAL A PAGAR" / "TOTAL GERAL", depois início de linha, depois "Total <valor>" inline (excluindo "Subtotal")
    const totalQual = `(?:\\s*(?:c\\/\\s*IVA|com\\s+IVA|em\\s+(?:KZ|AOA|AKZ|USD|EUR)))?${labelToValSep}`;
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
    withholdingMinor !== null
      ? `Retenção detectada no documento: ${formatKz(withholdingMinor)} — confirme enquadramento legal.`
      : isServiceHint && (baseMinor ?? totalMinor ?? 0) >= 2_000_000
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
    docType: { value: docType, confidence: fieldConf(docType) },
    withholdingMinor: { value: withholdingMinor, confidence: fieldConf(withholdingMinor) },
    currency,
    qrRaw,
    suggestedWithholding,
    arithmeticMismatch,
    arithmeticNote,
    overallConfidence,
    extractionMethod: method,
    fieldsNeedingReview,
    rawTextPreview: textClean.trim().slice(0, 600) || undefined,
  };
}

function countCoreFields(res: ExtractedInvoiceFields): number {
  return [
    res.supplierNif.value,
    res.invoiceNumber.value,
    res.issueDate.value,
    res.totalMinor.value,
  ].filter((v) => v !== null).length;
}

/**
 * Pipeline assíncrono real de extracção documental:
 * 1. TXT / CSV / XML: leitura directa UTF-8 + detecção de QR AGT ou texto estruturado.
 * 2. PDF (`application/pdf`): texto real (`unpdf` + unclipped stream) + busca de QR Code em imagens embebidas
 *    + fallback OCR Tesseract sobre imagens embebidas para PDFs digitalizados / fotografias em PDF!
 * 3. Imagens (PNG/JPEG/WEBP): QR Code multi-escala/cantos com EXIF → Vision IA opcional → OCR Tesseract PT
 *    pré-processado (com 2ª passagem Otsu quando confiança < 60% ou < 2 campos).
 */
export async function extractInvoiceMetadataAsync(
  buffer: Buffer,
  filename: string,
  mimeType: string,
  options: InvoiceParseOptions = {}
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
    return parseInvoiceFieldsFromText(text, filename, "TEXT_PARSER", undefined, options);
  }

  // 2. PDF: texto embebido + QR em imagens embebidas + OCR em PDFs digitalizados
  if (mime === "application/pdf" || filename.toLowerCase().endsWith(".pdf")) {
    const pdfText = await extractTextFromPdfBuffer(buffer);
    const embeddedImages = extractEmbeddedImagesFromPdf(buffer);

    let qrText: string | null = options.clientQrHint?.trim() || null;
    if (!qrText) {
      for (const img of embeddedImages) {
        const found = decodeQrFromImageBuffer(img.buffer, img.mimeType);
        if (found) {
          qrText = found;
          break;
        }
      }
    }

    const hasText = pdfText.trim().length > 0;
    const combinedDirect = [qrText, hasText ? pdfText : null].filter(Boolean).join("\n");
    const directParsed = combinedDirect
      ? parseInvoiceFieldsFromText(
          combinedDirect,
          filename,
          qrText ? "QR_AGT" : "PDF_TEXT",
          qrText ? 96 : undefined,
          options
        )
      : null;

    // Se já temos texto PDF/QR suficientemente completo (≥ 2 campos principais), devolve logo
    if (directParsed && (qrText || countCoreFields(directParsed) >= 2)) {
      return directParsed;
    }

    // PDF digitalizado / foto convertida em PDF: corre OCR Tesseract sobre até 2 imagens maiores
    if (embeddedImages.length > 0) {
      const ocrChunks: string[] = [];
      let bestConf = 0;
      let anyTimeout = false;
      for (const img of embeddedImages.slice(0, 2)) {
        const pre = preprocessImageForOcr(img.buffer, img.mimeType);
        const ocr = await extractTextWithTesseract(pre, OCR_HARD_TIMEOUT_MS);
        if (ocr?.timedOut) {
          anyTimeout = true;
          break;
        }
        if (ocr && ocr.text.trim().length > 0) {
          ocrChunks.push(ocr.text);
          if (ocr.confidence > bestConf) bestConf = ocr.confidence;
        }
      }

      if (ocrChunks.length > 0) {
        const combined = [qrText, hasText ? pdfText : null, ...ocrChunks].filter(Boolean).join("\n");
        return parseInvoiceFieldsFromText(
          combined,
          filename,
          qrText ? "QR_AGT" : "OCR_TESSERACT",
          qrText ? 96 : bestConf,
          options
        );
      }

      if (directParsed) {
        if (anyTimeout) directParsed.ocrTimedOut = true;
        return directParsed;
      }

      if (anyTimeout) {
        const fallback = parseInvoiceFieldsFromText("", filename, "FILENAME_HEURISTIC", undefined, options);
        fallback.ocrTimedOut = true;
        fallback.fieldsNeedingReview.push(
          "OCR do PDF digitalizado atingiu o limite rápido (ficheiro guardado — reveja os campos)"
        );
        return fallback;
      }
    }

    if (directParsed) return directParsed;
    return parseInvoiceFieldsFromText("", filename, "FILENAME_HEURISTIC", undefined, options);
  }

  // 3. Imagens (PNG / JPEG / WEBP): QR Code multi-escala/EXIF → Vision IA opcional → OCR Tesseract PT pré-processado (2 passagens)
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(filename)) {
    const clientQr = options.clientQrHint?.trim() || null;
    const qrText = clientQr || decodeQrFromImageBuffer(buffer, mime);
    if (qrText) {
      const parsedQr = parseInvoiceFieldsFromText(qrText, filename, "QR_AGT", 96, options);
      if (parsedQr.overallConfidence >= 70 && countCoreFields(parsedQr) >= 3) {
        return parsedQr;
      }
    }

    const visionText = await extractTextWithOpenAiVision(buffer, mime);
    if (visionText) {
      const combined = qrText ? `${qrText}\n${visionText}` : visionText;
      return parseInvoiceFieldsFromText(combined, filename, "OCR_VISION", 92, options);
    }

    const t0 = Date.now();
    const pass1Buf = preprocessImageForOcr(buffer, mime);
    const ocr1 = await extractTextWithTesseract(pass1Buf, OCR_HARD_TIMEOUT_MS);

    let bestOcrText = ocr1 && !ocr1.timedOut ? ocr1.text : "";
    let bestOcrConf = ocr1 && !ocr1.timedOut ? ocr1.confidence : 0;
    let bestParsed =
      bestOcrText.trim().length > 0
        ? parseInvoiceFieldsFromText(
            qrText ? `${qrText}\n${bestOcrText}` : bestOcrText,
            filename,
            qrText ? "QR_AGT" : "OCR_TESSERACT",
            qrText ? 96 : bestOcrConf,
            options
          )
        : null;

    // 2ª passagem com binarização de Otsu se a 1ª leitura ficou fraca e ainda há tempo no orçamento
    const elapsedMs = Date.now() - t0;
    const needsRetry =
      !ocr1?.timedOut &&
      elapsedMs < 7_500 &&
      (!bestParsed || bestOcrConf < 60 || countCoreFields(bestParsed) < 2);

    if (needsRetry) {
      const remainingMs = Math.max(4_000, OCR_HARD_TIMEOUT_MS - elapsedMs);
      const pass2Buf = preprocessImageForOcr(buffer, mime, { forceBinarize: true });
      const ocr2 = await extractTextWithTesseract(pass2Buf, remainingMs);
      if (ocr2 && !ocr2.timedOut && ocr2.text.trim().length > 0) {
        const parsed2 = parseInvoiceFieldsFromText(
          qrText ? `${qrText}\n${ocr2.text}` : ocr2.text,
          filename,
          qrText ? "QR_AGT" : "OCR_TESSERACT",
          qrText ? 96 : ocr2.confidence,
          options
        );
        const score1 = bestParsed ? countCoreFields(bestParsed) * 100 + bestOcrConf : -1;
        const score2 = countCoreFields(parsed2) * 100 + ocr2.confidence;
        if (score2 > score1) {
          bestParsed = parsed2;
          bestOcrText = ocr2.text;
          bestOcrConf = ocr2.confidence;
        }
      }
    }

    if (bestParsed) {
      return bestParsed;
    }

    if (qrText) {
      return parseInvoiceFieldsFromText(qrText, filename, "QR_AGT", 90, options);
    }

    if (ocr1?.timedOut) {
      const fallback = parseInvoiceFieldsFromText("", filename, "FILENAME_HEURISTIC", undefined, options);
      fallback.ocrTimedOut = true;
      fallback.fieldsNeedingReview.push(
        "OCR de imagem atingiu o limite rápido (ficheiro guardado — reveja os campos)"
      );
      return fallback;
    }
  }

  return parseInvoiceFieldsFromText("", filename, "FILENAME_HEURISTIC", undefined, options);
}
