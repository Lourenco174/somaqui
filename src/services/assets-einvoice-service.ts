import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  einvoiceBatches,
  einvoiceSeries,
  fixedAssetDepreciations,
  fixedAssetDisposalEvents,
  fixedAssets,
  inventoryItems,
  journalEntries,
  journals,
} from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { comparePgcCodes } from "@/lib/pgc-catalog";
import { recordAudit } from "./audit";
import { closePeriod } from "./company-service";
import {
  createAndPostJournalEntry,
  createJournalEntry,
  postJournalEntry,
  reverseJournalEntry,
} from "./ledger-service";
import {
  applyBps,
  getActiveTaxRuleSet,
  type FixedAssetsRuleSet,
} from "./tax-rules-service";

// ============================================================================
// 1. ACTIVOS FIXOS / IMOBILIZADO (Decreto Presidencial n.º 207/15)
// ============================================================================

export const FIXED_ASSET_DISPOSAL_REASONS = [
  "SALE",
  "CASUALTY",
  "OBSOLESCENCE",
  "DONATION",
  "OTHER",
] as const;
export type FixedAssetDisposalReason = (typeof FIXED_ASSET_DISPOSAL_REASONS)[number];

export const DISPOSAL_REASON_LABELS: Record<FixedAssetDisposalReason, string> = {
  SALE: "Venda",
  CASUALTY: "Sinistro",
  OBSOLESCENCE: "Obsolescência",
  DONATION: "Doação",
  OTHER: "Outro",
};

export const DISPOSAL_PROCEEDS_ACCOUNT_KINDS = ["BANK", "CASH", "CLIENTS"] as const;
export type DisposalProceedsAccountKind = (typeof DISPOSAL_PROCEEDS_ACCOUNT_KINDS)[number];

export interface FixedAssetAccountConfig {
  tangibleAssetCode?: string;
  intangibleAssetCode?: string;
  tangibleAccumDeprCode?: string;
  intangibleAccumDeprCode?: string;
  tangibleDeprExpenseCode?: string;
  intangibleDeprExpenseCode?: string;
  cashAccountCode?: string;
  bankAccountCode?: string;
  clientsAccountCode?: string;
  disposalGainTangibleCode?: string;
  disposalGainIntangibleCode?: string;
  disposalLossSaleTangibleCode?: string;
  disposalLossSaleIntangibleCode?: string;
  disposalLossWriteOffCode?: string;
  disposalLossCasualtyCode?: string;
  disposalGainCasualtyCode?: string;
}

export const DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG: Required<FixedAssetAccountConfig> = {
  tangibleAssetCode: "11.5",
  intangibleAssetCode: "12.3",
  tangibleAccumDeprCode: "18.1.5",
  intangibleAccumDeprCode: "18.2.3",
  tangibleDeprExpenseCode: "73.1.5",
  intangibleDeprExpenseCode: "73.2.3",
  cashAccountCode: "45.1.1",
  bankAccountCode: "43.1.1",
  clientsAccountCode: "37.2.1",
  disposalGainTangibleCode: "68.3.1",
  disposalGainIntangibleCode: "68.3.2",
  disposalLossSaleTangibleCode: "78.3.1",
  disposalLossSaleIntangibleCode: "78.3.2",
  disposalLossWriteOffCode: "78.3.3",
  disposalLossCasualtyCode: "79.4",
  disposalGainCasualtyCode: "69.4",
};

export const CATEGORY_PGCA_DEFAULTS: Record<
  string,
  { isIntangible: boolean; assetCode: string; accumDeprCode: string; deprExpenseCode: string }
> = {
  "G-01": { isIntangible: false, assetCode: "11.2.1.2", accumDeprCode: "18.1.2", deprExpenseCode: "73.1.2" },
  "G-02": { isIntangible: false, assetCode: "11.2.1.1", accumDeprCode: "18.1.2", deprExpenseCode: "73.1.2" },
  "G-03": { isIntangible: false, assetCode: "11.2.3", accumDeprCode: "18.1.2", deprExpenseCode: "73.1.2" },
  "G-04": { isIntangible: false, assetCode: "11.3.1", accumDeprCode: "18.1.3", deprExpenseCode: "73.1.3" },
  "G-05": { isIntangible: false, assetCode: "11.3.2", accumDeprCode: "18.1.3", deprExpenseCode: "73.1.3" },
  "G-06": { isIntangible: false, assetCode: "11.5", accumDeprCode: "18.1.5", deprExpenseCode: "73.1.5" },
  "G-07": { isIntangible: true, assetCode: "12.3", accumDeprCode: "18.2.3", deprExpenseCode: "73.2.3" },
  "G-08": { isIntangible: false, assetCode: "11.5", accumDeprCode: "18.1.5", deprExpenseCode: "73.1.5" },
  "G-09": { isIntangible: false, assetCode: "11.4", accumDeprCode: "18.1.4", deprExpenseCode: "73.1.4" },
  "G-10": { isIntangible: false, assetCode: "11.4", accumDeprCode: "18.1.4", deprExpenseCode: "73.1.4" },
  "G-11": { isIntangible: false, assetCode: "11.3.1", accumDeprCode: "18.1.3", deprExpenseCode: "73.1.3" },
  "G-12": { isIntangible: true, assetCode: "12.4", accumDeprCode: "18.2.4", deprExpenseCode: "73.2.4" },
};

const RELEVANT_ASSET_PREFIXES = ["11", "12", "18", "31", "37", "43", "45", "68", "69", "73", "78", "79"];

type CompanyAccountRow = typeof accounts.$inferSelect;

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizePlainPt(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function formatDisposalReasonLabel(reason?: string | null, detail?: string | null): string {
  if (!reason) return "—";
  const base = DISPOSAL_REASON_LABELS[reason as FixedAssetDisposalReason] ?? reason;
  const trimmed = (detail ?? "").trim();
  if (!trimmed) return base;
  if (reason === "OTHER") return trimmed;
  const normBase = normalizePlainPt(base);
  const normDetail = normalizePlainPt(trimmed);
  if (
    normDetail === normBase ||
    normDetail.startsWith(`${normBase} `) ||
    normDetail.startsWith(`${normBase}:`) ||
    normDetail.startsWith(`${normBase} -`) ||
    normDetail.startsWith(`${normBase} —`)
  ) {
    return trimmed;
  }
  return `${base}: ${trimmed}`;
}

function formatDisposalResultLineDescription(
  kind: "GAIN" | "LOSS",
  reason: FixedAssetDisposalReason,
  proceedsMinor: number,
  assetCode: string
): string {
  if (kind === "LOSS") {
    if (reason === "SALE" || proceedsMinor > 0) return `Menos-valia na venda — ${assetCode}`;
    if (reason === "CASUALTY") return `Perda por sinistro — ${assetCode}`;
    return `Menos-valia no abate — ${assetCode}`;
  }
  if (reason === "SALE" || proceedsMinor > 0) return `Mais-valia na venda — ${assetCode}`;
  if (reason === "CASUALTY") return `Ganho em sinistro — ${assetCode}`;
  return `Mais-valia no abate — ${assetCode}`;
}

function formatPtMonthList(labels: string[]): string {
  if (labels.length === 0) return "";
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} e ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")} e ${labels[labels.length - 1]}`;
}

/**
 * Regra de amortização proporcional aos dias decorridos no mês do abate (pro-rata temporis mensal):
 * - Se `startUseDate` e `disposalDate` estiverem no mesmo mês: `elapsedDays = max(1, disposalDay - startUseDay + 1)`.
 * - Caso contrário: `elapsedDays = disposalDay` (dias 1..disposalDay inclusive).
 * - Quota proporcional = `min(remaining, round(fullMonthly * elapsedDays / daysInMonth))`.
 */
export function calculateDisposalProRataDepreciation(input: {
  acquisitionCostMinor: number;
  residualValueMinor: number;
  accumulatedDeprMinor: number;
  accountingRateBps: number;
  fiscalMaxRateBps: number;
  startUseDate: string;
  disposalDate: string;
}) {
  const depreciableBase = Math.max(0, input.acquisitionCostMinor - input.residualValueMinor);
  const remaining = Math.max(0, depreciableBase - input.accumulatedDeprMinor);

  if (remaining <= 0 || input.startUseDate > input.disposalDate) {
    return {
      amountMinor: 0,
      fiscalAllowedMinor: 0,
      excessMinor: 0,
      elapsedDays: 0,
      daysInMonth: 0,
      fullMonthlyAccountingMinor: 0,
    };
  }

  const [y, m, disposalDay] = input.disposalDate.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const sameMonthAsStart = input.startUseDate.slice(0, 7) === input.disposalDate.slice(0, 7);
  const startUseDay = sameMonthAsStart ? Number(input.startUseDate.slice(8, 10)) : 1;
  const elapsedDays = Math.max(1, Math.min(daysInMonth, disposalDay - startUseDay + 1));

  const fullMonthlyAccountingMinor = Math.round(
    applyBps(depreciableBase, input.accountingRateBps) / 12
  );
  const fullMonthlyFiscalMinor = Math.round(
    applyBps(depreciableBase, input.fiscalMaxRateBps) / 12
  );

  const amountMinor = Math.min(
    remaining,
    Math.round((fullMonthlyAccountingMinor * elapsedDays) / daysInMonth)
  );
  const fiscalAllowedMinor = Math.min(
    remaining,
    Math.round((fullMonthlyFiscalMinor * elapsedDays) / daysInMonth)
  );
  const excessMinor = Math.max(0, amountMinor - fiscalAllowedMinor);

  return {
    amountMinor,
    fiscalAllowedMinor,
    excessMinor,
    elapsedDays,
    daysInMonth,
    fullMonthlyAccountingMinor,
  };
}

function normalizeAccountConfig(raw: unknown): FixedAssetAccountConfig {
  if (!raw || typeof raw !== "object") return {};
  const src = raw as Record<string, unknown>;
  const out: FixedAssetAccountConfig = {};
  for (const key of Object.keys(DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG) as Array<
    keyof FixedAssetAccountConfig
  >) {
    const val = src[key];
    if (typeof val === "string" && val.trim().length > 0) {
      out[key] = val.trim();
    }
  }
  return out;
}

function getPostableAccountsSorted(allAccounts: CompanyAccountRow[]): CompanyAccountRow[] {
  return allAccounts
    .filter((a) => a.isActive && a.postingPolicy !== "AGGREGATION")
    .sort((a, b) => comparePgcCodes(a.code, b.code));
}

function resolveAccountByCandidates(
  postable: CompanyAccountRow[],
  candidates: Array<string | undefined>,
  label: string,
  required = true
): CompanyAccountRow | null {
  const byCode = new Map(postable.map((a) => [a.code, a]));
  for (const cand of candidates) {
    if (!cand) continue;
    const exact = byCode.get(cand);
    if (exact) return exact;
  }
  for (const cand of candidates) {
    if (!cand) continue;
    const byPrefix = postable.find((a) => a.code.startsWith(`${cand}.`));
    if (byPrefix) return byPrefix;
  }
  if (required) {
    const first = candidates.find(Boolean) ?? "PGCA";
    throw new ValidationError(
      `Conta PGCA necessária para "${label}" não encontrada ou inactiva/agregadora (esperado: ${first}). Configure o mapeamento em Activos Fixos > Configuração de Contas PGCA.`
    );
  }
  return null;
}

function resolveCategoryAccounts(
  postable: CompanyAccountRow[],
  config: FixedAssetAccountConfig,
  categoryCode: string,
  explicit?: {
    assetAccountId?: string | null;
    accumDeprAccountId?: string | null;
    deprExpenseAccountId?: string | null;
  },
  required = true
) {
  const byId = new Map(postable.map((a) => [a.id, a]));
  const catDefaults = CATEGORY_PGCA_DEFAULTS[categoryCode] ?? CATEGORY_PGCA_DEFAULTS["G-08"];
  const isIntangible = catDefaults.isIntangible;

  const assetAccount =
    (explicit?.assetAccountId ? byId.get(explicit.assetAccountId) : undefined) ??
    resolveAccountByCandidates(
      postable,
      [
        catDefaults.assetCode,
        isIntangible ? config.intangibleAssetCode : config.tangibleAssetCode,
        isIntangible
          ? DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.intangibleAssetCode
          : DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.tangibleAssetCode,
        isIntangible ? "12" : "11",
      ],
      `Conta do activo (${categoryCode})`,
      required
    );

  const accumDeprAccount =
    (explicit?.accumDeprAccountId ? byId.get(explicit.accumDeprAccountId) : undefined) ??
    resolveAccountByCandidates(
      postable,
      [
        catDefaults.accumDeprCode,
        isIntangible ? config.intangibleAccumDeprCode : config.tangibleAccumDeprCode,
        isIntangible
          ? DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.intangibleAccumDeprCode
          : DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.tangibleAccumDeprCode,
        isIntangible ? "18.2" : "18.1",
      ],
      `Amortização acumulada (${categoryCode})`,
      required
    );

  const deprExpenseAccount =
    (explicit?.deprExpenseAccountId ? byId.get(explicit.deprExpenseAccountId) : undefined) ??
    resolveAccountByCandidates(
      postable,
      [
        catDefaults.deprExpenseCode,
        isIntangible ? config.intangibleDeprExpenseCode : config.tangibleDeprExpenseCode,
        isIntangible
          ? DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.intangibleDeprExpenseCode
          : DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.tangibleDeprExpenseCode,
        isIntangible ? "73.2" : "73.1",
      ],
      `Gasto de amortização (${categoryCode})`,
      required
    );

  return { isIntangible, assetAccount, accumDeprAccount, deprExpenseAccount };
}

