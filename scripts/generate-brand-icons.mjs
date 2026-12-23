import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, "public");
fs.mkdirSync(PUBLIC_DIR, { recursive: true });

// Cor base (0..255)
function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixRgb(a, b, t) {
  const k = Math.max(0, Math.min(1, t));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

// Distância assinada a um rectângulo arredondado centrado em (cx, cy) com meia-dimensão (hw, hh) e raio r
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

// Distância a um segmento de recta (ax, ay) -> (bx, by)
function distToSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const lenSq = abx * abx + aby * aby || 1;
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / lenSq));
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

// Distância a uma curva cúbica de Bézier (amostrada)
function cubicBezier(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return [
    uuu * p0[0] + 3 * uu * t * p1[0] + 3 * u * tt * p2[0] + ttt * p3[0],
    uuu * p0[1] + 3 * uu * t * p1[1] + 3 * u * tt * p2[1] + ttt * p3[1],
  ];
}

function samplePolyline(curves, steps = 40) {
  const pts = [];
  for (const c of curves) {
    if (c.type === "line") {
      pts.push(c.p0, c.p1);
    } else if (c.type === "cubic") {
      for (let i = 0; i <= steps; i++) {
        pts.push(cubicBezier(c.p0, c.p1, c.p2, c.p3, i / steps));
      }
    }
  }
  return pts;
}

function pointInPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// Polígono exacto do arco orbital no viewBox 64x64 de src/app/icon.svg:
// M 19 41.5 C 29 29 41 19 57 12 C 43 22 33 32 25.5 41.5 Z
const ICON_ORBIT_POLY = [
  ...Array.from({ length: 40 }, (_, i) =>
    cubicBezier([19, 41.5], [29, 29], [41, 19], [57, 12], i / 40)
  ),
  ...Array.from({ length: 40 }, (_, i) =>
    cubicBezier([57, 12], [43, 22], [33, 32], [25.5, 41.5], i / 40)
  ),
];

const BG_DARK = hexToRgb("#05070B");
const WHITE = hexToRgb("#FFFFFF");
const ORBIT_START = hexToRgb("#1D9BF0");
const ORBIT_END = hexToRgb("#BAE6FD");
const GLOW_BLUE = hexToRgb("#0B57D0");

function renderOrbitalIconSample(vx, vy) {
  // Fundo quadrado arredondado (rx=12 em 64x64)
  const bgDist = sdRoundRect(vx, vy, 32, 32, 32, 32, 12);
  if (bgDist > 0) {
    return [0, 0, 0, 0];
  }

  let col = [...BG_DARK];

  // Rectângulo Q branco: x=14, y=19, w=32, h=24, rx=5.5, stroke-width=4.6
  const qRectDist = Math.abs(sdRoundRect(vx, vy, 30, 31, 16, 12, 5.5)) - 2.3;
  // Perna diagonal Q branca: M 34 43 L 41 51, stroke-width=4.6
  const qTailDist = distToSegment(vx, vy, 34, 43, 41, 51) - 2.3;
  if (qRectDist <= 0 || qTailDist <= 0) {
    col = [...WHITE];
  }

  // Arco orbital azul (#1D9BF0 -> #BAE6FD de baixo-esquerda para cima-direita)
  if (pointInPolygon(vx, vy, ICON_ORBIT_POLY)) {
    const t = (vx / 64 + (1 - vy / 64)) * 0.5;
    const gradT = Math.max(0, Math.min(1, (t - 0.25) / 0.65));
    col = mixRgb(ORBIT_START, ORBIT_END, gradT);
  }

  return [col[0], col[1], col[2], 255];
}

function generateSquareIcon(size, opts = { samples: 4 }) {
  const png = new PNG({ width: size, height: size });
  const S = opts.samples;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const vx = ((x + (sx + 0.5) / S) / size) * 64;
          const vy = ((y + (sy + 0.5) / S) / size) * 64;
          const sample = renderOrbitalIconSample(vx, vy);
          const sa = sample[3] / 255;
          r += sample[0] * sa;
          g += sample[1] * sa;
          b += sample[2] * sa;
          a += sa;
        }
      }
      const idx = (y * size + x) * 4;
      if (a > 0) {
        png.data[idx] = Math.round(r / a);
        png.data[idx + 1] = Math.round(g / a);
        png.data[idx + 2] = Math.round(b / a);
        png.data[idx + 3] = Math.round((a / (S * S)) * 255);
      } else {
        png.data[idx] = 0;
        png.data[idx + 1] = 0;
        png.data[idx + 2] = 0;
        png.data[idx + 3] = 0;
      }
    }
  }
  return PNG.sync.write(png);
}

