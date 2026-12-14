import fs from "fs";
import path from "path";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import * as schema from "./schema";
import { ConfigurationError } from "@/lib/errors";
import {
  getDatabaseConnectionString,
  isDemoModeEnabled,
  shouldAutoSeedDemo,
  type EnvLike,
} from "@/lib/env";

export type AppDb = PgDatabase<any, typeof schema>;

export type StorageMode = {
  driver: "postgres" | "pglite-local" | "pglite-vercel-demo" | "pglite-memory";
  isPersistent: boolean;
  demoMode: boolean;
  environment: "production" | "demo" | "development" | "test";
  label: string;
};

export type ResolvedStorageConfig =
  | { kind: "postgres"; connectionString: string; mode: StorageMode }
  | { kind: "pglite"; dataDir: string | undefined; mode: StorageMode };

interface DbRuntime {
  db: AppDb;
  mode: StorageMode;
  execRaw: (sql: string) => Promise<void>;
  queryRaw: <T = Record<string, unknown>>(sql: string) => Promise<T[]>;
  close: () => Promise<void>;
}

const GLOBAL_RUNTIME_KEY = Symbol.for("somaqui.db.runtimePromise");
const GLOBAL_INIT_KEY = Symbol.for("somaqui.db.initializedPromise");

type GlobalDbState = typeof globalThis & {
  [GLOBAL_RUNTIME_KEY]?: Promise<DbRuntime> | null;
  [GLOBAL_INIT_KEY]?: Promise<void> | null;
};

const globalDb = globalThis as GlobalDbState;

/**
 * Resolve de forma explícita e segura o modo de armazenamento conforme o ambiente.
 * Em produção sem DATABASE_URL e sem SOMAQUI_DEMO_MODE=true, falha explicitamente
 * (nunca grava dados reais silenciosamente em memória ou /tmp).
 */
export function resolveStorageConfig(env: EnvLike = process.env): ResolvedStorageConfig {
  const connectionString = getDatabaseConnectionString(env);
  const demoMode = isDemoModeEnabled(env);
  const isVercel = Boolean(env.VERCEL);
  const isTest = env.NODE_ENV === "test" || Boolean(env.VITEST);
  const isProduction =
    isVercel || env.VERCEL_ENV === "production" || env.NODE_ENV === "production";

  if (connectionString) {
    return {
      kind: "postgres",
      connectionString,
      mode: {
        driver: "postgres",
        isPersistent: true,
        demoMode,
        environment: demoMode ? "demo" : isProduction ? "production" : "development",
        label: demoMode
          ? "PostgreSQL persistente (ambiente de demonstração)"
          : "PostgreSQL persistente (produção)",
      },
    };
  }

  if (isTest) {
    return {
      kind: "pglite",
      dataDir: undefined,
      mode: {
        driver: "pglite-memory",
        isPersistent: false,
        demoMode,
        environment: "test",
        label: "PostgreSQL em memória (testes automatizados)",
      },
    };
  }

  const customLocalDir = !isVercel ? env.SOMAQUI_PGLITE_DIR?.trim() : "";
  if (customLocalDir) {
    return {
      kind: "pglite",
      dataDir: path.resolve(customLocalDir),
      mode: {
        driver: "pglite-local",
        isPersistent: true,
        demoMode,
        environment: demoMode ? "demo" : "test",
        label: "PostgreSQL local isolado (PGlite)",
      },
    };
  }

  if (isProduction) {
    if (demoMode) {
      return {
        kind: "pglite",
        dataDir: "/tmp/somaqui-demo-pg",
        mode: {
          driver: "pglite-vercel-demo",
          isPersistent: false,
          demoMode: true,
          environment: "demo",
          label:
            "Modo demonstração temporário (dados fictícios sem persistência definitiva; configure DATABASE_URL para produção)",
        },
      };
    }

    throw new ConfigurationError(
      "Armazenamento persistente não configurado em produção. Defina DATABASE_URL (PostgreSQL gerido) nas variáveis de ambiente — ou active explicitamente SOMAQUI_DEMO_MODE=true apenas para um ambiente de demonstração isolado com dados fictícios."
    );
  }

  return {
    kind: "pglite",
    dataDir: path.join(process.cwd(), ".data", "somaqui-pg"),
    mode: {
      driver: "pglite-local",
      isPersistent: true,
      demoMode,
      environment: "development",
      label: "PostgreSQL local (PGlite em .data/somaqui-pg)",
    },
  };
}

/**
 * Resolve o diretório de migrações SQL versionadas de forma estaticamente analisável.
 */
function getMigrationsDir(): string {
  return path.join(process.cwd(), "drizzle");
}

