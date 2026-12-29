import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  bankStatementImports,
  bankStatementLines,
  chartVersions,
  closeChecklistTemplates,
  companies,
  documentImportBatches,
  documents,
  entryTemplates,
  journalEntries,
  journalEntryLines,
  journals,
  periodCloseChecks,
  tasks,
} from "@/db/schema";
import { STARTER_JOURNALS } from "@/db/starter-data";
import {
  isPgcPlaceholderAccount,
  isValidSoftwareValidationNumber,
  validateAngolanNif,
} from "@/lib/angola-tax";
import {
  assertActiveLicense,
  assertCompanyAccess,
  assertRole,
  getAccessibleCompanyIds,
  type AuthContext,
} from "@/lib/auth";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { formatDateAO } from "@/lib/format";
import { comparePgcCodes, inferAccountHierarchy } from "@/lib/pgc-catalog";
import type {
  AccountType,
  CompanyStatus,
  NormalBalance,
  PostingPolicy,
  SectorRegime,
} from "@/lib/validation";
import { recordAudit } from "./audit";
import { seedCompanyChartFromVersion } from "./pgc-service";

export async function listCompanies(
  db: AppDb,
  ctx: AuthContext,
  filters?: { search?: string; status?: CompanyStatus | "ALL" }
) {
  const includeArchived = filters?.status === "ARCHIVED" || filters?.status === "ALL";
  const accessibleIds = await getAccessibleCompanyIds(db, ctx, { includeArchived });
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
    commercialName?: string;
    nif: string;
    defaultCurrency?: string;
    sectorRegime?: SectorRegime;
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
    provisionFiscalSubaccounts?: boolean;
    responsibleUserId?: string | null;
    closeDeadlineDay?: number;
    notes?: string;
    seedStarterChart?: boolean;
    chartVersionCode?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar empresas-clientes");
  assertActiveLicense(ctx);

  const nifCheck = validateAngolanNif(input.nif);
  if (!nifCheck.valid) {
    throw new ValidationError(nifCheck.error ?? "NIF angolano inválido.");
  }
  const swNum = input.softwareValidationNumber?.trim() || "0";
  if (!isValidSoftwareValidationNumber(swNum)) {
    throw new ValidationError(
      'SoftwareValidationNumber inválido. Use "0" ou formato oficial AGT "NNN/AGT/AAAA".'
    );
  }

  if (ctx.license && !ctx.user.isPlatformAdmin) {
    const existingCount = (
      await db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.workspaceId, ctx.workspace.id))
    ).length;
    if (existingCount >= ctx.license.maxCompanies) {
      throw new ConflictError(
        `O limite da sua licença (${ctx.license.maxCompanies} empresas) foi atingido. Actualize o plano no Portal Admin.`
      );
    }
  }

  const sectorRegime: SectorRegime = input.sectorRegime ?? "COMMERCIAL_PGC";

  const [company] = await db
    .insert(companies)
    .values({
      workspaceId: ctx.workspace.id,
      name: input.name.trim(),
      commercialName: input.commercialName?.trim() ?? "",
      nif: nifCheck.normalized,
      defaultCurrency: (input.defaultCurrency ?? "AOA").toUpperCase(),
      status: "ACTIVE",
      sectorRegime,
      address: input.address?.trim() ?? "",
      municipality: input.municipality?.trim() ?? "",
      city: input.city?.trim() || input.municipality?.trim() || "",
      province: input.province?.trim() ?? "",
      postalCode: input.postalCode?.trim() ?? "",
      commercialRegistry: input.commercialRegistry?.trim() ?? "",
      phone: input.phone?.trim() ?? "",
      contactEmail: input.contactEmail?.trim() ?? "",
      activityDescription: input.activityDescription?.trim() ?? "",
      taxEntity: input.taxEntity?.trim() || "Sede",
      softwareValidationNumber: swNum,
      caePrincipal: input.caePrincipal?.trim() ?? "",
      regimeIva: input.regimeIva ?? "GERAL",
      regimeImpostoIndustrial: input.regimeImpostoIndustrial ?? "GERAL",
      aipexZone: input.aipexZone ?? "NONE",
      grandeContribuinte: input.grandeContribuinte ?? false,
      fornecedorEstado: input.fornecedorEstado ?? false,
      entidadeCativadoraIva: input.entidadeCativadoraIva ?? false,
      ivaCativoRateBps: input.ivaCativoRateBps ?? 0,
      fiscalYearStartMonth: input.fiscalYearStartMonth ?? 1,
      accountantName: input.accountantName?.trim() ?? "",
      ocpcaNumber: input.ocpcaNumber?.trim() ?? "",
      nifStatus: input.nifStatus ?? "UNVERIFIED",
      responsibleUserId: input.responsibleUserId ?? null,
      closeDeadlineDay: input.closeDeadlineDay ?? 10,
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

  // Carregar PGC Angolano oficial versionado (Decreto n.º 82/01 + IVA) apenas para entidades comerciais/empresariais.
  // Sectores regulados (banca, seguros, órgãos do Estado) escolhem OTHER_CUSTOM e importam o seu plano específico.
  let seededChart: { chartVersionId: string; versionCode: string; insertedCount: number } | null =
    null;
  if (input.seedStarterChart !== false && sectorRegime === "COMMERCIAL_PGC") {
    seededChart = await seedCompanyChartFromVersion(db, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      versionCode: input.chartVersionCode,
    });
    if (input.provisionFiscalSubaccounts) {
      await ensureOperationalFiscalSubaccounts(db, ctx.workspace.id, company.id);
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
    summary: `Empresa "${company.name}" (NIF ${company.nif}) criada${seededChart ? ` com plano ${seededChart.versionCode} (${seededChart.insertedCount} contas)` : ""}.`,
    after: {
      name: company.name,
      nif: company.nif,
      defaultCurrency: company.defaultCurrency,
      sectorRegime: company.sectorRegime,
      chartVersionCode: seededChart?.versionCode ?? null,
      status: company.status,
    },
  });

  return {
    ...company,
    chartVersionId: seededChart?.chartVersionId ?? company.chartVersionId,
  };
}

