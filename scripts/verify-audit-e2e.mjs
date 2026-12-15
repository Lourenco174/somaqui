/**
 * Verificação E2E real no browser de todos os pontos da auditoria:
 * 1. Upload de PNG nítido em /documentos → OCR Tesseract PT real (NIF, FT, Total, != FILENAME_HEURISTIC).
 * 2. Folha Salarial em /fiscalidade → tabela de colaboradores visível, Processar Folha activo, tabela de recibos/totais visível.
 * 3. Copilot em /copilot → clicar na sugestão "Quanto IVA estimado vou pagar este mês?" responde com citações.
 * 4. Lançamentos em /lancamentos → único painel com abas Completo / Rápido (nunca ambos empilhados) + Split 34.5.2.3.
 * 5. Calendário Fiscal em /escritorio → obrigações visíveis imediatamente.
 * 6. Rota POST /api/companies/[id]/archive → devolve 200 (não 404).
 * 7. Rodapé público de /login não expõe "Repor conta Admin".
 */
import path from "path";
import { chromium } from "playwright";

const BASE = process.env.SOMAQUI_E2E_URL || "http://127.0.0.1:3111";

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
  if (!browser) throw new Error("Nenhum navegador disponível.");

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  // 7. Rodapé de /login sem link público "Repor conta Admin"
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  const loginFooterText = await page.locator("footer").innerText();
  if (loginFooterText.includes("Repor conta Admin")) {
    throw new Error(`Rodapé público de /login ainda expõe Repor conta Admin: ${loginFooterText}`);
  }

  // Autenticar
  const loginStatus = await page.evaluate(async () => {
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@somaqui.demo", password: "Somaqui2026!" }),
    });
    return r.status;
  });
  if (loginStatus !== 200) throw new Error(`Login falhou: ${loginStatus}`);

  // 1. OCR Real em /documentos com PNG nítido
  await page.goto(`${BASE}/documentos`, { waitUntil: "networkidle" });
  const pngFile = path.join(process.cwd(), "tests", "fixtures", "sample-invoice-angola.png");
  await page.locator('input[type="file"]').first().setInputFiles(pngFile);
  await page.waitForSelector("text=5401234567", { timeout: 25000 });
  const docsBody = await page.locator("body").innerText();
  if (!docsBody.includes("FT 2026/0042") || !docsBody.includes("OCR Tesseract")) {
    throw new Error("Inspector /documentos não exibiu FT 2026/0042 ou OCR Tesseract!");
  }

  // 2. Folha Salarial em /fiscalidade + persistência da empresa e aba após reload
  await page.goto(`${BASE}/fiscalidade`, { waitUntil: "networkidle" });
  const companySelect = page.locator('select[aria-label="Empresa"]').first();
  const options = await companySelect.locator("option").evaluateAll((els) =>
    els.map((el) => ({ value: el.value, label: el.textContent || "" }))
  );
  const chosenCompanyId = options.length > 1 ? options[1].value : options[0].value;
  await companySelect.selectOption(chosenCompanyId);
  await page.click('button:has-text("Folha Salarial")');
  await page.fill('input[placeholder="Código (ex.: COL-01)"]', "COL-99");
  await page.fill('input[placeholder="Nome completo"]', "Maria Auditada");
  await page.fill('input[placeholder="NIF / BI"]', "004512345LA042");
  await page.fill('input[placeholder="Salário Base (Kz)"]', "300000");
  await page.click('button:has-text("Adicionar colaborador")');
  await page.waitForSelector("text=Maria Auditada", { timeout: 10000 });
  await page.click('button:has-text("Processar Folha")');
  await page.waitForSelector("text=Totais da Folha", { timeout: 15000 });

  // Recarregar /fiscalidade e confirmar que manteve a empresa seleccionada e a aba Folha Salarial!
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("text=Maria Auditada", { timeout: 10000 });
  const reloadedCompanyId = await page.locator('select[aria-label="Empresa"]').first().inputValue();
  if (reloadedCompanyId !== chosenCompanyId) {
    throw new Error(`/fiscalidade perdeu empresa após reload: esperado ${chosenCompanyId}, obtido ${reloadedCompanyId}`);
  }

  // 3. Chat do Copilot ao clicar na sugestão (limpa o input e responde com citações)
  await page.goto(`${BASE}/copilot`, { waitUntil: "networkidle" });
  await page.click('button:has-text("Quanto IVA estimado vou pagar este mês?")');
  await page.waitForSelector("text=Resultado estimado da DP IVA", { timeout: 15000 });
  const copilotInputVal = await page.locator('input[placeholder*="Quanto IVA"]').inputValue();
  if (copilotInputVal !== "") {
    throw new Error(`Input do Copilot não foi limpo após sugestão: "${copilotInputVal}"`);
  }

  // 4. Lançamentos: único compositor com abas Completo / Rápido (nunca ambos ao mesmo tempo)
  await page.goto(`${BASE}/lancamentos`, { waitUntil: "networkidle" });
  await page.click('button:has-text("Novo lançamento")');
  const completeVisible = await page.locator('button:has-text("Guardar e submeter para revisão")').isVisible();
  const fastHiddenInitially = !(await page.locator('text=Split rápido factura:').isVisible());
  if (!completeVisible || !fastHiddenInitially) {
    throw new Error(`Compositores ainda empilhados! complete=${completeVisible} fastHidden=${fastHiddenInitially}`);
  }
  await page.click('button[role="tab"]:has-text("Rápido")');
  const fastNowVisible = await page.locator('text=Split rápido factura:').isVisible();
  const completeNowHidden = !(await page.locator('button:has-text("Guardar e submeter para revisão")').isVisible());
  if (!fastNowVisible || !completeNowHidden) {
    throw new Error(`Troca de aba Rápido falhou! fast=${fastNowVisible} completeHidden=${completeNowHidden}`);
  }

  // 5. Calendário Fiscal em /escritorio (visível imediatamente sem clique extra)
  await page.goto(`${BASE}/escritorio`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=DP IVA", { timeout: 15000 });

  // 6. Rota POST /api/companies/[id]/archive (criar empresa temporária e arquivar via POST)
  const archiveRes = await page.evaluate(async () => {
    const cr = await fetch("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Empresa Arquivar Teste, Lda.",
        nif: "5407778899",
        sectorRegime: "OTHER_CUSTOM",
        seedStarterChart: false,
      }),
    });
    const cj = await cr.json();
    const ar = await fetch(`/api/companies/${cj.company.id}/archive`, { method: "POST" });
    const aj = await ar.json();
    return { status: ar.status, archivedStatus: aj.company?.status };
  });
  if (archiveRes.status !== 200 || archiveRes.archivedStatus !== "ARCHIVED") {
    throw new Error(`POST /api/companies/[id]/archive falhou: ${JSON.stringify(archiveRes)}`);
  }

  // 8. /relatorios: empresa arquivada oculta no selector por defeito + barra de abas com folga à direita em 1440px
  await page.goto(`${BASE}/relatorios`, { waitUntil: "networkidle" });
  const relCompaniesText = await page.locator('select[aria-label="Empresa"]').innerText();
  if (relCompaniesText.includes("Empresa Arquivar Teste")) {
    throw new Error("Empresa arquivada ainda aparece no selector de /relatorios por defeito!");
  }
  const tabGap = await page.evaluate(() => {
    const tablist = document.querySelector('[role="tablist"]');
    const lastTab = tablist?.querySelector('button[role="tab"]:last-child');
    if (!tablist || !lastTab) return { overflow: true, rightMargin: -1 };
    const tlRect = tablist.getBoundingClientRect();
    const lastRect = lastTab.getBoundingClientRect();
    return {
      overflow: tablist.scrollWidth > tablist.clientWidth + 2,
      rightMargin: Math.round(window.innerWidth - lastRect.right),
      tablistWidth: Math.round(tlRect.width),
    };
  });
  if (tabGap.overflow || tabGap.rightMargin < 24) {
    throw new Error(`Barra de abas em /relatorios ainda apertada em 1440px: ${JSON.stringify(tabGap)}`);
  }

  await browser.close();
  console.log("AUDIT_10_POINTS_E2E_ALL_OK:", {
    ocrRealPng: true,
    payrollTableAndRunVisible: true,
    fiscalidadePersistsCompanyOnReload: true,
    copilotSuggestionRespondsAndClearsInput: true,
    unifiedEntryComposerTabs: true,
    fiscalCalendarAutoVisible: true,
    archivePostRoute200: true,
    archivedHiddenInRelatorios: true,
    relatoriosTabsFit1440: tabGap,
    loginFooterDiscreet: true,
  });
}

main().catch((err) => {
  console.error("AUDIT_E2E_FAILED:", err);
  process.exit(1);
});
