import crypto from "crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  companies,
  companyAccess,
  users,
  workspaceLicenses,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import {
  assertRole,
  createSessionRecord,
  hashPassword,
  rotateSessionWorkspace,
  verifyPassword,
  type AuthContext,
} from "@/lib/auth";
import { getDefaultYearPassword } from "@/lib/default-password";
import { isDemoModeEnabled } from "@/lib/env";
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from "@/lib/errors";
import { slugify } from "@/lib/format";
import { userPasswordSchema, type Role } from "@/lib/validation";
import { recordAudit } from "./audit";

export async function registerWorkspaceAndAdmin(
  db: AppDb,
  input: {
    workspaceName: string;
    adminName: string;
    email: string;
    password: string;
  }
) {
  const emailNormalized = input.email.trim().toLowerCase();

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, emailNormalized))
    .limit(1);

  if (existing.length > 0) {
    throw new ConflictError("Já existe uma conta registada com este e-mail.");
  }

  const baseSlug = slugify(input.workspaceName);
  const suffix = crypto.randomBytes(2).toString("hex");
  const slug = `${baseSlug}-${suffix}`;

  const [ws] = await db
    .insert(workspaces)
    .values({
      name: input.workspaceName.trim(),
      slug,
      countryCode: "AO",
      defaultCurrency: "AOA",
      isDemo: false,
    })
    .returning();

  const [user] = await db
    .insert(users)
    .values({
      email: emailNormalized,
      name: input.adminName.trim(),
      passwordHash: hashPassword(input.password),
      isActive: true,
    })
    .returning({ id: users.id, email: users.email, name: users.name });

  await db.insert(workspaceMembers).values({
    workspaceId: ws.id,
    userId: user.id,
    role: "ADMIN",
    allCompanies: true,
  });

  await recordAudit(db, {
    workspaceId: ws.id,
    actorUserId: user.id,
    actorName: user.name,
    action: "WORKSPACE_CREATED",
    entityType: "workspace",
    entityId: ws.id,
    summary: `Escritório "${ws.name}" criado pelo administrador ${user.name}.`,
    after: { name: ws.name, slug: ws.slug, defaultCurrency: ws.defaultCurrency },
  });

  const session = await createSessionRecord(db, user.id, ws.id, {
    email: user.email,
    isDemoWorkspace: false,
  });
  return { workspace: ws, user, session };
}

export async function loginWithEmailPassword(
  db: AppDb,
  input: { email: string; password: string },
  opts?: { demoModeEnabled?: boolean }
) {
  const emailNormalized = input.email.trim().toLowerCase();
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.email, emailNormalized))
    .limit(1);

  const user = rows[0];
  if (!user || !user.isActive || !verifyPassword(input.password, user.passwordHash)) {
    throw new UnauthorizedError("E-mail ou palavra-passe incorrectos.");
  }

  const allMemberships = await db
    .select({
      workspaceId: workspaceMembers.workspaceId,
      isDemo: workspaces.isDemo,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, user.id));

  if (allMemberships.length === 0) {
    throw new UnauthorizedError("Esta conta não pertence a nenhum escritório activo.");
  }

  const demoAllowed = opts?.demoModeEnabled ?? isDemoModeEnabled();
  const allowedMemberships = demoAllowed
    ? allMemberships
    : allMemberships.filter((m) => !m.isDemo);

  if (allowedMemberships.length === 0) {
    throw new UnauthorizedError(
      "As contas de demonstração estão desactivadas neste ambiente de produção."
    );
  }

  const wsIds = allowedMemberships.map((m) => m.workspaceId);
  const licenses = await db
    .select({
      workspaceId: workspaceLicenses.workspaceId,
      licenseKey: workspaceLicenses.licenseKey,
      status: workspaceLicenses.status,
      expiresAt: workspaceLicenses.expiresAt,
    })
    .from(workspaceLicenses)
    .where(inArray(workspaceLicenses.workspaceId, wsIds));
  const licMap = new Map(licenses.map((l) => [l.workspaceId, l]));
  const nowMs = Date.now();
  const isLicActive = (wsId: string) => {
    const l = licMap.get(wsId);
    if (!l) return true;
    return l.status !== "SUSPENDED" && l.status !== "EXPIRED" && l.expiresAt.getTime() > nowMs;
  };
  const isClientLic = (wsId: string) => {
    const l = licMap.get(wsId);
    if (!l) return false;
    return !l.licenseKey.startsWith("SMQ-OWNER-");
  };

  // Para o Administrador da Plataforma, dar prioridade ao seu escritório próprio (SMQ-OWNER-* ou interno)
  const ownPool = user.isPlatformAdmin
    ? allowedMemberships.filter((m) => !isClientLic(m.workspaceId))
    : allowedMemberships;
  const candidatePool = ownPool.length > 0 ? ownPool : allowedMemberships;
  const activePool = candidatePool.filter((m) => isLicActive(m.workspaceId));
  const chosen = (activePool.length > 0 ? activePool : candidatePool)[0];
  const session = await createSessionRecord(db, user.id, chosen.workspaceId, {
    email: user.email,
    isDemoWorkspace: chosen.isDemo,
  });
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      isPlatformAdmin: user.isPlatformAdmin,
    },
    workspaceId: chosen.workspaceId,
    isDemoWorkspace: chosen.isDemo,
    session,
  };
}