function buildEffectiveAccountConfigSummary(
  postable: CompanyAccountRow[],
  rawConfig: FixedAssetAccountConfig
) {
  const entries: Record<
    keyof FixedAssetAccountConfig,
    { code: string; name: string | null; accountId: string | null; configuredCode: string | null }
  > = {} as any;

  const fallbacks: Partial<Record<keyof FixedAssetAccountConfig, string[]>> = {
    tangibleAssetCode: ["11.5", "11"],
    intangibleAssetCode: ["12.3", "12"],
    tangibleAccumDeprCode: ["18.1.5", "18.1"],
    intangibleAccumDeprCode: ["18.2.3", "18.2"],
    tangibleDeprExpenseCode: ["73.1.5", "73.1"],
    intangibleDeprExpenseCode: ["73.2.3", "73.2"],
    cashAccountCode: ["45.1.1", "45.1", "45"],
    bankAccountCode: ["43.1.1", "43.1", "43"],
    clientsAccountCode: ["37.2.1", "31.1.2.1", "31.1"],
    disposalGainTangibleCode: ["68.3.1", "68.3"],
    disposalGainIntangibleCode: ["68.3.2", "68.3.1", "68.3"],
    disposalLossSaleTangibleCode: ["78.3.1", "78.3"],
    disposalLossSaleIntangibleCode: ["78.3.2", "78.3.1", "78.3"],
    disposalLossWriteOffCode: ["78.3.3", "78.3"],
    disposalLossCasualtyCode: ["79.4", "78.3.3"],
    disposalGainCasualtyCode: ["69.4", "68.3.1"],
  };

  for (const key of Object.keys(DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG) as Array<
    keyof FixedAssetAccountConfig
  >) {
    const configuredCode = rawConfig[key] ?? null;
    const defaultCode = DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG[key];
    const resolved = resolveAccountByCandidates(
      postable,
      [configuredCode ?? undefined, defaultCode, ...(fallbacks[key] ?? [])],
      key,
      false
    );
    entries[key] = {
      code: resolved?.code ?? configuredCode ?? defaultCode,
      name: resolved?.name ?? null,
      accountId: resolved?.id ?? null,
      configuredCode,
    };
  }
  return entries;
}

async function resolveDefaultJournalForAssets(
  db: AppDb,
  workspaceId: string,
  companyId: string
) {
  const activeJournals = await db
    .select()
    .from(journals)
    .where(
      and(
        eq(journals.companyId, companyId),
        eq(journals.workspaceId, workspaceId),
        eq(journals.isActive, true)
      )
    )
    .orderBy(asc(journals.code));

  const preferredCodes = ["DIV", "OD", "GERAL", "OP"];
  for (const code of preferredCodes) {
    const found = activeJournals.find((j) => j.code.toUpperCase() === code);
    if (found) return found;
  }
  return activeJournals[0] ?? null;
}

async function loadCompanyAccountConfig(
  db: AppDb,
  workspaceId: string,
  companyId: string
): Promise<FixedAssetAccountConfig> {
  const [row] = await db
    .select({ fixedAssetAccountConfig: companies.fixedAssetAccountConfig })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)))
    .limit(1);
  return normalizeAccountConfig(row?.fixedAssetAccountConfig);
}

export async function getFixedAssetAccountConfig(
  db: AppDb,
  ctx: AuthContext,
  companyId: string
) {
  await assertCompanyAccess(db, ctx, companyId);
  const [allAccounts, rawConfig] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, companyId))),
    loadCompanyAccountConfig(db, ctx.workspace.id, companyId),
  ]);
  const postable = getPostableAccountsSorted(allAccounts);
  return {
    accountConfig: rawConfig,
    defaults: DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG,
    effectiveAccountConfig: buildEffectiveAccountConfigSummary(postable, rawConfig),
  };
}

export async function updateFixedAssetAccountConfig(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  input: FixedAssetAccountConfig
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "configurar contas PGCA de activos fixos");
  await assertCompanyAccess(db, ctx, companyId);
  const [allAccounts, beforeConfig] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, companyId))),
    loadCompanyAccountConfig(db, ctx.workspace.id, companyId),
  ]);
  const byCode = new Map(allAccounts.map((a) => [a.code, a]));

  const nextConfig: FixedAssetAccountConfig = {};
  for (const key of Object.keys(DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG) as Array<
    keyof FixedAssetAccountConfig
  >) {
    const val = input[key];
    if (val === undefined || val === null || val.trim() === "") continue;
    const code = val.trim();
    const acc = byCode.get(code);
    if (!acc) {
      throw new ValidationError(`A conta PGCA "${code}" não existe no plano de contas desta empresa.`);
    }
    if (!acc.isActive) {
      throw new ValidationError(`A conta PGCA "${code}" (${acc.name}) está inactiva.`);
    }
    if (acc.postingPolicy === "AGGREGATION") {
      throw new ValidationError(
        `A conta PGCA "${code}" (${acc.name}) é uma conta de agregação e não permite lançamentos directos.`
      );
    }
    nextConfig[key] = code;
  }

  await db
    .update(companies)
    .set({ fixedAssetAccountConfig: nextConfig, updatedAt: new Date() })
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, ctx.workspace.id)));

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "FIXED_ASSET_ACCOUNT_CONFIG_UPDATED",
    entityType: "company",
    entityId: companyId,
    summary: "Configuração de contas PGCA para activos fixos e abates actualizada.",
    before: beforeConfig,
    after: nextConfig,
  });

  const postable = getPostableAccountsSorted(allAccounts);
  return {
    accountConfig: nextConfig,
    defaults: DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG,
    effectiveAccountConfig: buildEffectiveAccountConfigSummary(postable, nextConfig),
  };
}

export async function listFixedAssetCategories(db: AppDb, caeCode?: string) {
  const ruleSet = await getActiveTaxRuleSet<FixedAssetsRuleSet>(db, "FIXED_ASSETS");
  const cae2 = (caeCode ?? "").trim().slice(0, 2);
  const categories = ruleSet.rules.categories.map((c) => {
    const prefixes = c.caePrefix.split(",").map((p) => p.trim());
    const matchesCae = !cae2 || prefixes.includes("*") || prefixes.includes(cae2);
    return { ...c, matchesCae };
  });
  return {
    versionLabel: ruleSet.versionLabel,
    legalReference: ruleSet.legalReference,
    categories,
  };
}

export async function createFixedAsset(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    assetCode: string;
    description: string;
    caeCode?: string;
    categoryCode: string;
    assetAccountId?: string | null;
    accumDeprAccountId?: string | null;
    deprExpenseAccountId?: string | null;
    acquisitionDate: string;
    startUseDate: string;
    acquisitionCostMinor: number;
    residualValueMinor?: number;
    accountingRateBps?: number;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "registar activo fixo");
  await assertCompanyAccess(db, ctx, input.companyId);
  if (input.acquisitionCostMinor <= 0) {
    throw new ValidationError("O custo de aquisição do bem deve ser positivo.");
  }

  const ruleSet = await getActiveTaxRuleSet<FixedAssetsRuleSet>(db, "FIXED_ASSETS", input.acquisitionDate);
  const cat =
    ruleSet.rules.categories.find((c) => c.code === input.categoryCode) ??
    ruleSet.rules.categories[0];

  const fiscalMaxRateBps = cat.maxRateBps;
  const accountingRateBps = input.accountingRateBps ?? fiscalMaxRateBps;

  // Resolver automaticamente contas PGCA por categoria/configuração quando não informadas
  const [coAccounts, config] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, input.companyId))),
    loadCompanyAccountConfig(db, ctx.workspace.id, input.companyId),
  ]);
  const postable = getPostableAccountsSorted(coAccounts);
  const resolved = resolveCategoryAccounts(
    postable,
    config,
    cat.code,
    {
      assetAccountId: input.assetAccountId,
      accumDeprAccountId: input.accumDeprAccountId,
      deprExpenseAccountId: input.deprExpenseAccountId,
    },
    false
  );

  const [asset] = await db
    .insert(fixedAssets)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      assetCode: input.assetCode.trim().toUpperCase(),
      description: input.description.trim(),
      caeCode: input.caeCode?.trim() ?? "",
      categoryCode: cat.code,
      assetAccountId: input.assetAccountId ?? resolved.assetAccount?.id ?? null,
      accumDeprAccountId: input.accumDeprAccountId ?? resolved.accumDeprAccount?.id ?? null,
      deprExpenseAccountId: input.deprExpenseAccountId ?? resolved.deprExpenseAccount?.id ?? null,
      acquisitionDate: input.acquisitionDate,
      startUseDate: input.startUseDate,
      acquisitionCostMinor: input.acquisitionCostMinor,
      residualValueMinor: input.residualValueMinor ?? 0,
      accountingRateBps,
      fiscalMaxRateBps,
      accumulatedDeprMinor: 0,
      status: "ACTIVE",
      createdBy: ctx.user.id,
    })
    .returning();

  const fiscalWarning =
    accountingRateBps > fiscalMaxRateBps
      ? `Alerta fiscal (DP 207/15): taxa contabilística (${(accountingRateBps / 100).toFixed(2)}%) excede o limite fiscal máximo (${(fiscalMaxRateBps / 100).toFixed(2)}%). O excedente será acrescido automaticamente no Imposto Industrial.`
      : null;

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "FIXED_ASSET_CREATED",
    entityType: "fixed_asset",
    entityId: asset.id,
    summary: `Activo fixo ${asset.assetCode} — ${asset.description} (${formatKz(asset.acquisitionCostMinor)}) registado.`,
    after: {
      assetCode: asset.assetCode,
      categoryCode: cat.code,
      accountingRateBps,
      fiscalMaxRateBps,
      assetAccountCode: resolved.assetAccount?.code ?? null,
      accumDeprAccountCode: resolved.accumDeprAccount?.code ?? null,
      deprExpenseAccountCode: resolved.deprExpenseAccount?.code ?? null,
    },
  });

  return { asset, fiscalWarning };
}

export async function updateFixedAsset(
  db: AppDb,
  ctx: AuthContext,
  assetId: string,
  input: {
    description?: string;
    caeCode?: string;
    categoryCode?: string;
    residualValueMinor?: number;
    accountingRateBps?: number;
    assetAccountId?: string | null;
    accumDeprAccountId?: string | null;
    deprExpenseAccountId?: string | null;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "editar activo fixo");
  const [asset] = await db
    .select()
    .from(fixedAssets)
    .where(and(eq(fixedAssets.id, assetId), eq(fixedAssets.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!asset) throw new NotFoundError("Activo fixo não encontrado.");
  await assertCompanyAccess(db, ctx, asset.companyId);

  if (asset.status === "DISPOSED") {
    throw new ConflictError("Este activo fixo já foi abatido e não pode ser editado.");
  }

  let fiscalMaxRateBps = asset.fiscalMaxRateBps;
  const nextCategory = input.categoryCode ?? asset.categoryCode;
  if (input.categoryCode && input.categoryCode !== asset.categoryCode) {
    const ruleSet = await getActiveTaxRuleSet<FixedAssetsRuleSet>(db, "FIXED_ASSETS", asset.acquisitionDate);
    const cat = ruleSet.rules.categories.find((c) => c.code === input.categoryCode);
    if (cat) fiscalMaxRateBps = cat.maxRateBps;
  }

  const nextResidual = input.residualValueMinor ?? asset.residualValueMinor;
  if (nextResidual < 0 || nextResidual >= asset.acquisitionCostMinor) {
    throw new ValidationError("O valor residual deve ser >= 0 e inferior ao custo de aquisição.");
  }

  const [updated] = await db
    .update(fixedAssets)
    .set({
      ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      ...(input.caeCode !== undefined ? { caeCode: input.caeCode.trim() } : {}),
      categoryCode: nextCategory,
      fiscalMaxRateBps,
      residualValueMinor: nextResidual,
      ...(input.accountingRateBps !== undefined ? { accountingRateBps: input.accountingRateBps } : {}),
      ...(input.assetAccountId !== undefined ? { assetAccountId: input.assetAccountId } : {}),
      ...(input.accumDeprAccountId !== undefined ? { accumDeprAccountId: input.accumDeprAccountId } : {}),
      ...(input.deprExpenseAccountId !== undefined ? { deprExpenseAccountId: input.deprExpenseAccountId } : {}),
      updatedAt: new Date(),
    })
    .where(eq(fixedAssets.id, asset.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: asset.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "FIXED_ASSET_UPDATED",
    entityType: "fixed_asset",
    entityId: asset.id,
    summary: `Activo fixo ${updated.assetCode} actualizado.`,
    before: {
      description: asset.description,
      categoryCode: asset.categoryCode,
      accountingRateBps: asset.accountingRateBps,
    },
    after: {
      description: updated.description,
      categoryCode: updated.categoryCode,
      accountingRateBps: updated.accountingRateBps,
    },
  });

  return { asset: updated };
}

export async function listFixedAssets(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const [assets, deprs, disposalEvents, allAccounts, accountConfig] = await Promise.all([
    db
      .select()
      .from(fixedAssets)
      .where(and(eq(fixedAssets.workspaceId, ctx.workspace.id), eq(fixedAssets.companyId, companyId)))
      .orderBy(asc(fixedAssets.assetCode)),
    db
      .select()
      .from(fixedAssetDepreciations)
      .where(
        and(
          eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
          eq(fixedAssetDepreciations.companyId, companyId)
        )
      )
      .orderBy(desc(fixedAssetDepreciations.createdAt)),
    db
      .select()
      .from(fixedAssetDisposalEvents)
      .where(
        and(
          eq(fixedAssetDisposalEvents.workspaceId, ctx.workspace.id),
          eq(fixedAssetDisposalEvents.companyId, companyId)
        )
      )
      .orderBy(desc(fixedAssetDisposalEvents.createdAt)),
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, companyId))),
    loadCompanyAccountConfig(db, ctx.workspace.id, companyId),
  ]);

  const postable = getPostableAccountsSorted(allAccounts);
  const effectiveAccountConfig = buildEffectiveAccountConfigSummary(postable, accountConfig);
  const assetCodeById = new Map(assets.map((a) => [a.id, a.assetCode]));
  const assetDescById = new Map(assets.map((a) => [a.id, a.description]));

  const enrichedAssets = assets.map((a) => ({
    ...a,
    netBookValueMinor:
      a.status === "DISPOSED"
        ? 0
        : Math.max(0, a.acquisitionCostMinor - a.accumulatedDeprMinor),
    disposalReasonLabel: formatDisposalReasonLabel(a.disposalReason, a.disposalReasonDetail),
    exceedsFiscalLimit: a.accountingRateBps > a.fiscalMaxRateBps,
  }));

  const nonDisposed = enrichedAssets.filter((a) => a.status !== "DISPOSED");
  const summary = {
    totalCount: enrichedAssets.length,
    activeCount: enrichedAssets.filter((a) => a.status === "ACTIVE").length,
    fullyDepreciatedCount: enrichedAssets.filter((a) => a.status === "FULLY_DEPRECIATED").length,
    disposedCount: enrichedAssets.filter((a) => a.status === "DISPOSED").length,
    activeCostMinor: nonDisposed.reduce((s, a) => s + a.acquisitionCostMinor, 0),
    activeAccumDeprMinor: nonDisposed.reduce((s, a) => s + a.accumulatedDeprMinor, 0),
    activeNetBookValueMinor: nonDisposed.reduce((s, a) => s + a.netBookValueMinor, 0),
  };

  return {
    assets: enrichedAssets,
    summary,
    depreciations: deprs,
    disposalEvents: disposalEvents.map((ev) => ({
      ...ev,
      assetCode: assetCodeById.get(ev.assetId) ?? "",
      assetDescription: assetDescById.get(ev.assetId) ?? "",
      reasonLabel: formatDisposalReasonLabel(ev.reason, ev.reasonDetail),
    })),
    accountConfig,
    effectiveAccountConfig,
    postableAccounts: postable
      .filter((a) => RELEVANT_ASSET_PREFIXES.some((p) => a.code === p || a.code.startsWith(`${p}.`)))
      .map((a) => ({ id: a.id, code: a.code, name: a.name })),
  };
}

