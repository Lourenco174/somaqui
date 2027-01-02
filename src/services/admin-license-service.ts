import crypto from "crypto";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  bootstrapInvitations,
  companies,
  licenseEvents,
  passwordResetTokens,
  sessions,
  users,
  workspaceLicenses,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import {
  clampLicenseMonths,
  formatLicensePlanLabel,
} from "@/lib/admin-license-helpers";
import { isValidSoftwareValidationNumber, validateAngolanNif } from "@/lib/angola-tax";
import { assertPlatformAdmin, hashPassword, type AuthContext } from "@/lib/auth";
import { getDefaultYearPassword } from "@/lib/default-password";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { slugify } from "@/lib/format";
import {
  userPasswordSchema,
  type CompanyStatus,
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
  const startMs = lic.startsAt.getTime();
  const daysRemaining = Math.max(0, Math.ceil((expMs - nowMs) / (24 * 60 * 60 * 1000)));
  const effectiveStatus: LicenseStatus =
    lic.status === "SUSPENDED"
      ? "SUSPENDED"
      : lic.status === "EXPIRED" || expMs <= nowMs
      ? "EXPIRED"
      : (lic.status as LicenseStatus);

  const planType = lic.planType as LicensePlan;
  const durationMonths =
    planType === "ANNUAL"
      ? 12
      : planType === "MONTHLY"
      ? clampLicenseMonths(Math.round((expMs - startMs) / (30 * 24 * 60 * 60 * 1000)))
      : 0;

  return {
    ...lic,
    effectiveStatus,
    daysRemaining,
    durationMonths,
    isBlocked: effectiveStatus === "EXPIRED" || effectiveStatus === "SUSPENDED",
    planLabel: formatLicensePlanLabel(planType, durationMonths),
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
    months?: number;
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
  const resolvedInitialPassword =
    input.initialPassword?.trim() || getDefaultYearPassword();
  userPasswordSchema.parse(resolvedInitialPassword);

  const now = new Date();
  const meta = LICENSE_PLAN_META[input.planType];
  const months = input.planType === "MONTHLY" ? clampLicenseMonths(input.months ?? 1) : undefined;
  const durationDays = input.planType === "MONTHLY" ? (months ?? 1) * 30 : meta.days;
  const planLabel = formatLicensePlanLabel(input.planType, months);
  const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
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

    if (ownerUser?.isPlatformAdmin) {
      throw new ValidationError(
        "O e-mail do cliente não pode ser o mesmo do Administrador da Plataforma Somaqui. Indique o e-mail próprio do cliente para garantir o isolamento multi-tenant entre escritórios."
      );
    }
    if (!ownerUser) {
      [ownerUser] = await tx
        .insert(users)
        .values({
          email: emailNormalized,
          name: input.ownerName.trim(),
          passwordHash: hashPassword(resolvedInitialPassword),
          isActive: true,
          isPlatformAdmin: false,
          mustChangePassword: false,
          passwordUpdatedAt: now,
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
        maxUsers: input.maxUsers ?? 1000,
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
      summary: `Licença ${planLabel} (${licenseKey}) emitida para "${ws.name}" (${emailNormalized}).`,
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
      summary: `Cliente "${ws.name}" criado no Portal Admin com licença ${planLabel} (${licenseKey}) para ${emailNormalized}.`,
      after: {
        workspaceId: ws.id,
        licenseKey,
        planType: input.planType,
        months: months ?? null,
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
    defaultPassword: resolvedInitialPassword,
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
    months?: number;
    resetFromNow?: boolean;
    status?: LicenseStatus;
    extendDays?: number;
    expiresAt?: string;
    maxCompanies?: number;
    maxUsers?: number;
    priceMinor?: number;
    ownerEmail?: string;
    notes?: string;
    workspaceInfo?: {
      name?: string;
      commercialName?: string;
      nif?: string;
      producerNif?: string;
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
  let updatedWs = ws;

  if (input.workspaceInfo) {
    const [savedWs] = await db
      .update(workspaces)
      .set({
        ...(input.workspaceInfo.name !== undefined
          ? { name: input.workspaceInfo.name.trim() }
          : {}),
        ...(input.workspaceInfo.commercialName !== undefined
          ? { commercialName: input.workspaceInfo.commercialName.trim() }
          : {}),
        ...(input.workspaceInfo.nif !== undefined ? { nif: input.workspaceInfo.nif.trim() } : {}),
        ...(input.workspaceInfo.producerNif !== undefined
          ? { producerNif: input.workspaceInfo.producerNif.trim() }
          : {}),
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
      .where(eq(workspaces.id, workspaceId))
      .returning();
    if (savedWs) updatedWs = savedWs;
  }

  let [lic] = await db
    .select()
    .from(workspaceLicenses)
    .where(eq(workspaceLicenses.workspaceId, workspaceId))
    .limit(1);

  if (!lic) {
    const planType = input.planType ?? "TRIAL_7D";
    const meta = LICENSE_PLAN_META[planType];
    const initMonths = planType === "MONTHLY" ? clampLicenseMonths(input.months ?? 1) : undefined;
    const initDays = planType === "MONTHLY" ? (initMonths ?? 1) * 30 : meta.days;
    const expiresAt = new Date(now.getTime() + initDays * 24 * 60 * 60 * 1000);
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
        maxUsers: input.maxUsers ?? 1000,
        priceMinor: input.priceMinor ?? 0,
        ownerEmail: input.ownerEmail?.trim() || updatedWs.contactEmail,
        notes: input.notes ?? "",
        createdBy: ctx.user.id,
      })
      .returning();
  }

  const prevPlan = lic.planType as LicensePlan;
  const prevExpires = lic.expiresAt;
  const nextPlan = input.planType ?? prevPlan;
  const meta = LICENSE_PLAN_META[nextPlan];

  let nextStarts = lic.startsAt;
  let nextExpires = lic.expiresAt;
  let nextStatus = (input.status ?? lic.status) as LicenseStatus;
  let action = input.workspaceInfo ? "WORKSPACE_UPDATED" : "LIMITS_UPDATED";

  const requestedMonths =
    nextPlan === "MONTHLY" && input.months !== undefined
      ? clampLicenseMonths(input.months)
      : undefined;

  if (input.planType && input.planType !== prevPlan) {
    // Mudança de plano: 7d / Mensal (N × 30d) / Anual (365d)
    const daysForNewPlan =
      input.planType === "MONTHLY" ? (requestedMonths ?? 1) * 30 : meta.days;
    const baseMs = input.resetFromNow
      ? now.getTime()
      : Math.max(now.getTime(), lic.expiresAt.getTime());
    nextStarts = now;
    nextExpires =
      input.planType === "TRIAL_7D"
        ? new Date(now.getTime() + meta.days * 24 * 60 * 60 * 1000)
        : new Date(baseMs + daysForNewPlan * 24 * 60 * 60 * 1000);
    if (!input.status) nextStatus = meta.defaultStatus;
    action = "PLAN_CHANGED";
  } else if (nextPlan === "MONTHLY" && requestedMonths !== undefined) {
    // Renovação ou redefinição explícita em N meses numa licença mensal já existente
    const daysToApply = requestedMonths * 30;
    if (input.resetFromNow) {
      nextStarts = now;
      nextExpires = new Date(now.getTime() + daysToApply * 24 * 60 * 60 * 1000);
    } else {
      const baseMs = Math.max(now.getTime(), nextExpires.getTime());
      nextExpires = new Date(baseMs + daysToApply * 24 * 60 * 60 * 1000);
    }
    if (!input.status && (nextStatus === "EXPIRED" || nextStatus === "TRIAL")) {
      nextStatus = "ACTIVE";
    }
    action = "RENEWED";
  } else if (nextPlan === "ANNUAL" && input.resetFromNow) {
    nextStarts = now;
    nextExpires = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    if (!input.status && nextStatus === "EXPIRED") nextStatus = "ACTIVE";
    action = "RENEWED";
  }

  if (input.extendDays && input.extendDays > 0) {
    const baseMs = Math.max(now.getTime(), nextExpires.getTime());
    nextExpires = new Date(baseMs + input.extendDays * 24 * 60 * 60 * 1000);
    if (nextStatus === "EXPIRED") {
      nextStatus = nextPlan === "TRIAL_7D" ? "TRIAL" : "ACTIVE";
    }
    action = "RENEWED";
  }

  if (input.expiresAt) {
    nextExpires = new Date(`${input.expiresAt}T23:59:59.000Z`);
    if (action === "LIMITS_UPDATED" || action === "WORKSPACE_UPDATED") {
      action = "EXPIRY_UPDATED";
    }
  }

  if (input.status === "SUSPENDED") action = "SUSPENDED";
  else if (input.status === "ACTIVE" && lic.status === "SUSPENDED") action = "REACTIVATED";

  const [updatedLic] = await db
    .update(workspaceLicenses)
    .set({
      planType: nextPlan,
      status: nextStatus,
      startsAt: nextStarts,
      expiresAt: nextExpires,
      maxCompanies: input.maxCompanies ?? lic.maxCompanies,
      maxUsers: input.maxUsers ?? lic.maxUsers,
      priceMinor: input.priceMinor ?? lic.priceMinor,
      ownerEmail:
        input.ownerEmail !== undefined ? input.ownerEmail.trim() : lic.ownerEmail,
      notes: input.notes !== undefined ? input.notes : lic.notes,
      updatedAt: now,
    })
    .where(eq(workspaceLicenses.id, lic.id))
    .returning();

  const snapshot = computeLicenseSnapshot(updatedLic);
  const summary = `Licença ${updatedLic.licenseKey} (${updatedWs.name}): acção ${action} · plano ${snapshot.planLabel} · estado ${nextStatus} · validade até ${nextExpires.toISOString().slice(0, 10)}.`;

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
    before: {
      planType: prevPlan,
      status: lic.status,
      expiresAt: prevExpires,
      workspaceName: ws.name,
      workspaceNif: ws.nif,
      contactEmail: ws.contactEmail,
    },
    after: {
      planType: nextPlan,
      durationMonths: snapshot.durationMonths,
      status: nextStatus,
      expiresAt: nextExpires,
      workspaceName: updatedWs.name,
      workspaceNif: updatedWs.nif,
      contactEmail: updatedWs.contactEmail,
    },
  });

  return snapshot;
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
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 72 * 60 * 60 * 1000);
  const defaultPassword = getDefaultYearPassword();

  const { inv, targetUser } = await db.transaction(async (tx) => {
    let [existingUser] = await tx
      .select()
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    if (existingUser?.isPlatformAdmin) {
      throw new ValidationError(
        "O e-mail do utilizador não pode ser o mesmo do Administrador da Plataforma Somaqui."
      );
    }

    if (!existingUser) {
      [existingUser] = await tx
        .insert(users)
        .values({
          email: emailNormalized,
          name: input.name.trim(),
          passwordHash: hashPassword(defaultPassword),
          isActive: true,
          isPlatformAdmin: false,
          mustChangePassword: false,
          passwordUpdatedAt: now,
        })
        .returning();
    }

    const [existingMember] = await tx
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, ws.id),
          eq(workspaceMembers.userId, existingUser.id)
        )
      )
      .limit(1);

    if (!existingMember) {
      await tx.insert(workspaceMembers).values({
        workspaceId: ws.id,
        userId: existingUser.id,
        role: input.role,
        allCompanies: true,
      });
    }

    const [createdInv] = await tx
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

    return { inv: createdInv, targetUser: existingUser };
  });

  await recordAudit(db, {
    workspaceId: ws.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ADMIN_USER_INVITED",
    entityType: "bootstrap_invitation",
    entityId: inv.id,
    summary: `Portal Admin adicionou/convidou ${input.name.trim()} (${emailNormalized}) com perfil ${input.role} e senha inicial predefinida.`,
  });

  return {
    invitationId: inv.id,
    userId: targetUser.id,
    email: emailNormalized,
    name: input.name.trim(),
    role: input.role,
    defaultPassword,
    expiresAt,
    rawToken,
  };
}