export async function updateCompany(
  db: AppDb,
  ctx: AuthContext,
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
    responsibleUserId?: string | null;
    closeDeadlineDay?: number;
    status?: CompanyStatus;
    notes?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "editar ou arquivar empresas");
  assertActiveLicense(ctx);
  const existing = await assertCompanyAccess(db, ctx, companyId);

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

  const [beforeFull] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);

  const [updated] = await db
    .update(companies)
    .set({
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.commercialName !== undefined
        ? { commercialName: input.commercialName.trim() }
        : {}),
      ...(normalizedNif !== undefined ? { nif: normalizedNif } : {}),
      ...(input.defaultCurrency !== undefined
        ? { defaultCurrency: input.defaultCurrency.toUpperCase() }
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
      ...(input.fornecedorEstado !== undefined ? { fornecedorEstado: input.fornecedorEstado } : {}),
      ...(input.entidadeCativadoraIva !== undefined
        ? { entidadeCativadoraIva: input.entidadeCativadoraIva }
        : {}),
      ...(input.ivaCativoRateBps !== undefined ? { ivaCativoRateBps: input.ivaCativoRateBps } : {}),
      ...(input.fiscalYearStartMonth !== undefined
        ? { fiscalYearStartMonth: input.fiscalYearStartMonth }
        : {}),
      ...(input.accountantName !== undefined ? { accountantName: input.accountantName.trim() } : {}),
      ...(input.ocpcaNumber !== undefined ? { ocpcaNumber: input.ocpcaNumber.trim() } : {}),
      ...(input.nifStatus !== undefined
        ? { nifStatus: input.nifStatus, nifVerifiedAt: new Date() }
        : {}),
      ...(input.monthlyRetainerMinor !== undefined
        ? { monthlyRetainerMinor: Math.max(0, input.monthlyRetainerMinor) }
        : {}),
      ...(input.responsibleUserId !== undefined
        ? { responsibleUserId: input.responsibleUserId }
        : {}),
      ...(input.closeDeadlineDay !== undefined
        ? { closeDeadlineDay: input.closeDeadlineDay }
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

export interface PeriodCloseBlocker {
  code: string;
  title: string;
  detail: string;
  count: number;
}

/**
 * Avalia no servidor todos os bloqueadores obrigatórios de fecho de um período contabilístico.
 * Usado dentro da transacção de `closePeriod` e no painel `/fecho`.
 */
export async function evaluatePeriodCloseBlockers(
  db: AppDb,
  workspaceId: string,
  companyId: string,
  periodId: string
): Promise<{
  blockers: PeriodCloseBlocker[];
  counts: {
    pendingDocs: number;
    unreviewedDuplicates: number;
    unpostedEntries: number;
    openTasks: number;
    unmatchedBankLines: number;
    trialBalanceDiffMinor: number;
  };
}> {
  const [pDocs, pTasks, pEntries, pBankImports, postedLines, activeTemplates, manualChecks] =
    await Promise.all([
      db
        .select({
          id: documents.id,
          status: documents.status,
          duplicateOfDocumentId: documents.duplicateOfDocumentId,
          duplicateReviewedAt: documents.duplicateReviewedAt,
        })
        .from(documents)
        .where(
          and(
            eq(documents.workspaceId, workspaceId),
            eq(documents.companyId, companyId),
            eq(documents.periodId, periodId)
          )
        ),
      db
        .select({ id: tasks.id, status: tasks.status, periodId: tasks.periodId })
        .from(tasks)
        .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.companyId, companyId))),
      db
        .select({ id: journalEntries.id, status: journalEntries.status })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.workspaceId, workspaceId),
            eq(journalEntries.companyId, companyId),
            eq(journalEntries.periodId, periodId)
          )
        ),
      db
        .select({ id: bankStatementImports.id })
        .from(bankStatementImports)
        .where(
          and(
            eq(bankStatementImports.workspaceId, workspaceId),
            eq(bankStatementImports.companyId, companyId),
            eq(bankStatementImports.periodId, periodId)
          )
        ),
      db
        .select({
          debitMinor: journalEntryLines.debitMinor,
          creditMinor: journalEntryLines.creditMinor,
        })
        .from(journalEntryLines)
        .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
        .where(
          and(
            eq(journalEntries.workspaceId, workspaceId),
            eq(journalEntries.companyId, companyId),
            eq(journalEntries.periodId, periodId),
            inArray(journalEntries.status, ["POSTED", "REVERSED"])
          )
        ),
      db
        .select()
        .from(closeChecklistTemplates)
        .where(
          and(
            eq(closeChecklistTemplates.workspaceId, workspaceId),
            eq(closeChecklistTemplates.isActive, true)
          )
        ),
      db
        .select()
        .from(periodCloseChecks)
        .where(
          and(
            eq(periodCloseChecks.workspaceId, workspaceId),
            eq(periodCloseChecks.periodId, periodId)
          )
        ),
    ]);

  let unmatchedBankLines = 0;
  if (pBankImports.length > 0) {
    const impIds = pBankImports.map((b) => b.id);
    const badLines = await db
      .select({ id: bankStatementLines.id })
      .from(bankStatementLines)
      .where(
        and(
          eq(bankStatementLines.workspaceId, workspaceId),
          inArray(bankStatementLines.importId, impIds),
          inArray(bankStatementLines.matchStatus, ["UNMATCHED", "DISCREPANCY"])
        )
      );
    unmatchedBankLines = badLines.length;
  }

  const pendingDocs = pDocs.filter((d) => d.status !== "POSTED").length;
  const unreviewedDuplicates = pDocs.filter(
    (d) => Boolean(d.duplicateOfDocumentId) && !d.duplicateReviewedAt
  ).length;
  const unpostedEntries = pEntries.filter(
    (e) => e.status === "DRAFT" || e.status === "SUBMITTED"
  ).length;
  const openTasks = pTasks.filter(
    (t) => t.status !== "DONE" && (t.periodId === periodId || t.periodId === null)
  ).length;

  let totalDebit = 0;
  let totalCredit = 0;
  for (const l of postedLines) {
    totalDebit += Number(l.debitMinor);
    totalCredit += Number(l.creditMinor);
  }
  const trialBalanceDiffMinor = totalDebit - totalCredit;

  const blockers: PeriodCloseBlocker[] = [];
  if (pendingDocs > 0) {
    blockers.push({
      code: "DOCS_PROCESSED",
      title: "Documentos por tratar",
      detail: `${pendingDocs} documento(s) do período ainda não publicados.`,
      count: pendingDocs,
    });
  }
  if (unreviewedDuplicates > 0) {
    blockers.push({
      code: "DUPLICATES_REVIEWED",
      title: "Possíveis duplicados por rever",
      detail: `${unreviewedDuplicates} possível(eis) duplicado(s) aguarda(m) confirmação humana.`,
      count: unreviewedDuplicates,
    });
  }
  if (unpostedEntries > 0) {
    blockers.push({
      code: "ENTRIES_POSTED",
      title: "Lançamentos não publicados",
      detail: `${unpostedEntries} lançamento(s) em rascunho ou submetido(s) para revisão.`,
      count: unpostedEntries,
    });
  }
  if (openTasks > 0) {
    blockers.push({
      code: "TASKS_CLOSED",
      title: "Tarefas obrigatórias em aberto",
      detail: `${openTasks} tarefa(s) do período ainda não concluída(s).`,
      count: openTasks,
    });
  }
  if (unmatchedBankLines > 0) {
    blockers.push({
      code: "BANK_RECON_UNMATCHED",
      title: "Extractos bancários sem correspondência",
      detail: `${unmatchedBankLines} movimento(s) bancário(s) sem correspondência ou com divergência.`,
      count: unmatchedBankLines,
    });
  }
  if (trialBalanceDiffMinor !== 0) {
    blockers.push({
      code: "TRIAL_BALANCE_OK",
      title: "Balancete desequilibrado",
      detail: "A soma de débitos difere da soma de créditos nos lançamentos publicados.",
      count: 1,
    });
  }

  // Verificar também checks manuais configurados como bloqueadores pelo escritório
  const manualMap = new Map(manualChecks.map((m) => [m.templateId, m]));
  for (const tpl of activeTemplates) {
    if (tpl.checkKind === "MANUAL_CONFIRMATION" && tpl.isBlocking) {
      const done = Boolean(manualMap.get(tpl.id)?.isCompleted);
      if (!done) {
        blockers.push({
          code: tpl.code,
          title: tpl.title,
          detail: "Verificação obrigatória aguarda confirmação manual.",
          count: 1,
        });
      }
    }
  }

  return {
    blockers,
    counts: {
      pendingDocs,
      unreviewedDuplicates,
      unpostedEntries,
      openTasks,
      unmatchedBankLines,
      trialBalanceDiffMinor,
    },
  };
}