/**
 * Executa amortização mensal automática de todos os bens activos e cria rascunho contabilístico 73.x -> 18.x
 */
export async function runMonthlyDepreciationDraft(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "executar amortizações mensais");
  await assertCompanyAccess(db, ctx, params.companyId);

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, params.periodId),
        eq(accountingPeriods.companyId, params.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!period) throw new NotFoundError("Período não encontrado.");
  if (period.status === "CLOSED") throw new ConflictError("Período fechado.");

  const activeAssets = await db
    .select()
    .from(fixedAssets)
    .where(
      and(
        eq(fixedAssets.workspaceId, ctx.workspace.id),
        eq(fixedAssets.companyId, params.companyId),
        eq(fixedAssets.status, "ACTIVE")
      )
    );

  const existingDeprs = await db
    .select()
    .from(fixedAssetDepreciations)
    .where(
      and(
        eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
        eq(fixedAssetDepreciations.companyId, params.companyId),
        eq(fixedAssetDepreciations.periodId, params.periodId),
        eq(fixedAssetDepreciations.isReversed, false)
      )
    );
  const alreadyDone = new Set(existingDeprs.map((d) => d.assetId));

  const [coAccounts, config] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, params.companyId))),
    loadCompanyAccountConfig(db, ctx.workspace.id, params.companyId),
  ]);
  const postable = getPostableAccountsSorted(coAccounts);
  const journal = await resolveDefaultJournalForAssets(db, ctx.workspace.id, params.companyId);

  const batchItems: Array<{
    asset: (typeof activeAssets)[number];
    amountMinor: number;
    fiscalAllowedMinor: number;
    excessMinor: number;
    deprExpenseAccountId: string | null;
    accumDeprAccountId: string | null;
  }> = [];

  for (const a of activeAssets) {
    if (alreadyDone.has(a.id)) continue;
    if (a.startUseDate > period.endDate) continue;
    const depreciableBase = Math.max(0, a.acquisitionCostMinor - a.residualValueMinor);
    const remaining = Math.max(0, depreciableBase - a.accumulatedDeprMinor);
    if (remaining <= 0) continue;

    const monthlyAccounting = Math.min(remaining, Math.round(applyBps(depreciableBase, a.accountingRateBps) / 12));
    const monthlyFiscal = Math.min(remaining, Math.round(applyBps(depreciableBase, a.fiscalMaxRateBps) / 12));
    const excessMinor = Math.max(0, monthlyAccounting - monthlyFiscal);

    if (monthlyAccounting > 0) {
      const catAccs = resolveCategoryAccounts(
        postable,
        config,
        a.categoryCode,
        {
          assetAccountId: a.assetAccountId,
          accumDeprAccountId: a.accumDeprAccountId,
          deprExpenseAccountId: a.deprExpenseAccountId,
        },
        false
      );
      batchItems.push({
        asset: a,
        amountMinor: monthlyAccounting,
        fiscalAllowedMinor: monthlyFiscal,
        excessMinor,
        deprExpenseAccountId: catAccs.deprExpenseAccount?.id ?? null,
        accumDeprAccountId: catAccs.accumDeprAccount?.id ?? null,
      });
    }
  }

  if (batchItems.length === 0) {
    throw new ValidationError("Não existem bens elegíveis por amortizar neste período.");
  }

  let journalEntryId: string | null = null;
  const allHaveAccounts = batchItems.every((i) => i.deprExpenseAccountId && i.accumDeprAccountId);
  if (journal && allHaveAccounts) {
    const entryLines = batchItems.flatMap((item) => [
      {
        accountId: item.deprExpenseAccountId!,
        description: `Amortização mensal ${item.asset.assetCode} — ${item.asset.description}`,
        debitMinor: item.amountMinor,
        creditMinor: 0,
      },
      {
        accountId: item.accumDeprAccountId!,
        description: `Amortização acumulada ${item.asset.assetCode}`,
        debitMinor: 0,
        creditMinor: item.amountMinor,
      },
    ]);

    const draft = await createJournalEntry(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      journalId: journal.id,
      entryDate: period.endDate,
      description: `Reintegrações e amortizações mensais — ${period.name} (DP 207/15)`,
      lines: entryLines,
    });
    journalEntryId = draft.id;
  }

  for (const item of batchItems) {
    await db.insert(fixedAssetDepreciations).values({
      workspaceId: ctx.workspace.id,
      companyId: params.companyId,
      assetId: item.asset.id,
      periodId: params.periodId,
      amountMinor: item.amountMinor,
      fiscalAllowedMinor: item.fiscalAllowedMinor,
      excessNonDeductibleMinor: item.excessMinor,
      journalEntryId,
      isDisposalProRata: false,
      isReversed: false,
    });

    const newAccum = item.asset.accumulatedDeprMinor + item.amountMinor;
    const depreciableBase = Math.max(0, item.asset.acquisitionCostMinor - item.asset.residualValueMinor);
    await db
      .update(fixedAssets)
      .set({
        accumulatedDeprMinor: newAccum,
        status: newAccum >= depreciableBase ? "FULLY_DEPRECIATED" : "ACTIVE",
        updatedAt: new Date(),
      })
      .where(eq(fixedAssets.id, item.asset.id));
  }

  return {
    processedAssets: batchItems.length,
    totalDepreciationMinor: batchItems.reduce((s, i) => s + i.amountMinor, 0),
    totalExcessNonDeductibleMinor: batchItems.reduce((s, i) => s + i.excessMinor, 0),
    journalEntryId,
  };
}

