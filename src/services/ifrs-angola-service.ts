import { and, eq, gte, lte } from "drizzle-orm";
import ExcelJS from "exceljs";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  employees,
  exchangeRates,
  fixedAssetDepreciations,
  fixedAssets,
  taxLossCarryforwards,
} from "@/db/schema";
import { assertCompanyAccess, type AuthContext } from "@/lib/auth";
import { generateDocxBuffer } from "@/lib/docx-generator";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer, type PdfSection } from "@/lib/pdf-generator";
import {
  getAccountBalanceSnapshots,
  getBalanceSheetReport,
  getIncomeStatementReport,
} from "./financial-statements-service";

export interface IfrsStandardCatalogItem {
  code: string;
  nicCode: string;
  title: string;
  pgcaPrefixes: string[];
  pgcaTreatment: string;
  ifrsTreatment: string;
  angolaLegalContext: string;
  keyDivergence: string;
}

export const ANGOLA_IFRS_STANDARDS: IfrsStandardCatalogItem[] = [
  {
    code: "IAS 1",
    nicCode: "NIC 1",
    title: "Apresentação das Demonstrações Financeiras",
    pgcaPrefixes: ["1", "2", "3", "4", "5", "6", "7", "8"],
    pgcaTreatment: "Balanço, DR (Natureza), DFC e Anexo segundo modelos do Decreto n.º 82/01.",
    ifrsTreatment: "Inclui Demonstração do Resultado Integral (OCI), DMCP e notas comparativas extensas.",
    angolaLegalContext: "Decreto n.º 82/01 (PGCA) e normas da CMC para entidades de interesse público.",
    keyDivergence: "PGCA não exige formalmente OCI; o Somaqui já gera Balanço, DR, DFC, DMCP e Notas 1–49 (+50–52 IFRS).",
  },
  {
    code: "IAS 2",
    nicCode: "NIC 2",
    title: "Inventários / Existências",
    pgcaPrefixes: ["21", "22", "23", "24", "25", "26", "28", "29"],
    pgcaTreatment: "Valorização pelo custo de aquisição/produção (FIFO ou Custo Médio Ponderado).",
    ifrsTreatment: "Menor valor entre o custo e o valor realizável líquido (NRV); proíbe LIFO.",
    angolaLegalContext: "Circular 05/2026 AGT (Mapa de Inventários / Existências).",
    keyDivergence: "Necessário validar anualmente imparidade/obsolescência de stocks (conta 29).",
  },
  {
    code: "IAS 7",
    nicCode: "NIC 7",
    title: "Demonstração dos Fluxos de Caixa",
    pgcaPrefixes: ["43", "45"],
    pgcaTreatment: "Método directo ou indirecto segregando Operacional, Investimento e Financiamento.",
    ifrsTreatment: "Totalmente convergente; exige reconciliação de passivos de financiamento.",
    angolaLegalContext: "Decreto n.º 82/01 — Demonstração obrigatória no relato anual.",
    keyDivergence: "Baixa divergência — ambos os métodos já são gerados pelo Somaqui.",
  },
  {
    code: "IAS 8",
    nicCode: "NIC 8",
    title: "Políticas Contabilísticas, Estimativas e Erros",
    pgcaPrefixes: ["81", "89"],
    pgcaTreatment: "Erros de exercícios anteriores frequentemente registados em resultados extraordinários.",
    ifrsTreatment: "Aplicação retrospectiva em Resultados Transitados (conta 81) para erros materiais.",
    angolaLegalContext: "PGCA (Nota 3) e Código do Imposto Industrial (art. 12.º).",
    keyDivergence: "Evitar classificar correcções materiais em resultados do exercício corrente.",
  },
  {
    code: "IAS 10",
    nicCode: "NIC 10",
    title: "Acontecimentos Após a Data do Balanço",
    pgcaPrefixes: [],
    pgcaTreatment: "Divulgação resumida no Anexo às Contas.",
    ifrsTreatment: "Distinção rigorosa entre eventos que exigem ajustamento vs apenas divulgação.",
    angolaLegalContext: "Prazos de aprovação de contas (Lei das Sociedades Comerciais — 90 dias).",
    keyDivergence: "Documentar formalmente a data de autorização de emissão das contas.",
  },
  {
    code: "IAS 12",
    nicCode: "NIC 12",
    title: "Impostos sobre o Rendimento (Correntes e Diferidos)",
    pgcaPrefixes: ["87", "34.1"],
    pgcaTreatment: "Reconhece essencialmente apenas o imposto corrente a pagar (Modelo 1).",
    ifrsTreatment: "Exige reconhecimento de Activos e Passivos por Impostos Diferidos sobre diferenças temporárias.",
    angolaLegalContext: "Código do Imposto Industrial (taxa geral 25%), DP 207/15 e reporte de prejuízos (5 anos).",
    keyDivergence: "Divergência material quando existem excessos de amortização ou prejuízos fiscais reportáveis.",
  },
  {
    code: "IAS 16",
    nicCode: "NIC 16",
    title: "Activos Fixos Tangíveis",
    pgcaPrefixes: ["11", "18.1", "19.1", "73.1"],
    pgcaTreatment: "Custo histórico; taxas muitas vezes alinhadas directamente ao máximo fiscal do DP 207/15.",
    ifrsTreatment: "Depreciação pela vida útil económica real, componente a componente e valor residual.",
    angolaLegalContext: "Decreto Presidencial n.º 207/15 (Tabela de Taxas Máximas de Reintegração).",
    keyDivergence: "Separar vida útil contabilística (IAS 16) da taxa fiscal (DP 207/15) gera imposto diferido.",
  },
  {
    code: "IAS 19",
    nicCode: "NIC 19",
    title: "Benefícios dos Empregados",
    pgcaPrefixes: ["36", "72"],
    pgcaTreatment: "Salários, subsídios e encargos INSS (3%/8%) reconhecidos no período de pagamento/processamento.",
    ifrsTreatment: "Exige acréscimo de férias, 13.º mês e obrigações de benefícios pós-emprego.",
    angolaLegalContext: "Lei Geral do Trabalho (Lei n.º 12/23), DP 227/18 (INSS) e IRT OGE 2026.",
    keyDivergence: "Provisionar mensalmente duodécimos de férias e subsídio de Natal.",
  },
  {
    code: "IAS 21",
    nicCode: "NIC 21",
    title: "Efeitos de Alterações em Taxas de Câmbio",
    pgcaPrefixes: ["66.2", "76.2", "66", "76"],
    pgcaTreatment: "Reavaliação de saldos em moeda estrangeira (USD/EUR) face ao AOA na data de fecho.",
    ifrsTreatment: "Activos/passivos monetários à taxa de fecho BNA; não monetários à taxa histórica.",
    angolaLegalContext: "Taxas de referência do Banco Nacional de Angola (BNA) — registo obrigatório em moeda funcional AOA.",
    keyDivergence: "Assegurar actualização das taxas USD/EUR BNA em cada fecho mensal.",
  },
  {
    code: "IAS 24",
    nicCode: "NIC 24",
    title: "Divulgações de Partes Relacionadas",
    pgcaPrefixes: ["35", "72.1"],
    pgcaTreatment: "Saldos com sócios/empresas do grupo apresentados em conta 35 sem exigência detalhada de transacções.",
    ifrsTreatment: "Divulgação integral de transacções, saldos, garantias e remuneração de pessoal-chave.",
    angolaLegalContext: "Preços de transferência (Estatuto dos Grandes Contribuintes) e LSC.",
    keyDivergence: "Manter documentação de preços de transferência e termos de mercado.",
  },
  {
    code: "IAS 29",
    nicCode: "NIC 29",
    title: "Relato Financeiro em Economias Hiperinflacionárias",
    pgcaPrefixes: ["56", "11", "12", "2", "51"],
    pgcaTreatment: "Custo histórico nominal em Kwanzas (reavaliações apenas por diploma legal específico).",
    ifrsTreatment: "Reexpressão integral de itens não monetários pelo índice geral de preços e ganho/perda na posição monetária líquida.",
    angolaLegalContext: "Avaliação periódica do IPC acumulado (INE Angola) e orientações técnicas OCPCA / CMC.",
    keyDivergence: "Impacto muito elevado em empresas com imobilizado/capital antigo em AOA.",
  },
  {
    code: "IAS 36",
    nicCode: "NIC 36",
    title: "Imparidade de Activos",
    pgcaPrefixes: ["19", "11", "12", "13"],
    pgcaTreatment: "Provisões pontuais sem obrigatoriedade sistemática de teste de valor recuperável.",
    ifrsTreatment: "Teste anual de imparidade quando existirem indicadores internos ou externos.",
    angolaLegalContext: "Aplicável em conjunto com o PGCA na avaliação do justo valor de imobilizados.",
    keyDivergence: "Documentar anualmente inexistência ou quantificação de perdas por imparidade.",
  },
  {
    code: "IAS 37",
    nicCode: "NIC 37",
    title: "Provisões, Passivos Contingentes e Activos Contingentes",
    pgcaPrefixes: ["39"],
    pgcaTreatment: "Reconhecimento mais amplo de provisões para riscos e encargos futuros.",
    ifrsTreatment: "Critério estrito: obrigação presente + saída provável (>50%) + estimativa fiável.",
    angolaLegalContext: "Provisões não dedutíveis fiscalmente (excepto cobrança duvidosa nos termos do CII).",
    keyDivergence: "Reclassificar reservas discricionárias ou divulgar contingências fiscais em nota.",
  },
  {
    code: "IAS 38",
    nicCode: "NIC 38",
    title: "Activos Intangíveis",
    pgcaPrefixes: ["12", "18.2", "19.2"],
    pgcaTreatment: "Permite capitalizar despesas de constituição/instalação e alguns encargos diferidos.",
    ifrsTreatment: "Despesas de constituição, formação e investigação vão directamente a resultado (Classe 7).",
    angolaLegalContext: "Decreto n.º 82/01 (conta 12) vs exigência de reporte IFRS para grupos internacionais.",
    keyDivergence: "Desreconhecer despesas de constituição/pré-operacionais em reconciliação IFRS.",
  },
  {
    code: "IFRS 9",
    nicCode: "NIRF 9",
    title: "Instrumentos Financeiros (Perdas de Crédito Esperadas)",
    pgcaPrefixes: ["31", "38", "33", "43", "45"],
    pgcaTreatment: "Provisão de cobrança duvidosa (conta 38) por perda incorrida ou antiguidade fiscal.",
    ifrsTreatment: "Modelo prospectivo de Perdas de Crédito Esperadas (ECL — 12 meses ou vida inteira).",
    angolaLegalContext: "Limites fiscais de dedutibilidade no CII vs prudência bancária BNA.",
    keyDivergence: "Clientes sem provisão 38 geram diferença prudencial ECL na passagem a IFRS.",
  },
  {
    code: "IFRS 15",
    nicCode: "NIRF 15",
    title: "Rédito de Contratos com Clientes",
    pgcaPrefixes: ["61", "62"],
    pgcaTreatment: "Reconhecimento frequentemente ligado à emissão de factura SAF-T/AGT.",
    ifrsTreatment: "Modelo de 5 passos focado na satisfação das obrigações de desempenho.",
    angolaLegalContext: "Regime de facturação certificada AGT e Regime Geral/Simplificado de IVA.",
    keyDivergence: "Atenção a adiantamentos de clientes e contratos plurianuais de serviços.",
  },
  {
    code: "IFRS 16",
    nicCode: "NIRF 16",
    title: "Locações (Direito de Uso e Passivo de Locação)",
    pgcaPrefixes: ["75.2.19", "75.2.24"],
    pgcaTreatment: "Rendas operacionais reconhecidas linearmente em custos (75.2.19) fora do Balanço.",
    ifrsTreatment: "Locatário reconhece Activo de Direito de Uso (ROU) e Passivo de Locação no Balanço.",
    angolaLegalContext: "Contratos de arrendamento comercial/viaturas de longo prazo em Angola.",
    keyDivergence: "Altera EBITDA, Activo Total e Rácio de Endividamento em empresas com rendas elevadas.",
  },
];