/**
 * Permite ao Super-Admin editar qualquer dado de uma empresa pertencente a um escritório cliente
 * (nome, nome comercial, NIF, e-mail, telefone, endereço, província, regimes fiscais, estado, notas, etc.),
 * mesmo quando a licença do escritório estiver suspensa ou expirada.
 */
export async function adminUpdateClientCompany(
  db: AppDb,
  ctx: AuthContext,
  workspaceId: string,
  companyId: string,
  input: {
    name?: string;
    commercialName?: string;
    nif?: string;
    defaultCurrency?: string;
    address?: string;
    municipality?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    commercialRegistry?: string;
    phone?: string;
    contactEmail?: string;
    activityDescription?: string;
    taxEntity?: string;
    softwareValidationNumber?: string;
    caePrincipal?: string;
    regimeIva?: string;
    regimeImpostoIndustrial?: string;
    aipexZone?: string;
    grandeContribuinte?: boolean;
    fornecedorEstado?: boolean;
    entidadeCativadoraIva?: boolean;
    ivaCativoRateBps?: number;
    fiscalYearStartMonth?: number;
    accountantName?: string;
    ocpcaNumber?: string;
    nifStatus?: string;
    monthlyRetainerMinor?: number;
    closeDeadlineDay?: number;
    status?: CompanyStatus;
    notes?: string;
  }
) {
  assertPlatformAdmin(ctx);

  const [existing] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)))
    .limit(1);
  if (!existing) throw new NotFoundError("Empresa não encontrada neste escritório cliente.");

  let normalizedNif: string | undefined;
  if (input.nif !== undefined) {
    const check = validateAngolanNif(input.nif);
    if (!check.valid) throw new ValidationError(check.error ?? "NIF angolano inválido.");
    normalizedNif = check.normalized;
  }
  if (
    input.softwareValidationNumber !== undefined &&
    !isValidSoftwareValidationNumber(input.softwareValidationNumber)
  ) {
    throw new ValidationError(
      'SoftwareValidationNumber inválido. Use "0" ou formato oficial AGT "NNN/AGT/AAAA".'
    );
  }

  const [updated] = await db
    .update(companies)
    .set({
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.commercialName !== undefined
        ? { commercialName: input.commercialName.trim() }
        : {}),
      ...(normalizedNif !== undefined ? { nif: normalizedNif } : {}),
      ...(input.defaultCurrency !== undefined
        ? { defaultCurrency: input.defaultCurrency.trim().toUpperCase() }
        : {}),
      ...(input.address !== undefined ? { address: input.address.trim() } : {}),
      ...(input.municipality !== undefined ? { municipality: input.municipality.trim() } : {}),
      ...(input.city !== undefined ? { city: input.city.trim() } : {}),
      ...(input.province !== undefined ? { province: input.province.trim() } : {}),
      ...(input.postalCode !== undefined ? { postalCode: input.postalCode.trim() } : {}),
      ...(input.commercialRegistry !== undefined
        ? { commercialRegistry: input.commercialRegistry.trim() }
        : {}),
      ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
      ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail.trim() } : {}),
      ...(input.activityDescription !== undefined
        ? { activityDescription: input.activityDescription.trim() }
        : {}),
      ...(input.taxEntity !== undefined ? { taxEntity: input.taxEntity.trim() } : {}),
      ...(input.softwareValidationNumber !== undefined
        ? { softwareValidationNumber: input.softwareValidationNumber.trim() }
        : {}),
      ...(input.caePrincipal !== undefined ? { caePrincipal: input.caePrincipal.trim() } : {}),
      ...(input.regimeIva !== undefined ? { regimeIva: input.regimeIva } : {}),
      ...(input.regimeImpostoIndustrial !== undefined
        ? { regimeImpostoIndustrial: input.regimeImpostoIndustrial }
        : {}),
      ...(input.aipexZone !== undefined ? { aipexZone: input.aipexZone } : {}),
      ...(input.grandeContribuinte !== undefined
        ? { grandeContribuinte: input.grandeContribuinte }
        : {}),
      ...(input.fornecedorEstado !== undefined
        ? { fornecedorEstado: input.fornecedorEstado }
        : {}),
      ...(input.entidadeCativadoraIva !== undefined
        ? { entidadeCativadoraIva: input.entidadeCativadoraIva }
        : {}),
      ...(input.ivaCativoRateBps !== undefined
        ? { ivaCativoRateBps: input.ivaCativoRateBps }
        : {}),
      ...(input.fiscalYearStartMonth !== undefined
        ? { fiscalYearStartMonth: input.fiscalYearStartMonth }
        : {}),
      ...(input.accountantName !== undefined
        ? { accountantName: input.accountantName.trim() }
        : {}),
      ...(input.ocpcaNumber !== undefined ? { ocpcaNumber: input.ocpcaNumber.trim() } : {}),
      ...(input.nifStatus !== undefined ? { nifStatus: input.nifStatus } : {}),
      ...(input.monthlyRetainerMinor !== undefined
        ? { monthlyRetainerMinor: input.monthlyRetainerMinor }
        : {}),
      ...(input.closeDeadlineDay !== undefined
        ? { closeDeadlineDay: input.closeDeadlineDay }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
    })
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)))
    .returning();

  await recordAudit(db, {
    workspaceId,
    companyId: updated.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ADMIN_COMPANY_UPDATED",
    entityType: "company",
    entityId: updated.id,
    summary: `Portal Admin actualizou dados da empresa "${updated.name}" (NIF ${updated.nif}).`,
    before: {
      name: existing.name,
      nif: existing.nif,
      contactEmail: existing.contactEmail,
      phone: existing.phone,
      status: existing.status,
    },
    after: {
      name: updated.name,
      nif: updated.nif,
      contactEmail: updated.contactEmail,
      phone: updated.phone,
      status: updated.status,
    },
  });

  return updated;
}