const MONTH_NAMES_PT_ASSET = [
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

function formatYearMonthPt(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  const label = m >= 1 && m <= 12 ? MONTH_NAMES_PT_ASSET[m - 1] : yearMonth;
  return `${label} de ${y}`;
}

function enumeratePriorYearMonths(startYearMonth: string, endYearMonthExclusive: string): string[] {
  const result: string[] = [];
  if (startYearMonth >= endYearMonthExclusive) return result;
  let [y, m] = startYearMonth.split("-").map(Number);
  const [endY, endM] = endYearMonthExclusive.split("-").map(Number);
  let guard = 0;
  while ((y < endY || (y === endY && m < endM)) && guard < 1200) {
    result.push(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    guard += 1;
  }
  return result;
}

export interface DisposalMissingMonthItem {
  yearMonth: string;
  label: string;
  periodId: string | null;
  periodName: string | null;
  periodStatus: string | null;
  kind: "MISSING" | "DRAFT";
  expectedAmountMinor: number;
  amountMinor: number;
  journalEntryId?: string | null;
  entryNumber?: number | null;
}

export interface DisposalMonthBreakdownItem {
  yearMonth: string;
  label: string;
  periodId: string | null;
  periodName: string | null;
  status: "POSTED" | "DRAFT" | "MISSING" | "DISPOSAL_PRO_RATA";
  amountMinor: number;
  expectedAmountMinor?: number;
  elapsedDays?: number;
  daysInMonth?: number;
  journalEntryId?: string | null;
  entryNumber?: number | null;
}

export interface DisposalDraftDeprItem {
  depreciationId: string;
  periodId: string;
  periodName: string;
  periodStatus: string;
  journalEntryId: string;
  entryNumber: number;
  entryStatus: string;
  amountMinor: number;
}

export interface FixedAssetDisposalInput {
  assetId: string;
  disposalDate: string;
  reason?: FixedAssetDisposalReason;
  reasonDetail?: string;
  disposalProceedsMinor?: number;
  proceedsAccountKind?: DisposalProceedsAccountKind;
  proceedsAccountId?: string | null;
  periodId?: string;
}

async function computeFixedAssetDisposalPlan(
  db: AppDb,
  ctx: AuthContext,
  input: FixedAssetDisposalInput,
  opts: { preview: boolean }
) {
  const [asset] = await db
    .select()
    .from(fixedAssets)
    .where(and(eq(fixedAssets.id, input.assetId), eq(fixedAssets.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!asset) throw new NotFoundError("Activo fixo não encontrado.");

  await assertCompanyAccess(db, ctx, asset.companyId);

  if (asset.status === "DISPOSED") {
    throw new ConflictError(`O activo ${asset.assetCode} já se encontra abatido.`);
  }

  const disposalDate = input.disposalDate.trim();
  if (!isValidIsoDate(disposalDate)) {
    throw new ValidationError("Data do abate inválida. Use o formato AAAA-MM-DD.");
  }
  if (disposalDate < asset.acquisitionDate || disposalDate < asset.startUseDate) {
    throw new ValidationError(
      `A data do abate (${formatDateAO(disposalDate)}) não pode ser anterior à aquisição ou início de uso do bem.`
    );
  }

  const proceedsMinor = input.disposalProceedsMinor ?? 0;
  if (!Number.isInteger(proceedsMinor) || proceedsMinor < 0) {
    throw new ValidationError("O valor de venda deve ser um inteiro exacto em cêntimos maior ou igual a zero.");
  }

  const reason: FixedAssetDisposalReason =
    input.reason ?? (proceedsMinor > 0 ? "SALE" : "OBSOLESCENCE");
  if (!FIXED_ASSET_DISPOSAL_REASONS.includes(reason)) {
    throw new ValidationError("Motivo de abate inválido.");
  }
  const reasonDetail = (input.reasonDetail ?? "").trim();
  if (!opts.preview && reason === "OTHER" && reasonDetail.length < 3) {
    throw new ValidationError(
      'Quando o motivo é "Outro", indique a descrição do motivo (mínimo 3 caracteres).'
    );
  }

  const blockers: string[] = [];
  const warnings: string[] = [];

  const [companyPeriods, activeDeprs, coAccounts, config, journal] = await Promise.all([
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.companyId, asset.companyId),
          eq(accountingPeriods.workspaceId, ctx.workspace.id)
        )
      )
      .orderBy(asc(accountingPeriods.startDate)),
    db
      .select()
      .from(fixedAssetDepreciations)
      .where(
        and(
          eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
          eq(fixedAssetDepreciations.companyId, asset.companyId),
          eq(fixedAssetDepreciations.assetId, asset.id),
          eq(fixedAssetDepreciations.isReversed, false)
        )
      ),
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, asset.companyId))),
    loadCompanyAccountConfig(db, ctx.workspace.id, asset.companyId),
    resolveDefaultJournalForAssets(db, ctx.workspace.id, asset.companyId),
  ]);

  const periodById = new Map(companyPeriods.map((p) => [p.id, p]));

  // Resolver período contabilístico que cobre a data do abate
  let period: typeof accountingPeriods.$inferSelect | undefined;
  if (input.periodId) {
    const p = periodById.get(input.periodId);
    if (!p) throw new NotFoundError("Período contabilístico não encontrado.");
    if (disposalDate < p.startDate || disposalDate > p.endDate) {
      throw new ValidationError(
        `A data do abate (${formatDateAO(disposalDate)}) não pertence ao período "${p.name}".`
      );
    }
    period = p;
  } else {
    period = companyPeriods.find(
      (p) => p.startDate <= disposalDate && p.endDate >= disposalDate
    );
  }

  if (!period) {
    const msg = `Não existe nenhum período contabilístico criado que abranja a data ${formatDateAO(disposalDate)}. Crie o período antes de abater o bem.`;
    if (!opts.preview) throw new ValidationError(msg);
    blockers.push(msg);
  } else if (period.status === "CLOSED") {
    const msg = `O período "${period.name}" está fechado. Não é possível abater activos fixos num período fechado.`;
    if (!opts.preview) throw new ConflictError(msg);
    blockers.push(msg);
  }

  if (!journal) {
    const msg = "Não existe nenhum diário contabilístico activo nesta empresa.";
    if (!opts.preview) throw new ValidationError(msg);
    blockers.push(msg);
  }

  // Verificar amortizações já registadas em rascunho (DRAFT / SUBMITTED)
  const deprEntryIds = [
    ...new Set(
      activeDeprs.map((d) => d.journalEntryId).filter((id): id is string => Boolean(id))
    ),
  ];
  const deprEntryRows =
    deprEntryIds.length > 0
      ? await db
          .select({
            id: journalEntries.id,
            entryNumber: journalEntries.entryNumber,
            status: journalEntries.status,
            periodId: journalEntries.periodId,
          })
          .from(journalEntries)
          .where(inArray(journalEntries.id, deprEntryIds))
      : [];
  const deprEntryById = new Map(deprEntryRows.map((e) => [e.id, e]));

  const draftDepreciations: DisposalDraftDeprItem[] = [];
  const postedDeprByYm = new Map<string, (typeof activeDeprs)[number]>();
  const draftDeprByYm = new Map<
    string,
    { depr: (typeof activeDeprs)[number]; entry: (typeof deprEntryRows)[number] }
  >();
  let totalTrackedDeprMinor = 0;
  let draftDeprMinor = 0;

  for (const d of activeDeprs) {
    totalTrackedDeprMinor += d.amountMinor;
    const dp = periodById.get(d.periodId);
    const ym = dp?.startDate.slice(0, 7) ?? "";
    const entry = d.journalEntryId ? deprEntryById.get(d.journalEntryId) : undefined;
    if (entry && (entry.status === "DRAFT" || entry.status === "SUBMITTED")) {
      draftDeprMinor += d.amountMinor;
      const pName = dp?.name ?? "período anterior";
      const pStatus = dp?.status ?? "OPEN";
      draftDepreciations.push({
        depreciationId: d.id,
        periodId: d.periodId,
        periodName: pName,
        periodStatus: pStatus,
        journalEntryId: entry.id,
        entryNumber: entry.entryNumber,
        entryStatus: entry.status,
        amountMinor: d.amountMinor,
      });
      if (ym) draftDeprByYm.set(ym, { depr: d, entry });
    } else if (!d.journalEntryId || entry?.status === "POSTED") {
      if (ym) postedDeprByYm.set(ym, d);
    }
  }

  const postedAccumulatedDeprMinor = Math.max(0, asset.accumulatedDeprMinor - draftDeprMinor);
  const legacyUntrackedAccumMinor = Math.max(0, asset.accumulatedDeprMinor - totalTrackedDeprMinor);

  // Detectar todos os meses anteriores em falta ou em rascunho entre startUseDate e o mês anterior ao abate
  const depreciableBase = Math.max(0, asset.acquisitionCostMinor - asset.residualValueMinor);
  const startYm = asset.startUseDate.slice(0, 7);
  const disposalYm = disposalDate.slice(0, 7);
  const priorYearMonths = enumeratePriorYearMonths(startYm, disposalYm);

  const missingMonths: DisposalMissingMonthItem[] = [];
  const monthsBreakdown: DisposalMonthBreakdownItem[] = [];
  let runningPostedAccum = legacyUntrackedAccumMinor;

  for (const ym of priorYearMonths) {
    const monthPeriod = companyPeriods.find((p) => p.startDate.slice(0, 7) === ym) ?? null;
    const label = formatYearMonthPt(ym);
    const postedRow = postedDeprByYm.get(ym);
    if (postedRow) {
      runningPostedAccum += postedRow.amountMinor;
      monthsBreakdown.push({
        yearMonth: ym,
        label,
        periodId: monthPeriod?.id ?? postedRow.periodId,
        periodName: monthPeriod?.name ?? label,
        status: "POSTED",
        amountMinor: postedRow.amountMinor,
        journalEntryId: postedRow.journalEntryId,
      });
      continue;
    }

    const draftInfo = draftDeprByYm.get(ym);
    if (draftInfo) {
      monthsBreakdown.push({
        yearMonth: ym,
        label,
        periodId: monthPeriod?.id ?? draftInfo.depr.periodId,
        periodName: monthPeriod?.name ?? label,
        status: "DRAFT",
        amountMinor: draftInfo.depr.amountMinor,
        expectedAmountMinor: draftInfo.depr.amountMinor,
        journalEntryId: draftInfo.entry.id,
        entryNumber: draftInfo.entry.entryNumber,
      });
      missingMonths.push({
        yearMonth: ym,
        label,
        periodId: monthPeriod?.id ?? draftInfo.depr.periodId,
        periodName: monthPeriod?.name ?? label,
        periodStatus: monthPeriod?.status ?? null,
        kind: "DRAFT",
        expectedAmountMinor: draftInfo.depr.amountMinor,
        amountMinor: draftInfo.depr.amountMinor,
        journalEntryId: draftInfo.entry.id,
        entryNumber: draftInfo.entry.entryNumber,
      });
      continue;
    }

    const remaining = Math.max(0, depreciableBase - runningPostedAccum);
    if (remaining <= 0) continue;

    const monthlyAccounting = Math.min(
      remaining,
      Math.round(applyBps(depreciableBase, asset.accountingRateBps) / 12)
    );
    if (monthlyAccounting <= 0) continue;

    monthsBreakdown.push({
      yearMonth: ym,
      label,
      periodId: monthPeriod?.id ?? null,
      periodName: monthPeriod?.name ?? null,
      status: "MISSING",
      amountMinor: 0,
      expectedAmountMinor: monthlyAccounting,
    });
    missingMonths.push({
      yearMonth: ym,
      label,
      periodId: monthPeriod?.id ?? null,
      periodName: monthPeriod?.name ?? null,
      periodStatus: monthPeriod?.status ?? null,
      kind: "MISSING",
      expectedAmountMinor: monthlyAccounting,
      amountMinor: 0,
    });
  }

  // Amortização do mês do abate (regra pro-rata temporis mensal)
  const disposalPostedRow = postedDeprByYm.get(disposalYm);
  const disposalDraftInfo = draftDeprByYm.get(disposalYm);
  const hasDisposalPeriodDepr = Boolean(disposalPostedRow);
  const disposalLabel = formatYearMonthPt(disposalYm);

  const proRata =
    disposalPostedRow || disposalDraftInfo
      ? {
          amountMinor: 0,
          fiscalAllowedMinor: 0,
          excessMinor: 0,
          elapsedDays: 0,
          daysInMonth: 0,
          fullMonthlyAccountingMinor: 0,
        }
      : calculateDisposalProRataDepreciation({
          acquisitionCostMinor: asset.acquisitionCostMinor,
          residualValueMinor: asset.residualValueMinor,
          accumulatedDeprMinor: postedAccumulatedDeprMinor,
          accountingRateBps: asset.accountingRateBps,
          fiscalMaxRateBps: asset.fiscalMaxRateBps,
          startUseDate: asset.startUseDate,
          disposalDate,
        });

  if (disposalPostedRow) {
    monthsBreakdown.push({
      yearMonth: disposalYm,
      label: disposalLabel,
      periodId: period?.id ?? disposalPostedRow.periodId,
      periodName: period?.name ?? disposalLabel,
      status: "POSTED",
      amountMinor: disposalPostedRow.amountMinor,
      journalEntryId: disposalPostedRow.journalEntryId,
    });
  } else if (disposalDraftInfo) {
    monthsBreakdown.push({
      yearMonth: disposalYm,
      label: disposalLabel,
      periodId: period?.id ?? disposalDraftInfo.depr.periodId,
      periodName: period?.name ?? disposalLabel,
      status: "DRAFT",
      amountMinor: disposalDraftInfo.depr.amountMinor,
      expectedAmountMinor: disposalDraftInfo.depr.amountMinor,
      journalEntryId: disposalDraftInfo.entry.id,
      entryNumber: disposalDraftInfo.entry.entryNumber,
    });
    missingMonths.push({
      yearMonth: disposalYm,
      label: disposalLabel,
      periodId: period?.id ?? disposalDraftInfo.depr.periodId,
      periodName: period?.name ?? disposalLabel,
      periodStatus: period?.status ?? null,
      kind: "DRAFT",
      expectedAmountMinor: disposalDraftInfo.depr.amountMinor,
      amountMinor: disposalDraftInfo.depr.amountMinor,
      journalEntryId: disposalDraftInfo.entry.id,
      entryNumber: disposalDraftInfo.entry.entryNumber,
    });
  } else {
    monthsBreakdown.push({
      yearMonth: disposalYm,
      label: disposalLabel,
      periodId: period?.id ?? null,
      periodName: period?.name ?? null,
      status: "DISPOSAL_PRO_RATA",
      amountMinor: proRata.amountMinor,
      expectedAmountMinor: proRata.amountMinor,
      elapsedDays: proRata.elapsedDays,
      daysInMonth: proRata.daysInMonth,
    });
  }

  // Regra estrita: bloquear abate se houver meses anteriores em falta ou amortizações não publicadas.
  // Se algum mês em falta/rascunho pertencer a um período FECHADO, recusar com HTTP 409 (ConflictError).
  if (missingMonths.length > 0) {
    const closedMissing = missingMonths.filter(
      (m) => m.kind === "MISSING" && m.periodStatus === "CLOSED"
    );
    const openMissing = missingMonths.filter(
      (m) => m.kind === "MISSING" && m.periodStatus !== "CLOSED"
    );
    const closedDraft = missingMonths.filter(
      (m) => m.kind === "DRAFT" && m.periodStatus === "CLOSED"
    );
    const openDraft = missingMonths.filter(
      (m) => m.kind === "DRAFT" && m.periodStatus !== "CLOSED"
    );
    const missingBlockers: string[] = [];
    if (closedMissing.length > 0) {
      const list = formatPtMonthList(closedMissing.map((m) => m.label));
      missingBlockers.push(
        `A amortização de ${list} está em falta e o período está fechado. Para abater, é preciso reabrir o período ${list} com motivo.`
      );
    }
    if (openMissing.length > 0) {
      missingBlockers.push(
        `Faltam amortizações de ${formatPtMonthList(openMissing.map((m) => m.label))} para este bem. Execute-as antes de abater.`
      );
    }
    if (closedDraft.length > 0) {
      const list = formatPtMonthList(closedDraft.map((m) => m.label));
      missingBlockers.push(
        `A amortização de ${list} está em rascunho num período fechado. Reabra o período e publique o lançamento antes de abater.`
      );
    }
    if (openDraft.length > 0) {
      missingBlockers.push(
        `Existem amortizações em rascunho (${formatPtMonthList(
          openDraft.map((m) => `${m.label}${m.entryNumber ? ` (#${m.entryNumber})` : ""}`)
        )}) para este bem. Publique-as antes de abater.`
      );
    }
    if (!opts.preview) {
      if (closedMissing.length > 0 || closedDraft.length > 0) {
        throw new ConflictError(missingBlockers.join(" "), {
          code: "MISSING_DEPRECIATION_IN_CLOSED_PERIOD",
          missingMonths,
        });
      }
      throw new ValidationError(missingBlockers.join(" "), {
        code: "MISSING_PRIOR_DEPRECIATIONS",
        missingMonths,
      });
    }
    blockers.push(...missingBlockers);
  }

  const catchUpDepreciationMinor = 0;
  const totalNewDepreciationMinor = proRata.amountMinor;
  const totalAccumulatedDeprMinor = postedAccumulatedDeprMinor + totalNewDepreciationMinor;
  const netBookValueMinor = Math.max(0, asset.acquisitionCostMinor - totalAccumulatedDeprMinor);
  const gainLossMinor = proceedsMinor - netBookValueMinor;

  // Resolver contas PGCA
  const postable = getPostableAccountsSorted(coAccounts);
  const byId = new Map(postable.map((a) => [a.id, a]));

  const catAccs = resolveCategoryAccounts(
    postable,
    config,
    asset.categoryCode,
    {
      assetAccountId: asset.assetAccountId,
      accumDeprAccountId: asset.accumDeprAccountId,
      deprExpenseAccountId: asset.deprExpenseAccountId,
    },
    !opts.preview
  );
  const assetAccount = catAccs.assetAccount;
  const accumDeprAccount = catAccs.accumDeprAccount;
  const deprExpenseAccount = catAccs.deprExpenseAccount;

  const proceedsKind: DisposalProceedsAccountKind | null =
    proceedsMinor > 0 ? input.proceedsAccountKind ?? "BANK" : null;
  let proceedsAccount: CompanyAccountRow | null = null;
  if (proceedsMinor > 0) {
    if (input.proceedsAccountId) {
      const explicitAcc = byId.get(input.proceedsAccountId);
      if (!explicitAcc) {
        const msg = "A conta de recebimento indicada não existe, está inactiva ou é agregadora.";
        if (!opts.preview) throw new ValidationError(msg);
        blockers.push(msg);
      } else {
        proceedsAccount = explicitAcc;
      }
    } else if (proceedsKind === "CASH") {
      proceedsAccount = resolveAccountByCandidates(
        postable,
        [config.cashAccountCode, DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.cashAccountCode, "45.1", "45"],
        "Caixa (recebimento de venda)",
        !opts.preview
      );
    } else if (proceedsKind === "CLIENTS") {
      proceedsAccount = resolveAccountByCandidates(
        postable,
        [
          config.clientsAccountCode,
          catAccs.isIntangible ? "37.2.2" : "37.2.1",
          "31.1.2.1",
          "31.1",
        ],
        "Clientes / Vendas de imobilizado",
        !opts.preview
      );
    } else {
      proceedsAccount = resolveAccountByCandidates(
        postable,
        [config.bankAccountCode, DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.bankAccountCode, "43.1", "43"],
        "Bancos / Depósitos à ordem (recebimento de venda)",
        !opts.preview
      );
    }
  }

  let resultAccount: CompanyAccountRow | null = null;
  if (gainLossMinor < 0) {
    if (reason === "CASUALTY") {
      resultAccount = resolveAccountByCandidates(
        postable,
        [
          config.disposalLossCasualtyCode,
          DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalLossCasualtyCode,
          config.disposalLossWriteOffCode,
          DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalLossWriteOffCode,
        ],
        "Perda resultante de sinistro",
        !opts.preview
      );
    } else if (proceedsMinor > 0 || reason === "SALE") {
      resultAccount = resolveAccountByCandidates(
        postable,
        [
          catAccs.isIntangible
            ? config.disposalLossSaleIntangibleCode
            : config.disposalLossSaleTangibleCode,
          catAccs.isIntangible
            ? DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalLossSaleIntangibleCode
            : DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalLossSaleTangibleCode,
          "78.3.1",
          "78.3",
        ],
        "Menos-valia / perda na venda de imobilizado",
        !opts.preview
      );
    } else {
      resultAccount = resolveAccountByCandidates(
        postable,
        [
          config.disposalLossWriteOffCode,
          DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalLossWriteOffCode,
          "78.3.1",
          "78.3",
        ],
        "Perda em abate de imobilizado",
        !opts.preview
      );
    }
  } else if (gainLossMinor > 0) {
    if (reason === "CASUALTY") {
      resultAccount = resolveAccountByCandidates(
        postable,
        [
          config.disposalGainCasualtyCode,
          DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalGainCasualtyCode,
          config.disposalGainTangibleCode,
          DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalGainTangibleCode,
        ],
        "Ganho resultante de sinistro",
        !opts.preview
      );
    } else {
      resultAccount = resolveAccountByCandidates(
        postable,
        [
          catAccs.isIntangible
            ? config.disposalGainIntangibleCode
            : config.disposalGainTangibleCode,
          catAccs.isIntangible
            ? DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalGainIntangibleCode
            : DEFAULT_FIXED_ASSET_ACCOUNT_CONFIG.disposalGainTangibleCode,
          "68.3.1",
          "68.3",
        ],
        "Mais-valia / ganho em imobilizado",
        !opts.preview
      );
    }
  }

  const reasonLabel = formatDisposalReasonLabel(reason, reasonDetail);
  const entryDescription = `Abate de ${asset.assetCode} — ${reasonLabel}`;
  const accountsUsed = {
    assetAccountCode: assetAccount?.code ?? null,
    accumDeprAccountCode: accumDeprAccount?.code ?? null,
    deprExpenseAccountCode: totalNewDepreciationMinor > 0 ? deprExpenseAccount?.code ?? null : null,
    proceedsAccountCode: proceedsAccount?.code ?? null,
    resultAccountCode: resultAccount?.code ?? null,
  };

  const journalLinesPreview: Array<{
    accountCode: string;
    accountName: string;
    description: string;
    debitMinor: number;
    creditMinor: number;
  }> = [];
  if (totalAccumulatedDeprMinor > 0 && accumDeprAccount) {
    journalLinesPreview.push({
      accountCode: accumDeprAccount.code,
      accountName: accumDeprAccount.name,
      description: `Anulação amortização acumulada — ${asset.assetCode}`,
      debitMinor: totalAccumulatedDeprMinor,
      creditMinor: 0,
    });
  }
  if (proceedsMinor > 0 && proceedsAccount) {
    journalLinesPreview.push({
      accountCode: proceedsAccount.code,
      accountName: proceedsAccount.name,
      description: `Valor de venda — ${asset.assetCode}`,
      debitMinor: proceedsMinor,
      creditMinor: 0,
    });
  }
  if (gainLossMinor < 0 && resultAccount) {
    journalLinesPreview.push({
      accountCode: resultAccount.code,
      accountName: resultAccount.name,
      description: formatDisposalResultLineDescription("LOSS", reason, proceedsMinor, asset.assetCode),
      debitMinor: Math.abs(gainLossMinor),
      creditMinor: 0,
    });
  } else if (gainLossMinor > 0 && resultAccount) {
    journalLinesPreview.push({
      accountCode: resultAccount.code,
      accountName: resultAccount.name,
      description: formatDisposalResultLineDescription("GAIN", reason, proceedsMinor, asset.assetCode),
      debitMinor: 0,
      creditMinor: gainLossMinor,
    });
  }
  if (assetAccount) {
    journalLinesPreview.push({
      accountCode: assetAccount.code,
      accountName: assetAccount.name,
      description: `Baixa pelo custo de aquisição — ${asset.assetCode}`,
      debitMinor: 0,
      creditMinor: asset.acquisitionCostMinor,
    });
  }

  return {
    asset,
    period: period ?? null,
    journal,
    disposalDate,
    reason,
    reasonDetail,
    reasonLabel,
    entryDescription,
    proceedsMinor,
    proceedsKind,
    proceedsAccount,
    assetAccount,
    accumDeprAccount,
    deprExpenseAccount,
    resultAccount,
    existingAccumulatedDeprMinor: postedAccumulatedDeprMinor,
    hasDisposalPeriodDepr,
    draftDepreciations,
    missingMonths,
    missingPriorMonths: missingMonths,
    monthsBreakdown,
    proRata,
    catchUpDepreciationMinor,
    totalNewDepreciationMinor,
    totalAccumulatedDeprMinor,
    netBookValueMinor,
    gainLossMinor,
    resultKind: gainLossMinor >= 0 ? ("MAIS_VALIA" as const) : ("MENOS_VALIA" as const),
    accountsUsed,
    journalLinesPreview,
    warnings,
    blockers,
    canDispose: blockers.length === 0,
  };
}