export type IfrsStatus = "COMPLIANT" | "ATTENTION" | "ACTION_REQUIRED" | "NOT_APPLICABLE";

export interface IfrsStandardAssessment {
  code: string;
  nicCode: string;
  title: string;
  status: IfrsStatus;
  pgcaBalanceMinor: number;
  pgcaTreatment: string;
  ifrsTreatment: string;
  angolaLegalContext: string;
  keyDivergence: string;
  finding: string;
  recommendation: string;
}

export interface IfrsReconciliationAdjustment {
  code: string;
  standard: string;
  description: string;
  equityImpactMinor: number;
  resultImpactMinor: number;
  basis: string;
}

function matchesAnyPrefix(code: string, prefixes: string[]): boolean {
  return prefixes.some((p) => code === p || code.startsWith(`${p}.`));
}

export async function getIfrsAngolaComplianceReport(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId?: string; fiscalYear?: number; unit?: "AOA" | "THOUSANDS" }
) {
  await assertCompanyAccess(db, ctx, params.companyId);

  const [bs, dr] = await Promise.all([
    getBalanceSheetReport(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      fiscalYear: params.fiscalYear,
      unit: params.unit,
    }),
    getIncomeStatementReport(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      fiscalYear: params.fiscalYear,
      unit: params.unit,
    }),
  ]);

  const fiscalYear = Number(bs.endDate.slice(0, 4)) || new Date().getFullYear();

  const [snaps, assets, deprs, losses, fxRates, empRows] = await Promise.all([
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, bs.startDate, bs.endDate),
    db
      .select()
      .from(fixedAssets)
      .where(and(eq(fixedAssets.workspaceId, ctx.workspace.id), eq(fixedAssets.companyId, params.companyId))),
    db
      .select()
      .from(fixedAssetDepreciations)
      .where(
        and(
          eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
          eq(fixedAssetDepreciations.companyId, params.companyId)
        )
      ),
    db
      .select()
      .from(taxLossCarryforwards)
      .where(
        and(
          eq(taxLossCarryforwards.workspaceId, ctx.workspace.id),
          eq(taxLossCarryforwards.companyId, params.companyId)
        )
      ),
    db
      .select()
      .from(exchangeRates)
      .where(eq(exchangeRates.workspaceId, ctx.workspace.id)),
    db
      .select()
      .from(employees)
      .where(and(eq(employees.workspaceId, ctx.workspace.id), eq(employees.companyId, params.companyId))),
  ]);

  // Calcular saldos específicos por prefixo
  const sumAbsNet = (prefixes: string[]) =>
    Math.abs(
      snaps
        .filter((s) => matchesAnyPrefix(s.code, prefixes))
        .reduce((sum, a) => sum + a.closingNetMinor, 0)
    );

  const clients31Debit = snaps
    .filter((s) => matchesAnyPrefix(s.code, ["31"]) && s.closingNetMinor > 0)
    .reduce((sum, a) => sum + a.closingNetMinor, 0);
  const prov38Credit = snaps
    .filter((s) => matchesAnyPrefix(s.code, ["38"]))
    .reduce((sum, a) => sum + Math.max(0, -a.closingNetMinor), 0);
  const intang12Net = snaps
    .filter((s) => matchesAnyPrefix(s.code, ["12", "18.2", "19.2"]))
    .reduce((sum, a) => sum + a.closingNetMinor, 0);
  const rents75219 = snaps
    .filter((s) => matchesAnyPrefix(s.code, ["75.2.19"]))
    .reduce((sum, a) => sum + (a.periodDebitMinor - a.periodCreditMinor), 0);
  const fxDiffPeriod = snaps
    .filter((s) => matchesAnyPrefix(s.code, ["66.2", "76.2"]))
    .reduce((sum, a) => sum + Math.abs(a.periodDebitMinor - a.periodCreditMinor), 0);

  const totalExcessDepr = deprs.reduce((s, d) => s + Number(d.excessNonDeductibleMinor), 0);
  const activeLossRemaining = losses
    .filter((l) => l.expiresYear >= fiscalYear)
    .reduce((s, l) => s + Number(l.remainingMinor), 0);

  // ============================================================================
  // Reconciliação PGCA -> IAS/IFRS (ajustamentos estimados sobre dados reais)
  // ============================================================================
  const adjustments: IfrsReconciliationAdjustment[] = [];

  if (totalExcessDepr > 0) {
    const dtaDepr = Math.round((totalExcessDepr * 25) / 100);
    adjustments.push({
      code: "IAS12.DEPR",
      standard: "IAS 12",
      description: "Activo por Imposto Diferido — Excesso de amortizações (DP 207/15)",
      equityImpactMinor: dtaDepr,
      resultImpactMinor: dtaDepr,
      basis: `25% × ${formatKz(totalExcessDepr)} (diferença temporária dedutível)`,
    });
  }

  if (activeLossRemaining > 0) {
    const dtaLoss = Math.round((activeLossRemaining * 25) / 100);
    adjustments.push({
      code: "IAS12.LOSS",
      standard: "IAS 12",
      description: "Activo por Imposto Diferido — Prejuízos fiscais reportáveis",
      equityImpactMinor: dtaLoss,
      resultImpactMinor: dtaLoss,
      basis: `25% × ${formatKz(activeLossRemaining)} (reporte 5 anos CII)`,
    });
  }

  if (clients31Debit > 0 && prov38Credit === 0) {
    const eclEstimate = Math.round((clients31Debit * 200) / 10_000); // 2% referência prudencial
    adjustments.push({
      code: "IFRS9.ECL",
      standard: "IFRS 9",
      description: "Perdas de crédito esperadas (ECL prudencial 2% sobre Clientes 31)",
      equityImpactMinor: -eclEstimate,
      resultImpactMinor: -eclEstimate,
      basis: `Sem provisão na conta 38; estimativa de 2% sobre ${formatKz(clients31Debit)}`,
    });
  }

  const totalEquityAdj = adjustments.reduce((s, a) => s + a.equityImpactMinor, 0);
  const totalResultAdj = adjustments.reduce((s, a) => s + a.resultImpactMinor, 0);
  const pgcaEquityMinor = bs.summary.totalCapitalProprioMinor;
  const pgcaNetResultMinor = dr.summary.resultadoLiquidoMinor;

  // ============================================================================
  // Análise IAS 29 — Posição Monetária Líquida (Economias Hiperinflacionárias)
  // ============================================================================
  const monetaryAssetsMinor = snaps
    .filter(
      (s) =>
        matchesAnyPrefix(s.code, ["31", "34", "37", "41", "42", "43", "44", "45"]) &&
        s.closingNetMinor > 0
    )
    .reduce((sum, a) => sum + a.closingNetMinor, 0);

  const monetaryLiabilitiesMinor = snaps
    .filter(
      (s) =>
        matchesAnyPrefix(s.code, ["31", "32", "33", "34", "35", "36", "37", "43", "45"]) &&
        s.closingNetMinor < 0
    )
    .reduce((sum, a) => sum + Math.abs(a.closingNetMinor), 0);

  const nonMonetaryAssetsMinor = snaps
    .filter((s) => (s.classCode === "1" || s.classCode === "2") && s.closingNetMinor > 0)
    .reduce((sum, a) => sum + a.closingNetMinor, 0);

  const netMonetaryPositionMinor = monetaryAssetsMinor - monetaryLiabilitiesMinor;

  // ============================================================================
  // Avaliação norma a norma com dados reais da empresa
  // ============================================================================
  const assessments: IfrsStandardAssessment[] = ANGOLA_IFRS_STANDARDS.map((std) => {
    const balanceMinor = std.pgcaPrefixes.length > 0 ? sumAbsNet(std.pgcaPrefixes) : 0;
    let status: IfrsStatus = "NOT_APPLICABLE";
    let finding = "Sem saldo material neste período.";
    let recommendation = "Manter monitorização na revisão anual.";

    switch (std.code) {
      case "IAS 1":
      case "IAS 7":
      case "IAS 8":
      case "IAS 10":
        status = "COMPLIANT";
        finding = "Demonstrações estruturadas (Balanço, DR, DFC, DMCP e Notas 1–22) geradas.";
        recommendation = "Validar formalmente a data de aprovação e divulgações narrativas antes de assinar.";
        break;
      case "IAS 12":
        if (totalExcessDepr > 0 || activeLossRemaining > 0) {
          status = "ACTION_REQUIRED";
          finding = `Identificados ${formatKz(totalExcessDepr)} de excesso DP 207/15 e ${formatKz(activeLossRemaining)} de prejuízos fiscais (AID estimado ${formatKz(Math.round(((totalExcessDepr + activeLossRemaining) * 25) / 100))}).`;
          recommendation = "Reconhecer ou divulgar Activo por Imposto Diferido na Nota 16 se houver lucros tributáveis prováveis.";
        } else {
          status = "COMPLIANT";
          finding = "Sem diferenças temporárias materiais registadas no módulo fiscal.";
          recommendation = "Rever no fecho anual ao calcular o Modelo 1.";
        }
        break;
      case "IAS 16":
        if (assets.length > 0 || balanceMinor > 0) {
          status = assets.some((a) => a.accountingRateBps !== a.fiscalMaxRateBps)
            ? "ATTENTION"
            : "COMPLIANT";
          finding = `${assets.length} activo(s) registado(s) no mapa de imobilizado (saldo líquido ${formatKz(bs.lines.find((l) => l.code === "ANC.1")?.currentMinor ?? 0)}).`;
          recommendation = "Confirmar se as vidas úteis económicas reflectem o uso real e não apenas a tabela fiscal DP 207/15.";
        }
        break;
      case "IAS 21":
        if (fxRates.length > 0 || fxDiffPeriod > 0) {
          status = fxRates.length > 0 ? "COMPLIANT" : "ATTENTION";
          finding = `${fxRates.length} taxa(s) BNA registada(s) · diferenças cambiais detectadas: ${formatKz(fxDiffPeriod)}.`;
          recommendation = "Assegurar reavaliação de saldos USD/EUR à taxa de fecho BNA na data do Balanço.";
        } else {
          status = "ATTENTION";
          finding = "Sem taxas de câmbio BNA carregadas para o escritório.";
          recommendation = "Registe as taxas USD/AOA e EUR/AOA de fecho em Impostos & Folha → Tabelas.";
        }
        break;
      case "IAS 29":
        status = "ATTENTION";
        finding = `Posição monetária líquida: ${formatKz(netMonetaryPositionMinor)} (activos monetários ${formatKz(monetaryAssetsMinor)} vs passivos monetários ${formatKz(monetaryLiabilitiesMinor)}).`;
        recommendation =
          netMonetaryPositionMinor > 0
            ? "Posição monetária líquida positiva: exposição a perda de poder de compra em ambiente inflacionário. Avaliar orientação OCPCA/CMC sobre IAS 29."
            : "Posição monetária líquida equilibrada ou negativa. Manter acompanhamento do IPC acumulado (INE Angola).";
        break;
      case "IAS 38":
        if (intang12Net > 0) {
          status = "ATTENTION";
          finding = `Saldo líquido em Imobilizações Incorpóreas (Classe 12): ${formatKz(intang12Net)}.`;
          recommendation = "Confirmar que não inclui despesas de constituição/formação/investigação (que vão a Classe 7 em IFRS).";
        }
        break;
      case "IFRS 9":
        if (clients31Debit > 0 && prov38Credit === 0) {
          status = "ACTION_REQUIRED";
          finding = `Contas a receber de clientes de ${formatKz(clients31Debit)} sem provisão de imparidade (conta 38 = 0 Kz).`;
          recommendation = "Executar análise de antiguidade de saldos e estimar perdas de crédito esperadas (ECL).";
        } else if (clients31Debit > 0) {
          status = "COMPLIANT";
          finding = `Clientes (${formatKz(clients31Debit)}) com provisão constituída na conta 38 (${formatKz(prov38Credit)}).`;
          recommendation = "Rever matriz de perdas esperadas em cada fecho trimestral/anual.";
        }
        break;
      case "IFRS 16":
        if (rents75219 > 0) {
          status = "ATTENTION";
          finding = `Custos em conta 75.2.19 (rendas/fornecimentos): ${formatKz(rents75219)}.`;
          recommendation = "Para contratos de locação > 12 meses, avaliar reconhecimento de Activo de Direito de Uso (ROU) e Passivo de Locação em reporte IFRS.";
        }
        break;
      case "IAS 19":
        if (empRows.length > 0 || balanceMinor > 0) {
          status = "COMPLIANT";
          finding = `${empRows.filter((e) => e.isActive).length} colaborador(es) activo(s) com cálculo IRT 2026 + INSS 3%/8%.`;
          recommendation = "Acompanhar acréscimo de férias e subsídio de Natal no fecho anual.";
        }
        break;
      default:
        if (balanceMinor > 0) {
          status = "COMPLIANT";
          finding = `Movimento/saldo identificado no razão PGCA (${formatKz(balanceMinor)}).`;
          recommendation = "Rever divulgações específicas no Anexo às Contas (Notas 1–49 PGCA / 50–52 IFRS).";
        }
        break;
    }

    return {
      code: std.code,
      nicCode: std.nicCode,
      title: std.title,
      status,
      pgcaBalanceMinor: balanceMinor,
      pgcaTreatment: std.pgcaTreatment,
      ifrsTreatment: std.ifrsTreatment,
      angolaLegalContext: std.angolaLegalContext,
      keyDivergence: std.keyDivergence,
      finding,
      recommendation,
    };
  });

  const applicable = assessments.filter((a) => a.status !== "NOT_APPLICABLE");
  const compliantCount = applicable.filter((a) => a.status === "COMPLIANT").length;
  const attentionCount = applicable.filter((a) => a.status === "ATTENTION").length;
  const actionRequiredCount = applicable.filter((a) => a.status === "ACTION_REQUIRED").length;
  const readinessScore =
    applicable.length > 0
      ? Math.round(((compliantCount + attentionCount * 0.6) / applicable.length) * 100)
      : 100;

  // Garantir que existe período referenciado se necessário (sem falhar)
  let periodIdResolved = params.periodId ?? null;
  if (!periodIdResolved) {
    const [lastP] = await db
      .select({ id: accountingPeriods.id })
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.workspaceId, ctx.workspace.id),
          eq(accountingPeriods.companyId, params.companyId),
          gte(accountingPeriods.startDate, `${fiscalYear}-01-01`),
          lte(accountingPeriods.endDate, `${fiscalYear}-12-31`)
        )
      )
      .limit(1);
    periodIdResolved = lastP?.id ?? null;
  }

  return {
    statement: "IFRS_COMPLIANCE" as const,
    title: "Diagnóstico e Reconciliação PGCA → Normas Internacionais (IAS/IFRS)",
    company: bs.company,
    periodId: periodIdResolved,
    periodLabel: bs.periodLabel,
    startDate: bs.startDate,
    endDate: bs.endDate,
    fiscalYear,
    unit: params.unit ?? "AOA",
    summary: {
      readinessScore,
      applicableCount: applicable.length,
      compliantCount,
      attentionCount,
      actionRequiredCount,
      pgcaEquityMinor,
      totalEquityAdjustmentsMinor: totalEquityAdj,
      ifrsEquityMinor: pgcaEquityMinor + totalEquityAdj,
      pgcaNetResultMinor,
      totalResultAdjustmentsMinor: totalResultAdj,
      ifrsNetResultMinor: pgcaNetResultMinor + totalResultAdj,
    },
    reconciliation: adjustments,
    ias29: {
      monetaryAssetsMinor,
      monetaryLiabilitiesMinor,
      netMonetaryPositionMinor,
      nonMonetaryAssetsMinor,
      exposureLabel:
        netMonetaryPositionMinor > 0
          ? "Exposição a perda monetária líquida em inflação"
          : netMonetaryPositionMinor < 0
          ? "Posição monetária líquida passiva (protecção parcial)"
          : "Posição monetária neutra",
      note: "A IAS 29 aplica-se quando a economia é classificada como hiperinflacionária (inflação acumulada em 3 anos ≥ 100%). Os valores acima permitem avaliar imediatamente o impacto potencial face às directrizes anuais da OCPCA/CMC.",
    },
    standards: assessments,
  };
}