export async function createPeriod(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; name: string; startDate: string; endDate: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar períodos contabilísticos");
  await assertCompanyAccess(db, ctx, input.companyId);

  if (input.startDate > input.endDate) {
    throw new ValidationError("A data de início deve ser anterior ou igual à data de fim.");
  }

  // Validação explícita de sobreposição de datas (complementada pela constraint/trigger PostgreSQL)
  const existingPeriods = await db
    .select({
      id: accountingPeriods.id,
      name: accountingPeriods.name,
      startDate: accountingPeriods.startDate,
      endDate: accountingPeriods.endDate,
    })
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.workspaceId, ctx.workspace.id),
        eq(accountingPeriods.companyId, input.companyId)
      )
    );

  const overlapping = existingPeriods.find(
    (p) => input.startDate <= p.endDate && input.endDate >= p.startDate
  );
  if (overlapping) {
    throw new ConflictError(
      `O intervalo ${formatDateAO(input.startDate)} a ${formatDateAO(input.endDate)} sobrepõe-se ao período existente "${overlapping.name}" (${formatDateAO(overlapping.startDate)} a ${formatDateAO(overlapping.endDate)}).`,
      { conflictingPeriodId: overlapping.id, conflictingPeriodName: overlapping.name }
    );
  }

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
    summary: `Período "${period.name}" (${formatDateAO(period.startDate)} a ${formatDateAO(period.endDate)}) criado.`,
    after: period,
  });

  return period;
}

