import fs from "fs";
import os from "os";
import path from "path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, runMigrationsOnRuntime, type AppDb } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, companies, sessions, workspaces } from "@/db/schema";
import { seedDemoData } from "@/db/seed-demo";
import {
  createSessionRecord,
  resolveAuthContextFromToken,
  resolveSessionFromToken,
} from "@/lib/auth";
import { verifyCsrfOrigin } from "@/lib/csrf";
import {
  getOwnerBootstrapToken,
  isPublicSignupEnabled,
  shouldAutoSeedDemo,
} from "@/lib/env";
import {
  ConflictError,
  ForbiddenError,
  RateLimitError,
  UnauthorizedError,
} from "@/lib/errors";
import { checkAndConsumeRateLimit, resetRateLimit } from "@/lib/rate-limit";
import {
  acceptWorkspaceInvitation,
  bootstrapOwnerAccount,
  changeUserPassword,
  createOwnerBootstrapToken,
  createWorkspaceInvitation,
  getProductionSetupStatus,
  resetPlatformAdminCredentials,
  updateOwnPlatformAdminAccount,
} from "@/services/bootstrap-service";
import {
  createCompany,
  listAccounts,
  listCompanies,
  listJournals,
  listPeriods,
} from "@/services/company-service";
import { executeSafeDemoCleanup } from "@/services/demo-cleanup-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import { getTrialBalance } from "@/services/report-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Fase 2 — Produção Segura: Bootstrap Proprietário, Limpeza Demo, Append-Only, Rate Limit, CSRF e Persistência", () => {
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

  it("1. Defaults de produção fecham registo público e proíbem auto-seed demo em PostgreSQL de produção", () => {
    expect(isPublicSignupEnabled({})).toBe(false);
    expect(isPublicSignupEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(isPublicSignupEnabled({ SOMAQUI_ALLOW_PUBLIC_SIGNUP: "true" })).toBe(true);

    // Mesmo que alguém deixe SOMAQUI_DEMO_MODE=true com DATABASE_URL em produção, auto-seed é bloqueado
    expect(
      shouldAutoSeedDemo({
        NODE_ENV: "production",
        VERCEL_ENV: "production",
        DATABASE_URL: "postgresql://u:p@host/db",
        SOMAQUI_DEMO_MODE: "true",
        SOMAQUI_AUTO_SEED_DEMO: "true",
      })
    ).toBe(false);

    // Token de bootstrap exige >= 32 caracteres
    expect(getOwnerBootstrapToken({ OWNER_BOOTSTRAP_TOKEN: "curto" })).toBeNull();
    expect(
      getOwnerBootstrapToken({
        OWNER_BOOTSTRAP_TOKEN: "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
      })
    ).toBe("a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6");
  });

  it("2. Bootstrap único do proprietário exige token válido e password forte, inicia sem empresas fictícias e bloqueia reutilização", async () => {
    const iso = await createIsolatedTestDb();
    try {
      const statusBefore = await getProductionSetupStatus(iso.db, {});
      expect(statusBefore.hasOperationalWorkspace).toBe(false);
      expect(statusBefore.ownerBootstrapRequired).toBe(true);

      const envToken = "TokenUnicoProprietarioSomaqui2026_SegredoForte_XYZ";

      // Token inválido é recusado
      await expect(
        bootstrapOwnerAccount(
          iso.db,
          {
            bootstrapToken: "token-errado-de-teste-1234567890",
            workspaceName: "Meu Escritório Angola",
            adminName: "Proprietário Teste",
            email: "dono@escritorio.ao",
            password: "PasswordForte#2026!",
          },
          { env: { OWNER_BOOTSTRAP_TOKEN: envToken } }
        )
      ).rejects.toThrow(UnauthorizedError);

      // Palavra-passe fraca é recusada mesmo com token válido
      await expect(
        bootstrapOwnerAccount(
          iso.db,
          {
            bootstrapToken: envToken,
            workspaceName: "Meu Escritório Angola",
            adminName: "Proprietário Teste",
            email: "dono@escritorio.ao",
            password: "fraca",
          },
          { env: { OWNER_BOOTSTRAP_TOKEN: envToken } }
        )
      ).rejects.toThrow();

      // Bootstrap válido cria escritório operacional sem empresas fictícias
      const boot = await bootstrapOwnerAccount(
        iso.db,
        {
          bootstrapToken: envToken,
          workspaceName: "Escritório Proprietário Luanda",
          adminName: "Lourenço Proprietário",
          email: "proprietario@escritorio.ao",
          password: "PasswordForte#2026!",
        },
        { env: { OWNER_BOOTSTRAP_TOKEN: envToken } }
      );
      expect(boot.workspace.isDemo).toBe(false);

      const ownerCtx = (await resolveAuthContextFromToken(iso.db, boot.session.rawToken, {
        demoModeEnabled: false,
      }))!;
      const initialCompanies = await listCompanies(iso.db, ownerCtx, { status: "ALL" });
      expect(initialCompanies.length).toBe(0);

      // Segunda tentativa de bootstrap é bloqueada (utilização única!)
      await expect(
        bootstrapOwnerAccount(
          iso.db,
          {
            bootstrapToken: envToken,
            workspaceName: "Outro Escritório",
            adminName: "Intruso",
            email: "intruso@outro.ao",
            password: "PasswordForte#2026!",
          },
          { env: { OWNER_BOOTSTRAP_TOKEN: envToken } }
        )
      ).rejects.toThrow(ConflictError);

      // Token CLI (createOwnerBootstrapToken) também bloqueia depois de existir escritório operacional
      await expect(createOwnerBootstrapToken(iso.db)).rejects.toThrow(ConflictError);
    } finally {
      await iso.close();
    }
  });

  it("3. Convite único de equipa respeita isolamento por empresa e alteração de palavra-passe revoga outras sessões", async () => {
    const iso = await createIsolatedTestDb();
    try {
      const cliToken = await createOwnerBootstrapToken(iso.db, {
        emailHint: "dono@equipa.ao",
      });
      const boot = await bootstrapOwnerAccount(iso.db, {
        bootstrapToken: cliToken.rawToken,
        workspaceName: "Equipa Rigor Luanda",
        adminName: "Dono Admin",
        email: "dono@equipa.ao",
        password: "PasswordAdmin#2026!",
      });
      const adminCtx = (await resolveAuthContextFromToken(iso.db, boot.session.rawToken, {
        demoModeEnabled: false,
      }))!;

      const c1 = await createCompany(iso.db, adminCtx, {
        name: "Empresa Autorizada 1",
        nif: "5403000011",
        seedStarterChart: false,
      });
      const c2 = await createCompany(iso.db, adminCtx, {
        name: "Empresa Restrita 2",
        nif: "5403000022",
        seedStarterChart: false,
      });

      const invite = await createWorkspaceInvitation(iso.db, adminCtx, {
        email: "tecnico@equipa.ao",
        name: "Maria Técnica",
        role: "TECHNICIAN",
        allCompanies: false,
        companyIds: [c1.id],
      });

      const accepted = await acceptWorkspaceInvitation(iso.db, {
        token: invite.rawToken,
        password: "PasswordTecnica#2026!",
      });
      const techCtx = (await resolveAuthContextFromToken(iso.db, accepted.session.rawToken, {
        demoModeEnabled: false,
      }))!;

      // Acede à Empresa 1 mas é bloqueada na Empresa 2
      expect((await listAccounts(iso.db, techCtx, c1.id)).length).toBe(0);
      await expect(listAccounts(iso.db, techCtx, c2.id)).rejects.toThrow(ForbiddenError);

      // Reutilização do mesmo convite é bloqueada
      await expect(
        acceptWorkspaceInvitation(iso.db, {
          token: invite.rawToken,
          password: "OutraPassword#2026!",
        })
      ).rejects.toThrow(ConflictError);

      // Criar segunda sessão para Maria e alterar a palavra-passe -> a segunda sessão deve ser revogada!
      const secondSession = await createSessionRecord(iso.db, techCtx.user.id, techCtx.workspace.id, {
        email: techCtx.user.email,
        isDemoWorkspace: false,
      });
      await changeUserPassword(iso.db, techCtx, {
        currentPassword: "PasswordTecnica#2026!",
        newPassword: "NovaPasswordForte#2026!",
      });

      const pgMode = {
        driver: "postgres" as const,
        isPersistent: true,
        demoMode: false,
        environment: "production" as const,
        label: "PostgreSQL",
      };
      const currentStillValid = await resolveSessionFromToken(iso.db, accepted.session.rawToken, {
        storageMode: pgMode,
        demoModeEnabled: false,
      });
      expect(currentStillValid.status).toBe("authenticated");

      const otherRevoked = await resolveSessionFromToken(iso.db, secondSession.rawToken, {
        storageMode: pgMode,
        demoModeEnabled: false,
      });
      expect(otherRevoked.status).toBe("expired");
    } finally {
      await iso.close();
    }
  });

  it("4. Auditoria é append-only e limpeza segura remove APENAS dados demo sem tocar em escritórios reais (e aborta em ambiguidade)", async () => {
    const iso = await createIsolatedTestDb();
    const tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "somaqui-cleanup-test-"));
    try {
      await seedDemoData(iso.db);

      // Criar escritório real operacional com empresa real
      const realReg = await registerWorkspaceAndAdmin(iso.db, {
        workspaceName: "Escritório Clientes Reais Luanda",
        adminName: "Directora Real",
        email: "directora@clientesreais.ao",
        password: "PasswordReal#2026!",
      });
      const realCtx = (await resolveAuthContextFromToken(iso.db, realReg.session.rawToken, {
        demoModeEnabled: false,
      }))!;
      await createCompany(iso.db, realCtx, {
        name: "Sociedade Industrial Real, Lda.",
        nif: "5407778899",
        seedStarterChart: false,
      });

      // 4a. Trigger append-only impede UPDATE e DELETE directos em audit_logs
      await expect(iso.db.execute(sql`DELETE FROM audit_logs`)).rejects.toThrow();
      await expect(
        iso.db.execute(sql`UPDATE audit_logs SET summary = 'adulterado'`)
      ).rejects.toThrow();

      // 4b. Dry-run classifica correctamente e cria backup sem apagar nada
      const dryRun = await executeSafeDemoCleanup(iso.db, {
        apply: false,
        backupDir: tmpBackupDir,
      });
      expect(dryRun.abortedForAmbiguity).toBe(false);
      expect(dryRun.applied).toBe(false);
      expect(dryRun.classification.counts.workspaces).toBe(2);
      expect(dryRun.classification.counts.users).toBe(4);
      expect(dryRun.backupPath && fs.existsSync(dryRun.backupPath)).toBe(true);

      // 4c. Limpeza real remove APENAS os dados demo e preserva 100% do escritório real
      const applied = await executeSafeDemoCleanup(iso.db, {
        apply: true,
        backupDir: tmpBackupDir,
      });
      expect(applied.applied).toBe(true);
      expect(applied.postCheck?.clean).toBe(true);
      expect(applied.postCheck?.remainingDemoWorkspaces).toBe(0);
      expect(applied.postCheck?.remainingDemoEmailUsers).toBe(0);

      const realCompanies = await listCompanies(iso.db, realCtx, { status: "ALL" });
      expect(realCompanies.some((c) => c.nif === "5407778899")).toBe(true);

      const realAuditRows = await iso.db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.workspaceId, realCtx.workspace.id));
      expect(realAuditRows.length).toBeGreaterThanOrEqual(2);

      // 4d. Se existir um registo ambíguo (is_demo=false mas nome contém "Demo"), a limpeza ABORTA!
      await iso.db.insert(workspaces).values({
        name: "Escritório Ambíguo Demo Teste",
        slug: "ambiguo-demo-teste",
        isDemo: false,
      });
      const aborted = await executeSafeDemoCleanup(iso.db, { apply: true });
      expect(aborted.abortedForAmbiguity).toBe(true);
      expect(aborted.classification.ambiguousRecords.length).toBeGreaterThan(0);
    } finally {
      await iso.close();
      fs.rmSync(tmpBackupDir, { recursive: true, force: true });
    }
  });

  it("5. Rate limiting persistente bloqueia após limite e CSRF/Origin bloqueia mutações cross-site", async () => {
    const key = "test:login:email:ataque@teste.ao";
    const opts = { maxAttempts: 3, windowMs: 60_000, blockMs: 120_000, nowMs: 1_000_000 };
    await checkAndConsumeRateLimit(db, key, opts);
    await checkAndConsumeRateLimit(db, key, opts);
    await checkAndConsumeRateLimit(db, key, opts);

    await expect(checkAndConsumeRateLimit(db, key, opts)).rejects.toThrow(RateLimitError);

    // Após reset, volta a permitir
    await resetRateLimit(db, key);
    const afterReset = await checkAndConsumeRateLimit(db, key, opts);
    expect(afterReset.remaining).toBe(2);

    // CSRF Origin validation
    const sameOriginPost = new Request("https://somaqui.vercel.app/api/entries", {
      method: "POST",
      headers: {
        origin: "https://somaqui.vercel.app",
        host: "somaqui.vercel.app",
      },
    });
    expect(verifyCsrfOrigin(sameOriginPost, { NEXT_PUBLIC_APP_URL: "https://somaqui.vercel.app" }).ok).toBe(
      true
    );

    const crossOriginPost = new Request("https://somaqui.vercel.app/api/entries", {
      method: "POST",
      headers: {
        origin: "https://site-malicioso.example",
        host: "somaqui.vercel.app",
      },
    });
    expect(verifyCsrfOrigin(crossOriginPost, { NEXT_PUBLIC_APP_URL: "https://somaqui.vercel.app" }).ok).toBe(
      false
    );

    const crossSiteFetch = new Request("https://somaqui.vercel.app/api/entries", {
      method: "DELETE",
      headers: {
        "sec-fetch-site": "cross-site",
      },
    });
    expect(verifyCsrfOrigin(crossSiteFetch).ok).toBe(false);
  });

  it("6. Persistência real após reinício completo da base de dados (cold restart)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "somaqui-persist-"));
    const dbDir = path.join(tmpDir, "pgdata");
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");

    let savedToken = "";
    let savedCompanyId = "";
    let savedPeriodId = "";

    try {
      // Arranque 1: migrar, criar escritório, empresa com PGC completo e publicar lançamento
      const client1 = new PGlite(dbDir);
      await client1.waitReady;
      const db1 = drizzle(client1, { schema }) as unknown as AppDb;
      await runMigrationsOnRuntime({
        db: db1,
        mode: {
          driver: "pglite-local",
          isPersistent: true,
          demoMode: false,
          environment: "production",
          label: "Persistência teste",
        },
        execRaw: async (s) => {
          await client1.exec(s);
        },
        queryRaw: async <T,>(s: string) => (await client1.query(s)).rows as T[],
        close: async () => client1.close(),
      });

      const token = await createOwnerBootstrapToken(db1);
      const boot = await bootstrapOwnerAccount(db1, {
        bootstrapToken: token.rawToken,
        workspaceName: "Escritório Persistência",
        adminName: "Admin Persist",
        email: "persist@escritorio.ao",
        password: "PasswordForte#2026!",
      });
      savedToken = boot.session.rawToken;
      const ctx1 = (await resolveAuthContextFromToken(db1, savedToken, {
        demoModeEnabled: false,
      }))!;

      const comp = await createCompany(db1, ctx1, {
        name: "Empresa Persistente, Lda.",
        nif: "5405556677",
        sectorRegime: "COMMERCIAL_PGC",
        seedStarterChart: true,
      });
      savedCompanyId = comp.id;
      const [per] = await listPeriods(db1, ctx1, comp.id);
      savedPeriodId = per.id;
      const [jr] = await listJournals(db1, ctx1, comp.id);
      const accs = await listAccounts(db1, ctx1, comp.id);
      const bank = accs.find((a) => a.code === "43.1.1")!;
      const rev = accs.find((a) => a.code === "62.1.1")!;

      const entry = await createJournalEntry(db1, ctx1, {
        companyId: comp.id,
        periodId: per.id,
        journalId: jr.id,
        entryDate: per.startDate,
        description: "Lançamento que deve sobreviver ao reinício",
        lines: [
          { accountId: bank.id, description: "Banco", debitMinor: 750_000_00, creditMinor: 0 },
          { accountId: rev.id, description: "Serviços", debitMinor: 0, creditMinor: 750_000_00 },
        ],
      });
      await postJournalEntry(db1, ctx1, entry.id);
      await client1.close();

      // Arranque 2 (cold restart no mesmo directório): sessão, PGC, lançamentos e auditoria intactos!
      const client2 = new PGlite(dbDir);
      await client2.waitReady;
      const db2 = drizzle(client2, { schema }) as unknown as AppDb;
      try {
        const res2 = await resolveSessionFromToken(db2, savedToken, {
          storageMode: {
            driver: "pglite-local",
            isPersistent: true,
            demoMode: false,
            environment: "production",
            label: "Persistência teste",
          },
          demoModeEnabled: false,
        });
        expect(res2.status).toBe("authenticated");
        if (res2.status !== "authenticated") throw new Error("Sessão não sobreviveu ao reinício");

        const accs2 = await listAccounts(db2, res2.ctx, savedCompanyId);
        expect(accs2.length).toBe(796);

        const tb2 = await getTrialBalance(db2, res2.ctx, {
          companyId: savedCompanyId,
          periodId: savedPeriodId,
        });
        expect(tb2.totals.isReconciled).toBe(true);
        expect(tb2.totals.periodDebitMinor).toBe(750_000_00);

        const sessionRows = await db2.select().from(sessions);
        expect(sessionRows.length).toBe(1);
        const compRows = await db2.select().from(companies);
        expect(compRows.length).toBe(1);
      } finally {
        await client2.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("7. Reposição segura de e-mail e palavra-passe do Admin + gestão da própria conta Admin", async () => {
    const isolated = await createIsolatedTestDb();
    try {
      const testDb = isolated.db;
      const validResetKey = "chave-secreta-vercel-com-mais-de-32-caracteres-2026";
      const env = { OWNER_BOOTSTRAP_TOKEN: validResetKey };

      // Criar primeiro proprietário (bootstrap inicial)
      const boot = await bootstrapOwnerAccount(
        testDb,
        {
          bootstrapToken: validResetKey,
          workspaceName: "Somaqui Admin",
          adminName: "Admin Antigo",
          email: "antigo.admin@somaqui.ao",
          password: "PasswordAntiga#2026!",
        },
        { env }
      );
      const oldSessionToken = boot.session.rawToken;

      // 1. Chave inválida deve ser recusada (401)
      await expect(
        resetPlatformAdminCredentials(
          testDb,
          {
            resetToken: "chave-errada-qualquer-1234567890",
            newEmail: "hack@somaqui.ao",
            newPassword: "PasswordForte#2027!",
          },
          { env }
        )
      ).rejects.toThrow(UnauthorizedError);

      // 2. Chave válida repõe e-mail e palavra-passe do Admin e revoga sessões antigas
      const reset = await resetPlatformAdminCredentials(
        testDb,
        {
          resetToken: validResetKey,
          newEmail: "novo.admin@somaqui.ao",
          newPassword: "NovaPasswordAdmin#2027!",
          newName: "Admin Reposto",
        },
        { env }
      );
      expect(reset.user.email).toBe("novo.admin@somaqui.ao");
      expect(reset.user.isPlatformAdmin).toBe(true);

      // Sessão antiga foi revogada
      const oldCtx = await resolveAuthContextFromToken(testDb, oldSessionToken, {
        demoModeEnabled: false,
      });
      expect(oldCtx).toBeNull();

      // Nova sessão válida imediatamente
      const newCtx = await resolveAuthContextFromToken(testDb, reset.session.rawToken, {
        demoModeEnabled: false,
      });
      expect(newCtx?.user.email).toBe("novo.admin@somaqui.ao");
      expect(newCtx?.user.isPlatformAdmin).toBe(true);

      // 3. Próprio Admin pode actualizar novamente o e-mail/senha via updateOwnPlatformAdminAccount
      await expect(
        updateOwnPlatformAdminAccount(testDb, newCtx!, {
          currentPassword: "SenhaErrada#2027!",
          newEmail: "outro@somaqui.ao",
        })
      ).rejects.toThrow(UnauthorizedError);

      const updated = await updateOwnPlatformAdminAccount(testDb, newCtx!, {
        currentPassword: "NovaPasswordAdmin#2027!",
        newEmail: "admin.final@somaqui.ao",
        newName: "Proprietário Final",
        newPassword: "PasswordFinalAdmin#2028!",
      });
      expect(updated.user.email).toBe("admin.final@somaqui.ao");
      expect(updated.user.name).toBe("Proprietário Final");
    } finally {
      await isolated.close();
    }
  });
});
