import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  entryTemplates,
  journals,
} from "@/db/schema";
import { STARTER_ACCOUNTS, STARTER_JOURNALS } from "@/db/starter-data";
import {
  assertCompanyAccess,
  assertRole,
  getAccessibleCompanyIds,
  type AuthContext,
} from "@/lib/auth";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type { AccountType, CompanyStatus, NormalBalance } from "@/lib/validation";
import { recordAudit } from "./audit";

export async function listCompanies(
  db: AppDb,
  ctx: AuthContext,
  filters?: { search?: string; status?: CompanyStatus | "ALL" }
) {
  const accessibleIds = await getAccessibleCompanyIds(db, ctx);
  if (accessibleIds.length === 0) return [];

  const conditions = [
    eq(companies.workspaceId, ctx.workspace.id),
    inArray(companies.id, accessibleIds),
  ];

  if (filters?.status && filters.status !== "ALL") {
    conditions.push(eq(companies.status, filters.status));
  }

  if (filters?.search?.trim()) {
    const pattern = `%${filters.search.trim()}%`;
    conditions.push(or(ilike(companies.name, pattern), ilike(companies.nif, pattern))!);
  }

  return db
    .select()
    .from(companies)
    .where(and(...conditions))
    .orderBy(asc(companies.name));
}

export async function createCompany(
  db: AppDb,
  ctx: AuthContext,
  input: {
    name: string;
    nif: string;
    defaultCurrency?: string;
    notes?: string;
    seedStarterChart?: boolean;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar empresas-clientes");

  const [company] = await db
    .insert(companies)
    .values({
      workspaceId: ctx.workspace.id,
      name: input.name.trim(),
      nif: input.nif.trim(),
      defaultCurrency: (input.defaultCurrency ?? "AOA").toUpperCase(),
      status: "ACTIVE",
      notes: input.notes?.trim() ?? "",
      createdBy: ctx.user.id,
    })
    .returning();

  // Criar diários base configuráveis
  for (const j of STARTER_JOURNALS) {
    await db.insert(journals).values({
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      code: j.code,
      name: j.name,
      isActive: true,
    });
  }

  // Plano de contas base configurável (claramente marcado PENDING_VALIDATION)
  if (input.seedStarterChart !== false) {
    for (const acc of STARTER_ACCOUNTS) {
      await db.insert(accounts).values({
        workspaceId: ctx.workspace.id,
        companyId: company.id,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        normalBalance: acc.normalBalance,
        isActive: true,
        validationStatus: "PENDING_VALIDATION",
        notes: acc.notes,
      });
    }
  }

  // Criar período actual aberto por conveniência
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const lastDay = new Date(year, month, 0).getDate();
  const monthNames = [
    "Janeiro",
    "Fevereiro",
    "Março",
    "Abril",
    "Maio",
    "Junho",
    "Julho",
    "Agosto",
    "Setembro",
    "Outubro",
    "Novembro",
    "Dezembro",
  ];
  const mm = String(month).padStart(2, "0");
  await db.insert(accountingPeriods).values({
    workspaceId: ctx.workspace.id,
    companyId: company.id,
    name: `${monthNames[month - 1]} ${year}`,
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
    status: "OPEN",
  });

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: company.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "COMPANY_CREATED",
    entityType: "company",
    entityId: company.id,
    summary: `Empresa "${company.name}" (NIF ${company.nif}) criada.`,
    after: {
      name: company.name,
      nif: company.nif,
      defaultCurrency: company.defaultCurrency,
      status: company.status,
    },
  });

  return company;
}