// Empacota múltiplos buffers PNG num contentor ICO padrão (compatível com todos os navegadores e Googlebot)
function buildIcoFromPngs(items) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = icon
  header.writeUInt16LE(items.length, 4);

  const dirEntries = [];
  let offset = 6 + items.length * 16;
  for (const item of items) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(item.size >= 256 ? 0 : item.size, 0); // width
    entry.writeUInt8(item.size >= 256 ? 0 : item.size, 1); // height
    entry.writeUInt8(0, 2); // color palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(item.buffer.length, 8); // image size
    entry.writeUInt32LE(offset, 12); // image offset
    dirEntries.push(entry);
    offset += item.buffer.length;
  }

  return Buffer.concat([header, ...dirEntries, ...items.map((i) => i.buffer)]);
}

// Wordmark SOMAQUI vectorial para og-image.png (viewBox 436x74 de src/components/somaqui-logo.tsx)
const WM_STROKES = [
  // S
  samplePolyline([
    { type: "cubic", p0: [55, 29], p1: [55, 26.2], p2: [52.8, 25], p3: [49, 25] },
    { type: "line", p0: [49, 25], p1: [19, 25] },
    { type: "cubic", p0: [19, 25], p1: [14.5, 25], p2: [12, 27.4], p3: [12, 31.5] },
    { type: "line", p0: [12, 31.5], p1: [12, 34.5] },
    { type: "cubic", p0: [12, 34.5], p1: [12, 38.6], p2: [14.5, 41], p3: [19, 41] },
    { type: "line", p0: [19, 41], p1: [49, 41] },
    { type: "cubic", p0: [49, 41], p1: [53.5, 41], p2: [56, 43.4], p3: [56, 47.5] },
    { type: "line", p0: [56, 47.5], p1: [56, 50.5] },
    { type: "cubic", p0: [56, 50.5], p1: [56, 54.6], p2: [53.5, 57], p3: [49, 57] },
    { type: "line", p0: [49, 57], p1: [18, 57] },
    { type: "cubic", p0: [18, 57], p1: [14.2, 57], p2: [12, 55.6], p3: [12, 53] },
  ], 16),
  // M
  [[139, 60.2], [139, 25], [141.5, 25], [165, 50.5], [188.5, 25], [191, 25], [191, 60.2]],
  // A legs (clipped vertically to [21.8, 60.2])
  [[208.9, 60.2], [231, 25], [235, 25], [257.1, 60.2]],
  // A crossbar
  [[218.5, 48.5], [247.5, 48.5]],
  // Q tail
  [[302, 57], [311.5, 67]],
  // U
  samplePolyline([
    { type: "line", p0: [340, 21.8], p1: [340, 50.5] },
    { type: "cubic", p0: [340, 50.5], p1: [340, 54.6], p2: [342.5, 57], p3: [347, 57] },
    { type: "line", p0: [347, 57], p1: [379, 57] },
    { type: "cubic", p0: [379, 57], p1: [383.5, 57], p2: [386, 54.6], p3: [386, 50.5] },
    { type: "line", p0: [386, 50.5], p1: [386, 21.8] },
  ], 16),
  // I
  [[405, 21.8], [405, 60.2]],
];

const WM_ORBIT_POLY = [
  ...Array.from({ length: 48 }, (_, i) =>
    cubicBezier([281, 55.2], [306, 34.5], [344, 17.8], [424, 7.5], i / 48)
  ),
  ...Array.from({ length: 48 }, (_, i) =>
    cubicBezier([424, 7.5], [351, 22.8], [314, 39.2], [293.5, 55.2], i / 48)
  ),
];

function polylineDistance(px, py, pts) {
  let minD = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distToSegment(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (d < minD) minD = d;
  }
  return minD;
}