export async function deletePeriod(db: AppDb, ctx: AuthContext, periodId: string) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "eliminar períodos contabilísticos");
  assertActiveLicense(ctx);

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

  if (existing.status !== "OPEN") {
    throw new ConflictError(
      `O período "${existing.name}" está fechado e não pode ser eliminado.`
    );
  }

  const [docCount, entryCount, taskCount, bankCount, batchCount] = await Promise.all([
    db
      .select({ n: sql<number>`COUNT(*)` })
      .from(documents)
      .where(eq(documents.periodId, existing.id)),
    db
      .select({ n: sql<number>`COUNT(*)` })
      .from(journalEntries)
      .where(eq(journalEntries.periodId, existing.id)),
    db
      .select({ n: sql<number>`COUNT(*)` })
      .from(tasks)
      .where(eq(tasks.periodId, existing.id)),
    db
      .select({ n: sql<number>`COUNT(*)` })
      .from(bankStatementImports)
      .where(eq(bankStatementImports.periodId, existing.id)),
    db
      .select({ n: sql<number>`COUNT(*)` })
      .from(documentImportBatches)
      .where(eq(documentImportBatches.periodId, existing.id)),
  ]);

  const assoc = {
    documents: Number(docCount[0]?.n ?? 0),
    entries: Number(entryCount[0]?.n ?? 0),
    tasks: Number(taskCount[0]?.n ?? 0),
    bankStatements: Number(bankCount[0]?.n ?? 0),
    importBatches: Number(batchCount[0]?.n ?? 0),
  };
  const totalAssoc =
    assoc.documents + assoc.entries + assoc.tasks + assoc.bankStatements + assoc.importBatches;

  if (totalAssoc > 0) {
    throw new ConflictError(
      `Não é possível eliminar o período "${existing.name}" porque possui movimentos ou registos associados (${assoc.documents} documento(s), ${assoc.entries} lançamento(s), ${assoc.tasks} tarefa(s), ${assoc.bankStatements} extracto(s)).`,
      { associated: assoc }
    );
  }

  await db.delete(accountingPeriods).where(eq(accountingPeriods.id, existing.id));

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: existing.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "PERIOD_DELETED",
    entityType: "period",
    entityId: existing.id,
    summary: `Período vazio "${existing.name}" (${formatDateAO(existing.startDate)} a ${formatDateAO(existing.endDate)}) eliminado por ${ctx.user.name}.`,
    before: existing,
  });

  return { deletedId: existing.id };
}

