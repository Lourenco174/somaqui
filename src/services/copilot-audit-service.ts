import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  documents,
  journalEntries,
  journalEntryLines,
  payrollItems,
  payrollRuns,
  taxWithholdingItems,
  vatAgtPrefillImports,
} from "@/db/schema";
import { isPgcPlaceholderAccount } from "@/lib/angola-tax";
import { assertCompanyAccess, type AuthContext } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { formatKz } from "@/lib/money";
import { generateVatSettlementDraft, getVatPeriodSummary } from "./angola-fiscal-engine";
import { runMonthlyDepreciationDraft } from "./assets-einvoice-service";
import {
  getAccountBalanceSnapshots,
  getBalanceSheetReport,
  getIncomeStatementReport,
} from "./financial-statements-service";
import { runRecurringTemplatesForPeriod } from "./recurring-service";

export interface CopilotAuditFinding {
  id: string;
  severity: "HIGH" | "MEDIUM" | "INFO";
  category: string;
  title: string;
  detail: string;
  actionLabel: string;
  actionHref: string;
}

/**
 * Copilot de Auditoria Fiscal e Contabilística Angolana ("Pronto para Fechar em 1 Clique"):
 * Executa as 10 verificações críticas antes do fecho mensal, sempre com explicação e acção directa.
 */