function generateOgImage() {
  const W = 1200;
  const H = 630;
  const png = new PNG({ width: W, height: H });

  // Posição e escala do wordmark (viewBox 436x74)
  const wmScale = 1.95; // ~850px largura
  const wmW = 436 * wmScale;
  const wmH = 74 * wmScale;
  const wmX0 = (W - wmW) / 2;
  const wmY0 = (H - wmH) / 2 - 18;
  const strokeHalf = 3.2;

  // Barra de acento inferior
  const barY = wmY0 + wmH + 46;
  const barHalfW = 140;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Fundo #05070B com halo radial azul subtil atrás do wordmark
      const gx = (x - W * 0.54) / 560;
      const gy = (y - H * 0.44) / 310;
      const glow = Math.exp(-(gx * gx + gy * gy) * 1.45) * 0.28;
      let col = mixRgb(BG_DARK, GLOW_BLUE, glow);

      // Moldura exterior subtil
      if (x >= 32 && x <= W - 32 && y >= 32 && y <= H - 32) {
        const edge = Math.min(x - 32, W - 32 - x, y - 32, H - 32 - y);
        if (edge < 2) {
          col = mixRgb(col, ORBIT_START, 0.22);
        }
      }

      // Grelha subtil decorativa de fundo (tipo radar/precisão)
      if ((x % 60 === 0 || y % 60 === 0) && x > 48 && x < W - 48 && y > 48 && y < H - 48) {
        col = mixRgb(col, [29, 155, 240], 0.045);
      }

      // Wordmark SOMAQUI (supersampling 2x2 apenas na caixa delimitadora)
      if (x >= wmX0 - 16 && x <= wmX0 + wmW + 16 && y >= wmY0 - 16 && y <= wmY0 + wmH + 16) {
        let hitW = 0;
        let hitO = 0;
        let otSum = 0;
        for (let sy = 0; sy < 2; sy++) {
          for (let sx = 0; sx < 2; sx++) {
            const vx = (x + (sx + 0.5) / 2 - wmX0) / wmScale;
            const vy = (y + (sy + 0.5) / 2 - wmY0) / wmScale;

            // O e Q rectângulos
            const oDist = Math.abs(sdRoundRect(vx, vy, 97, 41, 23, 16, 6.5)) - strokeHalf;
            const qDist = Math.abs(sdRoundRect(vx, vy, 298, 41, 23, 16, 6.5)) - strokeHalf;
            let whiteHit = oDist <= 0 || qDist <= 0;
            if (!whiteHit) {
              for (const pts of WM_STROKES) {
                if (polylineDistance(vx, vy, pts) <= strokeHalf) {
                  whiteHit = true;
                  break;
                }
              }
            }
            if (whiteHit) hitW += 1;

            if (pointInPolygon(vx, vy, WM_ORBIT_POLY)) {
              hitO += 1;
              otSum += Math.max(0, Math.min(1, (vx - 281) / (424 - 281)));
            }
          }
        }
        if (hitW > 0) {
          col = mixRgb(col, WHITE, hitW / 4);
        }
        if (hitO > 0) {
          const avgT = otSum / hitO;
          col = mixRgb(col, mixRgb(ORBIT_START, ORBIT_END, avgT), hitO / 4);
        }
      }

      // Barra orbital azul minimalista abaixo do wordmark
      if (y >= barY && y < barY + 4 && Math.abs(x - W / 2) <= barHalfW) {
        const bt = (x - (W / 2 - barHalfW)) / (barHalfW * 2);
        col = mixRgb(ORBIT_START, ORBIT_END, bt);
      }

      const idx = (y * W + x) * 4;
      png.data[idx] = Math.round(col[0]);
      png.data[idx + 1] = Math.round(col[1]);
      png.data[idx + 2] = Math.round(col[2]);
      png.data[idx + 3] = 255;
    }
  }

  return PNG.sync.write(png);
}

const icon16 = generateSquareIcon(16, { samples: 6 });
const icon32 = generateSquareIcon(32, { samples: 4 });
const icon48 = generateSquareIcon(48, { samples: 4 });
const icon96 = generateSquareIcon(96, { samples: 4 });
const icon180 = generateSquareIcon(180, { samples: 3 });
const icon192 = generateSquareIcon(192, { samples: 3 });
const icon512 = generateSquareIcon(512, { samples: 2 });
const ogImage = generateOgImage();

fs.writeFileSync(path.join(PUBLIC_DIR, "icon-48.png"), icon48);
fs.writeFileSync(path.join(PUBLIC_DIR, "icon-96.png"), icon96);
fs.writeFileSync(path.join(PUBLIC_DIR, "apple-touch-icon.png"), icon180);
fs.writeFileSync(path.join(PUBLIC_DIR, "icon-192.png"), icon192);
fs.writeFileSync(path.join(PUBLIC_DIR, "icon-512.png"), icon512);
fs.writeFileSync(
  path.join(PUBLIC_DIR, "favicon.ico"),
  buildIcoFromPngs([
    { size: 16, buffer: icon16 },
    { size: 32, buffer: icon32 },
    { size: 48, buffer: icon48 },
  ])
);
fs.writeFileSync(path.join(PUBLIC_DIR, "og-image.png"), ogImage);

console.log("Generated brand icons and OG image successfully:");
for (const file of [
  "favicon.ico",
  "icon-48.png",
  "icon-96.png",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "og-image.png",
]) {
  const stat = fs.statSync(path.join(PUBLIC_DIR, file));
  console.log(`  public/${file}: ${stat.size} bytes`);
}