export async function closePeriod(
  db: AppDb,
  ctx: AuthContext,
  periodId: string,
  options?: { overrideBlockers?: boolean; overrideReason?: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "fechar períodos contabilísticos");
  assertActiveLicense(ctx);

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

  return db.transaction(async (tx) => {
    const txDb = tx as unknown as AppDb;
    const evaluation = await evaluatePeriodCloseBlockers(
      txDb,
      ctx.workspace.id,
      existing.companyId,
      existing.id
    );

    const hasBlockers = evaluation.blockers.length > 0;
    let overrideUsed = false;
    let cleanOverrideReason: string | null = null;

    if (hasBlockers) {
      if (!options?.overrideBlockers) {
        throw new ConflictError(
          `Não é possível fechar o período "${existing.name}" enquanto existirem ${evaluation.blockers.length} bloqueio(s) obrigatório(s): ${evaluation.blockers
            .map((b) => `${b.title} (${b.detail})`)
            .join(" · ")}`,
          {
            periodId: existing.id,
            companyId: existing.companyId,
            blockers: evaluation.blockers,
            counts: evaluation.counts,
          }
        );
      }

      if (ctx.role !== "ADMIN") {
        throw new ForbiddenError(
          "Apenas um Administrador pode autorizar o fecho excepcional com bloqueadores pendentes."
        );
      }
      cleanOverrideReason = options.overrideReason?.trim() ?? "";
      if (cleanOverrideReason.length < 8) {
        throw new ValidationError(
          "O fecho excepcional exige motivo obrigatório (mínimo 8 caracteres) para registo imutável em auditoria."
        );
      }
      overrideUsed = true;
    }

    const [updated] = await tx
      .update(accountingPeriods)
      .set({
        status: "CLOSED",
        closedAt: new Date(),
        closedBy: ctx.user.id,
      })
      .where(eq(accountingPeriods.id, existing.id))
      .returning();

    await recordAudit(txDb, {
      workspaceId: ctx.workspace.id,
      companyId: existing.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: overrideUsed ? "PERIOD_CLOSED_OVERRIDE" : "PERIOD_CLOSED",
      entityType: "period",
      entityId: existing.id,
      summary: overrideUsed
        ? `Período "${existing.name}" fechado com autorização excepcional de Administrador (${evaluation.blockers.length} pendência(s)). Motivo: ${cleanOverrideReason}`
        : `Período "${existing.name}" fechado. Novos lançamentos e alterações ficaram bloqueados.`,
      before: { status: existing.status },
      after: {
        status: updated.status,
        closedAt: updated.closedAt,
        overrideUsed,
        overrideReason: cleanOverrideReason,
        overriddenBlockers: overrideUsed ? evaluation.blockers : [],
      },
    });

    return updated;
  });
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

  const cleanReason = reason.trim();
  if (cleanReason.length < 10) {
    throw new ValidationError(
      "O motivo da reabertura é obrigatório e deve ter pelo menos 10 caracteres."
    );
  }

  const [updated] = await db
    .update(accountingPeriods)
    .set({
      status: "OPEN",
      reopenedAt: new Date(),
      reopenedBy: ctx.user.id,
      reopenReason: cleanReason,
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
    summary: `Período "${existing.name}" reaberto por ${ctx.user.name}. Motivo: ${cleanReason}`,
    before: { status: existing.status, closedAt: existing.closedAt },
    after: { status: updated.status, reopenedAt: updated.reopenedAt, reopenReason: cleanReason },
  });

  return updated;
}

