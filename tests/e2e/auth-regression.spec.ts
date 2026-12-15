import { expect, test } from "@playwright/test";

const PROTECTED_PAGES = [
  { path: "/", heading: /Visão geral do escritório/i },
  { path: "/empresas", heading: /Empresas-clientes/i },
  { path: "/documentos", heading: /Caixa de entrada de documentos/i },
  { path: "/tarefas", heading: /Tarefas de fecho e rotina/i },
  { path: "/lancamentos", heading: /Lançamentos contabilísticos/i },
  { path: "/relatorios", heading: /Relatórios e auditoria/i },
];

const PROTECTED_API_ENDPOINTS = [
  "/api/companies",
  "/api/dashboard",
  "/api/periods",
  "/api/documents",
  "/api/tasks",
  "/api/journals",
  "/api/accounts",
  "/api/entries",
  "/api/reports/trial-balance",
];

test.describe("Somaqui — Regressão de Autenticação, Sessão e Navegação", () => {
  test("1. Endpoints protegidos respondem 401 sem sessão e /api/auth/me indica não autenticado", async ({
    request,
  }) => {
    const meRes = await request.get("/api/auth/me");
    expect(meRes.status()).toBe(200);
    const meBody = await meRes.json();
    expect(meBody.authenticated).toBe(false);
    expect(meBody.storage).toBeTruthy();
    expect(typeof meBody.storage.isPersistent).toBe("boolean");

    for (const endpoint of PROTECTED_API_ENDPOINTS) {
      const res = await request.get(endpoint);
      expect(res.status(), `Endpoint ${endpoint} deve devolver 401 sem sessão`).toBe(401);
    }
  });

  test("2. Páginas protegidas sem sessão redireccionam (307) para /login", async ({
    request,
    page,
  }) => {
    for (const route of PROTECTED_PAGES) {
      const rawRes = await request.get(route.path, { maxRedirects: 0 });
      expect(rawRes.status(), `Página ${route.path} sem sessão deve devolver 307`).toBe(307);
      const loc = rawRes.headers()["location"] ?? "";
      expect(loc, `Location de ${route.path} deve apontar para /login`).toContain("/login");
    }

    await page.goto("/empresas");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("button", { name: /Entrar no escritório/i })).toBeVisible();
  });

  test("3. Login válido abre /, mantém sessão após reload e abre as 6 páginas protegidas sem 307 nem erros", async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/login");
    await page.fill("#email", "admin@somaqui.demo");
    await page.fill("#password", "Somaqui2026!");
    await page.getByRole("button", { name: /Entrar no escritório/i }).click();

    await page.waitForURL((url) => url.pathname === "/", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: /Visão geral do escritório/i })).toBeVisible();

    // Verifica atributos de segurança do cookie de sessão
    const cookies = await context.cookies();
    const sessionCookie = cookies.find((c) => c.name === "somaqui_session");
    expect(sessionCookie, "Cookie somaqui_session deve estar definido após login").toBeTruthy();
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe("Lax");
    expect(sessionCookie?.path).toBe("/");

    // Actualizar a página mantém a sessão válida (não redirecciona para /login)
    await page.reload({ waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: /Visão geral do escritório/i })).toBeVisible();

    // Todas as 6 páginas protegidas + /equipa abrem directamente com HTTP 200 (sem 307!)
    for (const route of [...PROTECTED_PAGES, { path: "/equipa", heading: /Equipa, permissões/i }]) {
      const response = await page.goto(route.path, { waitUntil: "networkidle" });
      expect(response?.status(), `Página ${route.path} autenticada deve responder 200`).toBe(200);
      expect(new URL(page.url()).pathname, `Página ${route.path} não pode redireccionar para /login`).toBe(
        route.path
      );
      await expect(page.getByRole("heading", { name: route.heading }).first()).toBeVisible();
    }

    // Confirmar que a sessão permanece válida ao recarregar uma sub-página protegida
    await page.goto("/lancamentos", { waitUntil: "networkidle" });
    await page.reload({ waitUntil: "networkidle" });
    expect(new URL(page.url()).pathname).toBe("/lancamentos");
    await expect(page.getByRole("heading", { name: /Lançamentos contabilísticos/i })).toBeVisible();

    // Auditar links internos visíveis na barra de navegação principal
    const navHrefs = await page
      .locator("header nav a[href]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("href") || ""));
    expect(navHrefs).toEqual([
      "/",
      "/fecho",
      "/empresas",
      "/documentos",
      "/tarefas",
      "/lancamentos",
      "/reconciliacao",
      "/migracao",
      "/relatorios",
    ]);

    expect(consoleErrors, `Erros de consola inesperados: ${consoleErrors.join("; ")}`).toEqual([]);
    expect(pageErrors, `Excepções de página inesperadas: ${pageErrors.join("; ")}`).toEqual([]);
  });

  test("4. Logout invalida a sessão no servidor, limpa o cookie e bloqueia reutilização do cookie antigo", async ({
    page,
    context,
    request,
  }) => {
    await page.goto("/login");
    await page.fill("#email", "admin@somaqui.demo");
    await page.fill("#password", "Somaqui2026!");
    await page.getByRole("button", { name: /Entrar no escritório/i }).click();
    await page.waitForURL((url) => url.pathname === "/");

    const cookiesBefore = await context.cookies();
    const captured = cookiesBefore.find((c) => c.name === "somaqui_session");
    expect(captured?.value).toBeTruthy();

    // Terminar sessão pela interface
    await page.getByRole("button", { name: /Terminar sessão/i }).click();
    await page.waitForURL((url) => url.pathname === "/login");

    // Cookie removido do browser
    const cookiesAfter = await context.cookies();
    const afterCookie = cookiesAfter.find((c) => c.name === "somaqui_session");
    expect(afterCookie?.value ?? "").toBe("");

    // Página protegida no browser redirecciona para /login
    await page.goto("/empresas");
    await expect(page).toHaveURL(/\/login/);

    // Reutilizar o cookie antigo directamente na API deve devolver 401 (revogado no servidor!)
    const replayApi = await request.get("/api/companies", {
      headers: { Cookie: `somaqui_session=${captured!.value}` },
    });
    expect(replayApi.status()).toBe(401);

    // Reutilizar o cookie antigo numa página SSR protegida deve redireccionar para /login?reason=expired
    const replayPage = await request.get("/empresas", {
      headers: { Cookie: `somaqui_session=${captured!.value}` },
      maxRedirects: 0,
    });
    expect(replayPage.status()).toBe(307);
    expect(replayPage.headers()["location"]).toContain("/login?reason=expired");
  });

  test("5. Sessão inválida/adulterada redirecciona sem loop com mensagem útil e limpa o cookie", async ({
    page,
    context,
    baseURL,
  }) => {
    const url = new URL(baseURL || "http://127.0.0.1:3107");
    await context.addCookies([
      {
        name: "somaqui_session",
        value: "v1.invalido.assinatura_adulterada",
        domain: url.hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const res = await page.goto("/lancamentos", { waitUntil: "networkidle" });
    expect(res?.status()).toBe(200);
    await expect(page).toHaveURL(/\/login\?reason=expired/);
    await expect(page.getByText(/Sessão expirada ou terminada/i)).toBeVisible();

    // Cookie corrompido deve ter sido limpo pelo proxy/servidor
    const cookies = await context.cookies();
    const remaining = cookies.find((c) => c.name === "somaqui_session");
    expect(remaining?.value ?? "").toBe("");
  });

  test("6. Rota inexistente apresenta ecrã 404 útil e /api/health expõe diagnóstico claro", async ({
    page,
    request,
  }) => {
    const healthRes = await request.get("/api/health");
    expect(healthRes.status()).toBe(200);
    const health = await healthRes.json();
    expect(health.ok).toBe(true);
    expect(health.storage.driver).toBe("pglite-local");
    expect(health.storage.isPersistent).toBe(true);

    const res404 = await page.goto("/rota-inexistente-somaqui", { waitUntil: "networkidle" });
    expect(res404?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: /Página não encontrada/i })).toBeVisible();
  });
});