/**
 * Permite ao Super-Admin editar nome, e-mail de acesso, perfil ou estado activo/suspenso
 * de qualquer utilizador pertencente a um escritório cliente.
 */
export async function adminUpdateClientUser(
  db: AppDb,
  ctx: AuthContext,
  workspaceId: string,
  userId: string,
  input: {
    name?: string;
    email?: string;
    role?: Role;
    isActive?: boolean;
  }
) {
  assertPlatformAdmin(ctx);

  const [membership] = await db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
    .limit(1);
  if (!membership) throw new NotFoundError("Utilizador não pertence a este escritório cliente.");

  const [targetUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!targetUser) throw new NotFoundError("Utilizador não encontrado.");
  if (targetUser.isPlatformAdmin && targetUser.id !== ctx.user.id) {
    throw new ValidationError(
      "Contas de Administrador Geral só podem ser editadas em 'Minha conta Admin'."
    );
  }

  let nextEmail = targetUser.email;
  if (input.email !== undefined) {
    nextEmail = input.email.trim().toLowerCase();
    if (!nextEmail.includes("@")) {
      throw new ValidationError("Indique um endereço de e-mail válido.");
    }
    if (nextEmail !== targetUser.email) {
      const [conflict] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, nextEmail), ne(users.id, userId)))
        .limit(1);
      if (conflict) {
        throw new ConflictError("Este endereço de e-mail já está em uso por outra conta.");
      }
    }
  }

  const nextName = input.name !== undefined ? input.name.trim() : targetUser.name;
  const nextActive = input.isActive !== undefined ? input.isActive : targetUser.isActive;
  const nextRole = input.role ?? (membership.role as Role);

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        name: nextName,
        email: nextEmail,
        isActive: nextActive,
      })
      .where(eq(users.id, userId));

    if (input.role !== undefined && input.role !== membership.role) {
      await tx
        .update(workspaceMembers)
        .set({ role: nextRole })
        .where(eq(workspaceMembers.id, membership.id));
    }

    // Se o e-mail titular da licença coincidia com o e-mail antigo, sincronizar também
    if (nextEmail !== targetUser.email) {
      await tx
        .update(workspaceLicenses)
        .set({ ownerEmail: nextEmail, updatedAt: new Date() })
        .where(
          and(
            eq(workspaceLicenses.workspaceId, workspaceId),
            eq(workspaceLicenses.ownerEmail, targetUser.email)
          )
        );
    }

    // Se a conta foi desactivada, revogar sessões activas imediatamente
    if (input.isActive === false) {
      await tx.delete(sessions).where(eq(sessions.userId, userId));
    }
  });

  await recordAudit(db, {
    workspaceId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ADMIN_USER_UPDATED",
    entityType: "user",
    entityId: userId,
    summary: `Portal Admin actualizou utilizador "${nextName}" (${nextEmail}, perfil ${nextRole}, ${nextActive ? "activo" : "inactivo"}).`,
    before: {
      name: targetUser.name,
      email: targetUser.email,
      role: membership.role,
      isActive: targetUser.isActive,
    },
    after: {
      name: nextName,
      email: nextEmail,
      role: nextRole,
      isActive: nextActive,
    },
  });

  return {
    memberId: membership.id,
    userId,
    name: nextName,
    email: nextEmail,
    role: nextRole,
    isActive: nextActive,
  };
}

function generateStrongTemporaryPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*";
  const pick = (chars: string, count: number) => {
    const bytes = crypto.randomBytes(count);
    let out = "";
    for (let i = 0; i < count; i++) out += chars[bytes[i] % chars.length];
    return out;
  };
  return `Smq${pick(upper, 2)}${pick(lower, 3)}${pick(digits, 4)}${pick(symbols, 2)}`;
}

/**
 * Permite ao Super-Admin repor a palavra-passe de qualquer utilizador de um cliente:
 * - `RESET_LINK`: emite token único (24h) compatível com `/login?resetToken=...`
 * - `SET_PASSWORD`: define uma nova palavra-passe (padrão do ano, gerada forte ou manual),
 *   permite ao cliente alterá-la livremente depois (`mustChangePassword = false`)
 *   e revoga imediatamente todas as sessões anteriores.
 */
export async function adminResetClientUserPassword(
  db: AppDb,
  ctx: AuthContext,
  workspaceId: string,
  userId: string,
  input: {
    mode: "RESET_LINK" | "SET_PASSWORD";
    newPassword?: string;
    generateStrong?: boolean;
    useDefaultYear?: boolean;
  }
) {
  assertPlatformAdmin(ctx);

  const [membership] = await db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
    .limit(1);
  if (!membership) throw new NotFoundError("Utilizador não pertence a este escritório cliente.");

  const [targetUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!targetUser) throw new NotFoundError("Utilizador não encontrado.");
  if (targetUser.isPlatformAdmin) {
    throw new ValidationError(
      "A palavra-passe do Administrador Geral só pode ser alterada em 'Minha conta Admin'."
    );
  }

  const now = new Date();

  if (input.mode === "SET_PASSWORD") {
    const finalPassword = input.useDefaultYear
      ? getDefaultYearPassword()
      : input.generateStrong
      ? generateStrongTemporaryPassword()
      : (input.newPassword ?? "").trim();
    userPasswordSchema.parse(finalPassword);

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          passwordHash: hashPassword(finalPassword),
          mustChangePassword: false,
          passwordUpdatedAt: now,
        })
        .where(eq(users.id, userId));

      await tx.delete(sessions).where(eq(sessions.userId, userId));
    });

    await recordAudit(db, {
      workspaceId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "ADMIN_USER_PASSWORD_RESET_DIRECT",
      entityType: "user",
      entityId: userId,
      summary: `Portal Admin redefiniu directamente a palavra-passe de ${targetUser.name} (${targetUser.email}) e revogou sessões activas.`,
    });

    return {
      mode: "SET_PASSWORD" as const,
      userId,
      name: targetUser.name,
      email: targetUser.email,
      temporaryPassword: finalPassword,
    };
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  await db.insert(passwordResetTokens).values({
    userId: targetUser.id,
    tokenHash,
    expiresAt,
  });

  await recordAudit(db, {
    workspaceId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ADMIN_USER_PASSWORD_RESET_LINK",
    entityType: "user",
    entityId: userId,
    summary: `Portal Admin gerou link único de reposição de palavra-passe (24h) para ${targetUser.name} (${targetUser.email}).`,
  });

  return {
    mode: "RESET_LINK" as const,
    userId,
    name: targetUser.name,
    email: targetUser.email,
    rawToken,
    expiresAt,
  };
}

