/**
 * Verificação E2E Playwright da Fase 0:
 * - Testa colisões reais (`getBoundingClientRect()`) na barra lateral e barra superior
 *   em 1280x720, 1440x900, 1920x1080 e 390x844.
 * - Verifica ausência de overflow horizontal (`scrollWidth <= clientWidth`).
 * - Valida `/api/health` mínimo (`{ ok: true }`), `Content-Security-Policy`, ausência de `X-Powered-By`
 *   e protecção `401` em endpoints privados sem sessão.
 */
import { chromium } from "playwright";

const BASE = process.env.SOMAQUI_E2E_URL || "http://127.0.0.1:3105";

const VIEWPORTS = [
  { name: "desktop-1280", width: 1280, height: 720 },
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "desktop-1920", width: 1920, height: 1080 },
  { name: "mobile-390", width: 390, height: 844 },
];

const ROUTES = [
  "/",
  "/fecho",
  "/empresas",
  "/documentos",
  "/lancamentos",
  "/reconciliacao",
  "/fiscalidade",
  "/copilot",
  "/escritorio",
  "/migracao",
  "/relatorios",
  "/equipa",
];

async function main() {
  // 1. Verificar segurança e /api/health sem sessão
  const healthRes = await fetch(`${BASE}/api/health`);
  const healthBody = await healthRes.json();
  const xPoweredBy = healthRes.headers.get("x-powered-by");
  const csp = healthRes.headers.get("content-security-policy");

  if (healthRes.status !== 200 || JSON.stringify(healthBody) !== JSON.stringify({ ok: true })) {
    throw new Error(`/api/health deve devolver estritamente {"ok":true}. Recebido: ${healthRes.status} ${JSON.stringify(healthBody)}`);
  }
  if (xPoweredBy) {
    throw new Error(`Header X-Powered-By ainda presente: ${xPoweredBy}`);
  }
  if (!csp || !csp.includes("default-src 'self'")) {
    throw new Error(`Header Content-Security-Policy ausente ou incompleto: ${csp}`);
  }

  for (const priv of [
    "/api/companies",
    "/api/entries",
    "/api/admin/health",
    "/api/fiscal/vat?companyId=00000000-0000-0000-0000-000000000000&periodId=00000000-0000-0000-0000-000000000000",
    "/api/fiscal/payroll?companyId=00000000-0000-0000-0000-000000000000",
    "/api/copilot/audit?companyId=00000000-0000-0000-0000-000000000000&periodId=00000000-0000-0000-0000-000000000000",
    "/api/documents/files?companyId=00000000-0000-0000-0000-000000000000",
    "/api/reports/executive?companyId=00000000-0000-0000-0000-000000000000",
    "/api/fiscal/calendar",
  ]) {
    const r = await fetch(`${BASE}${priv}`);
    if (r.status !== 401) {
      throw new Error(`Endpoint privado ${priv} deveria devolver 401 sem sessão, devolveu ${r.status}`);
    }
  }
  console.log("SECURITY_CHECKS_OK:", { healthBody, hasCsp: true, xPoweredBy: null, private401: true });

  // 2. Login via browser na instância de teste isolada (usa Chromium bundled ou Chrome/Edge do sistema)
  let browser;
  for (const opts of [{ headless: true }, { headless: true, channel: "chrome" }, { headless: true, channel: "msedge" }]) {
    try {
      browser = await chromium.launch(opts);
      break;
    } catch {
      // tenta próximo canal disponível
    }
  }
  if (!browser) {
    throw new Error("Nenhum navegador Chromium/Chrome/Edge disponível para Playwright.");
  }
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  const loginRes = await page.evaluate(async () => {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@somaqui.demo", password: "Somaqui2026!" }),
    });
    return { status: res.status, ok: res.ok };
  });
  if (!loginRes.ok) {
    throw new Error(`Login de teste falhou: ${JSON.stringify(loginRes)}`);
  }

  const report = [];

  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const route of ROUTES) {
      await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflowPx = Math.max(0, doc.scrollWidth - doc.clientWidth);

        function visibleRects(container) {
          if (!container) return [];
          const items = Array.from(container.querySelectorAll("a, button, select, input"));
          const rects = [];
          for (const el of items) {
            const st = getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            rects.push({
              label: (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 35),
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
            });
          }
          return rects;
        }

        function findCollisions(rects) {
          const cols = [];
          for (let i = 0; i < rects.length; i++) {
            for (let j = i + 1; j < rects.length; j++) {
              const a = rects[i];
              const b = rects[j];
              const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (overlapX > 2 && overlapY > 2) {
                cols.push(`${a.label} <-> ${b.label} (${Math.round(overlapX)}x${Math.round(overlapY)}px)`);
              }
            }
          }
          return cols;
        }

        const header = document.querySelector("header");
        const aside = document.querySelector("aside");
        const headerCols = findCollisions(visibleRects(header));
        const asideCols = findCollisions(visibleRects(aside));

        // Verificar também colisão entre aside e header/main
        let asideOverlap = null;
        if (aside && header) {
          const ar = aside.getBoundingClientRect();
          const hr = header.getBoundingClientRect();
          if (ar.width > 0 && ar.right > hr.left + 2) {
            asideOverlap = `aside.right(${Math.round(ar.right)}) > header.left(${Math.round(hr.left)})`;
          }
        }

        return { overflowPx, headerCols, asideCols, asideOverlap };
      });

      if (
        metrics.overflowPx > 2 ||
        metrics.headerCols.length > 0 ||
        metrics.asideCols.length > 0 ||
        metrics.asideOverlap
      ) {
        throw new Error(
          `Falha de layout em ${vp.name} (${vp.width}x${vp.height}) rota ${route}: ${JSON.stringify(metrics)}`
        );
      }
      report.push({ viewport: vp.name, route, overflowPx: metrics.overflowPx, collisions: 0 });
    }
  }

  await browser.close();
  console.log(`PLAYWRIGHT_LAYOUT_OK: ${report.length} verificações (${VIEWPORTS.length} viewports × ${ROUTES.length} rotas) com 0 colisões e 0 overflow.`);
}

main().catch((err) => {
  console.error("PLAYWRIGHT_FAILED:", err);
  process.exit(1);
});
