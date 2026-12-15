import crypto from "crypto";
import { desc, eq, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  bootstrapInvitations,
  companies,
  licenseEvents,
  users,
  workspaceLicenses,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { assertPlatformAdmin, hashPassword, type AuthContext } from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { slugify } from "@/lib/format";
import {
  strongPasswordSchema,
  type LicensePlan,
  type LicenseStatus,
  type Role,
  type SectorRegime,
} from "@/lib/validation";
import { recordAudit } from "./audit";
import { hashInviteToken } from "./bootstrap-service";
import { createCompany } from "./company-service";

export const LICENSE_PLAN_META: Record<
  LicensePlan,
  { label: string; days: number; prefix: string; defaultStatus: "TRIAL" | "ACTIVE" }
> = {
  TRIAL_7D: {
    label: "Teste 7 dias",
    days: 7,
    prefix: "7D",
    defaultStatus: "TRIAL",
  },
  MONTHLY: {
    label: "Mensal (30 dias)",
    days: 30,
    prefix: "MES",
    defaultStatus: "ACTIVE",
  },
  ANNUAL: {
    label: "Anual (365 dias)",
    days: 365,
    prefix: "ANO",
    defaultStatus: "ACTIVE",
  },
};

export function generateLicenseKey(planType: LicensePlan): string {
  const year = new Date().getFullYear();
  const seg1 = crypto.randomBytes(2).toString("hex").toUpperCase();
  const seg2 = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `SMQ-${LICENSE_PLAN_META[planType].prefix}-${year}-${seg1}-${seg2}`;
}

export function computeLicenseSnapshot(
  lic: typeof workspaceLicenses.$inferSelect,
  nowMs = Date.now()
) {
  const expMs = lic.expiresAt.getTime();
  const daysRemaining = Math.max(0, Math.ceil((expMs - nowMs) / (24 * 60 * 60 * 1000)));
  const effectiveStatus: LicenseStatus =
    lic.status === "SUSPENDED"
      ? "SUSPENDED"
      : lic.status === "EXPIRED" || expMs <= nowMs
      ? "EXPIRED"
      : (lic.status as LicenseStatus);

  return {
    ...lic,
    effectiveStatus,
    daysRemaining,
    isBlocked: effectiveStatus === "EXPIRED" || effectiveStatus === "SUSPENDED",
    planLabel: LICENSE_PLAN_META[lic.planType as LicensePlan]?.label ?? lic.planType,
  };
}

export async function listAdminPortalOverview(db: AppDb, ctx: AuthContext) {
  assertPlatformAdmin(ctx);

  const [allWorkspaces, allLicenses, allCompanies, allMembers, allUsers, recentEvents] =
    await Promise.all([
      db.select().from(workspaces).orderBy(desc(workspaces.createdAt)),
      db.select().from(workspaceLicenses),
      db.select().from(companies).orderBy(desc(companies.createdAt)),
      db.select().from(workspaceMembers),
      db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          isActive: users.isActive,
          isPlatformAdmin: users.isPlatformAdmin,
          createdAt: users.createdAt,
        })
        .from(users),
      db.select().from(licenseEvents).orderBy(desc(licenseEvents.createdAt)).limit(40),
    ]);

  const userById = new Map(allUsers.map((u) => [u.id, u]));
  const licByWs = new Map(allLicenses.map((l) => [l.workspaceId, computeLicenseSnapshot(l)]));

  const clients = allWorkspaces.map((ws) => {
    const wsCompanies = allCompanies.filter((c) => c.workspaceId === ws.id);
    const wsMembers = allMembers
      .filter((m) => m.workspaceId === ws.id)
      .map((m) => {
        const u = userById.get(m.userId);
        return {
          memberId: m.id,
          userId: m.userId,
          name: u?.name ?? "",
          email: u?.email ?? "",
          role: m.role,
          isActive: u?.isActive ?? true,
        };
      });
    const license = licByWs.get(ws.id) ?? null;

    return {
      workspace: ws,
      license,
      companies: wsCompanies,
      users: wsMembers,
      companyCount: wsCompanies.length,
      userCount: wsMembers.length,
    };
  });

  const kpis = {
    totalWorkspaces: clients.length,
    trial7dCount: clients.filter(
      (c) => c.license?.planType === "TRIAL_7D" && !c.license.isBlocked
    ).length,
    monthlyCount: clients.filter(
      (c) => c.license?.planType === "MONTHLY" && !c.license.isBlocked
    ).length,
    annualCount: clients.filter(
      (c) => c.license?.planType === "ANNUAL" && !c.license.isBlocked
    ).length,
    expiredOrSuspendedCount: clients.filter((c) => c.license?.isBlocked).length,
    totalCompanies: allCompanies.length,
    totalUsers: allUsers.length,
  };

  return { kpis, clients, recentEvents };
}

