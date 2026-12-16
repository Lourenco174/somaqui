import crypto from "crypto";
import { cookies } from "next/headers";
import { and, eq, gt, inArray } from "drizzle-orm";
import type { AppDb, StorageMode } from "@/db";
import { getDb, getStorageMode } from "@/db";
import {
  companies,
  companyAccess,
  sessions,
  users,
  workspaceLicenses,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import type { Role } from "./validation";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "./errors";
import { isDemoModeEnabled, shouldUseSecureCookies } from "./env";
import {
  hashSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  signSessionToken,
  verifySignedSessionToken,
  type SignedSessionPayload,
} from "./session-token";

export { SESSION_COOKIE_NAME, hashSessionToken } from "./session-token";

/**
 * Marca sessões demo revogadas nesta instância (defesa adicional para pglite-vercel-demo;
 * em PostgreSQL persistente e PGlite local, a tabela `sessions` é sempre a fonte de verdade).
 */
const GLOBAL_REVOKED_KEY = Symbol.for("somaqui.auth.revokedDemoSessionIds");
type GlobalAuthState = typeof globalThis & {
  [GLOBAL_REVOKED_KEY]?: Set<string>;
};
const globalAuth = globalThis as GlobalAuthState;
const revokedDemoSessionIds =
  globalAuth[GLOBAL_REVOKED_KEY] ?? (globalAuth[GLOBAL_REVOKED_KEY] = new Set<string>());
const MAX_REVOKED_CACHE = 500;

function rememberRevokedDemoSession(sid: string) {
  if (revokedDemoSessionIds.size >= MAX_REVOKED_CACHE) {
    const oldest = revokedDemoSessionIds.values().next().value;
    if (oldest) revokedDemoSessionIds.delete(oldest);
  }
  revokedDemoSessionIds.add(sid);
}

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

export interface AuthLicenseSummary {
  id: string;
  licenseKey: string;
  planType: "TRIAL_7D" | "MONTHLY" | "ANNUAL";
  status: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
  effectiveStatus: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
  expiresAt: string;
  daysRemaining: number;
  maxCompanies: number;
  maxUsers: number;
  isBlocked: boolean;
}

export interface AuthContext {
  user: {
    id: string;
    email: string;
    name: string;
    isPlatformAdmin: boolean;
  };
  sessionId: string;
  workspace: {
    id: string;
    name: string;
    slug: string;
    defaultCurrency: string;
    isDemo: boolean;
  };
  license: AuthLicenseSummary | null;
  role: Role;
  allCompanies: boolean;
  allowedCompanyIds: string[] | null; // null => todas as empresas do escritório
  workspaces: {
    id: string;
    name: string;
    slug: string;
    role: Role;
    isDemo: boolean;
    nif?: string;
    companyCount?: number;
  }[];
}

export type SessionResolution =
  | { status: "authenticated"; ctx: AuthContext; payload: SignedSessionPayload }
  | { status: "anonymous" }
  | { status: "expired" }
  | { status: "invalid" };

export async function createSessionRecord(
  db: AppDb,
  userId: string,
  workspaceId: string,
  opts?: { email?: string; isDemoWorkspace?: boolean; ttlMs?: number }
): Promise<{ rawToken: string; expiresAt: Date; sessionId: string }> {
  let email = opts?.email;
  let isDemoWorkspace = opts?.isDemoWorkspace;

  if (!email) {
    const [u] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    email = u?.email ?? "unknown@somaqui.local";
  }

  if (isDemoWorkspace === undefined) {
    const [ws] = await db
      .select({ isDemo: workspaces.isDemo })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    isDemoWorkspace = Boolean(ws?.isDemo);
  }

  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + (opts?.ttlMs ?? SESSION_TTL_MS));
  const payload: SignedSessionPayload = {
    v: 1,
    sid: sessionId,
    uid: userId,
    email: email.trim().toLowerCase(),
    wsId: workspaceId,
    exp: expiresAt.getTime(),
    demo: Boolean(isDemoWorkspace),
  };

  const rawToken = signSessionToken(payload);
  const tokenHash = hashSessionToken(rawToken);

  await db.insert(sessions).values({
    id: sessionId,
    userId,
    tokenHash,
    activeWorkspaceId: workspaceId,
    expiresAt,
  });

  return { rawToken, expiresAt, sessionId };
}