/**
 * Permite ao Super-Admin eliminar um escritório cliente/de teste indesejado
 * (protegido contra remoção do próprio escritório activo ou do último escritório operacional).
 */
export async function adminDeleteClientWorkspace(
  db: AppDb,
  ctx: AuthContext,
  workspaceId: string
) {
  assertPlatformAdmin(ctx);

  if (workspaceId === ctx.workspace.id) {
    throw new ConflictError(
      "Não é possível eliminar o escritório actualmente activo na sua sessão."
    );
  }

  const [targetWs] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!targetWs) {
    throw new NotFoundError("Escritório cliente não encontrado.");
  }

  if (!targetWs.isDemo) {
    const otherOperational = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.isDemo, false), ne(workspaces.id, workspaceId)))
      .limit(1);
    if (otherOperational.length === 0) {
      throw new ConflictError(
        "Não é possível eliminar o único escritório operacional da plataforma."
      );
    }
  }

  const memberUsers = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, workspaceId));

  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL somaqui.allow_demo_cleanup = 'on'`);
    await tx.delete(sessions).where(eq(sessions.activeWorkspaceId, workspaceId));
    await tx.delete(workspaces).where(eq(workspaces.id, workspaceId));

    // Limpar utilizadores órfãos (não Platform Admin) que só pertenciam a este escritório
    for (const m of memberUsers) {
      const [u] = await tx
        .select({ id: users.id, isPlatformAdmin: users.isPlatformAdmin })
        .from(users)
        .where(eq(users.id, m.userId))
        .limit(1);
      if (!u || u.isPlatformAdmin) continue;
      const rem = await tx
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, u.id))
        .limit(1);
      if (rem.length === 0) {
        await tx.delete(users).where(eq(users.id, u.id));
      }
    }
  });

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ADMIN_CLIENT_WORKSPACE_DELETED",
    entityType: "workspace",
    entityId: workspaceId,
    summary: `Portal Admin eliminou o escritório "${targetWs.name}" (${targetWs.slug}).`,
    before: { id: targetWs.id, name: targetWs.name, slug: targetWs.slug, nif: targetWs.nif },
  });

  return { deletedId: targetWs.id, deletedName: targetWs.name };
}