// ============================================================================
// PLANO DE CONTAS CONFIGURÁVEL & DIÁRIOS & MODELOS
// ============================================================================

export async function listAccounts(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const rows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, companyId)))
    .orderBy(asc(accounts.code));
  return rows.sort((a, b) => comparePgcCodes(a.code, b.code));
}

export async function getCompanyChartMeta(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const [comp] = await db
    .select({
      id: companies.id,
      sectorRegime: companies.sectorRegime,
      chartVersionId: companies.chartVersionId,
    })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);

  if (!comp?.chartVersionId) {
    return {
      sectorRegime: comp?.sectorRegime ?? "COMMERCIAL_PGC",
      chartVersion: null,
    };
  }

  const [cv] = await db
    .select()
    .from(chartVersions)
    .where(eq(chartVersions.id, comp.chartVersionId))
    .limit(1);

  return {
    sectorRegime: comp.sectorRegime,
    chartVersion: cv ?? null,
  };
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
    postingPolicy?: PostingPolicy;
    postingPolicyValidated?: boolean;
    notes?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "configurar o plano de contas");
  await assertCompanyAccess(db, ctx, input.companyId);

  const cleanCode = input.code.trim();
  const inferred = inferAccountHierarchy(cleanCode);
  const resolvedParent = input.parentCode?.trim() || inferred.parentCode || null;

  if (resolvedParent) {
    const [parentRow] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.workspaceId, ctx.workspace.id),
          eq(accounts.companyId, input.companyId),
          eq(accounts.code, resolvedParent)
        )
      )
      .limit(1);
    if (!parentRow && input.parentCode?.trim()) {
      throw new ValidationError(
        `A conta-pai indicada ("${resolvedParent}") não existe nesta empresa.`
      );
    }
  }

  const [acc] = await db
    .insert(accounts)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      chartVersionId: null,
      code: cleanCode,
      name: input.name.trim(),
      classCode: inferred.classCode,
      level: inferred.level,
      type: input.type,
      normalBalance: input.normalBalance,
      parentCode: resolvedParent,
      isOfficial: false,
      postingPolicy: input.postingPolicy ?? "UNVALIDATED",
      postingPolicyValidated: input.postingPolicyValidated ?? false,
      sourceReference: "Extensão interna do escritório",
      isActive: true,
      validationStatus: "VALIDATED",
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
    summary: `Subconta/extensão ${acc.code} — ${acc.name} adicionada ao plano de contas.`,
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
    postingPolicy?: PostingPolicy;
    postingPolicyValidated?: boolean;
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

  const isPlaceholder = isPgcPlaceholderAccount(existing.code, existing.name);
  if (
    existing.isOfficial &&
    !isPlaceholder &&
    input.name !== undefined &&
    input.name.trim() !== existing.name
  ) {
    throw new ConflictError(
      `A conta ${existing.code} pertence ao catálogo oficial do PGC. Para personalizações internas, crie uma subconta auxiliar (ex.: ${existing.code}.1) sem alterar a designação oficial.`
    );
  }

  // Impedir desactivar uma conta AGGREGATION enquanto tiver subcontas activas ou lançamentos publicados no exercício
  if (input.isActive === false && existing.postingPolicy === "AGGREGATION") {
    const companyAccs = await db
      .select({ id: accounts.id, code: accounts.code, parentCode: accounts.parentCode, isActive: accounts.isActive })
      .from(accounts)
      .where(
        and(
          eq(accounts.workspaceId, ctx.workspace.id),
          eq(accounts.companyId, existing.companyId)
        )
      );

    const activeChildren = companyAccs.filter(
      (a) =>
        a.id !== existing.id &&
        a.isActive &&
        (a.parentCode === existing.code ||
          a.code.startsWith(`${existing.code}.`) ||
          (existing.code.length === 1 && a.code.startsWith(existing.code)))
    );

    if (activeChildren.length > 0) {
      throw new ConflictError(
        `Não é possível desactivar a conta integradora ${existing.code} (${existing.name}) enquanto existirem ${activeChildren.length} subconta(s) activa(s) associada(s).`
      );
    }

    const subtreeIds = companyAccs
      .filter(
        (a) =>
          a.id === existing.id ||
          a.parentCode === existing.code ||
          a.code.startsWith(`${existing.code}.`) ||
          (existing.code.length === 1 && a.code.startsWith(existing.code))
      )
      .map((a) => a.id);

    if (subtreeIds.length > 0) {
      const [postedUsage] = await db
        .select({ n: sql<number>`COUNT(*)` })
        .from(journalEntryLines)
        .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
        .where(
          and(
            eq(journalEntries.workspaceId, ctx.workspace.id),
            eq(journalEntries.companyId, existing.companyId),
            inArray(journalEntries.status, ["POSTED", "REVERSED"]),
            inArray(journalEntryLines.accountId, subtreeIds)
          )
        );
      if (Number(postedUsage?.n ?? 0) > 0) {
        throw new ConflictError(
          `Não é possível desactivar a conta integradora ${existing.code} (${existing.name}) porque existem movimentos publicados nas suas subcontas.`
        );
      }
    }
  }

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
      ...(input.postingPolicy !== undefined ? { postingPolicy: input.postingPolicy } : {}),
      ...(input.postingPolicyValidated !== undefined
        ? { postingPolicyValidated: input.postingPolicyValidated }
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

  const [journal] = await db
    .select({ id: journals.id })
    .from(journals)
    .where(
      and(
        eq(journals.id, input.journalId),
        eq(journals.companyId, input.companyId),
        eq(journals.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!journal) {
    throw new ValidationError("O diário seleccionado não pertence a esta empresa.");
  }

  const uniqueAccIds = [...new Set(input.lines.map((l) => l.accountId))];
  if (uniqueAccIds.length > 0) {
    const accRows = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.workspaceId, ctx.workspace.id),
          eq(accounts.companyId, input.companyId),
          inArray(accounts.id, uniqueAccIds)
        )
      );
    if (accRows.length !== uniqueAccIds.length) {
      throw new ValidationError("Uma ou mais contas do modelo não pertencem a esta empresa.");
    }
  }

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