export async function rotateSessionWorkspace(
  db: AppDb,
  ctx: AuthContext,
  targetWorkspaceId: string,
  isTargetDemo: boolean
): Promise<{ rawToken: string; expiresAt: Date }> {
  const existing = await db
    .select({ expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(eq(sessions.id, ctx.sessionId))
    .limit(1);

  const expiresAt = existing[0]?.expiresAt ?? new Date(Date.now() + SESSION_TTL_MS);
  const payload: SignedSessionPayload = {
    v: 1,
    sid: ctx.sessionId,
    uid: ctx.user.id,
    email: ctx.user.email,
    wsId: targetWorkspaceId,
    exp: expiresAt.getTime(),
    demo: isTargetDemo,
  };

  const rawToken = signSessionToken(payload);
  const tokenHash = hashSessionToken(rawToken);

  await db
    .update(sessions)
    .set({ activeWorkspaceId: targetWorkspaceId, tokenHash })
    .where(eq(sessions.id, ctx.sessionId));

  return { rawToken, expiresAt };
}

export async function setSessionCookie(
  rawToken: string,
  expiresAt: Date,
  request?: Request
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(request),
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(request?: Request): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(request),
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
}

export async function revokeSessionToken(
  db: AppDb,
  rawToken: string | undefined | null
): Promise<void> {
  if (!rawToken) return;
  const verified = verifySignedSessionToken(rawToken, { nowMs: 0 });
  if (verified.ok) {
    rememberRevokedDemoSession(verified.payload.sid);
    await db.delete(sessions).where(eq(sessions.id, verified.payload.sid));
  }
  await db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(rawToken)));
}