/**
 * Provisiona um novo escritório/cliente com licença (7 dias, Mensal ou Anual),
 * utilizador administrador criado por e-mail (com link de activação único ou palavra-passe inicial),
 * e opcionalmente já cria a empresa inicial com todos os dados e PGC Angolano.
 */
export async function adminProvisionClientWorkspace(
  db: AppDb,
  ctx: AuthContext,
  input: {
    workspaceName: string;
    commercialName?: string;
    nif?: string;
    address?: string;
    city?: string;
    province?: string;
    phone?: string;
    contactEmail?: string;
    workspaceNotes?: string;
    ownerName: string;
    ownerEmail: string;
    initialPassword?: string;
    planType: LicensePlan;
    maxCompanies?: number;
    maxUsers?: number;
    priceMinor?: number;
    licenseNotes?: string;
    createInitialCompany?: boolean;
    companySectorRegime?: SectorRegime;
  }
) {
  assertPlatformAdmin(ctx);

  const emailNormalized = input.ownerEmail.trim().toLowerCase();
  if (input.initialPassword && input.initialPassword.trim().length > 0) {
    strongPasswordSchema.parse(input.initialPassword);
  }

  const now = new Date();
  const meta = LICENSE_PLAN_META[input.planType];
  const expiresAt = new Date(now.getTime() + meta.days * 24 * 60 * 60 * 1000);
  const licenseKey = generateLicenseKey(input.planType);
  const slug = `${slugify(input.workspaceName)}-${crypto.randomBytes(2).toString("hex")}`;

  const rawActivationToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashInviteToken(rawActivationToken);
  const inviteExpiresAt = new Date(now.getTime() + 72 * 60 * 60 * 1000);

  const provisioned = await db.transaction(async (tx) => {
    const txDb = tx as unknown as AppDb;

    const [ws] = await tx
      .insert(workspaces)
      .values({
        name: input.workspaceName.trim(),
        slug,
        countryCode: "AO",
        defaultCurrency: "AOA",
        nif: input.nif?.trim() ?? "",
        commercialName: input.commercialName?.trim() ?? "",
        address: input.address?.trim() ?? "",
        city: input.city?.trim() || "Luanda",
        province: input.province?.trim() || "Luanda",
        phone: input.phone?.trim() ?? "",
        contactEmail: input.contactEmail?.trim() || emailNormalized,
        notes: input.workspaceNotes?.trim() ?? "",
        isDemo: false,
      })
      .returning();

    let [ownerUser] = await tx
      .select()
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    const hasInitialPassword = Boolean(input.initialPassword?.trim());
    if (!ownerUser) {
      const secretForHash = hasInitialPassword
        ? input.initialPassword!.trim()
        : crypto.randomBytes(32).toString("hex");
      [ownerUser] = await tx
        .insert(users)
        .values({
          email: emailNormalized,
          name: input.ownerName.trim(),
          passwordHash: hashPassword(secretForHash),
          isActive: true,
          isPlatformAdmin: false,
          mustChangePassword: true,
          passwordUpdatedAt: hasInitialPassword ? now : null,
        })
        .returning();
    }

    await tx.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: ownerUser.id,
      role: "ADMIN",
      allCompanies: true,
    });

    const [lic] = await tx
      .insert(workspaceLicenses)
      .values({
        workspaceId: ws.id,
        licenseKey,
        planType: input.planType,
        status: meta.defaultStatus,
        startsAt: now,
        expiresAt,
        maxCompanies: input.maxCompanies ?? 25,
        maxUsers: input.maxUsers ?? 10,
        priceMinor: input.priceMinor ?? 0,
        currency: "AOA",
        ownerEmail: emailNormalized,
        notes: input.licenseNotes?.trim() ?? "",
        createdBy: ctx.user.id,
      })
      .returning();

    await tx.insert(licenseEvents).values({
      licenseId: lic.id,
      workspaceId: ws.id,
      actorUserId: ctx.user.id,
      action: "CREATED",
      newPlan: input.planType,
      newExpiresAt: expiresAt,
      summary: `Licença ${meta.label} (${licenseKey}) emitida para "${ws.name}" (${emailNormalized}).`,
    });

    // Emitir convite único de activação por e-mail para o utilizador definir a sua palavra-passe forte
    await tx.insert(bootstrapInvitations).values({
      kind: "WORKSPACE_INVITE",
      tokenHash,
      workspaceId: ws.id,
      targetEmail: emailNormalized,
      targetName: input.ownerName.trim(),
      role: "ADMIN",
      allCompanies: true,
      createdBy: ctx.user.id,
      expiresAt: inviteExpiresAt,
    });

    await recordAudit(txDb, {
      workspaceId: ws.id,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "ADMIN_CLIENT_PROVISIONED",
      entityType: "workspace",
      entityId: ws.id,
      summary: `Cliente "${ws.name}" criado no Portal Admin com licença ${meta.label} (${licenseKey}) para ${emailNormalized}.`,
      after: {
        workspaceId: ws.id,
        licenseKey,
        planType: input.planType,
        expiresAt: expiresAt.toISOString(),
        ownerEmail: emailNormalized,
      },
    });

    return { ws, lic, ownerUser };
  });

  // Se pedido, criar logo a primeira empresa com os dados completos e PGC oficial
  let initialCompany = null;
  if (input.createInitialCompany !== false && (input.nif?.trim().length ?? 0) >= 5) {
    const clientCtx: AuthContext = {
      ...ctx,
      workspace: {
        id: provisioned.ws.id,
        name: provisioned.ws.name,
        slug: provisioned.ws.slug,
        defaultCurrency: provisioned.ws.defaultCurrency,
        isDemo: false,
      },
      role: "ADMIN",
      allCompanies: true,
      allowedCompanyIds: null,
    };
    initialCompany = await createCompany(db, clientCtx, {
      name: input.workspaceName.trim(),
      commercialName: input.commercialName?.trim() ?? "",
      nif: input.nif!.trim(),
      address: input.address?.trim() ?? "",
      city: input.city?.trim() || "Luanda",
      province: input.province?.trim() || "Luanda",
      phone: input.phone?.trim() ?? "",
      contactEmail: input.contactEmail?.trim() || emailNormalized,
      sectorRegime: input.companySectorRegime ?? "COMMERCIAL_PGC",
      seedStarterChart: (input.companySectorRegime ?? "COMMERCIAL_PGC") === "COMMERCIAL_PGC",
      notes: input.workspaceNotes?.trim() ?? "",
    });
  }

  return {
    workspace: provisioned.ws,
    license: computeLicenseSnapshot(provisioned.lic),
    user: {
      id: provisioned.ownerUser.id,
      email: provisioned.ownerUser.email,
      name: provisioned.ownerUser.name,
    },
    initialCompany,
    activationToken: rawActivationToken,
    activationExpiresAt: inviteExpiresAt,
  };
}

