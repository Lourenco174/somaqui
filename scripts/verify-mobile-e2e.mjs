/**
 * Verificação E2E mobile (390×844):
 * - Cadastra cliente real no Portal Admin (/admin) pelo formulário simplificado no telemóvel
 *   e valida o botão "Enviar por WhatsApp" + 0 overflow horizontal.
 * - Valida a barra inferior mobile Google na contabilidade (/) e o compositor por cartões em /lancamentos.
 */
import { chromium } from "playwright";

const BASE = process.env.SOMAQUI_E2E_URL || "http://127.0.0.1:3110";

async function main() {
  let browser;
  for (const opts of [
    { headless: true },
    { headless: true, channel: "chrome" },
    { headless: true, channel: "msedge" },
  ]) {
    try {
      browser = await chromium.launch(opts);
      break;
    } catch {}
  }
  if (!browser) throw new Error("Nenhum navegador Chromium/Chrome/Edge disponível.");

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  const loginStatus = await page.evaluate(async () => {
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@somaqui.demo", password: "Somaqui2026!" }),
    });
    return r.status;
  });
  if (loginStatus !== 200) throw new Error(`Login falhou: ${loginStatus}`);

  // 1. Portal Admin mobile (390x844): cadastrar cliente em 4 campos + plano Mensal
  await page.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
  const adminMetrics = await page.evaluate(() => ({
    overflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    hasTitle: document.body.innerText.includes("Licenças e Clientes"),
    hasPlan7d: document.body.innerText.includes("Teste 7 Dias"),
    hasCreateBtn: document.body.innerText.includes("Criar cliente e gerar acesso"),
  }));
  if (adminMetrics.overflowPx > 2 || !adminMetrics.hasCreateBtn || !adminMetrics.hasPlan7d) {
    throw new Error(`Admin mobile layout falhou: ${JSON.stringify(adminMetrics)}`);
  }

  await page.fill('input[placeholder="Ex.: Luanda Gestão, Lda."]', "Cliente Mobile Teste, Lda.");
  await page.fill('input[placeholder="Ex.: 5401234567"]', "5409876543");
  await page.fill('input[placeholder="Ex.: Carlos Manuel"]', "João Mobile");
  await page.fill('input[placeholder="carlos@empresa.ao"]', "joao.mobile@teste.ao");
  await page.click('button:has-text("Mensal")');
  await page.click('button:has-text("Criar cliente e gerar acesso")');
  await page.waitForSelector('text=Enviar por WhatsApp', { timeout: 15000 });

  const afterCreate = await page.evaluate(() => ({
    overflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    hasWhatsApp: document.body.innerText.includes("Enviar por WhatsApp"),
    hasClientInList: document.body.innerText.includes("Cliente Mobile Teste, Lda."),
  }));
  if (afterCreate.overflowPx > 2 || !afterCreate.hasWhatsApp || !afterCreate.hasClientInList) {
    throw new Error(`Cadastro mobile em /admin falhou: ${JSON.stringify(afterCreate)}`);
  }

  // 2. Contabilidade mobile (/ e /lancamentos em 390x844)
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const homeMobile = await page.evaluate(() => ({
    overflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    hasBottomNav: Boolean(document.querySelector('nav[aria-label="Navegação rápida mobile"]')),
  }));
  if (homeMobile.overflowPx > 2 || !homeMobile.hasBottomNav) {
    throw new Error(`Contabilidade mobile / falhou: ${JSON.stringify(homeMobile)}`);
  }

  await page.goto(`${BASE}/lancamentos`, { waitUntil: "networkidle" });
  await page.click('button:has-text("Novo lançamento")');
  const entriesMobile = await page.evaluate(() => ({
    overflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    hasLinha1: document.body.innerText.includes("Linha 1"),
  }));
  if (entriesMobile.overflowPx > 2 || !entriesMobile.hasLinha1) {
    throw new Error(`Lançamentos mobile falhou: ${JSON.stringify(entriesMobile)}`);
  }

  await browser.close();
  console.log("MOBILE_E2E_ADMIN_AND_ACCOUNTING_OK:", {
    adminMetrics,
    afterCreate,
    homeMobile,
    entriesMobile,
  });
}

main().catch((err) => {
  console.error("MOBILE_E2E_FAILED:", err);
  process.exit(1);
});