export async function updateCompany(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  input: {
    name?: string;
    nif?: string;
    defaultCurrency?: string;
    status?: CompanyStatus;
    notes?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "editar ou arquivar empresas");
  const existing = await assertCompanyAccess(db, ctx, companyId);

  const [beforeFull] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);

  const [updated] = await db
    .update(companies)
    .set({
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.nif !== undefined ? { nif: input.nif.trim() } : {}),
      ...(input.defaultCurrency !== undefined
        ? { defaultCurrency: input.defaultCurrency.toUpperCase() }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(companies.id, existing.id), eq(companies.workspaceId, ctx.workspace.id)))
    .returning();

  const action =
    input.status === "ARCHIVED" && beforeFull?.status !== "ARCHIVED"
      ? "COMPANY_ARCHIVED"
      : "COMPANY_UPDATED";

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: updated.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action,
    entityType: "company",
    entityId: updated.id,
    summary:
      action === "COMPANY_ARCHIVED"
        ? `Empresa "${updated.name}" arquivada.`
        : `Dados da empresa "${updated.name}" actualizados.`,
    before: beforeFull,
    after: updated,
  });

  return updated;
}

// ============================================================================
// PERÍODOS CONTABILÍSTICOS
// ============================================================================

export async function listPeriods(db: AppDb, ctx: AuthContext, companyId?: string) {
  if (companyId) {
    await assertCompanyAccess(db, ctx, companyId);
    return db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.workspaceId, ctx.workspace.id),
          eq(accountingPeriods.companyId, companyId)
        )
      )
      .orderBy(desc(accountingPeriods.startDate));
  }

  const accessibleIds = await getAccessibleCompanyIds(db, ctx);
  if (accessibleIds.length === 0) return [];

  return db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.workspaceId, ctx.workspace.id),
        inArray(accountingPeriods.companyId, accessibleIds)
      )
    )
    .orderBy(desc(accountingPeriods.startDate));
}

export async function createPeriod(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; name: string; startDate: string; endDate: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar períodos contabilísticos");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [period] = await db
    .insert(accountingPeriods)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      name: input.name.trim(),
      startDate: input.startDate,
      endDate: input.endDate,
      status: "OPEN",
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "PERIOD_CREATED",
    entityType: "period",
    entityId: period.id,
    summary: `Período "${period.name}" (${period.startDate} a ${period.endDate}) criado.`,
    after: period,
  });

  return period;
}

export async function closePeriod(db: AppDb, ctx: AuthContext, periodId: string) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "fechar períodos contabilísticos");

  const [existing] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, periodId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!existing) throw new NotFoundError("Período contabilístico não encontrado.");
  await assertCompanyAccess(db, ctx, existing.companyId);

  if (existing.status === "CLOSED") {
    throw new ConflictError(`O período "${existing.name}" já se encontra fechado.`);
  }

  const [updated] = await db
    .update(accountingPeriods)
    .set({
      status: "CLOSED",
      closedAt: new Date(),
      closedBy: ctx.user.id,
    })
    .where(eq(accountingPeriods.id, existing.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: existing.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "PERIOD_CLOSED",
    entityType: "period",
    entityId: existing.id,
    summary: `Período "${existing.name}" fechado. Novos lançamentos e alterações ficaram bloqueados.`,
    before: { status: existing.status },
    after: { status: updated.status, closedAt: updated.closedAt },
  });

  return updated;
}

export async function reopenPeriod(
  db: AppDb,
  ctx: AuthContext,
  periodId: string,
  reason: string
) {
  // Apenas Administrador ou Contabilista Supervisor podem reabrir período fechado, mediante motivo auditado
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "reabrir um período contabilístico fechado");

  const [existing] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, periodId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!existing) throw new NotFoundError("Período contabilístico não encontrado.");
  await assertCompanyAccess(db, ctx, existing.companyId);

  if (existing.status === "OPEN") {
    throw new ConflictError(`O período "${existing.name}" já se encontra aberto.`);
  }

  const [updated] = await db
    .update(accountingPeriods)
    .set({
      status: "OPEN",
      reopenedAt: new Date(),
      reopenedBy: ctx.user.id,
      reopenReason: reason.trim(),
    })
    .where(eq(accountingPeriods.id, existing.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: existing.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "PERIOD_REOPENED",
    entityType: "period",
    entityId: existing.id,
    summary: `Período "${existing.name}" reaberto por ${ctx.user.name}. Motivo: ${reason.trim()}`,
    before: { status: existing.status, closedAt: existing.closedAt },
    after: { status: updated.status, reopenedAt: updated.reopenedAt, reopenReason: reason.trim() },
  });

  return updated;
}

