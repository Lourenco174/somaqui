import { and, desc, eq, isNull, lte, or, gte } from "drizzle-orm";
import type { AppDb } from "@/db";
import { taxRuleSets } from "@/db/schema";
import { NotFoundError } from "@/lib/errors";

export type TaxRuleDomain =
  | "IRT"
  | "INSS"
  | "IVA"
  | "WITHHOLDINGS"
  | "INDUSTRIAL_TAX"
  | "FIXED_ASSETS";

export interface IrtBracket {
  index: number;
  minMinor: number;
  maxMinor: number | null;
  fixedMinor: number;
  rateBps: number;
  excessOverMinor: number;
}

export interface IrtRuleSet {
  exemptionThresholdMinor: number;
  foodAllowanceExemptCapMinor: number;
  transportAllowanceExemptCapMinor: number;
  familyAllowanceExemptMaxBps: number;
  seniorAgeExempt: number;
  disabilityMinPercentExempt: number;
  brackets: IrtBracket[];
}

export interface InssRuleSet {
  employeeRateBps: number;
  employerRateBps: number;
  includeFoodAllowance: boolean;
  includeTransportAllowance: boolean;
  includeFamilyAllowance: boolean;
  includeVacationChristmas: boolean;
}

export interface IvaRuleSet {
  standardRateBps: number;
  reducedHotelariaRateBps: number;
  foodAgriIndustryRateBps: number;
  cabindaSpecialRateBps: number;
  cabindaAnnexIIIRateBps: number;
  exclusionThresholdMinor: number;
  exclusionMaxDocsPerYear: number;
  simplifiedMaxThresholdMinor: number;
  simplifiedOutputRateBps: number;
  simplifiedDeductibleCapBps: number;
  proRataFullDeductionThresholdBps: number;
  thresholdAlertWarnPct: number;
  thresholdAlertCriticalPct: number;
}

export interface WithholdingsRuleSet {
  iiServiceRateBps: number;
  iiResidentMinimumMinor: number;
  iiNonResidentMinimumMinor: number;
  iiExemptCategories: string[];
  selfBillingGoodsRateBps: number;
  selfBillingServicesRateBps: number;
  selfBillingPaymentDays: number;
  selfBillingGeneralCostCapBps: number;
  selfBillingAgriCostCapBps: number;
  ipRentEffectiveRateBps: number;
  iacSectionARateBps: number;
  iacSectionBRateBps: number;
  stampDutyReceiptRateBps: number;
  stampDutyBankCommissionRateBps: number;
}

export interface IndustrialTaxRuleSet {
  ratesBps: Record<string, number>;
  aipexZoneReductionBps: Record<string, number>;
  provisionalPaymentRateBps: number;
  lossCarryforwardYears: number;
  autonomousImproperlyDocBps: number;
  autonomousUndocumentedBps: number;
  autonomousNonMecenatoDonationsBps: number;
  autonomousConfidentialStandardBps: number;
  autonomousConfidentialElevatedBps: number;
}

export interface FixedAssetCategoryRule {
  code: string;
  caePrefix: string;
  label: string;
  maxRateBps: number;
  usefulLifeYears: number;
}

export interface FixedAssetsRuleSet {
  defaultSection: string;
  categories: FixedAssetCategoryRule[];
}

export interface LoadedTaxRuleSet<T> {
  id: string;
  code: string;
  domain: TaxRuleDomain;
  versionLabel: string;
  legalReference: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  rules: T;
}

/**
 * Resolve o conjunto de regras fiscais em vigor numa data de referência (YYYY-MM-DD)
 * a partir da tabela versionada `tax_rule_sets` no PostgreSQL (nunca hardcoded).
 */
export async function getActiveTaxRuleSet<T>(
  db: AppDb,
  domain: TaxRuleDomain,
  asOfDate = new Date().toISOString().slice(0, 10)
): Promise<LoadedTaxRuleSet<T>> {
  const [matched] = await db
    .select()
    .from(taxRuleSets)
    .where(
      and(
        eq(taxRuleSets.domain, domain),
        eq(taxRuleSets.isActive, true),
        lte(taxRuleSets.effectiveFrom, asOfDate),
        or(isNull(taxRuleSets.effectiveTo), gte(taxRuleSets.effectiveTo, asOfDate))
      )
    )
    .orderBy(desc(taxRuleSets.effectiveFrom))
    .limit(1);

  if (matched) {
    return {
      id: matched.id,
      code: matched.code,
      domain,
      versionLabel: matched.versionLabel,
      legalReference: matched.legalReference,
      effectiveFrom: matched.effectiveFrom,
      effectiveTo: matched.effectiveTo,
      rules: matched.rulesJson as T,
    };
  }

  // Fallback para o conjunto mais recente activo caso a data de consulta seja anterior à 1.ª vigência
  const [latest] = await db
    .select()
    .from(taxRuleSets)
    .where(and(eq(taxRuleSets.domain, domain), eq(taxRuleSets.isActive, true)))
    .orderBy(desc(taxRuleSets.effectiveFrom))
    .limit(1);

  if (!latest) {
    throw new NotFoundError(
      `Tabela fiscal versionada não encontrada para o domínio "${domain}". Execute as migrações da base de dados.`
    );
  }

  return {
    id: latest.id,
    code: latest.code,
    domain,
    versionLabel: latest.versionLabel,
    legalReference: latest.legalReference,
    effectiveFrom: latest.effectiveFrom,
    effectiveTo: latest.effectiveTo,
    rules: latest.rulesJson as T,
  };
}

export async function listAllTaxRuleSets(db: AppDb) {
  return db
    .select()
    .from(taxRuleSets)
    .where(eq(taxRuleSets.isActive, true))
    .orderBy(taxRuleSets.domain, desc(taxRuleSets.effectiveFrom));
}

export async function upsertTaxRuleSet(
  db: AppDb,
  input: {
    code: string;
    domain: TaxRuleDomain;
    versionLabel: string;
    legalReference: string;
    effectiveFrom: string;
    effectiveTo?: string | null;
    rules: Record<string, unknown>;
  }
) {
  const [existing] = await db
    .select()
    .from(taxRuleSets)
    .where(eq(taxRuleSets.code, input.code))
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(taxRuleSets)
      .set({
        versionLabel: input.versionLabel,
        legalReference: input.legalReference,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo ?? null,
        rulesJson: input.rules,
      })
      .where(eq(taxRuleSets.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(taxRuleSets)
    .values({
      code: input.code,
      domain: input.domain,
      versionLabel: input.versionLabel,
      legalReference: input.legalReference,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      rulesJson: input.rules,
      isActive: true,
    })
    .returning();
  return created;
}

export function roundHalfUp(numerator: number, denominator: number): number {
  if (denominator === 0) return 0;
  return Math.round(numerator / denominator);
}

/** Calcula taxa em basis points (10000 = 100%, 650 = 6.5%) com precisão inteira em cêntimos */
export function applyBps(amountMinor: number, bps: number): number {
  return Math.round((amountMinor * bps) / 10_000);
}
