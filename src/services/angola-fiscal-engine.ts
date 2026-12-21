import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  counterparties,
  documents,
  employees,
  fixedAssetDepreciations,
  industrialTaxFilings,
  journalEntries,
  journalEntryLines,
  journals,
  payrollItems,
  payrollRuns,
  taxLossCarryforwards,
  taxWithholdingItems,
  vatAgtPrefillImports,
} from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { recordAudit } from "./audit";
import { ensureOperationalFiscalSubaccounts } from "./company-service";
import { getAccountBalanceSnapshots, getIncomeStatementReport } from "./financial-statements-service";
import { createJournalEntry } from "./ledger-service";
import {
  applyBps,
  getActiveTaxRuleSet,
  type IndustrialTaxRuleSet,
  type InssRuleSet,
  type IrtRuleSet,
  type IvaRuleSet,
  type WithholdingsRuleSet,
} from "./tax-rules-service";

// ============================================================================
// 1. MOTOR DE IVA ANGOLA 2026 (Regime Geral, Simplificado, Exclusão, Cabinda)
// ============================================================================

export type VatItemCategory =
  | "STANDARD"
  | "HOTELARIA_RESTAURACAO"
  | "ANEXO_I_II_ALIMENTAR_AGRI_IND"
  | "ANEXO_III"
  | "ISENTO_ART_12"
  | "TAXA_ZERO_ART_15_16";

export function resolveEffectiveVatRateBps(
  ivaRules: IvaRuleSet,
  params: {
    province: string;
    companyRegimeIva: string;
    category: VatItemCategory;
  }
): { rateBps: number; taxCode: string; regionCode: string; note: string } {
  const isCabinda = params.province.trim().toLowerCase() === "cabinda";

  if (params.companyRegimeIva === "EXCLUSAO") {
    return {
      rateBps: 0,
      taxCode: "ISE",
      regionCode: isCabinda ? "AO-CAB" : "AO",
      note: "IVA — Regime de Exclusão (menção obrigatória na factura; limite anual 25M Kz / 300 docs).",
    };
  }

  if (params.category === "ISENTO_ART_12") {
    return {
      rateBps: 0,
      taxCode: "ISE",
      regionCode: isCabinda ? "AO-CAB" : "AO",
      note: "Isento nos termos do art. 12.º do CIVA (sem direito à dedução).",
    };
  }

  if (params.category === "TAXA_ZERO_ART_15_16") {
    return {
      rateBps: 0,
      taxCode: "ISE",
      regionCode: isCabinda ? "AO-CAB" : "AO",
      note: "Taxa zero (exportações / operações assimiladas arts. 15.º e 16.º CIVA — com direito à dedução).",
    };
  }

  if (isCabinda) {
    if (params.category === "ANEXO_III") {
      return {
        rateBps: ivaRules.cabindaAnnexIIIRateBps,
        taxCode: "NOR",
        regionCode: "AO-CAB",
        note: "Província de Cabinda — Excepção Anexo III sujeita à taxa geral de 14%.",
      };
    }
    return {
      rateBps: ivaRules.cabindaSpecialRateBps,
      taxCode: "OUT",
      regionCode: "AO-CAB",
      note: "Regime Especial da Província de Cabinda — taxa de 1%.",
    };
  }

  if (params.category === "ANEXO_I_II_ALIMENTAR_AGRI_IND") {
    return {
      rateBps: ivaRules.foodAgriIndustryRateBps,
      taxCode: "INT",
      regionCode: "AO",
      note: "Taxa de 5% — Bens alimentares de amplo consumo, insumos agrícolas ou equipamentos industriais (Lei n.º 14/25).",
    };
  }

  if (params.category === "HOTELARIA_RESTAURACAO") {
    return {
      rateBps: ivaRules.reducedHotelariaRateBps,
      taxCode: "RED",
      regionCode: "AO",
      note: "Taxa reduzida de 7% (Hotelaria / Restauração / Regime Simplificado).",
    };
  }

  return {
    rateBps: ivaRules.standardRateBps,
    taxCode: "NOR",
    regionCode: "AO",
    note: "Taxa normal de IVA (14%).",
  };
}

/**
 * Calcula o desdobramento contabilístico completo de uma factura de serviços
 * com IVA, Retenção de Imposto Industrial (6,5%) e IVA Cativo (50% ou 100%).
 */
export function calculateServiceInvoiceTaxSplit(
  withholdingRules: WithholdingsRuleSet,
  params: {
    baseMinor: number;
    vatRateBps: number;
    applyIIWithholding: boolean;
    vatCaptiveRateBps: number; // 0 | 5000 | 10000
    isNonResident?: boolean;
    exemptCategory?: string;
  }
) {
  const vatMinor = applyBps(params.baseMinor, params.vatRateBps);
  const vatCaptiveMinor = applyBps(vatMinor, params.vatCaptiveRateBps);

  let iiRateBps = 0;
  let iiWithheldMinor = 0;
  let iiNote = "Sem retenção de Imposto Industrial aplicável.";

  if (params.applyIIWithholding) {
    const isExemptCat =
      params.exemptCategory &&
      withholdingRules.iiExemptCategories.includes(params.exemptCategory.toUpperCase());
    const minThreshold = params.isNonResident
      ? withholdingRules.iiNonResidentMinimumMinor
      : withholdingRules.iiResidentMinimumMinor;

    if (isExemptCat) {
      iiNote = `Excluído de retenção II (${params.exemptCategory}).`;
    } else if (!params.isNonResident && params.baseMinor < minThreshold) {
      iiNote = `Serviço residente inferior a ${formatKz(minThreshold)} — dispensado de retenção II 6,5%.`;
    } else {
      iiRateBps = withholdingRules.iiServiceRateBps;
      iiWithheldMinor = applyBps(params.baseMinor, iiRateBps);
      iiNote = params.isNonResident
        ? "Retenção liberatória II 6,5% (art. 73.º CII — não residente)."
        : "Retenção provisória II 6,5% (art. 67.º CII — residente).";
    }
  }

  // Valor líquido a receber do cliente / a pagar ao fornecedor
  const totalInvoiceMinor = params.baseMinor + vatMinor;
  const clientReceivableMinor = totalInvoiceMinor - iiWithheldMinor - vatCaptiveMinor;

  return {
    baseMinor: params.baseMinor,
    vatRateBps: params.vatRateBps,
    vatOutputMinor: vatMinor,
    vatCaptiveRateBps: params.vatCaptiveRateBps,
    vatCaptiveMinor,
    iiRateBps,
    iiWithheldMinor,
    iiNote,
    totalInvoiceMinor,
    clientReceivableMinor,
    // Verifica partida dobrada: Cliente + II Retido + IVA Cativo === Proveito + IVA Liquidado
    isBalanced:
      clientReceivableMinor + iiWithheldMinor + vatCaptiveMinor === params.baseMinor + vatMinor,
  };
}

export function applyProRataRule(
  ivaRules: IvaRuleSet,
  vatSupportedMinor: number,
  taxableTurnoverMinor: number,
  totalTurnoverMinor: number
) {
  if (totalTurnoverMinor <= 0) {
    return {
      rawProRataBps: 10000,
      effectiveProRataBps: 10000,
      deductibleMinor: vatSupportedMinor,
      nonDeductibleMinor: 0,
      applied98PercentRule: false,
    };
  }
  const rawProRataBps = Math.min(
    10000,
    Math.max(0, Math.round((taxableTurnoverMinor * 10000) / totalTurnoverMinor))
  );
  const applied98PercentRule = rawProRataBps >= ivaRules.proRataFullDeductionThresholdBps;
  const effectiveProRataBps = applied98PercentRule ? 10000 : rawProRataBps;
  const deductibleMinor = applyBps(vatSupportedMinor, effectiveProRataBps);
  const nonDeductibleMinor = vatSupportedMinor - deductibleMinor;
  return {
    rawProRataBps,
    effectiveProRataBps,
    deductibleMinor,
    nonDeductibleMinor,
    applied98PercentRule,
  };
}