const OPERATIONAL_FISCAL_SUBACCOUNTS = [
  { code: "34.1.1", name: "Imposto Industrial — Liquidação do Exercício", parentCode: "34.1", type: "MIXED", normalBalance: "MIXED" },
  { code: "34.1.2", name: "Imposto Industrial — Pagamento Provisório (2%)", parentCode: "34.1", type: "ASSET", normalBalance: "DEBIT" },
  { code: "34.1.3", name: "Imposto Industrial — Retenção na Fonte Suportada (6,5%)", parentCode: "34.1", type: "ASSET", normalBalance: "DEBIT" },
  { code: "34.1.4", name: "Imposto Industrial — Retenção na Fonte a Entregar (6,5%)", parentCode: "34.1", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.3.1", name: "IRT — Grupo A (Trabalhadores por Conta de Outrem)", parentCode: "34.3", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.3.2", name: "IRT — Grupo B/C (Prestação de Serviços / Independentes)", parentCode: "34.3", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.5.3.1.1", name: "IVA Liquidado — Operações Gerais (14%)", parentCode: "34.5.3.1", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.5.3.1.2", name: "IVA Liquidado — Taxa Reduzida (7%)", parentCode: "34.5.3.1", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.5.3.1.3", name: "IVA Liquidado — Bens Alimentares/Indústria (5%)", parentCode: "34.5.3.1", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.5.3.1.4", name: "IVA Liquidado — Regime Especial de Cabinda (1%)", parentCode: "34.5.3.1", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.5.6.2", name: "IVA a Pagar — IVA Cativo a Entregar ao Estado", parentCode: "34.5.6", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.5.7.2", name: "IVA a Recuperar — IVA Cativo Retido por Clientes", parentCode: "34.5.7", type: "ASSET", normalBalance: "DEBIT" },
  { code: "34.9.1", name: "Segurança Social — INSS a Pagar (3% + 8%)", parentCode: "34.9", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "34.9.2", name: "Imposto Predial (Rendas 15%) e IAC / Imposto de Selo a Pagar", parentCode: "34.9", type: "LIABILITY", normalBalance: "CREDIT" },
  { code: "75.3.1.2", name: "IVA Não Dedutível (Custo Fiscal)", parentCode: "75.3.1", type: "EXPENSE", normalBalance: "DEBIT" },
] as const;