export async function runCopilotAudit(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string }
) {
  await assertCompanyAccess(db, ctx, params.companyId);

  const [[company], [period]] = await Promise.all([
    db
      .select()
      .from(companies)
      .where(and(eq(companies.id, params.companyId), eq(companies.workspaceId, ctx.workspace.id)))
      .limit(1),
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, params.periodId),
          eq(accountingPeriods.companyId, params.companyId),
          eq(accountingPeriods.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1),
  ]);
  if (!company) throw new NotFoundError("Empresa não encontrada.");
  if (!period) throw new NotFoundError("Período não encontrado.");

  const [snaps, periodDocs, periodWithholdings, periodPayrolls, agtRecs] = await Promise.all([
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, period.startDate, period.endDate),
    db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, ctx.workspace.id),
          eq(documents.companyId, params.companyId),
          eq(documents.periodId, params.periodId)
        )
      ),
    db
      .select()
      .from(taxWithholdingItems)
      .where(
        and(
          eq(taxWithholdingItems.workspaceId, ctx.workspace.id),
          eq(taxWithholdingItems.companyId, params.companyId),
          eq(taxWithholdingItems.periodId, params.periodId)
        )
      ),
    db
      .select()
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.workspaceId, ctx.workspace.id),
          eq(payrollRuns.companyId, params.companyId),
          eq(payrollRuns.periodId, params.periodId)
        )
      ),
    db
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
      .limit(1),
  ]);

  const findings: CopilotAuditFinding[] = [];

  // 1. Clientes (31) com saldo credor / Fornecedores (32) com saldo devedor
  const invertedClients = snaps.filter((s) => s.code.startsWith("31.") && s.closingNetMinor < 0);
  if (invertedClients.length > 0) {
    findings.push({
      id: "INV_CLIENTS_31",
      severity: "HIGH",
      category: "Terceiros",
      title: `${invertedClients.length} conta(s) de Clientes (31) com saldo credor`,
      detail: `Contas ${invertedClients.map((c) => c.code).slice(0, 4).join(", ")} apresentam saldo credor (possível adiantamento mal classificado ou factura em falta).`,
      actionLabel: "Rever razão 31",
      actionHref: `/relatorios?tab=ledger&companyId=${params.companyId}&accountId=${invertedClients[0].accountId}`,
    });
  }

  const invertedSuppliers = snaps.filter((s) => s.code.startsWith("32.") && s.closingNetMinor > 0);
  if (invertedSuppliers.length > 0) {
    findings.push({
      id: "INV_SUPPLIERS_32",
      severity: "HIGH",
      category: "Terceiros",
      title: `${invertedSuppliers.length} conta(s) de Fornecedores (32) com saldo devedor`,
      detail: `Contas ${invertedSuppliers.map((c) => c.code).slice(0, 4).join(", ")} apresentam saldo devedor (adiantamento ou pagamento duplicado).`,
      actionLabel: "Rever razão 32",
      actionHref: `/relatorios?tab=ledger&companyId=${params.companyId}&accountId=${invertedSuppliers[0].accountId}`,
    });
  }

  // 2. 34.5.1 IVA suportado não saldada no fim do mês (regime geral)
  if (company.regimeIva === "GERAL") {
    const open3451 = snaps
      .filter((s) => s.code.startsWith("34.5.1"))
      .reduce((sum, s) => sum + s.closingNetMinor, 0);
    if (open3451 > 0) {
      findings.push({
        id: "OPEN_IVA_3451",
        severity: "HIGH",
        category: "IVA / DP Modelo 7",
        title: `Conta 34.5.1 (IVA Suportado) por saldar: ${formatKz(open3451)}`,
        detail: "No Regime Geral, o saldo de IVA suportado deve ser transferido para 34.5.2 (dedutível) ou 75.3.1.2 (não dedutível) antes do fecho.",
        actionLabel: "Gerar apuramento IVA",
        actionHref: "/fiscalidade",
      });
    }
  }

  // 3. Facturas de serviços >= 20.000 Kz sem retenção II 6,5%
  const whDocNums = new Set(periodWithholdings.map((w) => w.documentNumber.trim().toUpperCase()));
  const unwithheldServices = periodDocs.filter(
    (d) =>
      d.amountMinor >= 2_000_000 &&
      /servi[cç]o|consultor|honor[aá]rio|manuten[cç]|auditoria|advocacia/i.test(d.description) &&
      !whDocNums.has((d.docNumber || "").trim().toUpperCase())
  );
  if (unwithheldServices.length > 0) {
    findings.push({
      id: "MISSING_II_6_5",
      severity: "HIGH",
      category: "Retenções II 6,5%",
      title: `${unwithheldServices.length} serviço(s) ≥ 20.000 Kz sem registo de retenção 6,5%`,
      detail: `Ex.: "${unwithheldServices[0].description}" (${formatKz(unwithheldServices[0].amountMinor)}). Confirme se existe excepção legal ou registe a retenção na fonte.`,
      actionLabel: "Abrir Retenções",
      actionHref: "/fiscalidade",
    });
  }

  // 4. Arrendamentos (75.2.21) sem retenção de Imposto Predial 15%
  const rentExpenseMinor = snaps
    .filter((s) => s.code.startsWith("75.2.21"))
    .reduce((sum, s) => sum + (s.periodDebitMinor - s.periodCreditMinor), 0);
  const hasIpRent = periodWithholdings.some((w) => w.taxType === "IP_RENDA");
  if (rentExpenseMinor > 0 && !hasIpRent) {
    findings.push({
      id: "MISSING_IP_RENT_15",
      severity: "HIGH",
      category: "Imposto Predial (Rendas)",
      title: `Rendas contabilizadas (${formatKz(rentExpenseMinor)}) sem retenção de IP 15%`,
      detail: "Entidades com contabilidade organizada devem reter 15% efectivos de Imposto Predial sobre rendas de imóveis arrendados.",
      actionLabel: "Registar retenção IP",
      actionHref: "/fiscalidade",
    });
  }

  // 5. Folha salarial com excesso subsídios > 30.000 Kz
  if (periodPayrolls.length > 0) {
    const pItems = await db
      .select()
      .from(payrollItems)
      .where(inArray(payrollItems.runId, periodPayrolls.map((r) => r.id)));
    const excessSubs = pItems.filter(
      (i) => i.foodAllowanceMinor > 3_000_000 || i.transportAllowanceMinor > 3_000_000
    );
    if (excessSubs.length > 0) {
      findings.push({
        id: "PAYROLL_SUBSIDY_CAP",
        severity: "INFO",
        category: "Folha Salarial / IRT 2026",
        title: `${excessSubs.length} colaborador(es) com subsídio alimentação/transporte > 30.000 Kz`,
        detail: "O excedente acima de 30.000 Kz por subsídio foi tributado em IRT conforme a Lei n.º 14/25; confirme o mapa IRT antes de submeter.",
        actionLabel: "Rever Folha Salarial",
        actionHref: "/fiscalidade",
      });
    }
  }

  // 6. Despesas sem documento de suporte (risco de tributação autónoma 2% / 4%)
  const expenseLines = await db
    .select({
      entryId: journalEntries.id,
      entryNumber: journalEntries.entryNumber,
      debitMinor: journalEntryLines.debitMinor,
      sourceDocumentId: journalEntryLines.sourceDocumentId,
      accountCode: accounts.code,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
    .where(
      and(
        eq(journalEntries.workspaceId, ctx.workspace.id),
        eq(journalEntries.companyId, params.companyId),
        eq(journalEntries.periodId, params.periodId),
        inArray(journalEntries.status, ["POSTED", "SUBMITTED"])
      )
    );
  const undocumentedExpenses = expenseLines.filter(
    (l) => l.accountCode.startsWith("75.") && l.debitMinor >= 5_000_000 && !l.sourceDocumentId
  );
  if (undocumentedExpenses.length > 0) {
    const totalUndoc = undocumentedExpenses.reduce((s, l) => s + l.debitMinor, 0);
    findings.push({
      id: "UNDOCUMENTED_EXPENSES",
      severity: "MEDIUM",
      category: "Tributação Autónoma (2%/4%)",
      title: `${undocumentedExpenses.length} despesa(s) ≥ 50.000 Kz sem documento associado (${formatKz(totalUndoc)})`,
      detail: "Despesas sem documento fiscal válido ou NIF estão sujeitas a tributação autónoma de 2% (indevidamente documentadas) ou 4% (não documentadas).",
      actionLabel: "Anexar documentos",
      actionHref: `/lancamentos/${undocumentedExpenses[0].entryId}`,
    });
  }

  // 7. Divergências DP IVA vs AGT pré-preenchida
  if (agtRecs[0] && agtRecs[0].divergentLines > 0) {
    findings.push({
      id: "AGT_VAT_DIVERGENCE",
      severity: "HIGH",
      category: "DP IVA vs AGT",
      title: `${agtRecs[0].divergentLines} divergência(s) na reconciliação contra DP IVA da AGT`,
      detail: `Último cruzamento (${agtRecs[0].sourceFilename}) detectou facturas em falta, NIF divergente ou valor diferente do Portal do Contribuinte.`,
      actionLabel: "Resolver em DP IVA",
      actionHref: "/fiscalidade",
    });
  }

  // 8. Contas placeholder oficiais (Banco ___, Caixa ___, Ano____) movimentadas sem nome real
  const unrenamedPlaceholders = snaps.filter(
    (s) =>
      isPgcPlaceholderAccount(s.code) &&
      (s.name.includes("___") || s.name.includes("____")) &&
      (s.periodDebitMinor > 0 || s.periodCreditMinor > 0 || s.closingNetMinor !== 0)
  );
  if (unrenamedPlaceholders.length > 0) {
    findings.push({
      id: "UNRENAMED_PLACEHOLDERS",
      severity: "MEDIUM",
      category: "Plano de Contas PGCA",
      title: `${unrenamedPlaceholders.length} conta(s) placeholder movimentada(s) sem nome real`,
      detail: `Renomeie ${unrenamedPlaceholders.map((p) => `${p.code} (${p.name})`).join(", ")} com o nome real do banco/caixa.`,
      actionLabel: "Renomear contas",
      actionHref: `/empresas/${params.companyId}`,
    });
  }

  // 9. Variações anómalas face à média dos últimos 3 meses (aumento > 150%)
  const startDt = new Date(`${period.startDate}T00:00:00Z`);
  const threeMonthsAgo = new Date(startDt);
  threeMonthsAgo.setUTCMonth(threeMonthsAgo.getUTCMonth() - 3);
  const prevEnd = new Date(startDt);
  prevEnd.setUTCDate(prevEnd.getUTCDate() - 1);

  const prevSnaps = await getAccountBalanceSnapshots(
    db,
    ctx.workspace.id,
    params.companyId,
    threeMonthsAgo.toISOString().slice(0, 10),
    prevEnd.toISOString().slice(0, 10)
  );
  const prevMap = new Map(prevSnaps.map((s) => [s.code, Math.max(0, s.periodDebitMinor - s.periodCreditMinor)]));
  for (const s of snaps) {
    if (!s.code.startsWith("7")) continue;
    const curCost = s.periodDebitMinor - s.periodCreditMinor;
    const avgPrev3 = Math.round((prevMap.get(s.code) ?? 0) / 3);
    if (avgPrev3 >= 1_000_000 && curCost > avgPrev3 * 2.5) {
      const pct = Math.round(((curCost - avgPrev3) / avgPrev3) * 100);
      findings.push({
        id: `ANOMALY_${s.code}`,
        severity: "MEDIUM",
        category: "Variação Anómala",
        title: `Conta ${s.code} (${s.name}) subiu +${pct}% face à média 3M`,
        detail: `Período actual: ${formatKz(curCost)} vs média mensal últimos 3 meses: ${formatKz(avgPrev3)}.`,
        actionLabel: "Inspeccionar razão",
        actionHref: `/relatorios?tab=ledger&companyId=${params.companyId}&accountId=${s.accountId}`,
      });
    }
  }

  const highCount = findings.filter((f) => f.severity === "HIGH").length;
  const mediumCount = findings.filter((f) => f.severity === "MEDIUM").length;

  return {
    company: { id: company.id, name: company.name, nif: company.nif },
    period: { id: period.id, name: period.name, status: period.status },
    readinessScore: Math.max(0, 100 - highCount * 20 - mediumCount * 8),
    readyToClose: highCount === 0,
    counts: { high: highCount, medium: mediumCount, info: findings.length - highCount - mediumCount },
    findings,
  };
}

/**
 * Botão "Gerar rascunhos de regularização e apuramento" em 1 clique:
 * Corre recorrentes + amortizações mensais + DP IVA gerando APENAS rascunhos auditáveis (DRAFT).
 */
export async function generateClosePreparationDrafts(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string }
) {
  const actions: Array<{ step: string; status: "CREATED" | "SKIPPED"; detail: string; entryId?: string | null }> = [];

  // 1. Lançamentos recorrentes / acréscimos / diferimentos
  try {
    const rec = await runRecurringTemplatesForPeriod(db, ctx, params);
    actions.push({
      step: "Lançamentos Recorrentes e Acréscimos",
      status: rec.generated.length > 0 ? "CREATED" : "SKIPPED",
      detail:
        rec.generated.length > 0
          ? `${rec.generated.length} rascunho(s) recorrente(s) criado(s).`
          : "Nenhum modelo recorrente pendente neste período.",
      entryId: rec.generated[0]?.entryId ?? null,
    });
  } catch (e: any) {
    actions.push({ step: "Lançamentos Recorrentes", status: "SKIPPED", detail: e.message });
  }

  // 2. Amortizações mensais DP 207/15
  try {
    const dep = await runMonthlyDepreciationDraft(db, ctx, params);
    actions.push({
      step: "Amortizações Mensais (DP 207/15)",
      status: "CREATED",
      detail: `${dep.processedAssets} bem(ns) amortizado(s): ${formatKz(dep.totalDepreciationMinor)}.`,
      entryId: dep.journalEntryId,
    });
  } catch (e: any) {
    actions.push({ step: "Amortizações Mensais", status: "SKIPPED", detail: e.message });
  }

  // 3. Apuramento DP IVA
  try {
    const vat = await generateVatSettlementDraft(db, ctx, params);
    actions.push({
      step: "Apuramento Mensal DP IVA (Modelo 7)",
      status: "CREATED",
      detail: `Rascunho n.º ${vat.entry.entryNumber} criado (IVA a pagar ${formatKz(vat.summary.modelo7.ivaAPagar34561Minor)} / recuperar ${formatKz(vat.summary.modelo7.ivaARecuperar34571Minor)}).`,
      entryId: vat.entry.id,
    });
  } catch (e: any) {
    actions.push({ step: "Apuramento DP IVA", status: "SKIPPED", detail: e.message });
  }

  return {
    actions,
    createdCount: actions.filter((a) => a.status === "CREATED").length,
    governanceNote:
      "Todos os lançamentos foram criados como RASCUNHO (DRAFT) e aguardam revisão e aprovação humana antes da publicação.",
  };
}