export async function runMigrationsOnRuntime(rt: DbRuntime): Promise<void> {
  const dir = getMigrationsDir();
  if (!fs.existsSync(dir)) {
    throw new Error(`Diretório de migrações não encontrado: ${dir}`);
  }

  await rt.execRaw(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedRows = await rt.queryRaw<{ version: string }>(
    `SELECT version FROM schema_migrations ORDER BY version ASC`
  );
  const applied = new Set(appliedRows.map((r) => r.version));

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sqlText = fs.readFileSync(path.join(dir, file), "utf-8");
    await rt.execRaw(sqlText);
    await rt.execRaw(
      `INSERT INTO schema_migrations (version) VALUES ('${file.replace(/'/g, "''")}') ON CONFLICT DO NOTHING;`
    );
  }
}

async function createRuntime(): Promise<DbRuntime> {
  const resolved = resolveStorageConfig(process.env);

  if (resolved.kind === "postgres") {
    const [{ Pool: PgPool }, { drizzle }, vercelFns] = await Promise.all([
      import("pg"),
      import("drizzle-orm/node-postgres"),
      import("@vercel/functions").catch(() => null),
    ]);

    const pool: Pool = new PgPool({
      connectionString: resolved.connectionString,
      max: 10,
      idleTimeoutMillis: 20_000,
    });

    if (vercelFns && typeof vercelFns.attachDatabasePool === "function") {
      try {
        vercelFns.attachDatabasePool(pool);
      } catch {
        // Ignora fora do runtime Fluid Compute da Vercel
      }
    }

    const db = drizzle(pool, { schema }) as unknown as AppDb;

    return {
      db,
      mode: resolved.mode,
      execRaw: async (sqlText: string) => {
        await pool.query(sqlText);
      },
      queryRaw: async <T = Record<string, unknown>>(sqlText: string) => {
        const res = await pool.query(sqlText);
        return res.rows as T[];
      },
      close: async () => {
        await pool.end();
      },
    };
  }

  const [{ PGlite: PGliteCtor }, { drizzle }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
  ]);

  if (resolved.dataDir) {
    fs.mkdirSync(path.dirname(resolved.dataDir), { recursive: true });
  }

  const client: PGlite = resolved.dataDir
    ? new PGliteCtor(resolved.dataDir)
    : new PGliteCtor();
  await client.waitReady;
  const db = drizzle(client, { schema }) as unknown as AppDb;

  return {
    db,
    mode: resolved.mode,
    execRaw: async (sqlText: string) => {
      await client.exec(sqlText);
    },
    queryRaw: async <T = Record<string, unknown>>(sqlText: string) => {
      const res = await client.query(sqlText);
      return res.rows as T[];
    },
    close: async () => {
      await client.close();
    },
  };
}

export async function getDbRuntime(): Promise<DbRuntime> {
  if (!globalDb[GLOBAL_RUNTIME_KEY]) {
    globalDb[GLOBAL_RUNTIME_KEY] = createRuntime().catch((err) => {
      globalDb[GLOBAL_RUNTIME_KEY] = null;
      throw err;
    });
  }
  return globalDb[GLOBAL_RUNTIME_KEY]!;
}

export async function getDb(): Promise<AppDb> {
  await ensureDbReady();
  const rt = await getDbRuntime();
  return rt.db;
}

export async function getStorageMode(): Promise<StorageMode> {
  const rt = await getDbRuntime();
  return rt.mode;
}

/**
 * Garante que as migrações versionadas foram aplicadas e, apenas quando o modo demonstração
 * está explicitamente activo e a BD está vazia, semeia os dados fictícios de demonstração.
 */
export async function ensureDbReady(): Promise<void> {
  if (!globalDb[GLOBAL_INIT_KEY]) {
    globalDb[GLOBAL_INIT_KEY] = (async () => {
      const rt = await getDbRuntime();
      await runMigrationsOnRuntime(rt);

      if (shouldAutoSeedDemo(process.env)) {
        const { seedDemoIfEmpty } = await import("./seed-demo");
        await seedDemoIfEmpty(rt.db);
      }
    })().catch((err) => {
      globalDb[GLOBAL_INIT_KEY] = null;
      throw err;
    });
  }
  return globalDb[GLOBAL_INIT_KEY]!;
}

/**
 * Cria uma base de dados PostgreSQL isolada em memória para testes automatizados (Vitest),
 * executando exactamente as mesmas migrações SQL de produção.
 */
export async function createIsolatedTestDb(): Promise<{
  db: AppDb;
  close: () => Promise<void>;
}> {
  const [{ PGlite: PGliteCtor }, { drizzle }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
  ]);
  const client = new PGliteCtor();
  await client.waitReady;
  const db = drizzle(client, { schema }) as unknown as AppDb;
  const rt: DbRuntime = {
    db,
    mode: {
      driver: "pglite-memory",
      isPersistent: false,
      demoMode: false,
      environment: "test",
      label: "PostgreSQL em memória (testes)",
    },
    execRaw: async (sqlText: string) => {
      await client.exec(sqlText);
    },
    queryRaw: async <T = Record<string, unknown>>(sqlText: string) => {
      const res = await client.query(sqlText);
      return res.rows as T[];
    },
    close: async () => {
      await client.close();
    },
  };
  await runMigrationsOnRuntime(rt);
  return { db, close: rt.close };
}
