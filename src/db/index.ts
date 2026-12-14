import fs from "fs";
import path from "path";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import * as schema from "./schema";

export type AppDb = PgDatabase<any, typeof schema>;

export type StorageMode = {
  driver: "postgres" | "pglite-local" | "pglite-vercel-demo" | "pglite-memory";
  isPersistent: boolean;
  label: string;
};

interface DbRuntime {
  db: AppDb;
  mode: StorageMode;
  execRaw: (sql: string) => Promise<void>;
  queryRaw: <T = Record<string, unknown>>(sql: string) => Promise<T[]>;
  close: () => Promise<void>;
}

let runtimePromise: Promise<DbRuntime> | null = null;
let initializedPromise: Promise<void> | null = null;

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
    .filter((f) => f.endsWith(".sql"))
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
  const connectionString =
    process.env.DATABASE_URL_POOLED?.trim() || process.env.DATABASE_URL?.trim() || "";

  if (connectionString) {
    const [{ Pool: PgPool }, { drizzle }, vercelFns] = await Promise.all([
      import("pg"),
      import("drizzle-orm/node-postgres"),
      import("@vercel/functions").catch(() => null),
    ]);

    const pool: Pool = new PgPool({
      connectionString,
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
      mode: {
        driver: "postgres",
        isPersistent: true,
        label: "PostgreSQL (produção)",
      },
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

  // Fallback real em PostgreSQL embebido (PGlite) — ideal para desenvolvimento local, testes ou demonstração
  const [{ PGlite: PGliteCtor }, { drizzle }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
  ]);

  const isVercel = Boolean(process.env.VERCEL);
  const isTest = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

  let dataDir: string | undefined;
  let mode: StorageMode;

  if (isTest) {
    dataDir = undefined; // memory://
    mode = {
      driver: "pglite-memory",
      isPersistent: false,
      label: "PostgreSQL em memória (testes)",
    };
  } else if (isVercel) {
    dataDir = "/tmp/somaqui-demo-pg";
    mode = {
      driver: "pglite-vercel-demo",
      isPersistent: false,
      label: "Modo demonstração temporário (configure DATABASE_URL para persistência definitiva)",
    };
  } else {
    dataDir = path.join(process.cwd(), ".data", "somaqui-pg");
    fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    mode = {
      driver: "pglite-local",
      isPersistent: true,
      label: "PostgreSQL local (PGlite em .data/somaqui-pg)",
    };
  }

  const client: PGlite = dataDir ? new PGliteCtor(dataDir) : new PGliteCtor();
  await client.waitReady;
  const db = drizzle(client, { schema }) as unknown as AppDb;

  return {
    db,
    mode,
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
  if (!runtimePromise) {
    runtimePromise = createRuntime();
  }
  return runtimePromise;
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
 * Garante que as migrações versionadas foram aplicadas e, se configurado e a BD estiver vazia,
 * semeia os dados fictícios de demonstração.
 */
export async function ensureDbReady(): Promise<void> {
  if (!initializedPromise) {
    initializedPromise = (async () => {
      const rt = await getDbRuntime();
      await runMigrationsOnRuntime(rt);

      const autoSeed =
        process.env.SOMAQUI_AUTO_SEED_DEMO !== "false" &&
        process.env.NODE_ENV !== "test" &&
        !process.env.VITEST;

      if (autoSeed) {
        const { seedDemoIfEmpty } = await import("./seed-demo");
        await seedDemoIfEmpty(rt.db);
      }
    })();
  }
  return initializedPromise;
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