async function buildAuthContext(
  db: AppDb,
  params: {
    sessionId: string;
    userId: string;
    email: string;
    name: string;
    isPlatformAdmin: boolean;
    activeWorkspaceId: string | null;
    demoModeEnabled: boolean;
  }
): Promise<AuthContext | null> {
  const allMemberships = await db
    .select({
      workspaceId: workspaces.id,
      workspaceName: workspaces.name,
      workspaceSlug: workspaces.slug,
      workspaceNif: workspaces.nif,
      defaultCurrency: workspaces.defaultCurrency,
      isDemo: workspaces.isDemo,
      role: workspaceMembers.role,
      allCompanies: workspaceMembers.allCompanies,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, params.userId));

  // Em produção com modo demo desactivado, nunca autorizar acesso a escritórios de demonstração
  const memberships = params.demoModeEnabled
    ? allMemberships
    : allMemberships.filter((m) => !m.isDemo);

  if (memberships.length === 0) return null;

  const memberWsIds = memberships.map((m) => m.workspaceId);
  const [allMemberLicenses, activeCompanyRows] = await Promise.all([
    db
      .select()
      .from(workspaceLicenses)
      .where(inArray(workspaceLicenses.workspaceId, memberWsIds)),
    db
      .select({ workspaceId: companies.workspaceId })
      .from(companies)
      .where(and(inArray(companies.workspaceId, memberWsIds), eq(companies.status, "ACTIVE"))),
  ]);

  const licenseByWsId = new Map(allMemberLicenses.map((l) => [l.workspaceId, l]));
  const activeCompanyCountByWs = new Map<string, number>();
  for (const row of activeCompanyRows) {
    activeCompanyCountByWs.set(
      row.workspaceId,
      (activeCompanyCountByWs.get(row.workspaceId) ?? 0) + 1
    );
  }

  const nowMs = Date.now();
  const isLicenseInactive = (wsId: string): boolean => {
    const l = licenseByWsId.get(wsId);
    if (!l) return false;
    return l.status === "SUSPENDED" || l.status === "EXPIRED" || l.expiresAt.getTime() <= nowMs;
  };
  const isClientLicense = (wsId: string): boolean => {
    const l = licenseByWsId.get(wsId);
    if (!l) return false;
    return !l.licenseKey.startsWith("SMQ-OWNER-");
  };

  // Para o Administrador da Plataforma, não misturar escritórios de clientes (com licença comercial)
  // no selector do seu escritório pessoal de contabilidade (SMQ-OWNER-* ou sem licença comercial).
  const ownMemberships = params.isPlatformAdmin
    ? memberships.filter((m) => !isClientLicense(m.workspaceId))
    : memberships;
  const preferredScope = ownMemberships.length > 0 ? ownMemberships : memberships;

  const activeScope = preferredScope.filter((m) => !isLicenseInactive(m.workspaceId));
  const defaultPool = activeScope.length > 0 ? activeScope : preferredScope;

  const active =
    preferredScope.find((m) => m.workspaceId === params.activeWorkspaceId) ??
    defaultPool[0];

  const visibleSwitcherMemberships = preferredScope
    .filter(
      (m) =>
        m.workspaceId === active.workspaceId || !isLicenseInactive(m.workspaceId)
    )
    .concat(
      preferredScope.some((m) => m.workspaceId === active.workspaceId) ? [] : [active]
    )
    .sort((a, b) => {
      if (a.isDemo !== b.isDemo) return a.isDemo ? 1 : -1;
      const countDiff =
        (activeCompanyCountByWs.get(b.workspaceId) ?? 0) -
        (activeCompanyCountByWs.get(a.workspaceId) ?? 0);
      if (countDiff !== 0) return countDiff;
      return a.workspaceName.localeCompare(b.workspaceName, "pt");
    });

  const licRow = licenseByWsId.get(active.workspaceId);

  let license: AuthLicenseSummary | null = null;
  if (licRow) {
    const nowMs = Date.now();
    const expMs = licRow.expiresAt.getTime();
    const daysRemaining = Math.max(0, Math.ceil((expMs - nowMs) / (24 * 60 * 60 * 1000)));
    const effectiveStatus: AuthLicenseSummary["effectiveStatus"] =
      licRow.status === "SUSPENDED"
        ? "SUSPENDED"
        : licRow.status === "EXPIRED" || expMs <= nowMs
        ? "EXPIRED"
        : (licRow.status as "TRIAL" | "ACTIVE");
    license = {
      id: licRow.id,
      licenseKey: licRow.licenseKey,
      planType: licRow.planType as AuthLicenseSummary["planType"],
      status: licRow.status as AuthLicenseSummary["status"],
      effectiveStatus,
      expiresAt: licRow.expiresAt.toISOString(),
      daysRemaining,
      maxCompanies: licRow.maxCompanies,
      maxUsers: licRow.maxUsers,
      isBlocked: effectiveStatus === "EXPIRED" || effectiveStatus === "SUSPENDED",
    };
  }

  let allowedCompanyIds: string[] | null = null;
  if (active.role !== "ADMIN" && !active.allCompanies) {
    const accessRows = await db
      .select({ companyId: companyAccess.companyId })
      .from(companyAccess)
      .where(
        and(
          eq(companyAccess.workspaceId, active.workspaceId),
          eq(companyAccess.userId, params.userId)
        )
      );
    allowedCompanyIds = accessRows.map((a) => a.companyId);
  }

  return {
    user: {
      id: params.userId,
      email: params.email,
      name: params.name,
      isPlatformAdmin: params.isPlatformAdmin,
    },
    sessionId: params.sessionId,
    workspace: {
      id: active.workspaceId,
      name: active.workspaceName,
      slug: active.workspaceSlug,
      defaultCurrency: active.defaultCurrency,
      isDemo: active.isDemo,
    },
    license,
    role: active.role as Role,
    allCompanies: active.role === "ADMIN" || active.allCompanies,
    allowedCompanyIds,
    workspaces: visibleSwitcherMemberships.map((m) => ({
      id: m.workspaceId,
      name: m.workspaceName,
      slug: m.workspaceSlug,
      role: m.role as Role,
      isDemo: m.isDemo,
      nif: m.workspaceNif || undefined,
      companyCount: activeCompanyCountByWs.get(m.workspaceId) ?? 0,
    })),
  };
}