export async function switchActiveWorkspace(
  db: AppDb,
  ctx: AuthContext,
  targetWorkspaceId: string,
  opts?: { demoModeEnabled?: boolean }
) {
  const member = await db
    .select({
      workspaceId: workspaceMembers.workspaceId,
      isDemo: workspaces.isDemo,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(
      and(
        eq(workspaceMembers.userId, ctx.user.id),
        eq(workspaceMembers.workspaceId, targetWorkspaceId)
      )
    )
    .limit(1);

  if (!member[0]) {
    throw new NotFoundError("Escritório não encontrado ou sem acesso.");
  }

  const demoAllowed = opts?.demoModeEnabled ?? isDemoModeEnabled();
  if (!demoAllowed && member[0].isDemo) {
    throw new NotFoundError("Escritório de demonstração indisponível neste ambiente.");
  }

  const rotated = await rotateSessionWorkspace(db, ctx, targetWorkspaceId, member[0].isDemo);
  return rotated;
}

export async function createWorkspaceForExistingAdmin(
  db: AppDb,
  ctx: AuthContext,
  name: string
) {
  assertRole(ctx, ["ADMIN"], "criar um novo escritório");
  const trimmed = name.trim();
  if (trimmed.length < 2) {
    throw new ValidationError("Indique um nome válido para o escritório.");
  }
  const slug = `${slugify(trimmed)}-${crypto.randomBytes(2).toString("hex")}`;

  const [ws] = await db
    .insert(workspaces)
    .values({
      name: trimmed,
      slug,
      countryCode: "AO",
      defaultCurrency: "AOA",
      isDemo: false,
    })
    .returning();

  await db.insert(workspaceMembers).values({
    workspaceId: ws.id,
    userId: ctx.user.id,
    role: "ADMIN",
    allCompanies: true,
  });

  const rotated = await rotateSessionWorkspace(db, ctx, ws.id, false);

  await recordAudit(db, {
    workspaceId: ws.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "WORKSPACE_CREATED",
    entityType: "workspace",
    entityId: ws.id,
    summary: `Novo escritório "${ws.name}" criado.`,
    after: { name: ws.name, slug: ws.slug },
  });

  return { workspace: ws, session: rotated };
}

export async function listWorkspaceMembers(db: AppDb, ctx: AuthContext) {
  const rows = await db
    .select({
      memberId: workspaceMembers.id,
      userId: users.id,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
      role: workspaceMembers.role,
      allCompanies: workspaceMembers.allCompanies,
      createdAt: workspaceMembers.createdAt,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, ctx.workspace.id))
    .orderBy(asc(users.name));

  const accessRows = await db
    .select({
      userId: companyAccess.userId,
      companyId: companyAccess.companyId,
    })
    .from(companyAccess)
    .where(eq(companyAccess.workspaceId, ctx.workspace.id));

  const accessMap = new Map<string, string[]>();
  for (const r of accessRows) {
    const arr = accessMap.get(r.userId) ?? [];
    arr.push(r.companyId);
    accessMap.set(r.userId, arr);
  }

  return rows.map((r) => ({
    ...r,
    role: r.role as Role,
    companyIds: r.allCompanies ? null : accessMap.get(r.userId) ?? [],
  }));
}

export async function createWorkspaceUser(
  db: AppDb,
  ctx: AuthContext,
  input: {
    name: string;
    email: string;
    password?: string;
    role: Role;
    allCompanies: boolean;
    companyIds?: string[];
  }
) {
  assertRole(ctx, ["ADMIN"], "adicionar utilizadores ao escritório");
  const emailNormalized = input.email.trim().toLowerCase();
  const resolvedPassword = input.password?.trim() || getDefaultYearPassword();
  userPasswordSchema.parse(resolvedPassword);

  let [existingUser] = await db
    .select()
    .from(users)
    .where(eq(users.email, emailNormalized))
    .limit(1);

  if (!existingUser) {
    [existingUser] = await db
      .insert(users)
      .values({
        email: emailNormalized,
        name: input.name.trim(),
        passwordHash: hashPassword(resolvedPassword),
        isActive: true,
        mustChangePassword: false,
      })
      .returning();
  }

  const existingMember = await db
    .select({ id: workspaceMembers.id })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, ctx.workspace.id),
        eq(workspaceMembers.userId, existingUser.id)
      )
    )
    .limit(1);

  if (existingMember.length > 0) {
    throw new ConflictError("Este utilizador já faz parte deste escritório.");
  }

  const allCompanies = input.role === "ADMIN" ? true : input.allCompanies;

  const [member] = await db
    .insert(workspaceMembers)
    .values({
      workspaceId: ctx.workspace.id,
      userId: existingUser.id,
      role: input.role,
      allCompanies,
    })
    .returning();

  if (!allCompanies && input.companyIds && input.companyIds.length > 0) {
    // Validar que todas as empresas pertencem ao escritório
    const wsCompanies = await db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.workspaceId, ctx.workspace.id));
    const validIds = new Set(wsCompanies.map((c) => c.id));
    for (const cid of input.companyIds) {
      if (!validIds.has(cid)) {
        throw new ValidationError("Uma das empresas seleccionadas não pertence a este escritório.");
      }
      await db.insert(companyAccess).values({
        workspaceId: ctx.workspace.id,
        userId: existingUser.id,
        companyId: cid,
      });
    }
  }

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "USER_ADDED",
    entityType: "workspace_member",
    entityId: member.id,
    summary: `Utilizador ${existingUser.name} (${existingUser.email}) adicionado com perfil ${input.role}.`,
    after: {
      userId: existingUser.id,
      email: existingUser.email,
      role: input.role,
      allCompanies,
      companyIds: allCompanies ? null : input.companyIds ?? [],
    },
  });

  return {
    memberId: member.id,
    userId: existingUser.id,
    name: existingUser.name,
    email: existingUser.email,
    role: input.role,
    allCompanies,
  };
}

