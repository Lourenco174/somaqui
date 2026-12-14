import crypto from "crypto";
import { cookies } from "next/headers";
import { and, eq, gt } from "drizzle-orm";
import type { AppDb } from "@/db";
import { getDb } from "@/db";
import {
  companies,
  companyAccess,
  sessions,
  users,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import type { Role } from "./validation";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "./errors";

export const SESSION_COOKIE_NAME = "somaqui_session";
const SESSION_TTL_DAYS = 14;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function hashSessionToken(token: string): string {
  const secret = process.env.SESSION_SECRET ?? "";
  return crypto.createHash("sha256").update(`${secret}:${token}`).digest("hex");
}

export interface AuthContext {
  user: {
    id: string;
    email: string;
    name: string;
  };
  sessionId: string;
  workspace: {
    id: string;
    name: string;
    slug: string;
    defaultCurrency: string;
    isDemo: boolean;
  };
  role: Role;
  allCompanies: boolean;
  allowedCompanyIds: string[] | null; // null => todas as empresas do escritório
  workspaces: {
    id: string;
    name: string;
    slug: string;
    role: Role;
    isDemo: boolean;
  }[];
}

export async function createSessionRecord(
  db: AppDb,
  userId: string,
  workspaceId: string
): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    activeWorkspaceId: workspaceId,
    expiresAt,
  });

  return { rawToken, expiresAt };
}

export async function setSessionCookie(rawToken: string, expiresAt: Date): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function resolveAuthContextFromToken(
  db: AppDb,
  rawToken: string | undefined | null
): Promise<AuthContext | null> {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: sessions.id,
      activeWorkspaceId: sessions.activeWorkspaceId,
      userId: users.id,
      email: users.email,
      name: users.name,
      isActive: users.isActive,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive) return null;

  const memberships = await db
    .select({
      workspaceId: workspaces.id,
      workspaceName: workspaces.name,
      workspaceSlug: workspaces.slug,
      defaultCurrency: workspaces.defaultCurrency,
      isDemo: workspaces.isDemo,
      role: workspaceMembers.role,
      allCompanies: workspaceMembers.allCompanies,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, row.userId));

  if (memberships.length === 0) return null;

  const active =
    memberships.find((m) => m.workspaceId === row.activeWorkspaceId) ?? memberships[0];

  let allowedCompanyIds: string[] | null = null;
  if (active.role !== "ADMIN" && !active.allCompanies) {
    const accessRows = await db
      .select({ companyId: companyAccess.companyId })
      .from(companyAccess)
      .where(
        and(
          eq(companyAccess.workspaceId, active.workspaceId),
          eq(companyAccess.userId, row.userId)
        )
      );
    allowedCompanyIds = accessRows.map((a) => a.companyId);
  }

  return {
    user: {
      id: row.userId,
      email: row.email,
      name: row.name,
    },
    sessionId: row.sessionId,
    workspace: {
      id: active.workspaceId,
      name: active.workspaceName,
      slug: active.workspaceSlug,
      defaultCurrency: active.defaultCurrency,
      isDemo: active.isDemo,
    },
    role: active.role as Role,
    allCompanies: active.role === "ADMIN" || active.allCompanies,
    allowedCompanyIds,
    workspaces: memberships.map((m) => ({
      id: m.workspaceId,
      name: m.workspaceName,
      slug: m.workspaceSlug,
      role: m.role as Role,
      isDemo: m.isDemo,
    })),
  };
}

export async function getOptionalSession(): Promise<AuthContext | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;
  const db = await getDb();
  return resolveAuthContextFromToken(db, rawToken);
}

export async function requireSession(): Promise<{ db: AppDb; ctx: AuthContext }> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) {
    throw new UnauthorizedError();
  }
  const db = await getDb();
  const ctx = await resolveAuthContextFromToken(db, rawToken);
  if (!ctx) {
    throw new UnauthorizedError();
  }
  return { db, ctx };
}

export function assertRole(ctx: AuthContext, allowedRoles: readonly Role[], actionLabel?: string): void {
  if (!allowedRoles.includes(ctx.role)) {
    throw new ForbiddenError(
      actionLabel
        ? `O seu perfil (${roleLabelPT(ctx.role)}) não tem permissão para ${actionLabel}.`
        : "Não tem permissão para executar esta operação."
    );
  }
}

export function roleLabelPT(role: Role): string {
  switch (role) {
    case "ADMIN":
      return "Administrador do escritório";
    case "ACCOUNTANT":
      return "Contabilista / Supervisor";
    case "TECHNICIAN":
      return "Técnico contabilístico";
  }
}

/**
 * Verifica no servidor se a empresa pertence ao escritório activo do utilizador
 * e se o utilizador tem acesso autorizado à empresa (isolamento multi-escritório e multi-empresa).
 */
export async function assertCompanyAccess(
  db: AppDb,
  ctx: AuthContext,
  companyId: string
): Promise<{
  id: string;
  workspaceId: string;
  name: string;
  nif: string;
  defaultCurrency: string;
  status: string;
}> {
  if (!ctx.allCompanies && ctx.allowedCompanyIds && !ctx.allowedCompanyIds.includes(companyId)) {
    throw new ForbiddenError("Não tem acesso autorizado a esta empresa-cliente.");
  }

  const rows = await db
    .select({
      id: companies.id,
      workspaceId: companies.workspaceId,
      name: companies.name,
      nif: companies.nif,
      defaultCurrency: companies.defaultCurrency,
      status: companies.status,
    })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);

  const company = rows[0];
  if (!company) {
    // Nunca revelar se o ID existe noutro escritório
    throw new NotFoundError("Empresa não encontrada neste escritório.");
  }

  return company;
}

/**
 * Retorna os IDs das empresas acessíveis ao utilizador no escritório activo.
 */
export async function getAccessibleCompanyIds(db: AppDb, ctx: AuthContext): Promise<string[]> {
  if (!ctx.allCompanies && ctx.allowedCompanyIds) {
    return ctx.allowedCompanyIds;
  }
  const rows = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.workspaceId, ctx.workspace.id));
  return rows.map((r) => r.id);
}