export async function getVatPeriodSummary(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string; proRataTaxablePct?: number }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const [company] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, params.companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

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

  const ivaRuleSet = await getActiveTaxRuleSet<IvaRuleSet>(db, "IVA", period.endDate);
  const snaps = await getAccountBalanceSnapshots(
    db,
    ctx.workspace.id,
    params.companyId,
    period.startDate,
    period.endDate
  );

  // Volume de negócios acumulado no ano civil para alertas de 80%/100% de mudança de regime IVA
  const yearPrefix = period.endDate.slice(0, 4);
  const ytdSnaps = await getAccountBalanceSnapshots(
    db,
    ctx.workspace.id,
    params.companyId,
    `${yearPrefix}-01-01`,
    period.endDate
  );
  const ytdTurnoverMinor = ytdSnaps
    .filter((s) => s.code === "61" || s.code.startsWith("61.") || s.code === "62" || s.code.startsWith("62."))
    .reduce((sum, s) => sum + (s.periodCreditMinor - s.periodDebitMinor), 0);

  const sumNetDebit = (prefix: string) =>
    snaps
      .filter((s) => s.code === prefix || s.code.startsWith(`${prefix}.`))
      .reduce((sum, s) => sum + s.closingNetMinor, 0);
  const sumPeriodMove = (prefix: string, side: "DEBIT" | "CREDIT") =>
    snaps
      .filter((s) => s.code === prefix || s.code.startsWith(`${prefix}.`))
      .reduce(
        (sum, s) =>
          sum + (side === "DEBIT" ? s.periodDebitMinor - s.periodCreditMinor : s.periodCreditMinor - s.periodDebitMinor),
        0
      );

  const ivaSuportado3451 = Math.max(0, sumNetDebit("34.5.1"));
  const ivaDedutivel3452 = Math.max(0, sumPeriodMove("34.5.2", "DEBIT"));
  const ivaLiquidado3453 = Math.max(0, sumPeriodMove("34.5.3", "CREDIT"));
  const ivaRegularizacoes3454 = sumPeriodMove("34.5.4", "CREDIT");
  const ivaCativoPagar34562 = Math.max(0, sumPeriodMove("34.5.6.2", "CREDIT"));
  const ivaCativoRecuperar34572 = Math.max(0, sumPeriodMove("34.5.7.2", "DEBIT"));

  // Regime simplificado: 7% sobre recebimentos / 10% dedutível
  const isSimplified = company.regimeIva === "SIMPLIFICADO";
  const periodTurnoverMinor = snaps
    .filter((s) => s.code.startsWith("61") || s.code.startsWith("62"))
    .reduce((sum, s) => sum + (s.periodCreditMinor - s.periodDebitMinor), 0);

  const proRata = applyProRataRule(
    ivaRuleSet.rules,
    ivaDedutivel3452 + ivaSuportado3451,
    params.proRataTaxablePct ?? 100,
    100
  );

  let apuramentoNetMinor: number; // > 0 a pagar (34.5.6.1), < 0 a recuperar (34.5.7.1)
  if (isSimplified) {
    const output7 = applyBps(Math.max(0, periodTurnoverMinor), ivaRuleSet.rules.simplifiedOutputRateBps);
    const maxDed = applyBps(proRata.deductibleMinor, ivaRuleSet.rules.simplifiedDeductibleCapBps);
    apuramentoNetMinor = output7 - maxDed;
  } else {
    apuramentoNetMinor = ivaLiquidado3453 + ivaRegularizacoes3454 - proRata.deductibleMinor - ivaCativoRecuperar34572;
  }

  // Alertas de limiar de regime (Lei n.º 14/25)
  const thresholdAlerts: Array<{ severity: "WARNING" | "CRITICAL"; message: string }> = [];
  if (company.regimeIva === "EXCLUSAO") {
    const pct = Math.round((ytdTurnoverMinor / ivaRuleSet.rules.exclusionThresholdMinor) * 100);
    if (pct >= ivaRuleSet.rules.thresholdAlertCriticalPct) {
      thresholdAlerts.push({
        severity: "CRITICAL",
        message: `Volume de negócios acumulado (${formatKz(ytdTurnoverMinor)}) atingiu ${pct}% do limiar de Exclusão (${formatKz(ivaRuleSet.rules.exclusionThresholdMinor)}). Mudança obrigatória para o Regime Simplificado/Geral até ao fim do mês seguinte (Lei n.º 14/25).`,
      });
    } else if (pct >= ivaRuleSet.rules.thresholdAlertWarnPct) {
      thresholdAlerts.push({
        severity: "WARNING",
        message: `Volume de negócios acumulado atingiu ${pct}% do limiar de Exclusão (${formatKz(ivaRuleSet.rules.exclusionThresholdMinor)}).`,
      });
    }
  } else if (company.regimeIva === "SIMPLIFICADO") {
    const pct = Math.round((ytdTurnoverMinor / ivaRuleSet.rules.simplifiedMaxThresholdMinor) * 100);
    if (pct >= ivaRuleSet.rules.thresholdAlertCriticalPct) {
      thresholdAlerts.push({
        severity: "CRITICAL",
        message: `Volume de negócios acumulado (${formatKz(ytdTurnoverMinor)}) ultrapassou o limiar do Regime Simplificado (${formatKz(ivaRuleSet.rules.simplifiedMaxThresholdMinor)}). Transição obrigatória para o Regime Geral.`,
      });
    } else if (pct >= ivaRuleSet.rules.thresholdAlertWarnPct) {
      thresholdAlerts.push({
        severity: "WARNING",
        message: `Volume de negócios acumulado atingiu ${pct}% do limiar do Regime Simplificado (${formatKz(ivaRuleSet.rules.simplifiedMaxThresholdMinor)}).`,
      });
    }
  }

  const agtImports = await db
    .select()
    .from(vatAgtPrefillImports)
    .where(
      and(
        eq(vatAgtPrefillImports.workspaceId, ctx.workspace.id),
        eq(vatAgtPrefillImports.companyId, params.companyId),
        eq(vatAgtPrefillImports.periodId, params.periodId)
      )
    )
    .orderBy(desc(vatAgtPrefillImports.createdAt))
    .limit(5);

  return {
    ruleVersion: ivaRuleSet.versionLabel,
    legalReference: ivaRuleSet.legalReference,
    companyRegimeIva: company.regimeIva,
    province: company.province,
    isCabindaSpecialRegime: company.province.trim().toLowerCase() === "cabinda",
    period: { id: period.id, name: period.name, startDate: period.startDate, endDate: period.endDate },
    modelo7: {
      campo01VendasServicosBaseMinor: Math.max(0, periodTurnoverMinor),
      ivaSuportado3451Minor: ivaSuportado3451,
      ivaDedutivel3452Minor: ivaDedutivel3452,
      ivaDedutivelAposProRataMinor: proRata.deductibleMinor,
      ivaNaoDedutivelProRataMinor: proRata.nonDeductibleMinor,
      ivaLiquidado3453Minor: ivaLiquidado3453,
      ivaRegularizacoes3454Minor: ivaRegularizacoes3454,
      ivaCativoPagar34562Minor: ivaCativoPagar34562,
      ivaCativoRecuperar34572Minor: ivaCativoRecuperar34572,
      ivaAPagar34561Minor: apuramentoNetMinor > 0 ? apuramentoNetMinor : 0,
      ivaARecuperar34571Minor: apuramentoNetMinor < 0 ? Math.abs(apuramentoNetMinor) : 0,
      totalEntregarEstadoMinor: (apuramentoNetMinor > 0 ? apuramentoNetMinor : 0) + ivaCativoPagar34562,
    },
    proRata,
    ytdTurnoverMinor,
    thresholdAlerts,
    agtReconciliations: agtImports,
  };
}

/**
 * Gera rascunho contabilístico auditável de apuramento mensal de IVA
 * zerando exactamente as subcontas movimentadas (34.5.1, 34.5.2, 34.5.3, 34.5.4, 34.5.7.2)
 * sem criar subcontas novas automaticamente.
 */