export async function previewFixedAssetDisposal(
  db: AppDb,
  ctx: AuthContext,
  input: FixedAssetDisposalInput
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "pré-visualizar abate de activo fixo");
  const plan = await computeFixedAssetDisposalPlan(db, ctx, input, { preview: true });
  const hasPermission = ctx.role === "ADMIN" || ctx.role === "ACCOUNTANT";
  return {
    assetId: plan.asset.id,
    assetCode: plan.asset.assetCode,
    disposalDate: plan.disposalDate,
    period: plan.period
      ? {
          id: plan.period.id,
          name: plan.period.name,
          status: plan.period.status,
          startDate: plan.period.startDate,
          endDate: plan.period.endDate,
        }
      : null,
    ruleLabel:
      "Amortização proporcional aos dias no mês do abate (todos os meses anteriores devem estar amortizados e publicados)",
    existingAccumulatedDeprMinor: plan.existingAccumulatedDeprMinor,
    draftDepreciations: plan.draftDepreciations,
    missingMonths: plan.missingMonths,
    missingPriorMonths: plan.missingPriorMonths,
    monthsBreakdown: plan.monthsBreakdown,
    hasDisposalPeriodDepr: plan.hasDisposalPeriodDepr,
    catchUpDepreciationMinor: plan.catchUpDepreciationMinor,
    proRataDepreciationMinor: plan.proRata.amountMinor,
    proRataElapsedDays: plan.proRata.elapsedDays,
    proRataDaysInMonth: plan.proRata.daysInMonth,
    totalNewDepreciationMinor: plan.totalNewDepreciationMinor,
    totalAccumulatedDeprMinor: plan.totalAccumulatedDeprMinor,
    netBookValueMinor: plan.netBookValueMinor,
    disposalProceedsMinor: plan.proceedsMinor,
    gainLossMinor: plan.gainLossMinor,
    resultKind: plan.resultKind,
    accountsUsed: plan.accountsUsed,
    entryDescription: plan.entryDescription,
    journalLinesPreview: plan.journalLinesPreview,
    warnings: plan.warnings,
    blockers: plan.blockers,
    canDispose: plan.canDispose,
    canReopenPeriod: hasPermission,
    canDisposeRole: hasPermission,
  };
}

/**
 * Reabre um período fechado com motivo obrigatório (>=10 caracteres) e cria
 * a amortização em falta do activo especificado como RASCUNHO (nunca altera lançamentos publicados).
 */
export async function reopenPeriodAndCreateMissingDepreciationDraft(
  db: AppDb,
  ctx: AuthContext,
  input: { assetId: string; periodId: string; reason: string }
) {
  assertRole(
    ctx,
    ["ADMIN", "ACCOUNTANT"],
    "reabrir um período fechado e lançar amortização em falta"
  );

  const cleanReason = input.reason.trim();
  if (cleanReason.length < 10) {
    throw new ValidationError(
      "O motivo da reabertura é obrigatório e deve ter pelo menos 10 caracteres."
    );
  }

  const [asset] = await db
    .select()
    .from(fixedAssets)
    .where(and(eq(fixedAssets.id, input.assetId), eq(fixedAssets.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!asset) throw new NotFoundError("Activo fixo não encontrado.");
  await assertCompanyAccess(db, ctx, asset.companyId);

  if (asset.status === "DISPOSED") {
    throw new ConflictError(`O activo ${asset.assetCode} já se encontra abatido.`);
  }

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, input.periodId),
        eq(accountingPeriods.companyId, asset.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!period) throw new NotFoundError("Período contabilístico não encontrado.");
  if (period.status !== "CLOSED") {
    throw new ConflictError(
      `O período "${period.name}" já se encontra aberto. Utilize a amortização mensal normal.`
    );
  }

  if (asset.startUseDate > period.endDate) {
    throw new ValidationError(
      `O activo ${asset.assetCode} iniciou uso em ${formatDateAO(asset.startUseDate)}, após o fim de ${period.name}.`
    );
  }

  const existingDeprs = await db
    .select()
    .from(fixedAssetDepreciations)
    .where(
      and(
        eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
        eq(fixedAssetDepreciations.companyId, asset.companyId),
        eq(fixedAssetDepreciations.assetId, asset.id),
        eq(fixedAssetDepreciations.periodId, period.id),
        eq(fixedAssetDepreciations.isReversed, false)
      )
    );
  if (existingDeprs.length > 0) {
    throw new ConflictError(
      `Já existe uma amortização registada para ${asset.assetCode} no período "${period.name}".`
    );
  }

  const depreciableBase = Math.max(0, asset.acquisitionCostMinor - asset.residualValueMinor);
  const remaining = Math.max(0, depreciableBase - asset.accumulatedDeprMinor);
  const amountMinor = Math.min(
    remaining,
    Math.round(applyBps(depreciableBase, asset.accountingRateBps) / 12)
  );
  const fiscalAllowedMinor = Math.min(
    remaining,
    Math.round(applyBps(depreciableBase, asset.fiscalMaxRateBps) / 12)
  );
  const excessMinor = Math.max(0, amountMinor - fiscalAllowedMinor);

  if (amountMinor <= 0) {
    throw new ValidationError(
      `O activo ${asset.assetCode} já não possui valor amortizável para ${period.name}.`
    );
  }

  const [coAccounts, config, journal] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, asset.companyId))),
    loadCompanyAccountConfig(db, ctx.workspace.id, asset.companyId),
    resolveDefaultJournalForAssets(db, ctx.workspace.id, asset.companyId),
  ]);
  if (!journal) {
    throw new ValidationError("Não existe nenhum diário contabilístico activo nesta empresa.");
  }
  const postable = getPostableAccountsSorted(coAccounts);
  const catAccs = resolveCategoryAccounts(
    postable,
    config,
    asset.categoryCode,
    {
      assetAccountId: asset.assetAccountId,
      accumDeprAccountId: asset.accumDeprAccountId,
      deprExpenseAccountId: asset.deprExpenseAccountId,
    },
    true
  );
  const deprExpenseAccount = catAccs.deprExpenseAccount!;
  const accumDeprAccount = catAccs.accumDeprAccount!;

  const now = new Date();
  const [updatedPeriod] = await db
    .update(accountingPeriods)
    .set({
      status: "OPEN",
      reopenedAt: now,
      reopenedBy: ctx.user.id,
      reopenReason: cleanReason,
    })
    .where(eq(accountingPeriods.id, period.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: asset.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "PERIOD_REOPENED",
    entityType: "period",
    entityId: period.id,
    summary: `Período "${period.name}" reaberto por ${ctx.user.name} para amortização em falta do bem ${asset.assetCode} (${asset.description}). Motivo: ${cleanReason}`,
    before: { status: period.status, closedAt: period.closedAt },
    after: {
      status: updatedPeriod.status,
      reopenedAt: updatedPeriod.reopenedAt,
      reopenReason: cleanReason,
      assetId: asset.id,
      assetCode: asset.assetCode,
      assetDescription: asset.description,
    },
  });

  const entryDescription = `Amortização de correcção — ${period.name} — ${asset.assetCode}`;
  const draft = await createJournalEntry(db, ctx, {
    companyId: asset.companyId,
    periodId: period.id,
    journalId: journal.id,
    entryDate: period.endDate,
    description: entryDescription,
    lines: [
      {
        accountId: deprExpenseAccount.id,
        description: `Amortização de correcção (${period.name}) — ${asset.assetCode}`,
        debitMinor: amountMinor,
        creditMinor: 0,
      },
      {
        accountId: accumDeprAccount.id,
        description: `Amortização acumulada de correcção (${period.name}) — ${asset.assetCode}`,
        debitMinor: 0,
        creditMinor: amountMinor,
      },
    ],
  });

  await db.insert(fixedAssetDepreciations).values({
    workspaceId: ctx.workspace.id,
    companyId: asset.companyId,
    assetId: asset.id,
    periodId: period.id,
    amountMinor,
    fiscalAllowedMinor,
    excessNonDeductibleMinor: excessMinor,
    journalEntryId: draft.id,
    isDisposalProRata: false,
    isReversed: false,
  });

  const newAccum = asset.accumulatedDeprMinor + amountMinor;
  await db
    .update(fixedAssets)
    .set({
      accumulatedDeprMinor: newAccum,
      status: newAccum >= depreciableBase ? "FULLY_DEPRECIATED" : "ACTIVE",
      updatedAt: new Date(),
    })
    .where(eq(fixedAssets.id, asset.id));

  return {
    period: updatedPeriod,
    asset: {
      id: asset.id,
      assetCode: asset.assetCode,
      description: asset.description,
    },
    depreciation: {
      amountMinor,
      fiscalAllowedMinor,
      excessMinor,
    },
    draftEntry: {
      id: draft.id,
      entryNumber: draft.entryNumber,
      entryDate: draft.entryDate,
      description: draft.description,
      status: draft.status,
      totalDebitMinor: draft.totalDebitMinor,
      totalCreditMinor: draft.totalCreditMinor,
      lines: [
        {
          accountCode: deprExpenseAccount.code,
          accountName: deprExpenseAccount.name,
          description: `Amortização de correcção (${period.name}) — ${asset.assetCode}`,
          debitMinor: amountMinor,
          creditMinor: 0,
        },
        {
          accountCode: accumDeprAccount.code,
          accountName: accumDeprAccount.name,
          description: `Amortização acumulada de correcção (${period.name}) — ${asset.assetCode}`,
          debitMinor: 0,
          creditMinor: amountMinor,
        },
      ],
    },
  };
}

/**
 * Publica a amortização de correcção criada após reabertura e, opcionalmente,
 * volta a fechar o período automaticamente.
 */
export async function publishReopenedAssetDepreciation(
  db: AppDb,
  ctx: AuthContext,
  input: { entryId: string; periodId: string; reclosePeriod: boolean; assetId?: string }
) {
  assertRole(
    ctx,
    ["ADMIN", "ACCOUNTANT"],
    "publicar amortização de correcção e gerir fecho de período"
  );

  const [periodBefore] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, input.periodId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!periodBefore) throw new NotFoundError("Período contabilístico não encontrado.");
  await assertCompanyAccess(db, ctx, periodBefore.companyId);

  const postedEntry = await postJournalEntry(db, ctx, input.entryId);

  if (input.reclosePeriod) {
    try {
      const closedPeriod = await closePeriod(db, ctx, input.periodId);
      return {
        postedEntry,
        period: closedPeriod,
        periodClosed: true,
        periodWarning: null,
      };
    } catch (err) {
      if (err instanceof ConflictError) {
        const [currentPeriod] = await db
          .select()
          .from(accountingPeriods)
          .where(eq(accountingPeriods.id, input.periodId))
          .limit(1);
        return {
          postedEntry,
          period: currentPeriod ?? periodBefore,
          periodClosed: false,
          periodWarning:
            "A amortização foi publicada, mas o período não pôde ser fechado automaticamente devido a pendências de fecho. Reveja e feche o período em Fecho.",
        };
      }
      throw err;
    }
  }

  const [currentPeriod] = await db
    .select()
    .from(accountingPeriods)
    .where(eq(accountingPeriods.id, input.periodId))
    .limit(1);
  const finalPeriod = currentPeriod ?? periodBefore;
  return {
    postedEntry,
    period: finalPeriod,
    periodClosed: finalPeriod.status === "CLOSED",
    periodWarning: `Atenção: o período "${finalPeriod.name}" permanece aberto e deve ser revisto e fechado.`,
  };
}

