import crypto from "crypto";
import { and, asc, desc, eq, gt, isNull, ne } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  bootstrapInvitations,
  companies,
  companyAccess,
  licenseEvents,
  sessions,
  users,
  workspaceLicenses,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import {
  assertRole,
  createSessionRecord,
  hashPassword,
  verifyPassword,
  type AuthContext,
} from "@/lib/auth";
import { getAdminResetTokens, getOwnerBootstrapToken, type EnvLike } from "@/lib/env";
import {
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { slugify } from "@/lib/format";
import { strongPasswordSchema, userPasswordSchema, type Role } from "@/lib/validation";
import { recordAudit } from "./audit";

export function hashInviteToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Devolve o estado de inicialização operacional sem expor dados sensíveis nem PII.
 */
export async function getProductionSetupStatus(
  db: AppDb,
  env: EnvLike = process.env
): Promise<{
  hasOperationalWorkspace: boolean;
  ownerBootstrapRequired: boolean;
  bootstrapTokenConfigured: boolean;
}> {
  const now = new Date();
  const [operationalWs, pendingDbBootstrap] = await Promise.all([
    db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.isDemo, false))
      .limit(1),
    db
      .select({ id: bootstrapInvitations.id })
      .from(bootstrapInvitations)
      .where(
        and(
          eq(bootstrapInvitations.kind, "OWNER_BOOTSTRAP"),
          isNull(bootstrapInvitations.usedAt),
          gt(bootstrapInvitations.expiresAt, now)
        )
      )
      .limit(1),
  ]);

  const hasOperationalWorkspace = operationalWs.length > 0;
  const bootstrapTokenConfigured =
    Boolean(getOwnerBootstrapToken(env)) || pendingDbBootstrap.length > 0;

  return {
    hasOperationalWorkspace,
    ownerBootstrapRequired: !hasOperationalWorkspace,
    bootstrapTokenConfigured,
  };
}

/**
 * Gera um token de utilização única na base de dados para a criação da primeira conta administradora
 * (utilizado pelo script `npm run owner:invite`, sem palavras-passe hardcoded).
 */
export async function createOwnerBootstrapToken(
  db: AppDb,
  opts?: { emailHint?: string; expiresInHours?: number }
): Promise<{ invitationId: string; rawToken: string; expiresAt: Date }> {
  const existing = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.isDemo, false))
    .limit(1);

  if (existing.length > 0) {
    throw new ConflictError(
      "Já existe pelo menos um escritório operacional nesta base de dados. O bootstrap do proprietário só pode ser usado na inicialização."
    );
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashInviteToken(rawToken);
  const hours = opts?.expiresInHours ?? 24;
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);

  const [inv] = await db
    .insert(bootstrapInvitations)
    .values({
      kind: "OWNER_BOOTSTRAP",
      tokenHash,
      targetEmail: opts?.emailHint?.trim().toLowerCase() ?? "",
      targetName: "",
      role: "ADMIN",
      allCompanies: true,
      expiresAt,
    })
    .returning({ id: bootstrapInvitations.id });

  return { invitationId: inv.id, rawToken, expiresAt };
}

/**
 * Cria a primeira conta administradora e o primeiro escritório operacional do proprietário
 * através de token de utilização única (via BD ou `OWNER_BOOTSTRAP_TOKEN`), exigindo palavra-passe forte
 * e sem carregar empresas fictícias.
 */