export async function generateVatSettlementDraft(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string; proRataTaxablePct?: number }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "gerar rascunho de apuramento de IVA");

  const summary = await getVatPeriodSummary(db, ctx, params);
  const [coAccounts, snaps, [journal]] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, params.companyId))),
    getAccountBalanceSnapshots(
      db,
      ctx.workspace.id,
      params.companyId,
      summary.period.startDate,
      summary.period.endDate
    ),
    db
      .select()
      .from(journals)
      .where(and(eq(journals.companyId, params.companyId), eq(journals.workspaceId, ctx.workspace.id)))
      .orderBy(asc(journals.code))
      .limit(1),
  ]);
  if (!journal) throw new ValidationError("Nenhum diário encontrado.");

  const findAcc = (codes: string[]) => {
    for (const code of codes) {
      const hit = coAccounts.find(
        (a) => a.isActive && a.postingPolicy !== "AGGREGATION" && a.code === code
      );
      if (hit) return hit;
    }
    return undefined;
  };

  const acc3455 = findAcc(
    summary.companyRegimeIva === "CAIXA"
      ? ["34.5.5.2", "34.5.5.1", "34.5.5"]
      : ["34.5.5.1", "34.5.5.2", "34.5.5"]
  );
  const acc34561 = findAcc(["34.5.6.1", "34.5.6"]);
  const acc34571 = findAcc(["34.5.7.1", "34.5.7"]);
  const acc75312 = findAcc(["75.3.1.2", "75.3.1"]);

  if (!acc3455) {
    throw new ValidationError(
      "Conta de apuramento de IVA (34.5.5.1 / 34.5.5) não encontrada ou não movimentável."
    );
  }

  const matchesPrefix = (code: string, prefix: string) =>
    code === prefix || code.startsWith(`${prefix}.`);

  const lines: Array<{ accountId: string; description: string; debitMinor: number; creditMinor: number }> = [];
  const m = summary.modelo7;

  // 1. Saldar exactamente cada subconta de IVA Suportado (34.5.1.*) com saldo devedor
  let total3451 = 0;
  for (const s of snaps) {
    if (!matchesPrefix(s.code, "34.5.1")) continue;
    if (s.closingNetMinor > 0) {
      lines.push({
        accountId: s.accountId,
        description: `Saldar IVA Suportado (${s.code}) no apuramento mensal`,
        debitMinor: 0,
        creditMinor: s.closingNetMinor,
      });
      total3451 += s.closingNetMinor;
    }
  }

  // 2. Zerar exactamente cada subconta de IVA Dedutível (34.5.2.*) movimentada no período
  let total3452 = 0;
  for (const s of snaps) {
    if (!matchesPrefix(s.code, "34.5.2")) continue;
    const move = s.periodDebitMinor - s.periodCreditMinor;
    if (move > 0) {
      lines.push({
        accountId: s.accountId,
        description: `Transferência de IVA Dedutível (${s.code}) para Apuramento (${acc3455.code})`,
        debitMinor: 0,
        creditMinor: move,
      });
      total3452 += move;
    } else if (move < 0) {
      lines.push({
        accountId: s.accountId,
        description: `Regularização de IVA Dedutível (${s.code}) para Apuramento (${acc3455.code})`,
        debitMinor: Math.abs(move),
        creditMinor: 0,
      });
      total3452 += move;
    }
  }

  // Contrapartida do IVA suportado + dedutível (com eventual pró-rata não dedutível)
  const totalInput = total3451 + total3452;
  const nonDed = acc75312 ? Math.min(Math.max(0, totalInput), m.ivaNaoDedutivelProRataMinor) : 0;
  const dedTo3455 = totalInput - nonDed;
  if (dedTo3455 > 0) {
    lines.push({
      accountId: acc3455.id,
      description: "Apuramento IVA — débito IVA Dedutível",
      debitMinor: dedTo3455,
      creditMinor: 0,
    });
  } else if (dedTo3455 < 0) {
    lines.push({
      accountId: acc3455.id,
      description: "Apuramento IVA — regularização IVA Dedutível",
      debitMinor: 0,
      creditMinor: Math.abs(dedTo3455),
    });
  }
  if (nonDed > 0 && acc75312) {
    lines.push({
      accountId: acc75312.id,
      description: `IVA não dedutível (pró-rata) levado a custo fiscal ${acc75312.code}`,
      debitMinor: nonDed,
      creditMinor: 0,
    });
  }

  // 3. Zerar exactamente cada subconta de IVA Liquidado (34.5.3.*) movimentada no período
  let total3453 = 0;
  for (const s of snaps) {
    if (!matchesPrefix(s.code, "34.5.3")) continue;
    const move = s.periodCreditMinor - s.periodDebitMinor;
    if (move > 0) {
      lines.push({
        accountId: s.accountId,
        description: `Transferência de IVA Liquidado (${s.code}) para Apuramento (${acc3455.code})`,
        debitMinor: move,
        creditMinor: 0,
      });
      total3453 += move;
    } else if (move < 0) {
      lines.push({
        accountId: s.accountId,
        description: `Regularização de IVA Liquidado (${s.code}) para Apuramento (${acc3455.code})`,
        debitMinor: 0,
        creditMinor: Math.abs(move),
      });
      total3453 += move;
    }
  }
  if (total3453 > 0) {
    lines.push({
      accountId: acc3455.id,
      description: "Apuramento IVA — crédito IVA Liquidado",
      debitMinor: 0,
      creditMinor: total3453,
    });
  } else if (total3453 < 0) {
    lines.push({
      accountId: acc3455.id,
      description: "Apuramento IVA — regularização IVA Liquidado",
      debitMinor: Math.abs(total3453),
      creditMinor: 0,
    });
  }

  // 4. Zerar exactamente cada subconta de Regularizações de IVA (34.5.4.*)
  let total3454 = 0;
  for (const s of snaps) {
    if (!matchesPrefix(s.code, "34.5.4")) continue;
    const move = s.periodCreditMinor - s.periodDebitMinor;
    if (move !== 0) {
      lines.push({
        accountId: s.accountId,
        description: `Transferência de Regularizações IVA (${s.code}) para Apuramento (${acc3455.code})`,
        debitMinor: move > 0 ? move : 0,
        creditMinor: move < 0 ? Math.abs(move) : 0,
      });
      total3454 += move;
    }
  }
  if (total3454 > 0) {
    lines.push({
      accountId: acc3455.id,
      description: "Apuramento IVA — regularizações a favor do Estado",
      debitMinor: 0,
      creditMinor: total3454,
    });
  } else if (total3454 < 0) {
    lines.push({
      accountId: acc3455.id,
      description: "Apuramento IVA — regularizações a favor do sujeito passivo",
      debitMinor: Math.abs(total3454),
      creditMinor: 0,
    });
  }

  // 5. Compensar IVA Cativo a Recuperar (34.5.7.2) se existir movimento no período
  let total34572 = 0;
  for (const s of snaps) {
    if (!matchesPrefix(s.code, "34.5.7.2")) continue;
    const move = s.periodDebitMinor - s.periodCreditMinor;
    if (move > 0) {
      lines.push({
        accountId: s.accountId,
        description: `Compensação de IVA Cativo a Recuperar (${s.code})`,
        debitMinor: 0,
        creditMinor: move,
      });
      total34572 += move;
    }
  }
  if (total34572 > 0) {
    lines.push({
      accountId: acc3455.id,
      description: "Apuramento IVA — compensação IVA Cativo a Recuperar",
      debitMinor: total34572,
      creditMinor: 0,
    });
  }

  // 6. Transferência final de 34.5.5 para 34.5.6.1 (a pagar) ou 34.5.7.1 (a recuperar)
  const net = total3453 + total3454 - dedTo3455 - total34572;
  if (net > 0) {
    if (!acc34561) {
      throw new ValidationError(
        "Conta de IVA a pagar de apuramento (34.5.6.1 / 34.5.6) não encontrada ou não movimentável."
      );
    }
    lines.push({
      accountId: acc3455.id,
      description: "Saldo apurado de IVA a pagar ao Estado",
      debitMinor: net,
      creditMinor: 0,
    });
    lines.push({
      accountId: acc34561.id,
      description: `IVA a Pagar — DP Modelo 7 (${summary.period.name})`,
      debitMinor: 0,
      creditMinor: net,
    });
  } else if (net < 0) {
    if (!acc34571) {
      throw new ValidationError(
        "Conta de IVA a recuperar de apuramento (34.5.7.1 / 34.5.7) não encontrada ou não movimentável."
      );
    }
    const rec = Math.abs(net);
    lines.push({
      accountId: acc34571.id,
      description: `IVA a Recuperar — DP Modelo 7 (${summary.period.name})`,
      debitMinor: rec,
      creditMinor: 0,
    });
    lines.push({
      accountId: acc3455.id,
      description: "Saldo apurado de IVA a recuperar",
      debitMinor: 0,
      creditMinor: rec,
    });
  }

  if (lines.length < 2) {
    throw new ValidationError(
      "Não existem movimentos de IVA liquidado/dedutível neste período para gerar rascunho de apuramento."
    );
  }

  const entry = await createJournalEntry(db, ctx, {
    companyId: params.companyId,
    periodId: params.periodId,
    journalId: journal.id,
    entryDate: summary.period.endDate,
    description: `[APURAMENTO_IVA] DP IVA Modelo 7 — ${summary.period.name} (${summary.ruleVersion})`,
    lines,
  });

  return { entry, summary };
}

/**
 * Reconciliação automática contra DP IVA pré-preenchida pela AGT (Portal do Contribuinte)
 */
export async function reconcileAgtVatPrefill(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    sourceFilename: string;
    agtLines: Array<{
      nif: string;
      supplierOrCustomerName: string;
      docNumber: string;
      docDate: string;
      baseMinor: number;
      vatMinor: number;
      totalMinor: number;
    }>;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "reconciliar DP IVA pré-preenchida da AGT");
  await assertCompanyAccess(db, ctx, input.companyId);

  const localDocs = await db
    .select({
      id: documents.id,
      docNumber: documents.docNumber,
      docType: documents.docType,
      amountMinor: documents.amountMinor,
      description: documents.description,
      counterpartyName: counterparties.name,
      counterpartyNif: counterparties.nif,
    })
    .from(documents)
    .leftJoin(counterparties, eq(documents.counterpartyId, counterparties.id))
    .where(
      and(
        eq(documents.workspaceId, ctx.workspace.id),
        eq(documents.companyId, input.companyId),
        eq(documents.periodId, input.periodId)
      )
    );

  const localByDocNum = new Map<string, (typeof localDocs)[number]>();
  for (const d of localDocs) {
    const key = d.docNumber.trim().toUpperCase().replace(/\s+/g, "");
    if (key) localByDocNum.set(key, d);
  }

  const results: Array<{
    docNumber: string;
    nif: string;
    entityName: string;
    agtTotalMinor: number;
    localTotalMinor: number | null;
    status: "CONCILIADO" | "FALTA_NA_CONTABILIDADE" | "NIF_DIVERGENTE" | "VALOR_DIVERGENTE";
    explanation: string;
  }> = [];

  const matchedLocalIds = new Set<string>();
  let matchedCount = 0;
  let divergentCount = 0;

  for (const line of input.agtLines) {
    const key = line.docNumber.trim().toUpperCase().replace(/\s+/g, "");
    const found = localByDocNum.get(key);
    if (!found) {
      divergentCount++;
      results.push({
        docNumber: line.docNumber,
        nif: line.nif,
        entityName: line.supplierOrCustomerName,
        agtTotalMinor: line.totalMinor,
        localTotalMinor: null,
        status: "FALTA_NA_CONTABILIDADE",
        explanation:
          "Factura comunicada no Portal AGT mas ausente dos documentos registados na contabilidade deste período.",
      });
      continue;
    }

    matchedLocalIds.add(found.id);
    const localNif = (found.counterpartyNif || "").replace(/\s+/g, "").toUpperCase();
    const agtNif = line.nif.replace(/\s+/g, "").toUpperCase();

    if (localNif && agtNif && localNif !== agtNif) {
      divergentCount++;
      results.push({
        docNumber: line.docNumber,
        nif: line.nif,
        entityName: line.supplierOrCustomerName,
        agtTotalMinor: line.totalMinor,
        localTotalMinor: found.amountMinor,
        status: "NIF_DIVERGENTE",
        explanation: `NIF divergente: AGT indica ${agtNif} vs contabilidade ${localNif}.`,
      });
    } else if (Math.abs(found.amountMinor - line.totalMinor) > 100) {
      divergentCount++;
      results.push({
        docNumber: line.docNumber,
        nif: line.nif,
        entityName: line.supplierOrCustomerName,
        agtTotalMinor: line.totalMinor,
        localTotalMinor: found.amountMinor,
        status: "VALOR_DIVERGENTE",
        explanation: `Divergência de valor: AGT ${formatKz(line.totalMinor)} vs contabilidade ${formatKz(found.amountMinor)}.`,
      });
    } else {
      matchedCount++;
      results.push({
        docNumber: line.docNumber,
        nif: line.nif,
        entityName: line.supplierOrCustomerName,
        agtTotalMinor: line.totalMinor,
        localTotalMinor: found.amountMinor,
        status: "CONCILIADO",
        explanation: "Factura conciliada com o registo contabilístico.",
      });
    }
  }

  // Facturas na contabilidade mas não comunicadas pelo fornecedor na AGT
  const missingInAgt = localDocs
    .filter((d) => !matchedLocalIds.has(d.id) && d.docType === "INVOICE")
    .map((d) => ({
      documentId: d.id,
      docNumber: d.docNumber,
      counterpartyName: d.counterpartyName ?? d.description,
      counterpartyNif: d.counterpartyNif ?? "",
      totalMinor: d.amountMinor,
      warning: "Documento contabilizado mas NÃO consta da DP IVA pré-preenchida pela AGT (possível fornecedor que não comunicou).",
    }));

  const [saved] = await db
    .insert(vatAgtPrefillImports)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      sourceFilename: input.sourceFilename,
      totalAgtLines: input.agtLines.length,
      matchedLines: matchedCount,
      divergentLines: divergentCount + missingInAgt.length,
      reportJson: { results, missingInAgt },
      createdBy: ctx.user.id,
    })
    .returning();

  return { importRecord: saved, results, missingInAgt };
}