export async function adminUpdateClientLicense(
  db: AppDb,
  ctx: AuthContext,
  workspaceId: string,
  input: {
    planType?: LicensePlan;
    status?: LicenseStatus;
    extendDays?: number;
    maxCompanies?: number;
    maxUsers?: number;
    priceMinor?: number;
    notes?: string;
    workspaceInfo?: {
      name?: string;
      commercialName?: string;
      nif?: string;
      address?: string;
      city?: string;
      province?: string;
      phone?: string;
      contactEmail?: string;
      notes?: string;
    };
  }
) {
  assertPlatformAdmin(ctx);

  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!ws) throw new NotFoundError("Escritório cliente não encontrado.");

  const now = new Date();

  if (input.workspaceInfo) {
    await db
      .update(workspaces)
      .set({
        ...(input.workspaceInfo.name !== undefined
          ? { name: input.workspaceInfo.name.trim() }
          : {}),
        ...(input.workspaceInfo.commercialName !== undefined
          ? { commercialName: input.workspaceInfo.commercialName.trim() }
          : {}),
        ...(input.workspaceInfo.nif !== undefined ? { nif: input.workspaceInfo.nif.trim() } : {}),
        ...(input.workspaceInfo.address !== undefined
          ? { address: input.workspaceInfo.address.trim() }
          : {}),
        ...(input.workspaceInfo.city !== undefined
          ? { city: input.workspaceInfo.city.trim() }
          : {}),
        ...(input.workspaceInfo.province !== undefined
          ? { province: input.workspaceInfo.province.trim() }
          : {}),
        ...(input.workspaceInfo.phone !== undefined
          ? { phone: input.workspaceInfo.phone.trim() }
          : {}),
        ...(input.workspaceInfo.contactEmail !== undefined
          ? { contactEmail: input.workspaceInfo.contactEmail.trim() }
          : {}),
        ...(input.workspaceInfo.notes !== undefined
          ? { notes: input.workspaceInfo.notes.trim() }
          : {}),
      })
      .where(eq(workspaces.id, workspaceId));
  }

  let [lic] = await db
    .select()
    .from(workspaceLicenses)
    .where(eq(workspaceLicenses.workspaceId, workspaceId))
    .limit(1);

  if (!lic) {
    const planType = input.planType ?? "TRIAL_7D";
    const meta = LICENSE_PLAN_META[planType];
    const expiresAt = new Date(now.getTime() + meta.days * 24 * 60 * 60 * 1000);
    [lic] = await db
      .insert(workspaceLicenses)
      .values({
        workspaceId,
        licenseKey: generateLicenseKey(planType),
        planType,
        status: meta.defaultStatus,
        startsAt: now,
        expiresAt,
        maxCompanies: input.maxCompanies ?? 25,
        maxUsers: input.maxUsers ?? 10,
        priceMinor: input.priceMinor ?? 0,
        ownerEmail: ws.contactEmail,
        notes: input.notes ?? "",
        createdBy: ctx.user.id,
      })
      .returning();
  }

  const prevPlan = lic.planType as LicensePlan;
  const prevExpires = lic.expiresAt;
  const nextPlan = input.planType ?? prevPlan;
  const meta = LICENSE_PLAN_META[nextPlan];

  let nextExpires = lic.expiresAt;
  let nextStatus = (input.status ?? lic.status) as LicenseStatus;
  let action = "LIMITS_UPDATED";

  if (input.planType && input.planType !== prevPlan) {
    // Mudança de plano: renova a partir de agora pelo prazo do novo plano (7d / 30d / 365d)
    const baseMs = Math.max(now.getTime(), lic.expiresAt.getTime());
    nextExpires =
      input.planType === "TRIAL_7D"
        ? new Date(now.getTime() + meta.days * 24 * 60 * 60 * 1000)
        : new Date(baseMs + meta.days * 24 * 60 * 60 * 1000);
    if (!input.status) nextStatus = meta.defaultStatus;
    action = "PLAN_CHANGED";
  }

  if (input.extendDays && input.extendDays > 0) {
    const baseMs = Math.max(now.getTime(), nextExpires.getTime());
    nextExpires = new Date(baseMs + input.extendDays * 24 * 60 * 60 * 1000);
    if (nextStatus === "EXPIRED") {
      nextStatus = nextPlan === "TRIAL_7D" ? "TRIAL" : "ACTIVE";
    }
    action = "RENEWED";
  }

  if (input.status === "SUSPENDED") action = "SUSPENDED";
  else if (input.status === "ACTIVE" && lic.status === "SUSPENDED") action = "REACTIVATED";

  const [updatedLic] = await db
    .update(workspaceLicenses)
    .set({
      planType: nextPlan,
      status: nextStatus,
      expiresAt: nextExpires,
      maxCompanies: input.maxCompanies ?? lic.maxCompanies,
      maxUsers: input.maxUsers ?? lic.maxUsers,
      priceMinor: input.priceMinor ?? lic.priceMinor,
      notes: input.notes !== undefined ? input.notes : lic.notes,
      updatedAt: now,
    })
    .where(eq(workspaceLicenses.id, lic.id))
    .returning();

  const summary = `Licença ${updatedLic.licenseKey} (${ws.name}): acção ${action} · plano ${LICENSE_PLAN_META[nextPlan].label} · estado ${nextStatus} · validade até ${nextExpires.toISOString().slice(0, 10)}.`;

  await db.insert(licenseEvents).values({
    licenseId: updatedLic.id,
    workspaceId,
    actorUserId: ctx.user.id,
    action,
    previousPlan: prevPlan,
    newPlan: nextPlan,
    previousExpiresAt: prevExpires,
    newExpiresAt: nextExpires,
    summary,
  });

  await recordAudit(db, {
    workspaceId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: `LICENSE_${action}`,
    entityType: "workspace_license",
    entityId: updatedLic.id,
    summary,
    before: { planType: prevPlan, status: lic.status, expiresAt: prevExpires },
    after: { planType: nextPlan, status: nextStatus, expiresAt: nextExpires },
  });

  return computeLicenseSnapshot(updatedLic);
}