export async function bootstrapOwnerAccount(
  db: AppDb,
  input: {
    bootstrapToken: string;
    workspaceName: string;
    adminName: string;
    email: string;
    password: string;
  },
  opts?: { env?: EnvLike }
) {
  strongPasswordSchema.parse(input.password);
  const env = opts?.env ?? process.env;
  const rawToken = input.bootstrapToken.trim();
  const tokenHash = hashInviteToken(rawToken);
  const emailNormalized = input.email.trim().toLowerCase();
  const now = new Date();

  return db.transaction(async (tx) => {
    const txDb = tx as unknown as AppDb;

    // 1. Impedir reutilização depois de existir um escritório operacional
    const existingOperational = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.isDemo, false))
      .limit(1);

    if (existingOperational.length > 0) {
      throw new ConflictError(
        "A conta do proprietário já foi inicializada nesta instância. Utilize o ecrã de início de sessão."
      );
    }

    // 2. Validar token de utilização única (BD primeiro, depois OWNER_BOOTSTRAP_TOKEN)
    const [dbInvite] = await tx
      .select()
      .from(bootstrapInvitations)
      .where(
        and(
          eq(bootstrapInvitations.kind, "OWNER_BOOTSTRAP"),
          eq(bootstrapInvitations.tokenHash, tokenHash)
        )
      )
      .limit(1);

    let matchedDbInviteId: string | null = null;
    if (dbInvite) {
      if (dbInvite.usedAt) {
        throw new UnauthorizedError("Este token de inicialização já foi utilizado.");
      }
      if (dbInvite.expiresAt.getTime() <= now.getTime()) {
        throw new UnauthorizedError("Este token de inicialização expirou. Gere um novo convite.");
      }
      if (dbInvite.targetEmail && dbInvite.targetEmail.toLowerCase() !== emailNormalized) {
        throw new UnauthorizedError(
          "Este token de inicialização foi emitido para outro endereço de e-mail."
        );
      }
      matchedDbInviteId = dbInvite.id;
    } else {
      const envToken = getOwnerBootstrapToken(env);
      if (!envToken || !safeEqualStrings(rawToken, envToken)) {
        throw new UnauthorizedError("Token de inicialização inválido ou expirado.");
      }
      // Garantir que mesmo o env token não foi consumido antes
      const [alreadyConsumedEnv] = await tx
        .select({ id: bootstrapInvitations.id })
        .from(bootstrapInvitations)
        .where(
          and(
            eq(bootstrapInvitations.kind, "OWNER_BOOTSTRAP"),
            eq(bootstrapInvitations.tokenHash, tokenHash)
          )
        )
        .limit(1);
      if (alreadyConsumedEnv) {
        throw new UnauthorizedError("Este token de inicialização já foi utilizado.");
      }
    }

    const existingUser = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);
    if (existingUser.length > 0) {
      throw new ConflictError("Já existe uma conta registada com este e-mail.");
    }

    const baseSlug = slugify(input.workspaceName);
    const slug = `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`;

    const [ws] = await tx
      .insert(workspaces)
      .values({
        name: input.workspaceName.trim(),
        slug,
        countryCode: "AO",
        defaultCurrency: "AOA",
        isDemo: false,
      })
      .returning();

    const [user] = await tx
      .insert(users)
      .values({
        email: emailNormalized,
        name: input.adminName.trim(),
        passwordHash: hashPassword(input.password),
        isActive: true,
        isPlatformAdmin: true,
        mustChangePassword: false,
        passwordUpdatedAt: now,
      })
      .returning({ id: users.id, email: users.email, name: users.name });

    await tx.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: user.id,
      role: "ADMIN",
      allCompanies: true,
    });

    // Emitir licença anual de proprietário da plataforma automaticamente
    const ownerLicExpires = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    const ownerLicKey = `SMQ-OWNER-${now.getFullYear()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const [ownerLic] = await tx
      .insert(workspaceLicenses)
      .values({
        workspaceId: ws.id,
        licenseKey: ownerLicKey,
        planType: "ANNUAL",
        status: "ACTIVE",
        startsAt: now,
        expiresAt: ownerLicExpires,
        maxCompanies: 500,
        maxUsers: 100,
        priceMinor: 0,
        currency: "AOA",
        ownerEmail: emailNormalized,
        notes: "Licença administrativa do proprietário da plataforma Somaqui.",
        createdBy: user.id,
      })
      .returning();

    await tx.insert(licenseEvents).values({
      licenseId: ownerLic.id,
      workspaceId: ws.id,
      actorUserId: user.id,
      action: "CREATED",
      newPlan: "ANNUAL",
      newExpiresAt: ownerLicExpires,
      summary: "Licença inicial do proprietário activada via bootstrap único.",
    });

    if (matchedDbInviteId) {
      await tx
        .update(bootstrapInvitations)
        .set({ usedAt: now, usedBy: user.id, workspaceId: ws.id })
        .where(eq(bootstrapInvitations.id, matchedDbInviteId));
    } else {
      await tx.insert(bootstrapInvitations).values({
        kind: "OWNER_BOOTSTRAP",
        tokenHash,
        targetEmail: emailNormalized,
        targetName: user.name,
        workspaceId: ws.id,
        role: "ADMIN",
        allCompanies: true,
        expiresAt: now,
        usedAt: now,
        usedBy: user.id,
      });
    }

    await recordAudit(txDb, {
      workspaceId: ws.id,
      actorUserId: user.id,
      actorName: user.name,
      action: "OWNER_BOOTSTRAP_COMPLETED",
      entityType: "workspace",
      entityId: ws.id,
      summary: `Escritório operacional "${ws.name}" inicializado pelo proprietário ${user.name} (sem empresas fictícias).`,
      after: { workspaceName: ws.name, slug: ws.slug, isDemo: false },
    });

    const session = await createSessionRecord(txDb, user.id, ws.id, {
      email: user.email,
      isDemoWorkspace: false,
    });

    return { workspace: ws, user, session };
  });
}

/**
 * Permite ao Administrador criar convites de utilização única para membros autorizados do escritório
 * sem partilhar palavras-passe em texto simples.
 */
export async function createWorkspaceInvitation(
  db: AppDb,
  ctx: AuthContext,
  input: {
    email: string;
    name: string;
    role: Role;
    allCompanies: boolean;
    companyIds?: string[];
    expiresInHours?: number;
  }
) {
  assertRole(ctx, ["ADMIN"], "convidar utilizadores para o escritório");
  const emailNormalized = input.email.trim().toLowerCase();
  const allCompanies = input.role === "ADMIN" ? true : input.allCompanies;

  if (!allCompanies && input.companyIds && input.companyIds.length > 0) {
    const wsCompanies = await db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.workspaceId, ctx.workspace.id));
    const validIds = new Set(wsCompanies.map((c) => c.id));
    for (const cid of input.companyIds) {
      if (!validIds.has(cid)) {
        throw new ValidationError("Uma das empresas seleccionadas não pertence a este escritório.");
      }
    }
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashInviteToken(rawToken);
  const hours = input.expiresInHours ?? 72;
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);

  const [inv] = await db
    .insert(bootstrapInvitations)
    .values({
      kind: "WORKSPACE_INVITE",
      tokenHash,
      targetEmail: emailNormalized,
      targetName: input.name.trim(),
      workspaceId: ctx.workspace.id,
      role: input.role,
      allCompanies,
      companyIdsJson: allCompanies ? null : (input.companyIds ?? []),
      createdBy: ctx.user.id,
      expiresAt,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "WORKSPACE_INVITE_CREATED",
    entityType: "bootstrap_invitation",
    entityId: inv.id,
    summary: `Convite único emitido para ${input.name.trim()} (${emailNormalized}) com perfil ${input.role}.`,
    after: { email: emailNormalized, role: input.role, allCompanies, expiresAt },
  });

  return {
    id: inv.id,
    email: emailNormalized,
    name: input.name.trim(),
    role: input.role,
    allCompanies,
    expiresAt,
    rawToken,
  };
}

export async function listWorkspaceInvitations(db: AppDb, ctx: AuthContext) {
  assertRole(ctx, ["ADMIN"], "consultar convites do escritório");
  return db
    .select({
      id: bootstrapInvitations.id,
      email: bootstrapInvitations.targetEmail,
      name: bootstrapInvitations.targetName,
      role: bootstrapInvitations.role,
      allCompanies: bootstrapInvitations.allCompanies,
      expiresAt: bootstrapInvitations.expiresAt,
      usedAt: bootstrapInvitations.usedAt,
      createdAt: bootstrapInvitations.createdAt,
    })
    .from(bootstrapInvitations)
    .where(
      and(
        eq(bootstrapInvitations.kind, "WORKSPACE_INVITE"),
        eq(bootstrapInvitations.workspaceId, ctx.workspace.id)
      )
    )
    .orderBy(desc(bootstrapInvitations.createdAt))
    .limit(50);
}

export async function acceptWorkspaceInvitation(
  db: AppDb,
  input: { token: string; name?: string; password: string }
) {
  userPasswordSchema.parse(input.password);
  const tokenHash = hashInviteToken(input.token);
  const now = new Date();

  return db.transaction(async (tx) => {
    const txDb = tx as unknown as AppDb;

    const [inv] = await tx
      .select()
      .from(bootstrapInvitations)
      .where(
        and(
          eq(bootstrapInvitations.kind, "WORKSPACE_INVITE"),
          eq(bootstrapInvitations.tokenHash, tokenHash)
        )
      )
      .limit(1);

    if (!inv || !inv.workspaceId || !inv.targetEmail) {
      throw new NotFoundError("Convite inválido ou não encontrado.");
    }
    if (inv.usedAt) {
      throw new ConflictError("Este convite já foi utilizado.");
    }
    if (inv.expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedError("Este convite expirou. Peça um novo convite ao administrador.");
    }

    const emailNormalized = inv.targetEmail.trim().toLowerCase();
    const resolvedName = input.name?.trim() || inv.targetName || emailNormalized.split("@")[0];
    const resolvedRole = (inv.role ?? "TECHNICIAN") as Role;

    let [user] = await tx
      .select()
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    if (!user) {
      [user] = await tx
        .insert(users)
        .values({
          email: emailNormalized,
          name: resolvedName,
          passwordHash: hashPassword(input.password),
          isActive: true,
          mustChangePassword: false,
          passwordUpdatedAt: now,
        })
        .returning();
    } else {
      [user] = await tx
        .update(users)
        .set({
          name: resolvedName,
          passwordHash: hashPassword(input.password),
          isActive: true,
          mustChangePassword: false,
          passwordUpdatedAt: now,
        })
        .where(eq(users.id, user.id))
        .returning();
    }

    const [existingMember] = await tx
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, inv.workspaceId),
          eq(workspaceMembers.userId, user.id)
        )
      )
      .limit(1);

    if (!existingMember) {
      await tx.insert(workspaceMembers).values({
        workspaceId: inv.workspaceId,
        userId: user.id,
        role: resolvedRole,
        allCompanies: inv.allCompanies,
      });
    }

    const companyIds = Array.isArray(inv.companyIdsJson) ? (inv.companyIdsJson as string[]) : [];
    if (!inv.allCompanies && companyIds.length > 0) {
      for (const cid of companyIds) {
        await tx
          .insert(companyAccess)
          .values({
            workspaceId: inv.workspaceId,
            userId: user.id,
            companyId: cid,
          })
          .onConflictDoNothing();
      }
    }

    await tx
      .update(bootstrapInvitations)
      .set({ usedAt: now, usedBy: user.id })
      .where(eq(bootstrapInvitations.id, inv.id));

    await recordAudit(txDb, {
      workspaceId: inv.workspaceId,
      actorUserId: user.id,
      actorName: user.name,
      action: "WORKSPACE_INVITE_ACCEPTED",
      entityType: "bootstrap_invitation",
      entityId: inv.id,
      summary: `Convite aceite por ${user.name} (${user.email}) com perfil ${resolvedRole}.`,
    });

    const [ws] = await tx
      .select({ isDemo: workspaces.isDemo })
      .from(workspaces)
      .where(eq(workspaces.id, inv.workspaceId))
      .limit(1);

    const session = await createSessionRecord(txDb, user.id, inv.workspaceId, {
      email: user.email,
      isDemoWorkspace: Boolean(ws?.isDemo),
    });

    return {
      user: { id: user.id, email: user.email, name: user.name },
      workspaceId: inv.workspaceId,
      session,
    };
  });
}

export async function changeUserPassword(
  db: AppDb,
  ctx: AuthContext,
  input: { currentPassword: string; newPassword: string }
) {
  userPasswordSchema.parse(input.newPassword);
  if (input.currentPassword === input.newPassword) {
    throw new ValidationError("A nova palavra-passe deve ser diferente da actual.");
  }

  const [user] = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
  if (!user || !verifyPassword(input.currentPassword, user.passwordHash)) {
    throw new UnauthorizedError("A palavra-passe actual está incorrecta.");
  }

  const now = new Date();
  await db
    .update(users)
    .set({
      passwordHash: hashPassword(input.newPassword),
      mustChangePassword: false,
      passwordUpdatedAt: now,
    })
    .where(eq(users.id, user.id));

  // Revogar todas as restantes sessões activas deste utilizador
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, user.id), ne(sessions.id, ctx.sessionId)));

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "PASSWORD_CHANGED",
    entityType: "user",
    entityId: user.id,
    summary: `Palavra-passe actualizada por ${ctx.user.name} (outras sessões revogadas).`,
  });

  return { ok: true };
}

/**
 * Repõe de forma segura o e-mail e a palavra-passe do Administrador Geral da Plataforma
 * usando a chave secreta configurada no servidor (`SOMAQUI_ADMIN_RESET_TOKEN` ou `OWNER_BOOTSTRAP_TOKEN`).
 * Revoga todas as sessões anteriores do administrador e regista auditoria imutável.
 */
export async function resetPlatformAdminCredentials(
  db: AppDb,
  input: {
    resetToken: string;
    newEmail: string;
    newPassword: string;
    newName?: string;
  },
  opts?: { env?: EnvLike }
) {
  strongPasswordSchema.parse(input.newPassword);
  const emailNormalized = input.newEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalized)) {
    throw new ValidationError("Indique um endereço de e-mail válido.");
  }

  const env = opts?.env ?? process.env;
  const rawToken = input.resetToken.trim();
  const validTokens = getAdminResetTokens(env);
  if (validTokens.length === 0) {
    throw new UnauthorizedError(
      "A reposição de administrador não está activada neste servidor (configure OWNER_BOOTSTRAP_TOKEN ou SOMAQUI_ADMIN_RESET_TOKEN na Vercel)."
    );
  }
  const tokenMatched = validTokens.some((t) => safeEqualStrings(rawToken, t));
  if (!tokenMatched) {
    throw new UnauthorizedError("Chave de recuperação de administrador inválida.");
  }

  const now = new Date();

  return db.transaction(async (tx) => {
    const txDb = tx as unknown as AppDb;

    // 1. Localizar o Administrador Geral actual (não-demo)
    const platformAdmins = await tx
      .select({
        userId: users.id,
        email: users.email,
        name: users.name,
        workspaceId: workspaceMembers.workspaceId,
      })
      .from(users)
      .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(and(eq(users.isPlatformAdmin, true), eq(workspaces.isDemo, false)))
      .orderBy(asc(users.createdAt))
      .limit(1);

    let target = platformAdmins[0];

    // Se ainda não houver isPlatformAdmin marcado, promover o primeiro ADMIN operacional
    if (!target) {
      const fallbackAdmins = await tx
        .select({
          userId: users.id,
          email: users.email,
          name: users.name,
          workspaceId: workspaceMembers.workspaceId,
        })
        .from(users)
        .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
        .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
        .where(and(eq(workspaceMembers.role, "ADMIN"), eq(workspaces.isDemo, false)))
        .orderBy(asc(users.createdAt))
        .limit(1);
      target = fallbackAdmins[0];
    }

    if (!target) {
      throw new NotFoundError(
        "Não existe ainda nenhuma conta administradora criada nesta instância. Utilize a activação inicial."
      );
    }

    // 2. Garantir que o novo e-mail não pertence a outro utilizador diferente
    const [emailOwner] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    if (emailOwner && emailOwner.id !== target.userId) {
      throw new ConflictError("Este endereço de e-mail já está associado a outra conta.");
    }

    const updatedName = input.newName?.trim() || target.name;
    const oldEmail = target.email;

    const [updatedUser] = await tx
      .update(users)
      .set({
        email: emailNormalized,
        name: updatedName,
        passwordHash: hashPassword(input.newPassword),
        isActive: true,
        isPlatformAdmin: true,
        mustChangePassword: false,
        passwordUpdatedAt: now,
      })
      .where(eq(users.id, target.userId))
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        isPlatformAdmin: users.isPlatformAdmin,
      });

    // Sincronizar ownerEmail na licença do proprietário caso correspondesse ao e-mail antigo
    if (oldEmail.toLowerCase() !== emailNormalized) {
      await tx
        .update(workspaceLicenses)
        .set({ ownerEmail: emailNormalized, updatedAt: now })
        .where(
          and(
            eq(workspaceLicenses.workspaceId, target.workspaceId),
            eq(workspaceLicenses.ownerEmail, oldEmail)
          )
        );
    }

    // Revogar todas as sessões anteriores deste administrador
    await tx.delete(sessions).where(eq(sessions.userId, target.userId));

    await recordAudit(txDb, {
      workspaceId: target.workspaceId,
      actorUserId: updatedUser.id,
      actorName: updatedUser.name,
      action: "PLATFORM_ADMIN_CREDENTIALS_RESET",
      entityType: "user",
      entityId: updatedUser.id,
      summary: `Credenciais do Administrador Geral repostas com segurança (${oldEmail} → ${emailNormalized}). Todas as sessões anteriores foram revogadas.`,
      after: { email: emailNormalized, name: updatedUser.name },
    });

    const session = await createSessionRecord(txDb, updatedUser.id, target.workspaceId, {
      email: updatedUser.email,
      isDemoWorkspace: false,
    });

    return {
      user: updatedUser,
      workspaceId: target.workspaceId,
      session,
    };
  });
}

/**
 * Permite ao Administrador Geral autenticado actualizar o seu próprio nome, e-mail e/ou palavra-passe
 * directamente no Portal Admin, mediante confirmação da palavra-passe actual.
 */
export async function updateOwnPlatformAdminAccount(
  db: AppDb,
  ctx: AuthContext,
  input: {
    currentPassword: string;
    newEmail?: string;
    newName?: string;
    newPassword?: string;
  }
) {
  if (!ctx.user.isPlatformAdmin) {
    throw new UnauthorizedError("Acesso reservado ao Administrador Geral.");
  }

  const [user] = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
  if (!user || !verifyPassword(input.currentPassword, user.passwordHash)) {
    throw new UnauthorizedError("A palavra-passe actual está incorrecta.");
  }

  const nextEmail = input.newEmail?.trim().toLowerCase() || user.email;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    throw new ValidationError("Indique um endereço de e-mail válido.");
  }
  const nextName = input.newName?.trim() || user.name;

  if (input.newPassword && input.newPassword.length > 0) {
    strongPasswordSchema.parse(input.newPassword);
  }

  if (nextEmail !== user.email) {
    const [dup] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, nextEmail), ne(users.id, user.id)))
      .limit(1);
    if (dup) {
      throw new ConflictError("Este endereço de e-mail já está a ser utilizado por outra conta.");
    }
  }

  const now = new Date();
  const updateData: Record<string, unknown> = {
    email: nextEmail,
    name: nextName,
  };
  if (input.newPassword && input.newPassword.length > 0) {
    updateData.passwordHash = hashPassword(input.newPassword);
    updateData.mustChangePassword = false;
    updateData.passwordUpdatedAt = now;
  }

  const [updated] = await db
    .update(users)
    .set(updateData)
    .where(eq(users.id, user.id))
    .returning({
      id: users.id,
      email: users.email,
      name: users.name,
      isPlatformAdmin: users.isPlatformAdmin,
    });

  if (nextEmail !== user.email) {
    await db
      .update(workspaceLicenses)
      .set({ ownerEmail: nextEmail, updatedAt: now })
      .where(
        and(
          eq(workspaceLicenses.workspaceId, ctx.workspace.id),
          eq(workspaceLicenses.ownerEmail, user.email)
        )
      );
  }

  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, user.id), ne(sessions.id, ctx.sessionId)));

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    actorUserId: user.id,
    actorName: updated.name,
    action: "PLATFORM_ADMIN_ACCOUNT_UPDATED",
    entityType: "user",
    entityId: user.id,
    summary: `Conta do Administrador Geral actualizada (${user.email} → ${updated.email}).`,
    after: { email: updated.email, name: updated.name, passwordChanged: Boolean(input.newPassword) },
  });

  return { user: updated };
}