export async function updateWorkspaceMember(
  db: AppDb,
  ctx: AuthContext,
  memberId: string,
  input: {
    role?: Role;
    allCompanies?: boolean;
    companyIds?: string[];
    isActive?: boolean;
  }
) {
  assertRole(ctx, ["ADMIN"], "alterar permissões de utilizadores");

  const rows = await db
    .select({
      id: workspaceMembers.id,
      userId: workspaceMembers.userId,
      role: workspaceMembers.role,
      allCompanies: workspaceMembers.allCompanies,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(
      and(
        eq(workspaceMembers.id, memberId),
        eq(workspaceMembers.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  const existing = rows[0];
  if (!existing) {
    throw new NotFoundError("Membro do escritório não encontrado.");
  }

  const nextRole = (input.role ?? existing.role) as Role;
  const nextAll = nextRole === "ADMIN" ? true : (input.allCompanies ?? existing.allCompanies);

  await db
    .update(workspaceMembers)
    .set({ role: nextRole, allCompanies: nextAll })
    .where(eq(workspaceMembers.id, existing.id));

  if (input.isActive !== undefined && existing.userId !== ctx.user.id) {
    // Isolamento multi-tenant: só desactivar a conta globalmente se o utilizador pertencer exclusivamente a este escritório
    const memberships = await db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, existing.userId));
    const belongsElsewhere = memberships.some((m) => m.workspaceId !== ctx.workspace.id);
    if (belongsElsewhere && input.isActive === false) {
      await db
        .delete(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.id, existing.id),
            eq(workspaceMembers.workspaceId, ctx.workspace.id)
          )
        );
    } else if (!belongsElsewhere) {
      await db
        .update(users)
        .set({ isActive: input.isActive })
        .where(eq(users.id, existing.userId));
    }
  }

  if (input.companyIds !== undefined || nextAll) {
    await db
      .delete(companyAccess)
      .where(
        and(
          eq(companyAccess.workspaceId, ctx.workspace.id),
          eq(companyAccess.userId, existing.userId)
        )
      );

    if (!nextAll && input.companyIds && input.companyIds.length > 0) {
      const wsCompanies = await db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.workspaceId, ctx.workspace.id));
      const validIds = new Set(wsCompanies.map((c) => c.id));
      for (const cid of input.companyIds) {
        if (validIds.has(cid)) {
          await db.insert(companyAccess).values({
            workspaceId: ctx.workspace.id,
            userId: existing.userId,
            companyId: cid,
          });
        }
      }
    }
  }

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "USER_PERMISSIONS_UPDATED",
    entityType: "workspace_member",
    entityId: existing.id,
    summary: `Permissões de ${existing.name} actualizadas (perfil ${nextRole}).`,
    before: { role: existing.role, allCompanies: existing.allCompanies, isActive: existing.isActive },
    after: {
      role: nextRole,
      allCompanies: nextAll,
      isActive: input.isActive ?? existing.isActive,
      companyIds: nextAll ? null : input.companyIds,
    },
  });

  return { id: existing.id, role: nextRole, allCompanies: nextAll };
}