// ============================================================================
// 2. RETENÇÕES NA FONTE, AUTO-FATURAÇÃO, IP RENDA, IAC E IMPOSTO DE SELO
// ============================================================================

export async function recordTaxWithholdingItem(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    counterpartyId?: string | null;
    documentId?: string | null;
    taxType: "II_6_5" | "AUTO_FATURACAO" | "IP_RENDA" | "IAC" | "IMPOSTO_SELO";
    direction?: "PURCHASE" | "SALE";
    regime?: string; // RESIDENT | NON_RESIDENT | GOODS | SERVICES | SECTION_A | SECTION_B
    counterpartyName: string;
    counterpartyNif: string;
    documentNumber: string;
    documentDate: string;
    grossMinor: number;
    vatRateBps?: number;
    vatCaptiveRateBps?: number;
    exemptCategory?: string;
    cdtCountryCode?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "registar retenção na fonte");
  await assertCompanyAccess(db, ctx, input.companyId);
  if (input.grossMinor <= 0) throw new ValidationError("O valor base deve ser positivo.");

  // Validar que o período, terceiro e documento pertencem estritamente à mesma empresa e escritório
  const [periodRow] = await db
    .select({ id: accountingPeriods.id })
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, input.periodId),
        eq(accountingPeriods.companyId, input.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!periodRow) {
    throw new ValidationError("O período seleccionado não pertence a esta empresa.");
  }

  if (input.documentId) {
    const [docRow] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.id, input.documentId),
          eq(documents.companyId, input.companyId),
          eq(documents.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1);
    if (!docRow) {
      throw new ValidationError("O documento indicado não pertence a esta empresa.");
    }
  }

  if (input.counterpartyId) {
    const [cpRow] = await db
      .select({ id: counterparties.id })
      .from(counterparties)
      .where(
        and(
          eq(counterparties.id, input.counterpartyId),
          eq(counterparties.companyId, input.companyId),
          eq(counterparties.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1);
    if (!cpRow) {
      throw new ValidationError("O beneficiário / terceiro indicado não pertence a esta empresa.");
    }
  }

  const ruleset = await getActiveTaxRuleSet<WithholdingsRuleSet>(db, "WITHHOLDINGS", input.documentDate);
  const rules = ruleset.rules;
  const regime = (input.regime ?? "RESIDENT").toUpperCase();

  let withholdingRateBps = 0;
  let exemptionReason = "";
  let selfBillingDeadline: string | null = null;
  const alerts: string[] = [];

  if (input.taxType === "II_6_5") {
    const isNonRes = regime === "NON_RESIDENT";
    if (input.exemptCategory && rules.iiExemptCategories.includes(input.exemptCategory.toUpperCase())) {
      exemptionReason = `Excepção legal CII (${input.exemptCategory})`;
    } else if (!isNonRes && input.grossMinor < rules.iiResidentMinimumMinor) {
      exemptionReason = `Valor inferior a ${formatKz(rules.iiResidentMinimumMinor)} (residente)`;
    } else {
      withholdingRateBps = rules.iiServiceRateBps;
      if (isNonRes && input.cdtCountryCode && ["PT", "AE"].includes(input.cdtCountryCode.toUpperCase())) {
        alerts.push(
          `Não residente (${input.cdtCountryCode.toUpperCase()}): verifique Certificado de Residência Fiscal para aplicação da CDT Angola–${input.cdtCountryCode.toUpperCase()}.`
        );
      }
    }
  } else if (input.taxType === "AUTO_FATURACAO") {
    withholdingRateBps =
      regime === "GOODS" ? rules.selfBillingGoodsRateBps : rules.selfBillingServicesRateBps;
    const d = new Date(`${input.documentDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + rules.selfBillingPaymentDays);
    selfBillingDeadline = d.toISOString().slice(0, 10);
    alerts.push(
      `Auto-faturação: prazo legal de entrega/liquidação em ${rules.selfBillingPaymentDays} dias (até ${selfBillingDeadline}). Valide tetos de 20% (geral) / 40% (agrícola) de custos.`
    );
  } else if (input.taxType === "IP_RENDA") {
    withholdingRateBps = rules.ipRentEffectiveRateBps; // 15% efectivo sobre rendas
  } else if (input.taxType === "IAC") {
    withholdingRateBps = regime === "SECTION_B" ? rules.iacSectionBRateBps : rules.iacSectionARateBps;
  } else if (input.taxType === "IMPOSTO_SELO") {
    withholdingRateBps = rules.stampDutyReceiptRateBps;
  }

  const vatRateBps = input.vatRateBps ?? 0;
  const vatMinor = applyBps(input.grossMinor, vatRateBps);
  const vatCaptiveRateBps = input.vatCaptiveRateBps ?? 0;
  const vatCaptiveMinor = applyBps(vatMinor, vatCaptiveRateBps);
  const withholdingMinor = applyBps(input.grossMinor, withholdingRateBps);
  const netPayableMinor = input.grossMinor + vatMinor - withholdingMinor - vatCaptiveMinor;

  const [item] = await db
    .insert(taxWithholdingItems)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      counterpartyId: input.counterpartyId ?? null,
      documentId: input.documentId ?? null,
      taxType: input.taxType,
      direction: input.direction ?? "PURCHASE",
      regime,
      counterpartyName: input.counterpartyName.trim(),
      counterpartyNif: input.counterpartyNif.trim(),
      documentNumber: input.documentNumber.trim(),
      documentDate: input.documentDate,
      grossMinor: input.grossMinor,
      vatRateBps,
      vatMinor,
      vatCaptiveRateBps,
      vatCaptiveMinor,
      withholdingRateBps,
      withholdingMinor,
      netPayableMinor,
      exemptionReason,
      cdtCountryCode: input.cdtCountryCode?.trim().toUpperCase() ?? "",
      selfBillingDeadline,
      status: "OPEN",
      createdBy: ctx.user.id,
    })
    .returning();

  return { item, ruleVersion: ruleset.versionLabel, alerts };
}

export async function listTaxWithholdings(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId?: string }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const conditions = [
    eq(taxWithholdingItems.workspaceId, ctx.workspace.id),
    eq(taxWithholdingItems.companyId, params.companyId),
  ];
  if (params.periodId) conditions.push(eq(taxWithholdingItems.periodId, params.periodId));

  const items = await db
    .select()
    .from(taxWithholdingItems)
    .where(and(...conditions))
    .orderBy(desc(taxWithholdingItems.documentDate));

  const totals = {
    totalGrossMinor: items.reduce((s, i) => s + i.grossMinor, 0),
    totalWithholdingMinor: items.reduce((s, i) => s + i.withholdingMinor, 0),
    totalVatCaptiveMinor: items.reduce((s, i) => s + i.vatCaptiveMinor, 0),
    byType: {
      II_6_5: items.filter((i) => i.taxType === "II_6_5").reduce((s, i) => s + i.withholdingMinor, 0),
      AUTO_FATURACAO: items.filter((i) => i.taxType === "AUTO_FATURACAO").reduce((s, i) => s + i.withholdingMinor, 0),
      IP_RENDA: items.filter((i) => i.taxType === "IP_RENDA").reduce((s, i) => s + i.withholdingMinor, 0),
      IAC: items.filter((i) => i.taxType === "IAC").reduce((s, i) => s + i.withholdingMinor, 0),
      IMPOSTO_SELO: items.filter((i) => i.taxType === "IMPOSTO_SELO").reduce((s, i) => s + i.withholdingMinor, 0),
    },
  };

  return { items, totals };
}

export async function generateWithholdingCertificatesPdf(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId?: string }
) {
  const [company] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, params.companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  const { items, totals } = await listTaxWithholdings(db, ctx, params);

  return generatePdfBuffer({
    title: "Mapa e Comprovativos de Retenções na Fonte (Angola 2026)",
    subtitle: "Imposto Industrial 6,5% · Auto-Faturação · Imposto Predial 15% · IAC · Imposto de Selo",
    companyName: company.name,
    companyNif: company.nif,
    orientation: "landscape",
    sections: [
      {
        type: "kpis",
        kpis: [
          { label: "Total Base Tributável", value: formatKz(totals.totalGrossMinor) },
          { label: "Total Retido na Fonte", value: formatKz(totals.totalWithholdingMinor) },
          { label: "Total IVA Cativo", value: formatKz(totals.totalVatCaptiveMinor) },
          { label: "Registos no Mapa", value: String(items.length) },
        ],
      },
      {
        type: "table",
        columns: [
          { header: "Data", width: 66, align: "center" },
          { header: "Documento", width: 92 },
          { header: "Beneficiário / NIF", width: 204 },
          { header: "Imposto", width: 104 },
          { header: "Base (Kz)", width: 112, align: "right" },
          { header: "Taxa", width: 62, align: "right" },
          { header: "Retido (Kz)", width: 122, align: "right" },
        ],
        rows: items.map((i) => [
          i.documentDate,
          i.documentNumber || "—",
          `${i.counterpartyName} (${i.counterpartyNif})`,
          i.taxType,
          formatKz(i.grossMinor, { showCurrency: false }),
          `${(i.withholdingRateBps / 100).toFixed(1)}%`,
          formatKz(i.withholdingMinor, { showCurrency: false }),
        ]),
      },
      {
        type: "signatures",
        signatures: [
          { role: "Entidade Retentora", name: company.name, credential: `NIF ${company.nif}` },
          { role: "Contabilista Responsável", name: company.accountantName || "—", credential: company.ocpcaNumber || "" },
        ],
      },
    ],
  });
}

// ============================================================================
// 3. FOLHA SALARIAL INTEGRADA (IRT OGE 2026 Lei n.º 14/25 + INSS DP 227/18)
// ============================================================================

export interface PayrollLineCalcInput {
  baseSalaryMinor: number;
  foodAllowanceMinor: number;
  transportAllowanceMinor: number;
  familyAllowanceMinor: number;
  otherTaxableMinor: number;
  vacationChristmasMinor?: number;
  irtExemptReason?: "NONE" | "OVER_60" | "VETERAN" | "DISABILITY_50" | string;
}

/**
 * Motor puro de cálculo salarial Angola 2026 alimentado pelas tabelas versionadas
 * (`IRT_OGE_2026` + `INSS_DP_227_18`) — 100% em inteiros (cêntimos).
 */
export function calculateEmployeePayrollLine(
  irtRules: IrtRuleSet,
  inssRules: InssRuleSet,
  input: PayrollLineCalcInput
) {
  const vacationChristmasMinor = input.vacationChristmasMinor ?? 0;
  const grossMinor =
    input.baseSalaryMinor +
    input.foodAllowanceMinor +
    input.transportAllowanceMinor +
    input.familyAllowanceMinor +
    input.otherTaxableMinor +
    vacationChristmasMinor;

  // Base contributiva INSS (DP 227/18): base + alimentação + transporte + outros tributáveis (+ férias/natal se configurado)
  let inssBaseMinor = input.baseSalaryMinor + input.otherTaxableMinor;
  if (inssRules.includeFoodAllowance) inssBaseMinor += input.foodAllowanceMinor;
  if (inssRules.includeTransportAllowance) inssBaseMinor += input.transportAllowanceMinor;
  if (inssRules.includeFamilyAllowance) inssBaseMinor += input.familyAllowanceMinor;
  if (inssRules.includeVacationChristmas) inssBaseMinor += vacationChristmasMinor;

  const inssEmployeeMinor = applyBps(inssBaseMinor, inssRules.employeeRateBps);
  const inssEmployerMinor = applyBps(inssBaseMinor, inssRules.employerRateBps);

  // Excesso tributável de subsídios em IRT (Lei n.º 14/25: alimentação e transporte isentos até 30.000 Kz cada; abono família até 5% do base)
  const foodTaxableMinor = Math.max(0, input.foodAllowanceMinor - irtRules.foodAllowanceExemptCapMinor);
  const transportTaxableMinor = Math.max(
    0,
    input.transportAllowanceMinor - irtRules.transportAllowanceExemptCapMinor
  );
  const familyCapMinor = applyBps(input.baseSalaryMinor, irtRules.familyAllowanceExemptMaxBps);
  const familyTaxableMinor = Math.max(0, input.familyAllowanceMinor - familyCapMinor);

  const irtGrossTaxableMinor =
    input.baseSalaryMinor +
    foodTaxableMinor +
    transportTaxableMinor +
    familyTaxableMinor +
    input.otherTaxableMinor +
    vacationChristmasMinor;

  // Matéria colectável IRT = rendimento tributável - contribuição INSS do trabalhador (3%)
  const irtTaxableMinor = Math.max(0, irtGrossTaxableMinor - inssEmployeeMinor);

  const isStatusExempt =
    input.irtExemptReason === "OVER_60" ||
    input.irtExemptReason === "VETERAN" ||
    input.irtExemptReason === "DISABILITY_50";

  let irtMinor = 0;
  let irtBracketIndex = 1;

  if (!isStatusExempt && irtTaxableMinor > irtRules.exemptionThresholdMinor) {
    const bracket =
      irtRules.brackets.find(
        (b) => irtTaxableMinor >= b.minMinor && (b.maxMinor === null || irtTaxableMinor <= b.maxMinor)
      ) ?? irtRules.brackets[irtRules.brackets.length - 1];

    irtBracketIndex = bracket.index;
    const excessMinor = Math.max(0, irtTaxableMinor - bracket.excessOverMinor);
    irtMinor = bracket.fixedMinor + applyBps(excessMinor, bracket.rateBps);
  }

  const netSalaryMinor = grossMinor - inssEmployeeMinor - irtMinor;

  return {
    grossMinor,
    inssBaseMinor,
    inssEmployeeMinor,
    inssEmployerMinor,
    foodTaxableMinor,
    transportTaxableMinor,
    familyTaxableMinor,
    irtTaxableMinor,
    irtBracketIndex,
    irtMinor,
    netSalaryMinor,
    isStatusExempt,
  };
}

export type EmployeeRoleType = "EMPLOYEE" | "BOARD_MEMBER";

export async function createEmployee(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    code: string;
    fullName: string;
    nif?: string;
    inssNumber?: string;
    roleTitle?: string;
    roleType?: EmployeeRoleType;
    admissionDate?: string;
    birthDate?: string;
    baseSalaryMinor: number;
    foodAllowanceMinor?: number;
    transportAllowanceMinor?: number;
    familyAllowanceMinor?: number;
    otherTaxableMinor?: number;
    irtExemptReason?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "cadastrar colaboradores na folha salarial");
  await assertCompanyAccess(db, ctx, input.companyId);
  if (input.baseSalaryMinor < 0) throw new ValidationError("Salário base inválido.");
  const roleType: EmployeeRoleType =
    input.roleType === "BOARD_MEMBER" ? "BOARD_MEMBER" : "EMPLOYEE";

  const [emp] = await db
    .insert(employees)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      code: input.code.trim().toUpperCase(),
      fullName: input.fullName.trim(),
      nif: input.nif?.trim() ?? "",
      inssNumber: input.inssNumber?.trim() ?? "",
      roleTitle: input.roleTitle?.trim() ?? "",
      roleType,
      admissionDate: input.admissionDate?.trim() ?? "",
      birthDate: input.birthDate?.trim() ?? "",
      baseSalaryMinor: input.baseSalaryMinor,
      foodAllowanceMinor: input.foodAllowanceMinor ?? 0,
      transportAllowanceMinor: input.transportAllowanceMinor ?? 0,
      familyAllowanceMinor: input.familyAllowanceMinor ?? 0,
      otherTaxableMinor: input.otherTaxableMinor ?? 0,
      irtExemptReason: input.irtExemptReason ?? "NONE",
    })
    .returning();
  return emp;
}

export async function listEmployeesAndPayrolls(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  periodId?: string
) {
  await assertCompanyAccess(db, ctx, companyId);
  const [empList, runs] = await Promise.all([
    db
      .select()
      .from(employees)
      .where(and(eq(employees.workspaceId, ctx.workspace.id), eq(employees.companyId, companyId)))
      .orderBy(asc(employees.code)),
    db
      .select()
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.workspaceId, ctx.workspace.id),
          eq(payrollRuns.companyId, companyId),
          ...(periodId ? [eq(payrollRuns.periodId, periodId)] : [])
        )
      )
      .orderBy(desc(payrollRuns.createdAt))
      .limit(24),
  ]);

  const runIds = runs.map((r) => r.id);
  const items =
    runIds.length > 0
      ? await db.select().from(payrollItems).where(inArray(payrollItems.runId, runIds))
      : [];

  return {
    employees: empList,
    runs: runs.map((r) => ({ ...r, items: items.filter((i) => i.runId === r.id) })),
  };
}

export async function processPayrollRunWithDraftEntry(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId: string;
    vacationChristmasByEmployeeId?: Record<string, number>;
    createAccountingDraft?: boolean;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "processar folha salarial");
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
  if (period.status === "CLOSED") {
    throw new ConflictError("Período fechado: não é possível processar folha salarial.");
  }

  const activeEmps = await db
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.workspaceId, ctx.workspace.id),
        eq(employees.companyId, params.companyId),
        eq(employees.isActive, true)
      )
    )
    .orderBy(asc(employees.code));

  if (activeEmps.length === 0) {
    throw new ValidationError("Cadastre pelo menos um colaborador activo antes de processar a folha salarial.");
  }

  const [irtSet, inssSet] = await Promise.all([
    getActiveTaxRuleSet<IrtRuleSet>(db, "IRT", period.endDate),
    getActiveTaxRuleSet<InssRuleSet>(db, "INSS", period.endDate),
  ]);

  const computed = activeEmps.map((emp) => {
    const vacMinor = params.vacationChristmasByEmployeeId?.[emp.id] ?? 0;
    const calc = calculateEmployeePayrollLine(irtSet.rules, inssSet.rules, {
      baseSalaryMinor: emp.baseSalaryMinor,
      foodAllowanceMinor: emp.foodAllowanceMinor,
      transportAllowanceMinor: emp.transportAllowanceMinor,
      familyAllowanceMinor: emp.familyAllowanceMinor,
      otherTaxableMinor: emp.otherTaxableMinor,
      vacationChristmasMinor: vacMinor,
      irtExemptReason: emp.irtExemptReason,
    });
    return { emp, vacMinor, calc };
  });

  const totalGrossMinor = computed.reduce((s, c) => s + c.calc.grossMinor, 0);
  const totalInssEmployeeMinor = computed.reduce((s, c) => s + c.calc.inssEmployeeMinor, 0);
  const totalInssEmployerMinor = computed.reduce((s, c) => s + c.calc.inssEmployerMinor, 0);
  const totalIrtMinor = computed.reduce((s, c) => s + c.calc.irtMinor, 0);
  const totalNetMinor = computed.reduce((s, c) => s + c.calc.netSalaryMinor, 0);

  let journalEntryId: string | null = null;
  if (params.createAccountingDraft !== false && totalGrossMinor > 0) {
    await ensureOperationalFiscalSubaccounts(db, ctx.workspace.id, params.companyId);
    const coAccounts = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, params.companyId)));

    const findPostable = (codes: string[]) => {
      for (const code of codes) {
        const hit = coAccounts.find(
          (a) => a.isActive && a.postingPolicy !== "AGGREGATION" && a.code === code
        );
        if (hit) return hit;
      }
      return undefined;
    };

    // Classificação PGCA Dec. 82/01 respeitando ordem de prioridade exacta:
    // - Empregados (EMPLOYEE, padrão): D 72.2, D 72.5.2, C 36.1.2
    // - Órgãos Sociais (BOARD_MEMBER): D 72.1, D 72.5.1, C 36.1.1
    // - IRT: C 34.3 | INSS (3% + 8%): C 34.9.1 (subconta INSS a Pagar sob 34.9)
    const acc722 = findPostable(["72.2", "72.2.1", "72.1"]);
    const acc7252 = findPostable(["72.5.2", "72.5", "72.5.1"]);
    const acc3612 = findPostable(["36.1.2", "36.1", "36.1.1"]);

    const acc721 = findPostable(["72.1", "72.1.1", "72.2"]);
    const acc7251 = findPostable(["72.5.1", "72.5", "72.5.2"]);
    const acc3611 = findPostable(["36.1.1", "36.1", "36.1.2"]);

    const acc343 = findPostable(["34.3", "34.3.1"]);
    const acc3491 = findPostable(["34.9.1", "34.9"]);

    const employeeGroup = computed.filter((c) => c.emp.roleType !== "BOARD_MEMBER");
    const boardGroup = computed.filter((c) => c.emp.roleType === "BOARD_MEMBER");

    const empGrossMinor = employeeGroup.reduce((s, c) => s + c.calc.grossMinor, 0);
    const empInssEmployerMinor = employeeGroup.reduce((s, c) => s + c.calc.inssEmployerMinor, 0);
    const empNetMinor = employeeGroup.reduce((s, c) => s + c.calc.netSalaryMinor, 0);

    const boardGrossMinor = boardGroup.reduce((s, c) => s + c.calc.grossMinor, 0);
    const boardInssEmployerMinor = boardGroup.reduce((s, c) => s + c.calc.inssEmployerMinor, 0);
    const boardNetMinor = boardGroup.reduce((s, c) => s + c.calc.netSalaryMinor, 0);

    const [journal] = await db
      .select()
      .from(journals)
      .where(and(eq(journals.companyId, params.companyId), eq(journals.workspaceId, ctx.workspace.id)))
      .orderBy(asc(journals.code))
      .limit(1);

    const hasEmployeeAccounts =
      employeeGroup.length === 0 || Boolean(acc722 && acc7252 && acc3612);
    const hasBoardAccounts =
      boardGroup.length === 0 || Boolean(acc721 && acc7251 && acc3611);

    if (journal && acc343 && acc3491 && hasEmployeeAccounts && hasBoardAccounts) {
      const entryLines: Array<{ accountId: string; description: string; debitMinor: number; creditMinor: number }> = [];

      if (empGrossMinor > 0 && acc722) {
        entryLines.push({
          accountId: acc722.id,
          description: `Remunerações — Pessoal (${period.name}, ${employeeGroup.length} empregado(s))`,
          debitMinor: empGrossMinor,
          creditMinor: 0,
        });
      }
      if (boardGrossMinor > 0 && acc721) {
        entryLines.push({
          accountId: acc721.id,
          description: `Remunerações — Órgãos sociais (${period.name}, ${boardGroup.length} membro(s))`,
          debitMinor: boardGrossMinor,
          creditMinor: 0,
        });
      }
      if (empInssEmployerMinor > 0 && acc7252) {
        entryLines.push({
          accountId: acc7252.id,
          description: `Encargos sobre remunerações — Pessoal (INSS patronal ${(inssSet.rules.employerRateBps / 100).toFixed(1)}%)`,
          debitMinor: empInssEmployerMinor,
          creditMinor: 0,
        });
      }
      if (boardInssEmployerMinor > 0 && acc7251) {
        entryLines.push({
          accountId: acc7251.id,
          description: `Encargos sobre remunerações — Órgãos sociais (INSS patronal ${(inssSet.rules.employerRateBps / 100).toFixed(1)}%)`,
          debitMinor: boardInssEmployerMinor,
          creditMinor: 0,
        });
      }
      if (totalIrtMinor > 0) {
        entryLines.push({
          accountId: acc343.id,
          description: `IRT Grupo A retido a entregar à AGT (${irtSet.code})`,
          debitMinor: 0,
          creditMinor: totalIrtMinor,
        });
      }
      if (totalInssEmployeeMinor + totalInssEmployerMinor > 0) {
        entryLines.push({
          accountId: acc3491.id,
          description: `INSS a Pagar (${(inssSet.rules.employeeRateBps / 100).toFixed(0)}% trab. + ${(inssSet.rules.employerRateBps / 100).toFixed(0)}% emp.)`,
          debitMinor: 0,
          creditMinor: totalInssEmployeeMinor + totalInssEmployerMinor,
        });
      }
      if (empNetMinor > 0 && acc3612) {
        entryLines.push({
          accountId: acc3612.id,
          description: `Remunerações líquidas a pagar — Pessoal / Empregados (${period.name})`,
          debitMinor: 0,
          creditMinor: empNetMinor,
        });
      }
      if (boardNetMinor > 0 && acc3611) {
        entryLines.push({
          accountId: acc3611.id,
          description: `Remunerações líquidas a pagar — Órgãos sociais (${period.name})`,
          debitMinor: 0,
          creditMinor: boardNetMinor,
        });
      }

      if (entryLines.length >= 2) {
        const draft = await createJournalEntry(db, ctx, {
          companyId: params.companyId,
          periodId: params.periodId,
          journalId: journal.id,
          entryDate: period.endDate,
          description: `[FOLHA_SALARIAL] Processamento salarial ${period.name} (${irtSet.code} / ${inssSet.code})`,
          lines: entryLines,
        });
        journalEntryId = draft.id;
      }
    }
  }

  const [run] = await db
    .insert(payrollRuns)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: params.companyId,
      periodId: params.periodId,
      ruleVersion: `${irtSet.code}+${inssSet.code}`,
      status: "DRAFT",
      employeeCount: activeEmps.length,
      totalGrossMinor,
      totalInssEmployeeMinor,
      totalInssEmployerMinor,
      totalIrtMinor,
      totalNetMinor,
      journalEntryId,
      createdBy: ctx.user.id,
    })
    .returning();

  const savedItems = [];
  for (const c of computed) {
    const [row] = await db
      .insert(payrollItems)
      .values({
        runId: run.id,
        employeeId: c.emp.id,
        employeeName: c.emp.fullName,
        employeeNif: c.emp.nif,
        baseSalaryMinor: c.emp.baseSalaryMinor,
        foodAllowanceMinor: c.emp.foodAllowanceMinor,
        transportAllowanceMinor: c.emp.transportAllowanceMinor,
        familyAllowanceMinor: c.emp.familyAllowanceMinor,
        otherTaxableMinor: c.emp.otherTaxableMinor,
        vacationChristmasMinor: c.vacMinor,
        grossMinor: c.calc.grossMinor,
        inssBaseMinor: c.calc.inssBaseMinor,
        inssEmployeeMinor: c.calc.inssEmployeeMinor,
        inssEmployerMinor: c.calc.inssEmployerMinor,
        irtTaxableMinor: c.calc.irtTaxableMinor,
        irtBracketIndex: c.calc.irtBracketIndex,
        irtMinor: c.calc.irtMinor,
        netSalaryMinor: c.calc.netSalaryMinor,
        breakdownJson: c.calc,
      })
      .returning();
    savedItems.push(row);
  }

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: params.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "PAYROLL_RUN_PROCESSED",
    entityType: "payroll_run",
    entityId: run.id,
    summary: `Folha salarial ${period.name} processada (${activeEmps.length} trab., Bruto ${formatKz(totalGrossMinor)}, IRT ${formatKz(totalIrtMinor)}, INSS ${formatKz(totalInssEmployeeMinor + totalInssEmployerMinor)}).`,
    after: { runId: run.id, journalEntryId, ruleVersion: run.ruleVersion },
  });

  return { run, items: savedItems, journalEntryId };
}

export async function generatePayrollPdfReport(
  db: AppDb,
  ctx: AuthContext,
  params: { runId: string; mode: "MAPA_IRT_INSS" | "RECIBOS" | "MODELO_2" }
) {
  const [run] = await db
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.id, params.runId), eq(payrollRuns.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!run) throw new NotFoundError("Processamento salarial não encontrado.");
  await assertCompanyAccess(db, ctx, run.companyId);

  const [[company], [period], items] = await Promise.all([
    db
      .select()
      .from(companies)
      .where(and(eq(companies.id, run.companyId), eq(companies.workspaceId, ctx.workspace.id)))
      .limit(1),
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, run.periodId),
          eq(accountingPeriods.companyId, run.companyId),
          eq(accountingPeriods.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1),
    db
      .select()
      .from(payrollItems)
      .where(eq(payrollItems.runId, run.id)),
  ]);

  const title =
    params.mode === "RECIBOS"
      ? `Recibos de Vencimento — ${period?.name ?? ""}`
      : params.mode === "MODELO_2"
      ? `Declaração Anual Modelo 2 IRT — Base ${period?.name ?? ""}`
      : `Mapa Mensal de IRT e Folha INSS — ${period?.name ?? ""}`;

  return generatePdfBuffer({
    title,
    subtitle: `Regras aplicadas: ${run.ruleVersion} · Valores em Kwanzas (AOA)`,
    companyName: company?.name ?? "",
    companyNif: company?.nif ?? "",
    periodLabel: period?.name ?? "",
    orientation: "landscape",
    sections: [
      {
        type: "kpis",
        kpis: [
          { label: "Total Ilíquido (Bruto)", value: formatKz(run.totalGrossMinor) },
          { label: "IRT Retido (AGT)", value: formatKz(run.totalIrtMinor) },
          {
            label: "INSS Total (3% + 8%)",
            value: formatKz(run.totalInssEmployeeMinor + run.totalInssEmployerMinor),
            hint: `Trab: ${formatKz(run.totalInssEmployeeMinor)} | Emp: ${formatKz(run.totalInssEmployerMinor)}`,
          },
          { label: "Total Líquido a Pagar", value: formatKz(run.totalNetMinor) },
        ],
      },
      {
        type: "table",
        columns: [
          { header: "Colaborador", width: 142 },
          { header: "NIF", width: 74 },
          { header: "Salário Base", width: 78, align: "right" },
          { header: "Subsídios", width: 74, align: "right" },
          { header: "Bruto", width: 80, align: "right" },
          { header: "INSS 3%", width: 70, align: "right" },
          { header: "Mat. IRT", width: 80, align: "right" },
          { header: "IRT", width: 76, align: "right" },
          { header: "Líquido", width: 88, align: "right" },
        ],
        rows: [
          ...items.map((i) => [
            i.employeeName,
            i.employeeNif || "—",
            formatKz(i.baseSalaryMinor, { showCurrency: false }),
            formatKz(
              i.foodAllowanceMinor +
                i.transportAllowanceMinor +
                i.familyAllowanceMinor +
                i.otherTaxableMinor,
              { showCurrency: false }
            ),
            formatKz(i.grossMinor, { showCurrency: false }),
            formatKz(i.inssEmployeeMinor, { showCurrency: false }),
            formatKz(i.irtTaxableMinor, { showCurrency: false }),
            formatKz(i.irtMinor, { showCurrency: false }),
            { text: formatKz(i.netSalaryMinor, { showCurrency: false }), bold: true },
          ]),
          [
            { text: "TOTAIS DA FOLHA (AOA)", bold: true },
            "",
            {
              text: formatKz(
                items.reduce((s, i) => s + i.baseSalaryMinor, 0),
                { showCurrency: false }
              ),
              bold: true,
            },
            {
              text: formatKz(
                items.reduce(
                  (s, i) =>
                    s +
                    i.foodAllowanceMinor +
                    i.transportAllowanceMinor +
                    i.familyAllowanceMinor +
                    i.otherTaxableMinor,
                  0
                ),
                { showCurrency: false }
              ),
              bold: true,
            },
            { text: formatKz(run.totalGrossMinor, { showCurrency: false }), bold: true },
            { text: formatKz(run.totalInssEmployeeMinor, { showCurrency: false }), bold: true },
            {
              text: formatKz(
                items.reduce((s, i) => s + i.irtTaxableMinor, 0),
                { showCurrency: false }
              ),
              bold: true,
            },
            { text: formatKz(run.totalIrtMinor, { showCurrency: false }), bold: true },
            { text: formatKz(run.totalNetMinor, { showCurrency: false }), bold: true },
          ],
        ],
      },
    ],
  });
}

// ============================================================================
// 4. IMPOSTO INDUSTRIAL & MODELO 1 / SIMPLIFICADO (PREJUÍZOS 5 ANOS + AUTÓNOMAS)
// ============================================================================

export interface IndustrialTaxAdjustmentsInput {
  finesAndPenaltiesMinor?: number; // Multas e coimas não dedutíveis
  excessDepreciationMinor?: number; // Excesso de amortização > DP 207/15 (pode vir automático!)
  representationExpensesMinor?: number; // Despesas de representação
  shareholderLoanExcessInterestMinor?: number; // Juros suprimentos > taxa média BNA
  otherAdditionsMinor?: number;
  otherDeductionsMinor?: number;
  improperlyDocumentedExpensesMinor?: number; // Tributação autónoma 2%
  undocumentedExpensesMinor?: number; // Tributação autónoma 4%
  nonMecenatoDonationsMinor?: number; // Tributação autónoma 15%
  confidentialExpensesStandardMinor?: number; // Tributação autónoma 30%
  confidentialExpensesElevatedMinor?: number; // Tributação autónoma 50%
  provisionalPaidMinor?: number; // Pagamento provisório 2% (1.º semestre)
  withholdingsCreditMinor?: number; // Retenções 6,5% suportadas na fonte
}

export async function calculateAndSaveIndustrialTax(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    fiscalYear: number;
    adjustments?: IndustrialTaxAdjustmentsInput;
    createDraftEntryInPeriodId?: string | null;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "calcular apuramento de Imposto Industrial");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [company] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, input.companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  const iiRuleSet = await getActiveTaxRuleSet<IndustrialTaxRuleSet>(
    db,
    "INDUSTRIAL_TAX",
    `${input.fiscalYear}-12-31`
  );
  const rules = iiRuleSet.rules;

  // Resultado contabilístico (RAI) do exercício a partir da DR real
  const dr = await getIncomeStatementReport(db, ctx, { companyId: input.companyId, mode: "NATURE" });
  const accountingResultMinor = dr.summary.raiMinor;

  // Excessos de amortização fiscal apurados automaticamente no módulo de Activos Fixos
  const deprRows = await db
    .select()
    .from(fixedAssetDepreciations)
    .where(
      and(
        eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
        eq(fixedAssetDepreciations.companyId, input.companyId)
      )
    );
  const autoExcessDeprMinor = deprRows.reduce((s, r) => s + r.excessNonDeductibleMinor, 0);

  const adj = input.adjustments ?? {};
  const excessDepreciationMinor = adj.excessDepreciationMinor ?? autoExcessDeprMinor;
  const additionsMinor =
    (adj.finesAndPenaltiesMinor ?? 0) +
    excessDepreciationMinor +
    (adj.representationExpensesMinor ?? 0) +
    (adj.shareholderLoanExcessInterestMinor ?? 0) +
    (adj.otherAdditionsMinor ?? 0);
  const deductionsMinor = adj.otherDeductionsMinor ?? 0;

  // Prejuízos fiscais reportáveis (5 anos, ordem FIFO)
  const carryforwards = await db
    .select()
    .from(taxLossCarryforwards)
    .where(
      and(
        eq(taxLossCarryforwards.workspaceId, ctx.workspace.id),
        eq(taxLossCarryforwards.companyId, input.companyId),
        gte(taxLossCarryforwards.expiresYear, input.fiscalYear)
      )
    )
    .orderBy(asc(taxLossCarryforwards.originYear));

  const preLossProfit = accountingResultMinor + additionsMinor - deductionsMinor;
  let priorLossesAppliedMinor = 0;
  if (preLossProfit > 0) {
    let availableToOffset = preLossProfit;
    for (const loss of carryforwards) {
      if (availableToOffset <= 0 || loss.remainingMinor <= 0) continue;
      const take = Math.min(availableToOffset, loss.remainingMinor);
      priorLossesAppliedMinor += take;
      availableToOffset -= take;
    }
  }

  const taxableProfitMinor = Math.max(0, preLossProfit - priorLossesAppliedMinor);

  // Taxa nominal conforme regime + redução AIPEX (Zona A/B/C)
  const baseRateBps = rules.ratesBps[company.regimeImpostoIndustrial] ?? 2500;
  const aipexReductionBps = rules.aipexZoneReductionBps[company.aipexZone] ?? 0;
  const effectiveRateBps = Math.max(
    0,
    Math.round((baseRateBps * (10000 - aipexReductionBps)) / 10000)
  );

  const collectedTaxMinor = applyBps(taxableProfitMinor, effectiveRateBps);

  // Tributações autónomas (OGE / CII)
  const autonomousTaxMinor =
    applyBps(adj.improperlyDocumentedExpensesMinor ?? 0, rules.autonomousImproperlyDocBps) +
    applyBps(adj.undocumentedExpensesMinor ?? 0, rules.autonomousUndocumentedBps) +
    applyBps(adj.nonMecenatoDonationsMinor ?? 0, rules.autonomousNonMecenatoDonationsBps) +
    applyBps(adj.confidentialExpensesStandardMinor ?? 0, rules.autonomousConfidentialStandardBps) +
    applyBps(adj.confidentialExpensesElevatedMinor ?? 0, rules.autonomousConfidentialElevatedBps);

  const totalTaxDueMinor = collectedTaxMinor + autonomousTaxMinor;
  const provisionalSuggested2PctMinor = applyBps(
    Math.max(0, dr.summary.volumeNegociosMinor),
    rules.provisionalPaymentRateBps
  );
  const provisionalPaidMinor = adj.provisionalPaidMinor ?? 0;
  const withholdingsCreditMinor = adj.withholdingsCreditMinor ?? 0;
  const payableOrRefundableMinor = totalTaxDueMinor - provisionalPaidMinor - withholdingsCreditMinor;

  let journalEntryId: string | null = null;
  if (input.createDraftEntryInPeriodId && totalTaxDueMinor > 0) {
    await ensureOperationalFiscalSubaccounts(db, ctx.workspace.id, input.companyId);
    const coAccounts = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, input.companyId)));
    const findIiAcc = (codes: string[]) => {
      for (const code of codes) {
        const hit = coAccounts.find(
          (a) => a.isActive && a.postingPolicy !== "AGGREGATION" && a.code === code
        );
        if (hit) return hit;
      }
      return undefined;
    };
    const acc871 = findIiAcc(["87.1", "87"]);
    const acc3411 = findIiAcc(["34.1.1", "34.1"]);
    const [period] = await db
      .select()
      .from(accountingPeriods)
      .where(eq(accountingPeriods.id, input.createDraftEntryInPeriodId))
      .limit(1);
    const [journal] = await db
      .select()
      .from(journals)
      .where(and(eq(journals.companyId, input.companyId), eq(journals.workspaceId, ctx.workspace.id)))
      .orderBy(asc(journals.code))
      .limit(1);

    if (acc871 && acc3411 && period && journal) {
      const entry = await createJournalEntry(db, ctx, {
        companyId: input.companyId,
        periodId: period.id,
        journalId: journal.id,
        entryDate: period.endDate,
        description: `[IMPOSTO_INDUSTRIAL] Estimativa Imposto Industrial ${input.fiscalYear} (Modelo 1 — ${iiRuleSet.code})`,
        lines: [
          {
            accountId: acc871.id,
            description: `Imposto sobre lucros ${input.fiscalYear} (colecta + tributações autónomas)`,
            debitMinor: totalTaxDueMinor,
            creditMinor: 0,
          },
          {
            accountId: acc3411.id,
            description: `Imposto Industrial liquidado do exercício ${input.fiscalYear}`,
            debitMinor: 0,
            creditMinor: totalTaxDueMinor,
          },
        ],
      });
      journalEntryId = entry.id;
    }
  }

  const [existing] = await db
    .select()
    .from(industrialTaxFilings)
    .where(
      and(
        eq(industrialTaxFilings.companyId, input.companyId),
        eq(industrialTaxFilings.fiscalYear, input.fiscalYear)
      )
    )
    .limit(1);

  const payload = {
    regime: company.regimeImpostoIndustrial,
    accountingResultMinor,
    additionsMinor,
    deductionsMinor,
    priorLossesAppliedMinor,
    taxableProfitMinor,
    taxRateBps: effectiveRateBps,
    collectedTaxMinor,
    autonomousTaxMinor,
    provisionalPaidMinor,
    withholdingsCreditMinor,
    payableOrRefundableMinor,
    adjustmentsJson: {
      ...adj,
      excessDepreciationMinor,
      aipexZone: company.aipexZone,
      baseRateBps,
      aipexReductionBps,
      provisionalSuggested2PctMinor,
      ruleVersion: iiRuleSet.versionLabel,
    },
    ...(journalEntryId ? { journalEntryId } : {}),
    updatedBy: ctx.user.id,
    updatedAt: new Date(),
  };

  const [filing] = existing
    ? await db
        .update(industrialTaxFilings)
        .set(payload)
        .where(eq(industrialTaxFilings.id, existing.id))
        .returning()
    : await db
        .insert(industrialTaxFilings)
        .values({
          workspaceId: ctx.workspace.id,
          companyId: input.companyId,
          fiscalYear: input.fiscalYear,
          ...payload,
        })
        .returning();

  return {
    filing,
    carryforwards,
    provisionalSuggested2PctMinor,
    ruleVersion: iiRuleSet.versionLabel,
    filingDeadlineHint:
      company.regimeImpostoIndustrial === "SIMPLIFICADO"
        ? `Declaração Regime Simplificado até 30 de Abril de ${input.fiscalYear + 1}.`
        : `Declaração Modelo 1 até 31 de Maio de ${input.fiscalYear + 1}.`,
  };
}

/**
 * Apura automaticamente o saldo devedor acumulado no exercício `fiscalYear` nas contas de
 * crédito de retenções de 6,5% suportadas (34.1.1, 34.1.3 e subcontas 34.1.* de retenção suportada)
 * para pré-preencher o Modelo 1 de Imposto Industrial (mantendo o campo editável no formulário).
 */
export async function getIndustrialTaxWithholdingCreditSuggestion(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; fiscalYear: number }
): Promise<{
  suggestedWithholdingsCreditMinor: number;
  accounts: Array<{ code: string; name: string; debitBalanceMinor: number }>;
}> {
  await assertCompanyAccess(db, ctx, params.companyId);

  const startDate = `${params.fiscalYear}-01-01`;
  const endDate = `${params.fiscalYear}-12-31`;

  const rows = await db
    .select({
      accountCode: accounts.code,
      accountName: accounts.name,
      debitMinor: journalEntryLines.debitMinor,
      creditMinor: journalEntryLines.creditMinor,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
    .where(
      and(
        eq(journalEntries.workspaceId, ctx.workspace.id),
        eq(journalEntries.companyId, params.companyId),
        inArray(journalEntries.status, ["POSTED", "REVERSED"]),
        gte(journalEntries.entryDate, startDate),
        lte(journalEntries.entryDate, endDate)
      )
    );

  const isWithholdingCreditAccount = (code: string, name: string): boolean => {
    if (code === "34.1.1" || code === "34.1.3") return true;
    if (!code.startsWith("34.1.")) return false;
    // Excluir Pagamento Provisório 2% (34.1.2) e Retenção a Entregar (34.1.4)
    if (code === "34.1.2" || code === "34.1.4") return false;
    const norm = name
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    return /reten|6[.,]5|suportad/.test(norm) && !/entregar|pagar|provis/.test(norm);
  };

  const byCode = new Map<string, { code: string; name: string; netDebitMinor: number }>();
  for (const r of rows) {
    if (!isWithholdingCreditAccount(r.accountCode, r.accountName)) continue;
    const cur = byCode.get(r.accountCode) ?? {
      code: r.accountCode,
      name: r.accountName,
      netDebitMinor: 0,
    };
    cur.netDebitMinor += r.debitMinor - r.creditMinor;
    byCode.set(r.accountCode, cur);
  }

  const positiveAccounts = Array.from(byCode.values())
    .filter((a) => a.netDebitMinor > 0)
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((a) => ({
      code: a.code,
      name: a.name,
      debitBalanceMinor: a.netDebitMinor,
    }));

  const suggestedWithholdingsCreditMinor = positiveAccounts.reduce(
    (s, a) => s + a.debitBalanceMinor,
    0
  );

  return {
    suggestedWithholdingsCreditMinor,
    accounts: positiveAccounts,
  };
}

export async function addTaxLossCarryforward(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; originYear: number; originalLossMinor: number; notes?: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "registar prejuízo fiscal reportável");
  await assertCompanyAccess(db, ctx, input.companyId);
  if (input.originalLossMinor <= 0) throw new ValidationError("O prejuízo fiscal deve ser positivo.");

  const iiRuleSet = await getActiveTaxRuleSet<IndustrialTaxRuleSet>(db, "INDUSTRIAL_TAX");
  const expiresYear = input.originYear + iiRuleSet.rules.lossCarryforwardYears;

  const [row] = await db
    .insert(taxLossCarryforwards)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      originYear: input.originYear,
      expiresYear,
      originalLossMinor: input.originalLossMinor,
      utilizedMinor: 0,
      remainingMinor: input.originalLossMinor,
      notes: input.notes?.trim() ?? "",
    })
    .returning();
  return row;
}