/**
 * Assistente Consultivo em Linguagem Natural com Citações Reais:
 * Responde exclusivamente com base nos lançamentos, saldos e declarações reais da empresa,
 * devolvendo links clicáveis para cada conta/lançamento (zero alucinações).
 */
export async function answerAccountingQuestionWithCitations(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string; question: string }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const q = params.question
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const [bs, dr, vat, audit] = await Promise.all([
    getBalanceSheetReport(db, ctx, { companyId: params.companyId, periodId: params.periodId }),
    getIncomeStatementReport(db, ctx, { companyId: params.companyId, periodId: params.periodId }),
    getVatPeriodSummary(db, ctx, { companyId: params.companyId, periodId: params.periodId }),
    runCopilotAudit(db, ctx, { companyId: params.companyId, periodId: params.periodId }),
  ]);

  const citations: Array<{ label: string; href: string }> = [];
  let answer = "";

  if (q.includes("iva") || q.includes("imposto") || q.includes("agt")) {
    const m = vat.modelo7;
    answer = `Para o período ${vat.period.name} (${vat.companyRegimeIva}), o IVA Liquidado (34.5.3) é de ${formatKz(m.ivaLiquidado3453Minor)} e o IVA Dedutível após pró-rata (34.5.2) é de ${formatKz(m.ivaDedutivelAposProRataMinor)}. Resultado estimado da DP IVA Modelo 7: ${
      m.ivaAPagar34561Minor > 0
        ? `IVA a pagar de ${formatKz(m.ivaAPagar34561Minor)}`
        : `IVA a recuperar de ${formatKz(m.ivaARecuperar34571Minor)}`
    }${m.ivaCativoPagar34562Minor > 0 ? ` (+ ${formatKz(m.ivaCativoPagar34562Minor)} de IVA cativo a entregar)` : ""}.`;
    citations.push({ label: "Abrir DP IVA (Modelo 7)", href: "/fiscalidade" });
    citations.push({ label: "Balancete do período", href: `/relatorios?tab=trial-balance&companyId=${params.companyId}&periodId=${params.periodId}` });
  } else if (q.includes("pessoal") || q.includes("salario") || q.includes("irt") || q.includes("inss")) {
    const pessoalLine = dr.lines.find((l) => l.code === "DR.72");
    const curVal = Math.abs(pessoalLine?.currentMinor ?? 0);
    const priVal = Math.abs(pessoalLine?.priorMinor ?? 0);
    const diff = curVal - priVal;
    answer = `O custo com pessoal (conta 72) em ${dr.periodLabel} totaliza ${formatKz(curVal)} (face a ${formatKz(priVal)} no período homólogo, variação de ${diff >= 0 ? "+" : ""}${formatKz(diff)}).`;
    if (pessoalLine?.accountIds?.[0]) {
      citations.push({
        label: `Razão conta 72 (${pessoalLine.accountCodes.join(", ")})`,
        href: `/relatorios?tab=ledger&companyId=${params.companyId}&accountId=${pessoalLine.accountIds[0]}`,
      });
    }
    citations.push({ label: "Folha Salarial IRT/INSS", href: "/fiscalidade" });
  } else if (q.includes("caixa") || q.includes("banco") || q.includes("tesouraria") || q.includes("liquidez") || q.includes("saldo")) {
    answer = `Em ${bs.endDate}, as disponibilidades em Caixa e Bancos (Classe 4) somam ${formatKz(bs.summary.disponibilidadesMinor)}. Contas a receber: ${formatKz(bs.summary.contasReceberMinor)}. Contas a pagar de curto prazo: ${formatKz(bs.summary.contasPagarMinor)}. Liquidez corrente: ${bs.summary.currentRatio !== null ? bs.summary.currentRatio.toFixed(2) : "N/A"}.`;
    citations.push({ label: "Balanço Patrimonial", href: `/relatorios?tab=financial-statements&companyId=${params.companyId}&periodId=${params.periodId}` });
    citations.push({ label: "Reconciliação Bancária", href: "/reconciliacao" });
  } else if (q.includes("fecho") || q.includes("alerta") || q.includes("bloqueio") || q.includes("erro")) {
    answer = `Estado de prontidão para fecho (${audit.period.name}): pontuação ${audit.readinessScore}/100 com ${audit.counts.high} alerta(s) crítico(s) e ${audit.counts.medium} médio(s). ${
      audit.findings.length > 0
        ? `Principais pontos: ${audit.findings.slice(0, 3).map((f) => f.title).join("; ")}.`
        : "Sem anomalias detectadas pelo Copilot."
    }`;
    citations.push({ label: "Painel de Fecho", href: "/fecho" });
  } else {
    answer = `Resumo verificado de ${dr.company.name} em ${dr.periodLabel}: Volume de Negócios ${formatKz(dr.summary.volumeNegociosMinor)}, EBITDA ${formatKz(dr.summary.ebitdaMinor)}, Resultado Líquido ${formatKz(dr.summary.resultadoLiquidoMinor)}, Disponibilidades ${formatKz(bs.summary.disponibilidadesMinor)} e ${audit.counts.high} alerta(s) crítico(s) de auditoria.`;
    citations.push({ label: "Demonstração de Resultados", href: `/relatorios?tab=financial-statements&companyId=${params.companyId}&periodId=${params.periodId}` });
    citations.push({ label: "Balanço Patrimonial", href: `/relatorios?tab=financial-statements&companyId=${params.companyId}&periodId=${params.periodId}` });
  }

  return {
    question: params.question,
    answer,
    citations,
    groundedInPeriod: dr.periodLabel,
  };
}
