import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, resolveStorageConfig, type AppDb, type StorageMode } from "@/db";
import { DEMO_IDS, resetDemoData, seedDemoData } from "@/db/seed-demo";
import {
  resolveAuthContextFromToken,
  resolveSessionFromToken,
  revokeSessionToken,
} from "@/lib/auth";
import { isDemoModeEnabled, shouldUseSecureCookies } from "@/lib/env";
import { ConfigurationError, UnauthorizedError } from "@/lib/errors";
import { signSessionToken, verifySignedSessionToken } from "@/lib/session-token";
import { createCompany, listCompanies } from "@/services/company-service";
import {
  createWorkspaceForExistingAdmin,
  loginWithEmailPassword,
  registerWorkspaceAndAdmin,
  switchActiveWorkspace,
} from "@/services/workspace-service";

describe("Autenticação, Sessão, Persistência e Isolamento Demo", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Valida assinatura HMAC, adulteração e expiração do token de sessão", () => {
    const now = Date.now();
    const token = signSessionToken({
      v: 1,
      sid: "11111111-1111-4111-8111-111111111111",
      uid: "22222222-2222-4222-8222-222222222222",
      email: "teste@escritorio.ao",
      wsId: "33333333-3333-4333-8333-333333333333",
      exp: now + 60_000,
      demo: false,
    });

    const valid = verifySignedSessionToken(token, { nowMs: now });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.payload.email).toBe("teste@escritorio.ao");
    }

    // Token expirado
    const expired = verifySignedSessionToken(token, { nowMs: now + 120_000 });
    expect(expired).toEqual({ ok: false, reason: "expired" });

    // Token adulterado (payload modificado)
    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}x.${parts[2]}`;
    expect(verifySignedSessionToken(tampered, { nowMs: now })).toEqual({
      ok: false,
      reason: "invalid",
    });

    // Token antigo opaco / malformado
    expect(verifySignedSessionToken("abcdef0123456789")).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("2. Logout revoga imediatamente a sessão na BD (modo persistente) e troca de escritório roda o token", async () => {
    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Persistente Luanda",
      adminName: "Paulo Mateus",
      email: "paulo@persistente.ao",
      password: "PasswordForte2026!",
    });

    const pgMode: StorageMode = {
      driver: "postgres",
      isPersistent: true,
      demoMode: false,
      environment: "production",
      label: "PostgreSQL persistente (produção)",
    };

    const resolved1 = await resolveSessionFromToken(db, reg.session.rawToken, {
      storageMode: pgMode,
      demoModeEnabled: false,
    });
    expect(resolved1.status).toBe("authenticated");
    if (resolved1.status !== "authenticated") throw new Error("Esperava sessão autenticada");

    // Criar segundo escritório e confirmar rotação de token
    const created2 = await createWorkspaceForExistingAdmin(db, resolved1.ctx, "Filial Benguela");
    const resolvedNewWs = await resolveSessionFromToken(db, created2.session.rawToken, {
      storageMode: pgMode,
      demoModeEnabled: false,
    });
    expect(resolvedNewWs.status).toBe("authenticated");
    if (resolvedNewWs.status === "authenticated") {
      expect(resolvedNewWs.ctx.workspace.id).toBe(created2.workspace.id);
    }

    // Voltar ao primeiro escritório via switchActiveWorkspace
    const switched = await switchActiveWorkspace(
      db,
      resolvedNewWs.status === "authenticated" ? resolvedNewWs.ctx : resolved1.ctx,
      reg.workspace.id,
      { demoModeEnabled: false }
    );
    const afterSwitch = await resolveSessionFromToken(db, switched.rawToken, {
      storageMode: pgMode,
      demoModeEnabled: false,
    });
    expect(afterSwitch.status).toBe("authenticated");
    if (afterSwitch.status === "authenticated") {
      expect(afterSwitch.ctx.workspace.id).toBe(reg.workspace.id);
    }

    // Logout: revoga na BD — mesmo com assinatura HMAC ainda dentro do prazo, é recusado
    await revokeSessionToken(db, switched.rawToken);
    const afterLogout = await resolveSessionFromToken(db, switched.rawToken, {
      storageMode: pgMode,
      demoModeEnabled: false,
    });
    expect(afterLogout.status).toBe("expired");
    expect(await resolveAuthContextFromToken(db, switched.rawToken)).toBeNull();
  });

  it("3. Modo demonstração serverless resolve sessão entre instâncias /tmp separadas sem enfraquecer PostgreSQL", async () => {
    // Simula duas funções serverless Vercel completamente isoladas (API login vs SSR page)
    const instanceA = await createIsolatedTestDb();
    const instanceB = await createIsolatedTestDb();
    try {
      await seedDemoData(instanceA.db);
      await seedDemoData(instanceB.db);

      // Login acontece na Instância A
      const login = await loginWithEmailPassword(
        instanceA.db,
        { email: "admin@somaqui.demo", password: "Somaqui2026!" },
        { demoModeEnabled: true }
      );
      expect(login.workspaceId).toBe(DEMO_IDS.wsMain);
      expect(login.isDemoWorkspace).toBe(true);

      const vercelDemoMode: StorageMode = {
        driver: "pglite-vercel-demo",
        isPersistent: false,
        demoMode: true,
        environment: "demo",
        label: "Modo demonstração temporário",
      };

      // Em PostgreSQL persistente, um token sem linha na tabela sessions é SEMPRE recusado
      const pgMode: StorageMode = {
        driver: "postgres",
        isPersistent: true,
        demoMode: true,
        environment: "demo",
        label: "PostgreSQL",
      };
      const rejectedOnPg = await resolveSessionFromToken(instanceB.db, login.session.rawToken, {
        storageMode: pgMode,
        demoModeEnabled: true,
      });
      expect(rejectedOnPg.status).toBe("expired");

      // E é RECUSADA se o modo demo estiver desactivado!
      const rejectedWhenDemoOff = await resolveSessionFromToken(
        instanceB.db,
        login.session.rawToken,
        {
          storageMode: { ...vercelDemoMode, demoMode: false },
          demoModeEnabled: false,
        }
      );
      expect(rejectedWhenDemoOff.status).toBe("expired");

      // Página SSR corre na Instância B em modo demonstração serverless (sem linha prévia no /tmp de B)
      const resolvedOnB = await resolveSessionFromToken(instanceB.db, login.session.rawToken, {
        storageMode: vercelDemoMode,
        demoModeEnabled: true,
      });
      expect(resolvedOnB.status).toBe("authenticated");
      if (resolvedOnB.status === "authenticated") {
        expect(resolvedOnB.ctx.user.email).toBe("admin@somaqui.demo");
        expect(resolvedOnB.ctx.workspace.id).toBe(DEMO_IDS.wsMain);
        expect(resolvedOnB.ctx.role).toBe("ADMIN");
      }

      // Mesmo após existir na BD de B, se o modo demo for desligado (produção real), o acesso demo é bloqueado
      const blockedAfterDemoDisabled = await resolveSessionFromToken(
        instanceB.db,
        login.session.rawToken,
        {
          storageMode: { ...pgMode, demoMode: false },
          demoModeEnabled: false,
        }
      );
      expect(blockedAfterDemoDisabled.status).toBe("invalid");
    } finally {
      await instanceA.close();
      await instanceB.close();
    }
  });

  it("4. Produção falha de forma explícita e segura sem DATABASE_URL quando demo não está explicitamente activo", () => {
    // Produção Vercel sem DATABASE_URL e sem SOMAQUI_DEMO_MODE=true -> ConfigurationError (503)
    expect(() =>
      resolveStorageConfig({
        NODE_ENV: "production",
        VERCEL: "1",
        VERCEL_ENV: "production",
      })
    ).toThrow(ConfigurationError);

    expect(() =>
      resolveStorageConfig({
        NODE_ENV: "production",
        SOMAQUI_DEMO_MODE: "false",
      })
    ).toThrow(ConfigurationError);

    // Produção com DATABASE_URL -> PostgreSQL persistente e demo desactivado por omissão
    const prodPg = resolveStorageConfig({
      NODE_ENV: "production",
      VERCEL: "1",
      VERCEL_ENV: "production",
      DATABASE_URL: "postgresql://user:pass@host.neon.tech/somaqui?sslmode=require",
    });
    expect(prodPg.kind).toBe("postgres");
    expect(prodPg.mode.isPersistent).toBe(true);
    expect(prodPg.mode.demoMode).toBe(false);
    expect(prodPg.mode.environment).toBe("production");

    // Vercel com SOMAQUI_DEMO_MODE=true explícito -> demo temporário claramente identificado
    const vercelDemo = resolveStorageConfig({
      NODE_ENV: "production",
      VERCEL: "1",
      SOMAQUI_DEMO_MODE: "true",
    });
    expect(vercelDemo.kind).toBe("pglite");
    expect(vercelDemo.mode.driver).toBe("pglite-vercel-demo");
    expect(vercelDemo.mode.isPersistent).toBe(false);
    expect(vercelDemo.mode.demoMode).toBe(true);
    expect(vercelDemo.mode.environment).toBe("demo");

    // isDemoModeEnabled é sempre falso em produção por omissão
    expect(isDemoModeEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(isDemoModeEnabled({ VERCEL: "1" })).toBe(false);
    expect(isDemoModeEnabled({ VERCEL: "1", SOMAQUI_DEMO_MODE: "true" })).toBe(true);
  });

  it("5. Credenciais demo não acedem em modo produção e resetDemoData não afecta escritórios reais", async () => {
    await seedDemoData(db);

    // Criar escritório real na mesma base de dados
    const realReg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Real Clientes Angola",
      adminName: "Joana Real",
      email: "joana@real.ao",
      password: "PasswordReal2026!",
    });
    const realCtx = (await resolveAuthContextFromToken(db, realReg.session.rawToken, {
      demoModeEnabled: false,
    }))!;
    await createCompany(db, realCtx, {
      name: "Empresa Real Confidencial, Lda.",
      nif: "5408887766",
      defaultCurrency: "AOA",
      seedStarterChart: false,
    });

    // Com modo demo DESACTIVADO (produção real), credenciais demo são recusadas
    await expect(
      loginWithEmailPassword(
        db,
        { email: "admin@somaqui.demo", password: "Somaqui2026!" },
        { demoModeEnabled: false }
      )
    ).rejects.toThrow(UnauthorizedError);

    // O utilizador real continua a entrar normalmente
    const realLogin = await loginWithEmailPassword(
      db,
      { email: "joana@real.ao", password: "PasswordReal2026!" },
      { demoModeEnabled: false }
    );
    expect(realLogin.isDemoWorkspace).toBe(false);

    // Repor dados demo NÃO afecta o escritório real nem as suas empresas
    const resetRes = await resetDemoData(db);
    expect(resetRes.removedWorkspaces).toBeGreaterThanOrEqual(2);

    const realCompaniesAfterReset = await listCompanies(db, realCtx, { status: "ALL" });
    expect(realCompaniesAfterReset.some((c) => c.nif === "5408887766")).toBe(true);
  });

  it("6. Atributo Secure do cookie é imposto em produção Vercel/HTTPS e flexível em http://127.0.0.1 local", () => {
    expect(shouldUseSecureCookies(undefined, { VERCEL: "1" })).toBe(true);
    expect(
      shouldUseSecureCookies(undefined, { VERCEL: "1", SOMAQUI_COOKIE_SECURE: "false" })
    ).toBe(true);
    expect(
      shouldUseSecureCookies(new Request("https://somaqui.vercel.app/api/auth/login"), {})
    ).toBe(true);
    expect(
      shouldUseSecureCookies(
        new Request("http://internal/api/auth/login", {
          headers: { "x-forwarded-proto": "https" },
        }),
        {}
      )
    ).toBe(true);
    expect(
      shouldUseSecureCookies(new Request("http://127.0.0.1:3000/api/auth/login"), {
        NODE_ENV: "production",
      })
    ).toBe(false);
  });
});