// ============================================================================
// PLANO DE CONTAS CONFIGURÁVEL & DIÁRIOS & MODELOS
// ============================================================================

export async function listAccounts(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  return db
    .select()
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, companyId)))
    .orderBy(asc(accounts.code));
}

export async function createAccount(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    code: string;
    name: string;
    type: AccountType;
    normalBalance: NormalBalance;
    parentCode?: string | null;
    notes?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "configurar o plano de contas");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [acc] = await db
    .insert(accounts)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      code: input.code.trim(),
      name: input.name.trim(),
      type: input.type,
      normalBalance: input.normalBalance,
      parentCode: input.parentCode?.trim() || null,
      isActive: true,
      validationStatus: "PENDING_VALIDATION",
      notes: input.notes?.trim() ?? "",
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ACCOUNT_CREATED",
    entityType: "account",
    entityId: acc.id,
    summary: `Conta ${acc.code} — ${acc.name} adicionada ao plano de contas.`,
    after: acc,
  });

  return acc;
}

export async function updateAccount(
  db: AppDb,
  ctx: AuthContext,
  accountId: string,
  input: {
    name?: string;
    type?: AccountType;
    normalBalance?: NormalBalance;
    isActive?: boolean;
    validationStatus?: "PENDING_VALIDATION" | "VALIDATED";
    notes?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "alterar contas do plano de contas");

  const [existing] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.workspaceId, ctx.workspace.id)))
    .limit(1);

  if (!existing) throw new NotFoundError("Conta não encontrada.");
  await assertCompanyAccess(db, ctx, existing.companyId);

  const [updated] = await db
    .update(accounts)
    .set({
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.normalBalance !== undefined ? { normalBalance: input.normalBalance } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.validationStatus !== undefined
        ? { validationStatus: input.validationStatus }
        : {}),
      ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
    })
    .where(eq(accounts.id, existing.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: existing.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ACCOUNT_UPDATED",
    entityType: "account",
    entityId: existing.id,
    summary: `Conta ${updated.code} — ${updated.name} actualizada.`,
    before: existing,
    after: updated,
  });

  return updated;
}

export async function listJournals(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  return db
    .select()
    .from(journals)
    .where(and(eq(journals.workspaceId, ctx.workspace.id), eq(journals.companyId, companyId)))
    .orderBy(asc(journals.code));
}

export async function createJournal(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; code: string; name: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar diários");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [journal] = await db
    .insert(journals)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      isActive: true,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "JOURNAL_CREATED",
    entityType: "journal",
    entityId: journal.id,
    summary: `Diário ${journal.code} — ${journal.name} criado.`,
    after: journal,
  });

  return journal;
}

export async function listEntryTemplates(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  return db
    .select()
    .from(entryTemplates)
    .where(
      and(eq(entryTemplates.workspaceId, ctx.workspace.id), eq(entryTemplates.companyId, companyId))
    )
    .orderBy(asc(entryTemplates.name));
}

export async function createEntryTemplate(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    journalId: string;
    name: string;
    description?: string;
    lines: { accountId: string; description: string; side: "DEBIT" | "CREDIT" }[];
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar modelos de lançamento");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [tpl] = await db
    .insert(entryTemplates)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      journalId: input.journalId,
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      linesJson: input.lines,
      createdBy: ctx.user.id,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "TEMPLATE_CREATED",
    entityType: "entry_template",
    entityId: tpl.id,
    summary: `Modelo de lançamento "${tpl.name}" criado.`,
    after: tpl,
  });

  return tpl;
}