export async function disposeFixedAsset(
  db: AppDb,
  ctx: AuthContext,
  input: FixedAssetDisposalInput
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "registar alienação ou abate de activo fixo");

  const plan = await computeFixedAssetDisposalPlan(db, ctx, input, { preview: false });
  const {
    asset,
    period,
    journal,
    disposalDate,
    reason,
    reasonDetail,
    reasonLabel,
    entryDescription,
    proceedsMinor,
    proceedsKind,
    proceedsAccount,
    assetAccount,
    accumDeprAccount,
    deprExpenseAccount,
    resultAccount,
    proRata,
    catchUpDepreciationMinor,
    totalNewDepreciationMinor,
    totalAccumulatedDeprMinor,
    netBookValueMinor,
    gainLossMinor,
    accountsUsed,
    monthsBreakdown,
    warnings,
  } = plan;

  if (!period || !journal || !assetAccount || !accumDeprAccount || !deprExpenseAccount) {
    throw new ValidationError("Não foi possível preparar o lançamento contabilístico do abate.");
  }

  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as AppDb;
    const deprJournalEntries: Array<Awaited<ReturnType<typeof createAndPostJournalEntry>>> = [];

    // 1. Amortização proporcional do mês do abate (meses anteriores já estão amortizados e publicados)
    let deprJournalEntry: Awaited<ReturnType<typeof createAndPostJournalEntry>> | null = null;
    if (proRata.amountMinor > 0) {
      deprJournalEntry = await createAndPostJournalEntry(
        db,
        ctx,
        {
          companyId: asset.companyId,
          periodId: period.id,
          journalId: journal.id,
          entryDate: disposalDate,
          description: `Amortização (proporcional ${proRata.elapsedDays}/${proRata.daysInMonth} dias) até abate — ${asset.assetCode}`,
          lines: [
            {
              accountId: deprExpenseAccount.id,
              description: `Amortização até abate (${asset.assetCode})`,
              debitMinor: proRata.amountMinor,
              creditMinor: 0,
            },
            {
              accountId: accumDeprAccount.id,
              description: `Amortização acumulada até abate (${asset.assetCode})`,
              debitMinor: 0,
              creditMinor: proRata.amountMinor,
            },
          ],
        },
        { tx }
      );
      deprJournalEntries.push(deprJournalEntry);

      await tx.insert(fixedAssetDepreciations).values({
        workspaceId: ctx.workspace.id,
        companyId: asset.companyId,
        assetId: asset.id,
        periodId: period.id,
        amountMinor: proRata.amountMinor,
        fiscalAllowedMinor: proRata.fiscalAllowedMinor,
        excessNonDeductibleMinor: proRata.excessMinor,
        journalEntryId: deprJournalEntry.id,
        isDisposalProRata: true,
        isReversed: false,
      });
    }

    // 2. Construir lançamento contabilístico equilibrado do abate
    const lines: Array<{
      accountId: string;
      description: string;
      debitMinor: number;
      creditMinor: number;
    }> = [];

    if (totalAccumulatedDeprMinor > 0) {
      lines.push({
        accountId: accumDeprAccount.id,
        description: `Anulação amortização acumulada — ${asset.assetCode}`,
        debitMinor: totalAccumulatedDeprMinor,
        creditMinor: 0,
      });
    }

    if (proceedsMinor > 0 && proceedsAccount) {
      lines.push({
        accountId: proceedsAccount.id,
        description: `Valor de venda — ${asset.assetCode}`,
        debitMinor: proceedsMinor,
        creditMinor: 0,
      });
    }

    if (gainLossMinor < 0 && resultAccount) {
      lines.push({
        accountId: resultAccount.id,
        description: formatDisposalResultLineDescription("LOSS", reason, proceedsMinor, asset.assetCode),
        debitMinor: Math.abs(gainLossMinor),
        creditMinor: 0,
      });
    } else if (gainLossMinor > 0 && resultAccount) {
      lines.push({
        accountId: resultAccount.id,
        description: formatDisposalResultLineDescription("GAIN", reason, proceedsMinor, asset.assetCode),
        debitMinor: 0,
        creditMinor: gainLossMinor,
      });
    }

    lines.push({
      accountId: assetAccount.id,
      description: `Baixa pelo custo de aquisição — ${asset.assetCode}`,
      debitMinor: 0,
      creditMinor: asset.acquisitionCostMinor,
    });

    const journalEntry = await createAndPostJournalEntry(
      db,
      ctx,
      {
        companyId: asset.companyId,
        periodId: period.id,
        journalId: journal.id,
        entryDate: disposalDate,
        description: entryDescription,
        lines,
      },
      { tx }
    );

    const primaryDeprEntryId =
      deprJournalEntry?.id ?? deprJournalEntries[deprJournalEntries.length - 1]?.id ?? null;
    const now = new Date();
    const [updated] = await tx
      .update(fixedAssets)
      .set({
        status: "DISPOSED",
        accumulatedDeprMinor: totalAccumulatedDeprMinor,
        disposalDate,
        disposalProceedsMinor: proceedsMinor,
        gainLossMinor,
        disposalReason: reason,
        disposalReasonDetail: reasonDetail || null,
        disposalNetBookValueMinor: netBookValueMinor,
        disposalProceedsAccountKind: proceedsKind,
        disposalProceedsAccountId: proceedsAccount?.id ?? null,
        disposalJournalEntryId: journalEntry.id,
        disposalDeprEntryId: primaryDeprEntryId,
        disposalPeriodId: period.id,
        disposedBy: ctx.user.id,
        disposedAt: now,
        updatedAt: now,
      })
      .where(eq(fixedAssets.id, asset.id))
      .returning();

    const [event] = await tx
      .insert(fixedAssetDisposalEvents)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: asset.companyId,
        assetId: asset.id,
        eventType: "DISPOSED",
        eventDate: disposalDate,
        periodId: period.id,
        reason,
        reasonDetail,
        acquisitionCostMinor: asset.acquisitionCostMinor,
        accumulatedDeprMinor: totalAccumulatedDeprMinor,
        proRataDeprMinor: totalNewDepreciationMinor,
        netBookValueMinor,
        proceedsMinor,
        gainLossMinor,
        journalEntryId: journalEntry.id,
        deprJournalEntryId: primaryDeprEntryId,
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
      })
      .returning();

    await recordAudit(tx, {
      workspaceId: ctx.workspace.id,
      companyId: asset.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "FIXED_ASSET_DISPOSED",
      entityType: "fixed_asset",
      entityId: asset.id,
      summary: `Activo ${asset.assetCode} abatido em ${formatDateAO(disposalDate)} (${reasonLabel}). Venda: ${formatKz(proceedsMinor)} · VNC: ${formatKz(netBookValueMinor)} · ${gainLossMinor >= 0 ? "Mais-valia" : "Menos-valia"}: ${formatKz(Math.abs(gainLossMinor))}. Lançamento #${journalEntry.entryNumber}.`,
      before: {
        status: asset.status,
        accumulatedDeprMinor: asset.accumulatedDeprMinor,
      },
      after: {
        status: "DISPOSED",
        disposalDate,
        reason,
        reasonDetail,
        catchUpDepreciationMinor,
        proRataDepreciationMinor: proRata.amountMinor,
        totalNewDepreciationMinor,
        totalAccumulatedDeprMinor,
        netBookValueMinor,
        disposalProceedsMinor: proceedsMinor,
        gainLossMinor,
        journalEntryId: journalEntry.id,
        journalEntryNumber: journalEntry.entryNumber,
        deprJournalEntryId: primaryDeprEntryId,
        accountsUsed,
      },
    });

    return {
      asset: updated,
      period,
      catchUpDepreciationMinor,
      proRataDepreciationMinor: proRata.amountMinor,
      totalNewDepreciationMinor,
      totalAccumulatedDeprMinor,
      netBookValueMinor,
      gainLossMinor,
      resultKind: gainLossMinor >= 0 ? "MAIS_VALIA" : "MENOS_VALIA",
      monthsBreakdown,
      journalEntry,
      deprJournalEntry,
      deprJournalEntries,
      event,
      accountsUsed,
      warnings,
    };
  });
}