/**
 * Permite ao Super-Admin criar uma empresa-cliente directamente dentro de qualquer escritório
 * gerido no Portal Admin, com dados completos e PGC Angolano.
 */
export async function adminAddCompanyToClient(
  db: AppDb,
  ctx: AuthContext,
  workspaceId: string,
  input: Parameters<typeof createCompany>[2]
) {
  assertPlatformAdmin(ctx);
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!ws) throw new NotFoundError("Escritório cliente não encontrado.");

  const targetCtx: AuthContext = {
    ...ctx,
    workspace: {
      id: ws.id,
      name: ws.name,
      slug: ws.slug,
      defaultCurrency: ws.defaultCurrency,
      isDemo: ws.isDemo,
    },
    role: "ADMIN",
    allCompanies: true,
    allowedCompanyIds: null,
  };
  return createCompany(db, targetCtx, input);
}

/**
 * Permite ao Super-Admin criar/convidar um utilizador por e-mail dentro de qualquer escritório,
 * devolvendo o link único de activação para o cliente definir a palavra-passe.
 */
export async function adminInviteUserByEmail(
  db: AppDb,
  ctx: AuthContext,
  workspaceId: string,
  input: {
    name: string;
    email: string;
    role: Role;
  }
) {
  assertPlatformAdmin(ctx);
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!ws) throw new NotFoundError("Escritório cliente não encontrado.");

  const [lic] = await db
    .select()
    .from(workspaceLicenses)
    .where(eq(workspaceLicenses.workspaceId, workspaceId))
    .limit(1);
  if (lic) {
    const memberCountRows = await db
      .select({ c: sql<number>`COUNT(*)` })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    if (Number(memberCountRows[0]?.c ?? 0) >= lic.maxUsers) {
      throw new ConflictError(
        `Limite de utilizadores da licença (${lic.maxUsers}) atingido neste escritório.`
      );
    }
  }

  const emailNormalized = input.email.trim().toLowerCase();
  if (!emailNormalized.includes("@")) {
    throw new ValidationError("Indique um endereço de e-mail válido.");
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);

  const [inv] = await db
    .insert(bootstrapInvitations)
    .values({
      kind: "WORKSPACE_INVITE",
      tokenHash,
      workspaceId: ws.id,
      targetEmail: emailNormalized,
      targetName: input.name.trim(),
      role: input.role,
      allCompanies: true,
      createdBy: ctx.user.id,
      expiresAt,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ws.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ADMIN_USER_INVITED",
    entityType: "bootstrap_invitation",
    entityId: inv.id,
    summary: `Portal Admin emitiu convite único para ${input.name.trim()} (${emailNormalized}) com perfil ${input.role}.`,
  });

  return {
    invitationId: inv.id,
    email: emailNormalized,
    name: input.name.trim(),
    role: input.role,
    expiresAt,
    rawToken,
  };
}