/**
 * Fonte única de verdade para validação de sessão no servidor (API routes e SSR).
 * - Valida assinatura HMAC-SHA256 e expiração do token.
 * - Valida registo de sessão na base de dados (revogação imediata no logout em PostgreSQL/local).
 * - Apenas no modo demonstração efémero serverless (`pglite-vercel-demo` + `SOMAQUI_DEMO_MODE=true`),
 *   re-hidrata a sessão de utilizadores demo activos com UUID determinístico quando a função serverless
 *   tem um /tmp independente.
 */
export async function resolveSessionFromToken(
  db: AppDb,
  rawToken: string | undefined | null,
  options?: {
    storageMode?: StorageMode;
    demoModeEnabled?: boolean;
    nowMs?: number;
  }
): Promise<SessionResolution> {
  if (!rawToken) return { status: "anonymous" };

  const nowMs = options?.nowMs ?? Date.now();
  const verified = verifySignedSessionToken(rawToken, { nowMs });
  if (!verified.ok) {
    return { status: verified.reason === "expired" ? "expired" : "invalid" };
  }

  const demoModeEnabled = options?.demoModeEnabled ?? isDemoModeEnabled();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date(nowMs);

  const rows = await db
    .select({
      sessionId: sessions.id,
      activeWorkspaceId: sessions.activeWorkspaceId,
      userId: users.id,
      email: users.email,
      name: users.name,
      isActive: users.isActive,
      isPlatformAdmin: users.isPlatformAdmin,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (row) {
    if (!row.isActive) return { status: "invalid" };

    const ctx = await buildAuthContext(db, {
      sessionId: row.sessionId,
      userId: row.userId,
      email: row.email,
      name: row.name,
      isPlatformAdmin: row.isPlatformAdmin,
      activeWorkspaceId: row.activeWorkspaceId,
      demoModeEnabled,
    });
    if (!ctx) return { status: "invalid" };
    return { status: "authenticated", ctx, payload: verified.payload };
  }

  // Re-hidratação controlada APENAS para ambiente demonstração temporário serverless
  // onde cada função Vercel possui o seu próprio /tmp PGlite.
  const canRehydrateEphemeralDemo =
    options?.storageMode?.driver === "pglite-vercel-demo" &&
    demoModeEnabled &&
    verified.payload.demo === true &&
    !revokedDemoSessionIds.has(verified.payload.sid);

  if (!canRehydrateEphemeralDemo) {
    return { status: "expired" };
  }

  const userRows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      isActive: users.isActive,
      isPlatformAdmin: users.isPlatformAdmin,
    })
    .from(users)
    .where(eq(users.email, verified.payload.email))
    .limit(1);

  const demoUser = userRows[0];
  if (!demoUser || !demoUser.isActive) {
    return { status: "invalid" };
  }

  const ctx = await buildAuthContext(db, {
    sessionId: verified.payload.sid,
    userId: demoUser.id,
    email: demoUser.email,
    name: demoUser.name,
    isPlatformAdmin: demoUser.isPlatformAdmin,
    activeWorkspaceId: verified.payload.wsId,
    demoModeEnabled: true,
  });

  // Nunca permitir re-hidratação para escritórios reais (não-demo)
  if (!ctx || !ctx.workspace.isDemo) {
    return { status: "invalid" };
  }

  // Persistir no /tmp desta instância para que operações seguintes (ex.: troca de escritório) encontrem o registo
  await db
    .insert(sessions)
    .values({
      id: verified.payload.sid,
      userId: demoUser.id,
      tokenHash,
      activeWorkspaceId: ctx.workspace.id,
      expiresAt: new Date(verified.payload.exp),
    })
    .onConflictDoNothing();

  return { status: "authenticated", ctx, payload: verified.payload };
}