export async function reverseFixedAssetDisposal(
  db: AppDb,
  ctx: AuthContext,
  input: { assetId: string; reason: string; reversalDate?: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "reverter abate de activo fixo");

  const cleanReason = input.reason.trim();
  if (cleanReason.length < 5) {
    throw new ValidationError("Indique o motivo da reversão do abate (mínimo 5 caracteres).");
  }

  const [asset] = await db
    .select()
    .from(fixedAssets)
    .where(and(eq(fixedAssets.id, input.assetId), eq(fixedAssets.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!asset) throw new NotFoundError("Activo fixo não encontrado.");
  await assertCompanyAccess(db, ctx, asset.companyId);

  if (asset.status !== "DISPOSED") {
    throw new ConflictError(`O activo ${asset.assetCode} não está abatido.`);
  }

  // Encontrar todas as amortizações activas do bem e períodos da empresa (verificação de lacunas na reversão)
  const [allAssetDeprs, companyPeriods] = await Promise.all([
    db
      .select()
      .from(fixedAssetDepreciations)
      .where(
        and(
          eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
          eq(fixedAssetDepreciations.companyId, asset.companyId),
          eq(fixedAssetDepreciations.assetId, asset.id),
          eq(fixedAssetDepreciations.isReversed, false)
        )
      ),
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.workspaceId, ctx.workspace.id),
          eq(accountingPeriods.companyId, asset.companyId)
        )
      )
      .orderBy(asc(accountingPeriods.startDate)),
  ]);
  const periodById = new Map(companyPeriods.map((p) => [p.id, p]));
  const disposalDeprRows = allAssetDeprs.filter((d) => d.isDisposalProRata);
  const disposalDeprIds = new Set(disposalDeprRows.map((d) => d.id));
  const remainingDeprs = allAssetDeprs.filter((d) => !disposalDeprIds.has(d.id));

  // Verificar que todos os períodos envolvidos no estorno estão abertos
  const periodIdsToCheck = new Set<string>();
  if (asset.disposalPeriodId) periodIdsToCheck.add(asset.disposalPeriodId);
  for (const dr of disposalDeprRows) periodIdsToCheck.add(dr.periodId);

  if (periodIdsToCheck.size > 0) {
    const closedPeriod = [...periodIdsToCheck]
      .map((id) => periodById.get(id))
      .find((p) => p?.status === "CLOSED");
    if (closedPeriod) {
      throw new ConflictError(
        `O período "${closedPeriod.name}" está fechado. Reabra o período antes de reverter o abate.`
      );
    }
  }

  // Verificar que a reversão não deixa o bem activo com meses em falta antes de um período já amortizado
  const remainingEntryIds = [
    ...new Set(remainingDeprs.map((d) => d.journalEntryId).filter((id): id is string => Boolean(id))),
  ];
  const remainingEntries =
    remainingEntryIds.length > 0
      ? await db
          .select({ id: journalEntries.id, status: journalEntries.status })
          .from(journalEntries)
          .where(inArray(journalEntries.id, remainingEntryIds))
      : [];
  const remainingEntryById = new Map(remainingEntries.map((e) => [e.id, e]));

  const postedRemainingYms = new Set<string>();
  for (const r of remainingDeprs) {
    const rp = periodById.get(r.periodId);
    const entry = r.journalEntryId ? remainingEntryById.get(r.journalEntryId) : undefined;
    if (rp && (!r.journalEntryId || entry?.status === "POSTED")) {
      postedRemainingYms.add(rp.startDate.slice(0, 7));
    }
  }

  // Check 1: nenhuma amortização restante pode ser posterior a uma amortização de abate que será estornada
  if (postedRemainingYms.size > 0) {
    const maxRemainingYm = [...postedRemainingYms].sort().at(-1)!;
    const gapFromReversed = disposalDeprRows
      .map((dr) => {
        const dp = periodById.get(dr.periodId);
        const ym = dp?.startDate.slice(0, 7) ?? "";
        return { ym, period: dp };
      })
      .filter((x) => x.ym && x.ym < maxRemainingYm)
      .sort((a, b) => a.ym.localeCompare(b.ym));

    if (gapFromReversed.length > 0) {
      const missingMonths: DisposalMissingMonthItem[] = gapFromReversed.map((g) => ({
        yearMonth: g.ym,
        label: formatYearMonthPt(g.ym),
        periodId: g.period?.id ?? null,
        periodName: g.period?.name ?? null,
        periodStatus: g.period?.status ?? null,
        kind: "MISSING",
        expectedAmountMinor: 0,
        amountMinor: 0,
      }));
      throw new ValidationError(
        `Não é possível reverter o abate porque deixaria meses em falta (${formatPtMonthList(
          missingMonths.map((m) => m.label)
        )}) antes de períodos já amortizados.`,
        { code: "REVERSAL_WOULD_CREATE_GAP", missingMonths }
      );
    }

    // Check 2: todos os meses anteriores até ao último mês já amortizado devem estar publicados
    const deprBaseRev = Math.max(0, asset.acquisitionCostMinor - asset.residualValueMinor);
    const postedRemAccum = remainingDeprs.reduce((s, d) => {
      const entry = d.journalEntryId ? remainingEntryById.get(d.journalEntryId) : undefined;
      return !d.journalEntryId || entry?.status === "POSTED" ? s + d.amountMinor : s;
    }, 0);
    if (postedRemAccum < deprBaseRev) {
      const priorToLatest = enumeratePriorYearMonths(asset.startUseDate.slice(0, 7), maxRemainingYm);
      const missingPrior = priorToLatest.filter((ym) => !postedRemainingYms.has(ym));
      if (missingPrior.length > 0) {
        const missingMonths: DisposalMissingMonthItem[] = missingPrior.map((ym) => {
          const mp = companyPeriods.find((p) => p.startDate.slice(0, 7) === ym) ?? null;
          return {
            yearMonth: ym,
            label: formatYearMonthPt(ym),
            periodId: mp?.id ?? null,
            periodName: mp?.name ?? null,
            periodStatus: mp?.status ?? null,
            kind: "MISSING",
            expectedAmountMinor: 0,
            amountMinor: 0,
          };
        });
        throw new ValidationError(
          `Não é possível reverter o abate porque existem meses em falta (${formatPtMonthList(
            missingMonths.map((m) => m.label)
          )}) antes de um período já amortizado.`,
          { code: "MISSING_PRIOR_DEPRECIATIONS", missingMonths }
        );
      }
    }
  }

  // Check 3: se houver períodos FECHADOS posteriores ao abate com amortizações publicadas na empresa,
  // reactivar o bem deixaria meses em falta não amortizáveis em períodos fechados.
  if (asset.disposalDate) {
    const disposalYm = asset.disposalDate.slice(0, 7);
    const closedSubsequentPeriods = companyPeriods.filter(
      (p) => p.status === "CLOSED" && p.startDate.slice(0, 7) > disposalYm
    );
    if (closedSubsequentPeriods.length > 0) {
      const closedSubIds = closedSubsequentPeriods.map((p) => p.id);
      const companySubDeprs = await db
        .select({
          periodId: fixedAssetDepreciations.periodId,
          journalEntryId: fixedAssetDepreciations.journalEntryId,
        })
        .from(fixedAssetDepreciations)
        .where(
          and(
            eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
            eq(fixedAssetDepreciations.companyId, asset.companyId),
            eq(fixedAssetDepreciations.isReversed, false),
            inArray(fixedAssetDepreciations.periodId, closedSubIds)
          )
        );
      const subEntryIds = [
        ...new Set(
          companySubDeprs.map((d) => d.journalEntryId).filter((id): id is string => Boolean(id))
        ),
      ];
      const subEntries =
        subEntryIds.length > 0
          ? await db
              .select({ id: journalEntries.id, status: journalEntries.status })
              .from(journalEntries)
              .where(inArray(journalEntries.id, subEntryIds))
          : [];
      const subEntryStatus = new Map(subEntries.map((e) => [e.id, e.status]));
      const blockedPeriodIds = new Set(
        companySubDeprs
          .filter((d) => !d.journalEntryId || subEntryStatus.get(d.journalEntryId) === "POSTED")
          .map((d) => d.periodId)
      );
      const blockedPeriods = closedSubsequentPeriods.filter((p) => blockedPeriodIds.has(p.id));
      if (blockedPeriods.length > 0) {
        const missingMonths: DisposalMissingMonthItem[] = blockedPeriods.map((p) => ({
          yearMonth: p.startDate.slice(0, 7),
          label: formatYearMonthPt(p.startDate.slice(0, 7)),
          periodId: p.id,
          periodName: p.name,
          periodStatus: p.status,
          kind: "MISSING",
          expectedAmountMinor: 0,
          amountMinor: 0,
        }));
        throw new ValidationError(
          `Não é possível reverter o abate porque deixaria meses em falta em período(s) fechado(s) já amortizado(s): ${formatPtMonthList(
            missingMonths.map((m) => m.label)
          )}.`,
          { code: "CLOSED_SUBSEQUENT_DEPRECIATED_PERIODS", missingMonths }
        );
      }
    }
  }

  let reversalJournalEntryId: string | null = null;
  if (asset.disposalJournalEntryId) {
    const [orig] = await db
      .select({ status: journalEntries.status })
      .from(journalEntries)
      .where(eq(journalEntries.id, asset.disposalJournalEntryId))
      .limit(1);
    if (orig?.status === "POSTED") {
      const rev = await reverseJournalEntry(db, ctx, asset.disposalJournalEntryId, {
        reason: `Reversão de abate ${asset.assetCode}: ${cleanReason}`,
        reversalDate: input.reversalDate,
      });
      reversalJournalEntryId = rev.reversalEntry.id;
    }
  }

  // Estornar todos os lançamentos distintos de amortização criados pelo abate
  const deprEntryIds = new Set<string>();
  if (asset.disposalDeprEntryId) deprEntryIds.add(asset.disposalDeprEntryId);
  for (const dr of disposalDeprRows) {
    if (dr.journalEntryId) deprEntryIds.add(dr.journalEntryId);
  }

  const reversedEntryMap = new Map<string, string>();
  let deprReversalEntryId: string | null = null;
  for (const entryId of deprEntryIds) {
    const [deprOrig] = await db
      .select({ status: journalEntries.status })
      .from(journalEntries)
      .where(eq(journalEntries.id, entryId))
      .limit(1);
    if (deprOrig?.status === "POSTED") {
      const revDepr = await reverseJournalEntry(db, ctx, entryId, {
        reason: `Reversão de amortização do abate ${asset.assetCode}: ${cleanReason}`,
        reversalDate: input.reversalDate,
      });
      reversedEntryMap.set(entryId, revDepr.reversalEntry.id);
      if (!deprReversalEntryId) deprReversalEntryId = revDepr.reversalEntry.id;
    }
  }

  let totalDeprReversedMinor = 0;
  for (const dr of disposalDeprRows) {
    const revId = dr.journalEntryId ? reversedEntryMap.get(dr.journalEntryId) : undefined;
    if (revId) {
      await db
        .update(fixedAssetDepreciations)
        .set({ isReversed: true, reversedByEntryId: revId })
        .where(eq(fixedAssetDepreciations.id, dr.id));
      totalDeprReversedMinor += dr.amountMinor;
    }
  }

  const restoredAccumDeprMinor = Math.max(0, asset.accumulatedDeprMinor - totalDeprReversedMinor);
  const depreciableBase = Math.max(0, asset.acquisitionCostMinor - asset.residualValueMinor);
  const restoredStatus = restoredAccumDeprMinor >= depreciableBase ? "FULLY_DEPRECIATED" : "ACTIVE";
  const eventDate = input.reversalDate ?? asset.disposalDate ?? new Date().toISOString().slice(0, 10);

  const [updated] = await db
    .update(fixedAssets)
    .set({
      status: restoredStatus,
      accumulatedDeprMinor: restoredAccumDeprMinor,
      disposalDate: null,
      disposalProceedsMinor: null,
      gainLossMinor: null,
      disposalReason: null,
      disposalReasonDetail: null,
      disposalNetBookValueMinor: null,
      disposalProceedsAccountKind: null,
      disposalProceedsAccountId: null,
      disposalJournalEntryId: null,
      disposalDeprEntryId: null,
      disposalPeriodId: null,
      disposedBy: null,
      disposedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(fixedAssets.id, asset.id))
    .returning();

  const [event] = await db
    .insert(fixedAssetDisposalEvents)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: asset.companyId,
      assetId: asset.id,
      eventType: "REVERSED",
      eventDate,
      periodId: asset.disposalPeriodId,
      reason: "REVERSAL",
      reasonDetail: cleanReason,
      acquisitionCostMinor: asset.acquisitionCostMinor,
      accumulatedDeprMinor: restoredAccumDeprMinor,
      proRataDeprMinor: totalDeprReversedMinor,
      netBookValueMinor: Math.max(0, asset.acquisitionCostMinor - restoredAccumDeprMinor),
      proceedsMinor: asset.disposalProceedsMinor ?? 0,
      gainLossMinor: asset.gainLossMinor ?? 0,
      journalEntryId: reversalJournalEntryId,
      deprJournalEntryId: deprReversalEntryId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: asset.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "FIXED_ASSET_DISPOSAL_REVERSED",
    entityType: "fixed_asset",
    entityId: asset.id,
    summary: `Abate do activo ${asset.assetCode} revertido com estorno contabilístico. Motivo: ${cleanReason}`,
    before: {
      status: "DISPOSED",
      disposalDate: asset.disposalDate,
      disposalJournalEntryId: asset.disposalJournalEntryId,
      accumulatedDeprMinor: asset.accumulatedDeprMinor,
    },
    after: {
      status: restoredStatus,
      accumulatedDeprMinor: restoredAccumDeprMinor,
      reversedDeprMinor: totalDeprReversedMinor,
      reversalJournalEntryId,
      deprReversalEntryId,
      reason: cleanReason,
    },
  });

  return {
    asset: updated,
    reversalJournalEntryId,
    deprReversalEntryId,
    reversedDeprMinor: totalDeprReversedMinor,
    event,
  };
}

export async function generateFixedAssetsMapPdf(db: AppDb, ctx: AuthContext, companyId: string) {
  const [[company], { assets, summary }] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
    listFixedAssets(db, ctx, companyId),
  ]);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  const disposedAssets = assets.filter((a) => a.status === "DISPOSED");

  const sections: Parameters<typeof generatePdfBuffer>[0]["sections"] = [
    {
      type: "kpis",
      kpis: [
        { label: "Bens em Exploração", value: String(summary.activeCount + summary.fullyDepreciatedCount) },
        { label: "Custo Activo", value: formatKz(summary.activeCostMinor) },
        { label: "Amort. Acum. Activa", value: formatKz(summary.activeAccumDeprMinor) },
        { label: "Valor Líquido Activo", value: formatKz(summary.activeNetBookValueMinor) },
        { label: "Bens Abatidos", value: String(summary.disposedCount) },
      ],
    },
    {
      type: "table",
      columns: [
        { header: "Código", width: 62 },
        { header: "Descrição do Bem", width: 152 },
        { header: "Cat.", width: 38 },
        { header: "Início Uso", width: 62 },
        { header: "Custo Aquisição", width: 88, align: "right" },
        { header: "Taxa Cont.", width: 52, align: "right" },
        { header: "Lim. Fiscal", width: 52, align: "right" },
        { header: "Amort. Acum.", width: 88, align: "right" },
        { header: "Valor Líquido", width: 88, align: "right" },
        { header: "Estado", width: 80, align: "center" },
      ],
      rows: [
        ...assets.map((a) => [
          a.assetCode,
          a.description,
          a.categoryCode,
          formatDateAO(a.startUseDate),
          formatKz(a.acquisitionCostMinor),
          `${(a.accountingRateBps / 100).toFixed(2)}%`,
          `${(a.fiscalMaxRateBps / 100).toFixed(2)}%`,
          formatKz(a.accumulatedDeprMinor),
          { text: formatKz(a.status === "DISPOSED" ? 0 : a.netBookValueMinor), bold: true },
          a.status === "ACTIVE"
            ? "Activo"
            : a.status === "DISPOSED"
            ? "Abatido"
            : "Totalm. Amort.",
        ]),
        [
          { text: "TOTAL ACT.", bold: true },
          { text: `${summary.activeCount + summary.fullyDepreciatedCount} activo(s) · ${summary.disposedCount} abatido(s)`, bold: true },
          "",
          "",
          { text: formatKz(summary.activeCostMinor), bold: true },
          "",
          "",
          { text: formatKz(summary.activeAccumDeprMinor), bold: true },
          { text: formatKz(summary.activeNetBookValueMinor), bold: true },
          "",
        ],
      ],
    },
  ];

  if (disposedAssets.length > 0) {
    sections.push({
      type: "heading",
      text: "Bens Abatidos / Alienados (excluídos dos totais do activo)",
    });
    sections.push({
      type: "table",
      columns: [
        { header: "Código", width: 64 },
        { header: "Descrição", width: 130 },
        { header: "Data Abate", width: 64 },
        { header: "Motivo", width: 120 },
        { header: "Custo", width: 78, align: "right" },
        { header: "Amort. Abate", width: 78, align: "right" },
        { header: "VNC Abate", width: 76, align: "right" },
        { header: "Venda", width: 74, align: "right" },
        { header: "Mais/Menos-Valia", width: 78, align: "right" },
      ],
      rows: disposedAssets.map((a) => [
        a.assetCode,
        a.description,
        a.disposalDate ? formatDateAO(a.disposalDate) : "—",
        a.disposalReasonLabel,
        formatKz(a.acquisitionCostMinor),
        formatKz(a.accumulatedDeprMinor),
        formatKz(a.disposalNetBookValueMinor ?? Math.max(0, a.acquisitionCostMinor - a.accumulatedDeprMinor)),
        formatKz(a.disposalProceedsMinor ?? 0),
        formatKz(a.gainLossMinor ?? 0),
      ]),
    });
  }

  return generatePdfBuffer({
    title: "Mapa de Reintegrações e Amortizações (DP n.º 207/15)",
    subtitle: "Activos fixos tangíveis e intangíveis · Controlo de limites fiscais por CAE · Abates e baixas",
    companyName: company.name,
    companyNif: company.nif,
    orientation: "landscape",
    sections,
  });
}

// ============================================================================
// 2. PRONTIDÃO FATURAÇÃO ELETRÓNICA 2026–2027 (DE 683/25 / DP 71/25)
// ============================================================================

export async function getEInvoiceReadiness(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const [[company], series, batches] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
    db
      .select()
      .from(einvoiceSeries)
      .where(and(eq(einvoiceSeries.workspaceId, ctx.workspace.id), eq(einvoiceSeries.companyId, companyId)))
      .orderBy(asc(einvoiceSeries.seriesCode)),
    db
      .select()
      .from(einvoiceBatches)
      .where(and(eq(einvoiceBatches.workspaceId, ctx.workspace.id), eq(einvoiceBatches.companyId, companyId)))
      .orderBy(desc(einvoiceBatches.createdAt))
      .limit(20),
  ]);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  const now = Date.now();
  const mandateDate = new Date("2027-01-01T00:00:00Z").getTime();
  const daysUntil2027Mandate = Math.max(0, Math.ceil((mandateDate - now) / (1000 * 60 * 60 * 24)));

  const seriesWithAlerts = series.map((s) => {
    const daysSinceLast = s.lastCommunicatedAt
      ? Math.floor((now - new Date(s.lastCommunicatedAt).getTime()) / (1000 * 60 * 60 * 24))
      : null;
    const near60DayExpiry = daysSinceLast !== null && daysSinceLast >= 45;
    return { ...s, daysSinceLastCommunicated: daysSinceLast, near60DayExpiry };
  });

  return {
    legalBasis: "Decreto Presidencial n.º 71/25 e Decreto Executivo n.º 683/25 (Faturação Eletrónica Angola)",
    maxInvoicesPerBatch: 30,
    daysUntil2027Mandate,
    hasValidAgtCertification: company.softwareValidationNumber !== "0" && company.softwareValidationNumber.includes("/AGT/"),
    certificationNotice:
      company.softwareValidationNumber === "0"
        ? "Conector JSON + JWS pronto em modo técnico de preparação. Submissão em produção requer certificado digital e homologação AGT (SoftwareValidationNumber oficial)."
        : `SoftwareValidationNumber registado: ${company.softwareValidationNumber}.`,
    series: seriesWithAlerts,
    batches,
  };
}