/**
 * Provisiona de forma idempotente as subcontas fiscais operacionais de Angola (2026)
 * como extensões configuráveis (`isOfficial: false`, `postingPolicy: "POSTABLE"`),
 * sem nunca alterar o catálogo oficial PGCA.
 */
export async function ensureOperationalFiscalSubaccounts(
  db: AppDb,
  workspaceId: string,
  companyId: string
): Promise<{ createdCodes: string[] }> {
  const existing = await db
    .select({ code: accounts.code })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, workspaceId), eq(accounts.companyId, companyId)));
  const existingSet = new Set(existing.map((a) => a.code));

  const createdCodes: string[] = [];
  for (const sub of OPERATIONAL_FISCAL_SUBACCOUNTS) {
    if (existingSet.has(sub.code)) continue;
    const classCode = sub.code.split(".")[0] ?? "3";
    const level = sub.code.split(".").length + 1;
    await db
      .insert(accounts)
      .values({
        workspaceId,
        companyId,
        code: sub.code,
        name: sub.name,
        classCode,
        level,
        type: sub.type,
        normalBalance: sub.normalBalance,
        parentCode: sub.parentCode,
        isOfficial: false,
        postingPolicy: "POSTABLE",
        postingPolicyValidated: true,
        sourceReference: "Extensão operacional fiscal Angola 2026 (Somaqui)",
        isActive: true,
        validationStatus: "VALIDATED",
        notes: "Subconta operacional criada automaticamente para apuramentos fiscais de Angola.",
      })
      .onConflictDoNothing();
    createdCodes.push(sub.code);
  }
  return { createdCodes };
}