export async function resolveAuthContextFromToken(
  db: AppDb,
  rawToken: string | undefined | null,
  options?: { storageMode?: StorageMode; demoModeEnabled?: boolean }
): Promise<AuthContext | null> {
  const res = await resolveSessionFromToken(db, rawToken, options);
  return res.status === "authenticated" ? res.ctx : null;
}

export async function getSessionResolution(): Promise<SessionResolution> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return { status: "anonymous" };

  const [db, storageMode] = await Promise.all([getDb(), getStorageMode()]);
  return resolveSessionFromToken(db, rawToken, {
    storageMode,
    demoModeEnabled: storageMode.demoMode,
  });
}

export async function getOptionalSession(): Promise<AuthContext | null> {
  const res = await getSessionResolution();
  return res.status === "authenticated" ? res.ctx : null;
}

export async function requireSession(): Promise<{ db: AppDb; ctx: AuthContext }> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) {
    throw new UnauthorizedError();
  }
  const [db, storageMode] = await Promise.all([getDb(), getStorageMode()]);
  const res = await resolveSessionFromToken(db, rawToken, {
    storageMode,
    demoModeEnabled: storageMode.demoMode,
  });
  if (res.status !== "authenticated") {
    throw new UnauthorizedError(
      res.status === "expired"
        ? "A sua sessão expirou ou foi terminada. Inicie sessão novamente."
        : "Sessão inválida. Inicie sessão novamente."
    );
  }
  return { db, ctx: res.ctx };
}

export function assertRole(
  ctx: AuthContext,
  allowedRoles: readonly Role[],
  actionLabel?: string
): void {
  if (!allowedRoles.includes(ctx.role)) {
    throw new ForbiddenError(
      actionLabel
        ? `O seu perfil (${roleLabelPT(ctx.role)}) não tem permissão para ${actionLabel}.`
        : "Não tem permissão para executar esta operação."
    );
  }
}

export function assertPlatformAdmin(ctx: AuthContext): void {
  if (!ctx.user.isPlatformAdmin) {
    throw new ForbiddenError(
      "Acesso reservado ao Administrador Geral da Plataforma Somaqui (Portal de Licenças)."
    );
  }
}

/**
 * Impõe verificação de licença activa no servidor.
 * Se a licença do escritório expirou ou foi suspensa, bloqueia operações de escrita.
 */
export function assertActiveLicense(ctx: AuthContext): void {
  if (ctx.user.isPlatformAdmin) return;
  if (!ctx.license) return;
  if (ctx.license.effectiveStatus === "SUSPENDED") {
    throw new ForbiddenError(
      "A licença deste escritório encontra-se suspensa. Contacte a administração do Somaqui."
    );
  }
  if (ctx.license.effectiveStatus === "EXPIRED") {
    throw new ForbiddenError(
      `A licença (${ctx.license.planType}) deste escritório expirou. Renove para o plano Mensal ou Anual para continuar.`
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
 * Por defeito exclui empresas arquivadas (`status = 'ARCHIVED'`) de KPIs, listas operacionais e filtros.
 */
export async function getAccessibleCompanyIds(
  db: AppDb,
  ctx: AuthContext,
  opts?: { includeArchived?: boolean }
): Promise<string[]> {
  const includeArchived = opts?.includeArchived ?? false;
  const conditions = [eq(companies.workspaceId, ctx.workspace.id)];
  if (!includeArchived) {
    conditions.push(eq(companies.status, "ACTIVE"));
  }
  if (!ctx.allCompanies && ctx.allowedCompanyIds) {
    if (ctx.allowedCompanyIds.length === 0) return [];
    conditions.push(inArray(companies.id, ctx.allowedCompanyIds));
  }
  const rows = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(...conditions));
  return rows.map((r) => r.id);
}