export type IfrsComplianceReport = Awaited<ReturnType<typeof getIfrsAngolaComplianceReport>>;

export async function exportIfrsComplianceFile(
  report: IfrsComplianceReport,
  format: "pdf" | "xlsx" | "csv" | "docx"
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const safeBase = `ias-ifrs-reconciliacao-${report.fiscalYear}`;

  if (format === "csv") {
    const header = "Norma;NIC;Titulo;Estado;Saldo_PGCA;Constatacao;Recomendacao\n";
    const rows = report.standards
      .map(
        (s) =>
          `${s.code};${s.nicCode};"${s.title.replace(/"/g, '""')}";${s.status};${(s.pgcaBalanceMinor / 100).toFixed(2)};"${s.finding.replace(/"/g, '""')}";"${s.recommendation.replace(/"/g, '""')}"`
      )
      .join("\n");
    return {
      buffer: Buffer.from("\uFEFF" + header + rows, "utf-8"),
      contentType: "text/csv; charset=utf-8",
      filename: `${safeBase}.csv`,
    };
  }

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "SOMAQUI · DISRUPTA";
    wb.created = new Date();

    const ws1 = wb.addWorksheet("Reconciliação PGCA-IFRS");
    const ws1Title = ws1.addRow([report.title]);
    ws1Title.font = { name: "Arial", size: 13, bold: true, color: { argb: "FF1A73E8" } };
    ws1Title.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    ws1Title.height = 24;
    ws1.mergeCells(1, 1, 1, 5);
    const ws1Meta = ws1.addRow([`Entidade: ${report.company.name} · NIF: ${report.company.nif} · Período: ${report.periodLabel}`]);
    ws1Meta.font = {
      name: "Arial",
      size: 10,
      color: { argb: "FF5F6368" },
    };
    ws1Meta.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    ws1Meta.height = 18;
    ws1.mergeCells(2, 1, 2, 5);
    ws1.addRow([]);

    const hdr1 = ws1.addRow(["Código", "Norma", "Descrição", "Impacto Cap. Próprio (Kz)", "Impacto Resultado (Kz)"]);
    hdr1.height = 22;
    hdr1.eachCell((c, colNumber) => {
      c.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
      c.alignment = {
        vertical: "middle",
        horizontal: colNumber >= 4 ? "right" : "left",
        wrapText: true,
      };
    });

    const addRecRow = (arr: Array<string | number>, bold = false) => {
      const r = ws1.addRow(arr);
      r.getCell(4).numFmt = "#,##0.00";
      r.getCell(5).numFmt = "#,##0.00";
      r.eachCell({ includeEmpty: true }, (c, colNumber) => {
        c.font = { name: "Arial", size: 10, bold, color: { argb: "FF202124" } };
        c.alignment = {
          vertical: "middle",
          horizontal: colNumber >= 4 ? "right" : "left",
          wrapText: colNumber === 3,
        };
        if (bold) {
          c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F0FE" } };
        }
      });
    };
    addRecRow(["PGCA", "Dec. 82/01", "Saldo inicial PGCA (Decreto n.º 82/01)", report.summary.pgcaEquityMinor / 100, report.summary.pgcaNetResultMinor / 100], true);
    for (const adj of report.reconciliation) {
      addRecRow([adj.code, adj.standard, adj.description, adj.equityImpactMinor / 100, adj.resultImpactMinor / 100]);
    }
    addRecRow(["IFRS", "IAS/IFRS", "Saldo conciliado estimado IAS/IFRS", report.summary.ifrsEquityMinor / 100, report.summary.ifrsNetResultMinor / 100], true);
    ws1.columns = [{ width: 14 }, { width: 12 }, { width: 52 }, { width: 22 }, { width: 22 }];

    const ws2 = wb.addWorksheet("Matriz IAS-IFRS");
    const hdr2 = ws2.addRow(["Norma", "NIC/NIRF", "Título", "Estado", "Tratamento PGCA", "Tratamento IAS/IFRS", "Recomendação"]);
    hdr2.height = 22;
    hdr2.eachCell((c, colNumber) => {
      c.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
      c.alignment = {
        vertical: "middle",
        horizontal: colNumber === 4 ? "center" : "left",
        wrapText: true,
      };
    });
    for (const s of report.standards) {
      const r = ws2.addRow([s.code, s.nicCode, s.title, s.status, s.pgcaTreatment, s.ifrsTreatment, s.recommendation]);
      r.eachCell({ includeEmpty: true }, (c, colNumber) => {
        c.font = { name: "Arial", size: 9.5, color: { argb: "FF202124" } };
        c.alignment = {
          vertical: "top",
          horizontal: colNumber === 4 ? "center" : "left",
          wrapText: true,
        };
      });
    }
    ws2.columns = [
      { width: 10 },
      { width: 10 },
      { width: 32 },
      { width: 16 },
      { width: 38 },
      { width: 38 },
      { width: 38 },
    ];

    const arr = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arr),
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${safeBase}.xlsx`,
    };
  }

  const statusPt = (st: IfrsStatus) =>
    st === "COMPLIANT"
      ? "Conforme"
      : st === "ATTENTION"
      ? "Atenção"
      : st === "ACTION_REQUIRED"
      ? "Acção Req."
      : "N/A";

  const sections: PdfSection[] = [
    {
      type: "kpis",
      kpis: [
        { label: "Prontidão IAS/IFRS", value: `${report.summary.readinessScore}%`, hint: `${report.summary.compliantCount}/${report.summary.applicableCount} conformes` },
        { label: "Cap. Próprio PGCA → IFRS", value: formatKz(report.summary.ifrsEquityMinor), hint: `PGCA: ${formatKz(report.summary.pgcaEquityMinor)}` },
        { label: "Resultado PGCA → IFRS", value: formatKz(report.summary.ifrsNetResultMinor), hint: `PGCA: ${formatKz(report.summary.pgcaNetResultMinor)}` },
        { label: "Posição Monetária IAS 29", value: formatKz(report.ias29.netMonetaryPositionMinor), hint: report.ias29.exposureLabel },
      ],
    },
    { type: "heading", text: "1. Reconciliação PGCA (Decreto n.º 82/01) → IAS/IFRS" },
    {
      type: "table",
      columns: [
        { header: "Norma", width: 62, align: "left" },
        { header: "Ajustamento / Rubrica", width: 253, align: "left" },
        { header: "Cap. Próprio", width: 100, align: "right" },
        { header: "Resultado", width: 100, align: "right" },
      ],
      rows: [
        [
          { text: "PGCA", bold: true },
          { text: "Saldo contabilístico PGCA", bold: true },
          { text: formatKz(report.summary.pgcaEquityMinor), bold: true },
          { text: formatKz(report.summary.pgcaNetResultMinor), bold: true },
        ],
        ...report.reconciliation.map((a) => [
          a.standard,
          a.description,
          formatKz(a.equityImpactMinor),
          formatKz(a.resultImpactMinor),
        ]),
        [
          { text: "IFRS", bold: true },
          { text: "Saldo conciliado estimado IAS/IFRS", bold: true },
          { text: formatKz(report.summary.ifrsEquityMinor), bold: true },
          { text: formatKz(report.summary.ifrsNetResultMinor), bold: true },
        ],
      ],
    },
    { type: "heading", text: "2. Matriz de Convergência PGCA ↔ IAS/IFRS (Contabilidade Angolana)" },
    {
      type: "table",
      columns: [
        { header: "Norma", width: 62, align: "left" },
        { header: "Designação", width: 185, align: "left" },
        { header: "Estado", width: 70, align: "center" },
        { header: "Constatação / Recomendação", width: 198, align: "left" },
      ],
      rows: report.standards.map((s) => [
        `${s.code} (${s.nicCode})`,
        s.title,
        statusPt(s.status),
        s.recommendation,
      ]),
    },
    {
      type: "notice",
      text: `Nota IAS 29: ${report.ias29.note}`,
    },
    {
      type: "signatures",
      signatures: [
        {
          role: "A Administração / Gerência",
          name: report.company.name,
          credential: `NIF: ${report.company.nif}`,
        },
        {
          role: "O Contabilista Certificado",
          name: report.company.accountantName || "Contabilista Responsável",
          credential: report.company.ocpcaNumber ? `OCPCA n.º ${report.company.ocpcaNumber}` : "Inscrição OCPCA: ____",
        },
      ],
    },
  ];

  if (format === "docx") {
    const docxBuffer = generateDocxBuffer({
      title: report.title,
      subtitle: `Análise comparativa PGCA (Decreto n.º 82/01) vs Normas Internacionais de Relato Financeiro (NIC/NIRF)`,
      companyName: report.company.name,
      companyNif: report.company.nif,
      periodLabel: report.periodLabel,
      sections,
    });
    return {
      buffer: docxBuffer,
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename: `${safeBase}.docx`,
    };
  }

  const pdfBuffer = generatePdfBuffer({
    title: report.title,
    subtitle: `Análise comparativa PGCA (Decreto n.º 82/01) vs Normas Internacionais de Relato Financeiro (NIC/NIRF)`,
    companyName: report.company.name,
    companyNif: report.company.nif,
    periodLabel: report.periodLabel,
    sections,
  });

  return {
    buffer: pdfBuffer,
    contentType: "application/pdf",
    filename: `${safeBase}.pdf`,
  };
}