export async function createEInvoiceSeries(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; seriesCode: string; docType: string; agtSeriesRef?: string; environment?: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "configurar séries de faturação eletrónica");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [row] = await db
    .insert(einvoiceSeries)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      seriesCode: input.seriesCode.trim().toUpperCase(),
      docType: input.docType.trim().toUpperCase(),
      agtSeriesRef: input.agtSeriesRef?.trim() ?? "",
      environment: input.environment === "PRODUCAO" ? "PRODUCAO" : "HOMOLOGACAO",
    })
    .returning();
  return row;
}

export async function prepareEInvoiceBatch(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId?: string | null;
    seriesCode: string;
    invoices: Array<{
      number: string;
      issueDate: string;
      customerNif: string;
      customerName: string;
      netMinor: number;
      vatMinor: number;
      grossMinor: number;
    }>;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "preparar lote de faturação eletrónica");
  await assertCompanyAccess(db, ctx, input.companyId);

  if (input.invoices.length === 0) {
    throw new ValidationError("Indique pelo menos 1 factura para o lote.");
  }
  if (input.invoices.length > 30) {
    throw new ValidationError(
      "O Decreto Executivo n.º 683/25 limita os lotes de faturação eletrónica a um máximo de 30 faturas por envio."
    );
  }

  const [company] = await db.select().from(companies).where(eq(companies.id, input.companyId)).limit(1);
  const batchRef = `EINV-${input.seriesCode}-${Date.now()}`;
  const payloadJson = {
    schemaVersion: "AGT-EFATURA-1.0",
    taxRegistrationNumber: company?.nif ?? "",
    softwareValidationNumber: company?.softwareValidationNumber ?? "0",
    submissionGUID: batchRef,
    submissionTimeStamp: new Date().toISOString(),
    numberOfEntries: input.invoices.length,
    documents: input.invoices.map((inv) => ({
      documentNo: inv.number,
      documentDate: inv.issueDate,
      customerTaxID: inv.customerNif,
      customerName: inv.customerName,
      netTotal: (inv.netMinor / 100).toFixed(2),
      taxPayable: (inv.vatMinor / 100).toFixed(2),
      grossTotal: (inv.grossMinor / 100).toFixed(2),
    })),
  };

  const jwsHeaderJson = {
    alg: "RS256",
    typ: "JOSE+JSON",
    kid: company?.softwareValidationNumber === "0" ? "PENDING_AGT_CERT" : company?.softwareValidationNumber,
  };

  const [batch] = await db
    .insert(einvoiceBatches)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId ?? null,
      batchRef,
      invoiceCount: input.invoices.length,
      payloadJson,
      jwsHeaderJson,
      jwsSignatureStatus: "UNSIGNED_AWAITING_CERT",
      submissionStatus: "PREPARED",
      createdBy: ctx.user.id,
    })
    .returning();

  return batch;
}

// ============================================================================
// 3. FICHEIRO DE INVENTÁRIOS (Circular n.º 05/GACA/GJ/DSF/AGT/2026 — 15 Fev)
// ============================================================================

export async function upsertInventoryItem(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    fiscalYear: number;
    productCode: string;
    description: string;
    category: "M" | "P" | "A" | "S" | "T";
    unitOfMeasure: string;
    quantity: number;
    unitCostMinor: number;
    accountCode?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "registar item de inventário");
  await assertCompanyAccess(db, ctx, input.companyId);

  const quantityMilli = Math.round(input.quantity * 1000);
  const totalValueMinor = Math.round((quantityMilli * input.unitCostMinor) / 1000);

  const [existing] = await db
    .select()
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.companyId, input.companyId),
        eq(inventoryItems.fiscalYear, input.fiscalYear),
        eq(inventoryItems.productCode, input.productCode.trim().toUpperCase())
      )
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(inventoryItems)
      .set({
        description: input.description.trim(),
        category: input.category,
        unitOfMeasure: input.unitOfMeasure.trim().toUpperCase(),
        quantityMilli,
        unitCostMinor: input.unitCostMinor,
        totalValueMinor,
        accountCode: input.accountCode?.trim() || "26.1",
      })
      .where(eq(inventoryItems.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(inventoryItems)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      fiscalYear: input.fiscalYear,
      productCode: input.productCode.trim().toUpperCase(),
      description: input.description.trim(),
      category: input.category,
      unitOfMeasure: input.unitOfMeasure.trim().toUpperCase(),
      quantityMilli,
      unitCostMinor: input.unitCostMinor,
      totalValueMinor,
      accountCode: input.accountCode?.trim() || "26.1",
    })
    .returning();
  return created;
}

export async function exportInventoryReport(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    fiscalYear: number;
    format: "json" | "xml" | "csv" | "no_inventory_pdf" | "pdf" | "xlsx";
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const [[company], items] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1),
    db
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.workspaceId, ctx.workspace.id),
          eq(inventoryItems.companyId, params.companyId),
          eq(inventoryItems.fiscalYear, params.fiscalYear)
        )
      )
      .orderBy(asc(inventoryItems.productCode)),
  ]);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  const totalValueMinor = items.reduce((s, i) => s + i.totalValueMinor, 0);

  if (params.format === "xlsx") {
    const xlsx = await generateExcelBuffer({
      sheetName: `Inventário ${params.fiscalYear}`,
      title: `Mapa de Inventários / Existências — Exercício ${params.fiscalYear}`,
      subtitle: "Circular n.º 05/GACA/GJ/DSF/AGT/2026 (Prazo: 15 de Fevereiro) · Valores em Kwanzas (AOA)",
      companyName: company.name,
      companyNif: company.nif,
      periodLabel: `Exercício ${params.fiscalYear}`,
      columns: [
        { header: "Categoria", key: "category", width: 12, align: "center" },
        { header: "Código", key: "productCode", width: 18 },
        { header: "Descrição do Artigo", key: "description", width: 38 },
        { header: "Conta PGCA", key: "accountCode", width: 14, align: "center" },
        { header: "Unidade", key: "unit", width: 11, align: "center" },
        { header: "Quantidade", key: "quantity", width: 15, align: "right", numFmt: "#,##0.000" },
        { header: "Custo Unitário (AOA)", key: "unitCost", width: 20, align: "right", numFmt: AOA_NUM_FMT },
        { header: "Valor Total (AOA)", key: "total", width: 20, align: "right", numFmt: AOA_NUM_FMT },
      ],
      rows: items.map((i) => ({
        category: i.category,
        productCode: i.productCode,
        description: i.description,
        accountCode: i.accountCode || "26.1",
        unit: i.unitOfMeasure,
        quantity: Number((i.quantityMilli / 1000).toFixed(3)),
        unitCost: minorToExcelNumber(i.unitCostMinor),
        total: minorToExcelNumber(i.totalValueMinor),
      })),
      totalsRow: {
        category: "TOTAL",
        productCode: `${items.length} art.`,
        total: minorToExcelNumber(totalValueMinor),
      },
    });
    return {
      buffer: xlsx,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `somaqui-inventario-${company.nif}-${params.fiscalYear}.xlsx`,
    };
  }

  if (params.format === "pdf") {
    const pdf = generatePdfBuffer({
      title: `Mapa de Inventários / Existências — Exercício ${params.fiscalYear}`,
      subtitle: "Nos termos da Circular n.º 05/GACA/GJ/DSF/AGT/2026 (Prazo: 15 de Fevereiro) · Valores em Kwanzas (AOA)",
      companyName: company.name,
      companyNif: company.nif,
      periodLabel: `Exercício ${params.fiscalYear}`,
      footerNote: "SOMAQUI · Um produto DISRUPTA · Mapa de Inventários (AGT)",
      orientation: "landscape",
      sections: [
        {
          type: "kpis",
          kpis: [
            { label: "Total de Artigos", value: String(items.length) },
            { label: "Valor Total de Existências", value: formatKz(totalValueMinor) },
            { label: "Estado", value: items.length === 0 ? "Sem existências" : "Inventário valorizado" },
          ],
        },
        {
          type: "table",
          columns: [
            { header: "Cat.", width: 42, align: "center" },
            { header: "Código", width: 88 },
            { header: "Descrição", width: 242 },
            { header: "Conta", width: 58, align: "center" },
            { header: "Un.", width: 42, align: "center" },
            { header: "Qtd.", width: 80, align: "right" },
            { header: "Custo Unit. (Kz)", width: 100, align: "right" },
            { header: "Valor Total (Kz)", width: 110, align: "right" },
          ],
          rows: [
            ...items.map((i) => [
              i.category,
              i.productCode,
              i.description,
              i.accountCode || "26.1",
              i.unitOfMeasure,
              (i.quantityMilli / 1000).toFixed(3),
              formatKz(i.unitCostMinor, { showCurrency: false }),
              formatKz(i.totalValueMinor, { showCurrency: false }),
            ]),
            [
              { text: "TOTAL", bold: true },
              { text: `${items.length} artigo(s)`, bold: true },
              "",
              "",
              "",
              "",
              "",
              { text: formatKz(totalValueMinor, { showCurrency: false }), bold: true },
            ],
          ],
        },
        {
          type: "signatures",
          signatures: [
            { role: "A Administração / Gerência", name: company.name, credential: `NIF ${company.nif}` },
            {
              role: "O Contabilista Responsável",
              name: company.accountantName || "—",
              credential: company.ocpcaNumber ? `OCPCA ${company.ocpcaNumber}` : "",
            },
          ],
        },
      ],
    });
    return {
      buffer: pdf,
      contentType: "application/pdf",
      filename: `somaqui-inventario-${company.nif}-${params.fiscalYear}.pdf`,
    };
  }

  if (params.format === "no_inventory_pdf") {
    const pdf = generatePdfBuffer({
      title: `Declaração de Inexistência de Existências — Exercício ${params.fiscalYear}`,
      subtitle: "Nos termos da Circular n.º 05/GACA/GJ/DSF/AGT/2026 (Prazo: 15 de Fevereiro)",
      companyName: company.name,
      companyNif: company.nif,
      sections: [
        {
          type: "paragraph",
          text: `A entidade ${company.name}, portadora do Número de Identificação Fiscal (NIF) ${company.nif}, com sede em ${[company.address, company.municipality || company.city, company.province].filter(Boolean).join(", ") || "Angola"}, declara para os devidos efeitos fiscais junto da Administração Geral Tributária (AGT) que, à data de 31 de Dezembro de ${params.fiscalYear}, não dispunha de quaisquer existências / inventários (mercadorias, matérias-primas ou produtos) em armazém, exercendo actividade exclusivamente de prestação de serviços.`,
        },
        {
          type: "notice",
          text:
            items.length > 0
              ? `ATENÇÃO: Existem ${items.length} artigo(s) registado(s) no inventário de ${params.fiscalYear} (total ${formatKz(totalValueMinor)}). Verifique antes de submeter declaração de inexistência.`
              : "Confirmado no sistema: 0 artigos de existências registados para este exercício.",
        },
        {
          type: "signatures",
          signatures: [
            { role: "A Administração / Gerência", name: company.name, credential: `NIF ${company.nif}` },
            {
              role: "O Contabilista Responsável",
              name: company.accountantName || "—",
              credential: company.ocpcaNumber ? `OCPCA ${company.ocpcaNumber}` : "",
            },
          ],
        },
      ],
    });
    return {
      buffer: pdf,
      contentType: "application/pdf",
      filename: `declaracao-inexistencia-existencias-${company.nif}-${params.fiscalYear}.pdf`,
    };
  }

  if (params.format === "csv") {
    const header = "ProductCategory;ProductCode;ProductDescription;ProductNumberCode;ClosingStockQuantity;UnitOfMeasure;UnitCost;TotalValue\n";
    const rows = items
      .map(
        (i) =>
          `${i.category};${i.productCode};"${i.description.replace(/"/g, '""')}";${i.productCode};${(i.quantityMilli / 1000).toFixed(3)};${i.unitOfMeasure};${(i.unitCostMinor / 100).toFixed(2)};${(i.totalValueMinor / 100).toFixed(2)}`
      )
      .join("\n");
    return {
      buffer: Buffer.from("\uFEFF" + header + rows, "utf-8"),
      contentType: "text/csv; charset=utf-8",
      filename: `inventario-agt-${company.nif}-${params.fiscalYear}.csv`,
    };
  }

  if (params.format === "xml") {
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<StockFile xmlns="urn:AGT:Inventory:AO_1.0">',
      "  <StockHeader>",
      '    <FileVersion>1.0_AO_2026</FileVersion>',
      `    <TaxRegistrationNumber>${esc(company.nif)}</TaxRegistrationNumber>`,
      `    <FiscalYear>${params.fiscalYear}</FiscalYear>`,
      `    <EndDate>${params.fiscalYear}-12-31</EndDate>`,
      `    <NoStock>${items.length === 0 ? "true" : "false"}</NoStock>`,
      "  </StockHeader>",
      ...items.map(
        (i) =>
          `  <Stock>\n    <ProductCategory>${esc(i.category)}</ProductCategory>\n    <ProductCode>${esc(i.productCode)}</ProductCode>\n    <ProductDescription>${esc(i.description)}</ProductDescription>\n    <ClosingStockQuantity>${(i.quantityMilli / 1000).toFixed(3)}</ClosingStockQuantity>\n    <UnitOfMeasure>${esc(i.unitOfMeasure)}</UnitOfMeasure>\n    <UnitCost>${(i.unitCostMinor / 100).toFixed(2)}</UnitCost>\n    <TotalValue>${(i.totalValueMinor / 100).toFixed(2)}</TotalValue>\n  </Stock>`
      ),
      "</StockFile>",
    ].join("\n");
    return {
      buffer: Buffer.from(lines, "utf-8"),
      contentType: "application/xml; charset=utf-8",
      filename: `inventario-agt-${company.nif}-${params.fiscalYear}.xml`,
    };
  }

  return {
    data: {
      legalBasis: "Circular n.º 05/GACA/GJ/DSF/AGT/2026 (Prazo: 15 de Fevereiro)",
      company: { id: company.id, name: company.name, nif: company.nif },
      fiscalYear: params.fiscalYear,
      itemCount: items.length,
      totalValueMinor,
      hasNoInventory: items.length === 0,
      items,
    },
  };
}
