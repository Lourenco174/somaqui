"use client";

import jsQR from "jsqr";

export interface ClientOcrPreprocessResult {
  file: File;
  qrText: string | null;
}

const MAX_UPLOAD_DIMENSION = 2000;
const MAX_UPLOAD_BYTES = 2_500_000;

function scanRegionWithJsQr(
  sourceCanvas: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxDim: number,
  highContrast: boolean
): string | null {
  if (sw < 24 || sh < 24) return null;
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const work = document.createElement("canvas");
  work.width = dw;
  work.height = dh;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, dw, dh);

  const imgData = ctx.getImageData(0, 0, dw, dh);
  const data = imgData.data;

  if (highContrast) {
    let minL = 255;
    let maxL = 0;
    const lum = new Uint8Array(dw * dh);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const l = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      lum[p] = l;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }
    const range = Math.max(1, maxL - minL);
    const thresh = minL + range * 0.52;
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const v = lum[p] < thresh ? 0 : 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }

  const code = jsQR(data, dw, dh, { inversionAttempts: "attemptBoth" });
  return code?.data?.trim() || null;
}

export function scanCanvasForQrCode(canvas: HTMLCanvasElement): string | null {
  const w = canvas.width;
  const h = canvas.height;
  if (w < 24 || h < 24) return null;

  // 1. Imagem completa (normal + contrastada)
  const full1 = scanRegionWithJsQr(canvas, 0, 0, w, h, 1200, false);
  if (full1) return full1;

  const full2 = scanRegionWithJsQr(canvas, 0, 0, w, h, 900, true);
  if (full2) return full2;

  // 2. 4 cantos (48% x 48%) — onde costumam estar QR Codes AGT/AT
  const cw = Math.round(w * 0.48);
  const ch = Math.round(h * 0.48);
  const corners: Array<[number, number, number, number]> = [
    [w - cw, 0, cw, ch], // topo direito
    [w - cw, h - ch, cw, ch], // fundo direito
    [0, h - ch, cw, ch], // fundo esquerdo
    [0, 0, cw, ch], // topo esquerdo
    [0, 0, w, Math.round(h * 0.38)], // faixa superior
    [0, Math.round(h * 0.62), w, Math.round(h * 0.38)], // faixa inferior
  ];

  for (const [sx, sy, sw, sh] of corners) {
    const res = scanRegionWithJsQr(canvas, sx, sy, sw, sh, 900, false);
    if (res) return res;
  }

  for (const [sx, sy, sw, sh] of corners.slice(0, 4)) {
    const res = scanRegionWithJsQr(canvas, sx, sy, sw, sh, 900, true);
    if (res) return res;
  }

  return null;
}

async function loadImageSource(
  file: File
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // fallback para HTMLImageElement abaixo
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Não foi possível carregar a imagem."));
      el.src = url;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/**
 * Pré-processa fotografias no browser (orientação EXIF automática via createImageBitmap,
 * leitura multi-região de QR Code via jsQR, redimensionamento de fotos enormes > 2000px)
 * antes de enviar ao servidor para OCR/QR.
 */
export async function preprocessPhotoAndScanQrClient(file: File): Promise<ClientOcrPreprocessResult> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { file, qrText: null };
  }
  const mime = (file.type || "").toLowerCase();
  const isImage = mime.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name);
  if (!isImage) {
    return { file, qrText: null };
  }

  let loaded: Awaited<ReturnType<typeof loadImageSource>> | null = null;
  try {
    loaded = await loadImageSource(file);
    const { width, height } = loaded;
    if (!width || !height) {
      return { file, qrText: null };
    }

    const scale = Math.min(1, MAX_UPLOAD_DIMENSION / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return { file, qrText: null };
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, targetW, targetH);
    loaded.draw(ctx, targetW, targetH);

    // 1. Tenta ler QR Code localmente com resolução nítida e EXIF já corrigido
    const qrText = scanCanvasForQrCode(canvas);

    // 2. Optimiza apenas se a imagem for grande, webp ou muito pesada
    const needsReencode =
      scale < 1 || mime === "image/webp" || file.size > MAX_UPLOAD_BYTES;
    if (!needsReencode) {
      return { file, qrText };
    }

    const isPngSmall = mime === "image/png" && file.size <= 1_800_000;
    const outType = isPngSmall ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outType, outType === "image/jpeg" ? 0.92 : undefined)
    );
    if (!blob) {
      return { file, qrText };
    }

    const baseName = file.name.replace(/\.[^.]+$/, "");
    const ext = outType === "image/png" ? "png" : "jpg";
    const optimized = new File([blob], `${baseName}.${ext}`, { type: outType });
    return { file: optimized, qrText };
  } catch {
    return { file, qrText: null };
  } finally {
    loaded?.cleanup();
  }
}
