import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  auditLogs,
  bankStatementImports,
  bankStatementLines,
  companies,
  documents,
  journalEntries,
  journals,
  payrollRuns,
  periodCloseChecks,
  tasks,
  users,
} from "@/db/schema";
import { assertCompanyAccess, type AuthContext } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { generateDocxBuffer } from "@/lib/docx-generator";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer, type PdfSection } from "@/lib/pdf-generator";
import { getVatPeriodSummary } from "./angola-fiscal-engine";
import { ensureDefaultCloseChecklist } from "./close-migration-service";
import {
  getBalanceSheetReport,
  getCashFlowReport,
  getIncomeStatementReport,
} from "./financial-statements-service";
import { getTrialBalance } from "./report-service";

export interface MonthlyCloseReportData {
  company: {
    id: string;
    name: string;
    nif: string;
    regimeIva: string;
    regimeImpostoIndustrial: string;
    province: string;
    municipality: string;
    accountantName: string;
    ocpcaNumber: string;
    closeDeadlineDay: number;
  };
  period: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    status: string;
    closedAt: string | null;
    closedByName: string | null;
    responsibleName: string;
  };
  summary: {
    revenueMinor: number;
    expenseMinor: number;
    taxMinor: number;
    ebitdaMinor: number;
    netResultMinor: number;
    totalActivoMinor: number;
    totalCapitalProprioMinor: number;
    totalPassivoMinor: number;
    disponibilidadesMinor: number;
    contasReceberMinor: number;
    contasPagarMinor: number;
    isBalanceSheetBalanced: boolean;
    entriesTotal: number;
    entriesPosted: number;
    entriesReversed: number;
    entriesPending: number;
    docsTotal: number;
    docsPosted: number;
    docsPending: number;
    unreviewedDuplicates: number;
    tasksTotal: number;
    tasksDone: number;
    tasksOpen: number;
    bankImportsCount: number;
    bankLinesTotal: number;
    bankLinesMatched: number;
    bankLinesUnmatched: number;
    trialBalanceDebitMinor: number;
    trialBalanceCreditMinor: number;
    trialBalanceBalanced: boolean;
    movedAccountsCount: number;
  };
  checks: Array<{
    templateId: string;
    code: string;
    title: string;
    checkKind: string;
    isBlocking: boolean;
    passed: boolean;
    detail: string;
  }>;
  overrideInfo: {
    actorName: string;
    createdAt: string;
    overrideReason: string;
    overriddenBlockersCount: number;
  } | null;
  balanceSheet: Awaited<ReturnType<typeof getBalanceSheetReport>>;
  incomeStatement: Awaited<ReturnType<typeof getIncomeStatementReport>>;
  cashFlow: Awaited<ReturnType<typeof getCashFlowReport>>;
  trialBalance: Awaited<ReturnType<typeof getTrialBalance>>;
  vat: Awaited<ReturnType<typeof getVatPeriodSummary>> | null;
  payroll: {
    runsCount: number;
    employeeCount: number;
    totalGrossMinor: number;
    totalIrtMinor: number;
    totalInssEmployeeMinor: number;
    totalInssEmployerMinor: number;
    totalNetMinor: number;
  };
  entries: Array<{
    id: string;
    entryNumber: number;
    entryDate: string;
    journalCode: string;
    journalName: string;
    description: string;
    status: string;
    totalDebitMinor: number;
    totalCreditMinor: number;
  }>;
  auditTrail: Array<{
    id: string;
    action: string;
    summary: string;
    actorName: string;
    createdAt: string;
  }>;
}

function asIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  return value.toISOString();
}

export async function getMonthlyCloseReportData(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string }
): Promise<MonthlyCloseReportData> {
  await assertCompanyAccess(db, ctx, params.companyId);

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.workspaceId, ctx.workspace.id),
        eq(accountingPeriods.companyId, params.companyId),
        eq(accountingPeriods.id, params.periodId)
      )
    )
    .limit(1);

  if (!period) {
    throw new NotFoundError("Período contabilístico não encontrado nesta empresa.");
  }

  const [
    [companyRow],
    balanceSheet,
    incomeStatement,
    cashFlow,
    trialBalance,
    vat,
    templates,
    manualChecks,
    periodDocs,
    companyTasks,
    periodEntries,
    bankImports,
    periodPayrolls,
    periodAudits,
  ] = await Promise.all([
    db
      .select({
        id: companies.id,
        name: companies.name,
        nif: companies.nif,
        regimeIva: companies.regimeIva,
        regimeImpostoIndustrial: companies.regimeImpostoIndustrial,
        province: companies.province,
        municipality: companies.municipality,
        accountantName: companies.accountantName,
        ocpcaNumber: companies.ocpcaNumber,
        closeDeadlineDay: companies.closeDeadlineDay,
        responsibleUserId: companies.responsibleUserId,
      })
      .from(companies)
      .where(
        and(eq(companies.workspaceId, ctx.workspace.id), eq(companies.id, params.companyId))
      )
      .limit(1),
    getBalanceSheetReport(db, ctx, { companyId: params.companyId, periodId: period.id }),
    getIncomeStatementReport(db, ctx, {
      companyId: params.companyId,
      periodId: period.id,
      mode: "NATURE",
    }),
    getCashFlowReport(db, ctx, {
      companyId: params.companyId,
      periodId: period.id,
      method: "DIRECT",
    }),
    getTrialBalance(db, ctx, { companyId: params.companyId, periodId: period.id }),
    getVatPeriodSummary(db, ctx, { companyId: params.companyId, periodId: period.id }).catch(
      () => null
    ),
    ensureDefaultCloseChecklist(db, ctx.workspace.id),
    db
      .select()
      .from(periodCloseChecks)
      .where(
        and(
          eq(periodCloseChecks.workspaceId, ctx.workspace.id),
          eq(periodCloseChecks.companyId, params.companyId),
          eq(periodCloseChecks.periodId, period.id)
        )
      ),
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
          eq(documents.workspaceId, ctx.workspace.id),
          eq(documents.companyId, params.companyId),
          eq(documents.periodId, period.id)
        )
      ),
    db
      .select({
        id: tasks.id,
        periodId: tasks.periodId,
        status: tasks.status,
      })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, ctx.workspace.id), eq(tasks.companyId, params.companyId))),
    db
      .select({
        id: journalEntries.id,
        entryNumber: journalEntries.entryNumber,
        entryDate: journalEntries.entryDate,
        description: journalEntries.description,
        status: journalEntries.status,
        totalDebitMinor: journalEntries.totalDebitMinor,
        totalCreditMinor: journalEntries.totalCreditMinor,
        journalCode: journals.code,
        journalName: journals.name,
      })
      .from(journalEntries)
      .innerJoin(journals, eq(journalEntries.journalId, journals.id))
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, params.companyId),
          eq(journalEntries.periodId, period.id)
        )
      )
      .orderBy(asc(journalEntries.entryDate), asc(journalEntries.entryNumber)),
    db
      .select({ id: bankStatementImports.id })
      .from(bankStatementImports)
      .where(
        and(
          eq(bankStatementImports.workspaceId, ctx.workspace.id),
          eq(bankStatementImports.companyId, params.companyId),
          eq(bankStatementImports.periodId, period.id)
        )
      ),
    db
      .select()
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.workspaceId, ctx.workspace.id),
          eq(payrollRuns.companyId, params.companyId),
          eq(payrollRuns.periodId, period.id)
        )
      ),
    db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        summary: auditLogs.summary,
        actorName: auditLogs.actorName,
        afterJson: auditLogs.afterJson,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.workspaceId, ctx.workspace.id),
          eq(auditLogs.companyId, params.companyId),
          eq(auditLogs.entityId, period.id),
          inArray(auditLogs.action, [
            "PERIOD_CLOSED",
            "PERIOD_CLOSED_OVERRIDE",
            "PERIOD_REOPENED",
          ])
        )
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(10),
  ]);

  if (!companyRow) {
    throw new NotFoundError("Empresa não encontrada.");
  }

  // Nomes de utilizador (fechado por / responsável da carteira)
  const userIdsToFetch = [period.closedBy, companyRow.responsibleUserId].filter(
    (v): v is string => Boolean(v)
  );
  const userNameMap = new Map<string, string>();
  if (userIdsToFetch.length > 0) {
    const uRows = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, Array.from(new Set(userIdsToFetch))));
    for (const u of uRows) {
      userNameMap.set(u.id, u.name);
    }
  }

  // Linhas bancárias dos extractos deste período
  let bankLinesTotal = 0;
  let bankLinesUnmatched = 0;
  let bankLinesMatched = 0;
  if (bankImports.length > 0) {
    const impIds = bankImports.map((b) => b.id);
    const bLines = await db
      .select({ matchStatus: bankStatementLines.matchStatus })
      .from(bankStatementLines)
      .where(
        and(
          eq(bankStatementLines.workspaceId, ctx.workspace.id),
          eq(bankStatementLines.companyId, params.companyId),
          inArray(bankStatementLines.importId, impIds)
        )
      );
    bankLinesTotal = bLines.length;
    bankLinesUnmatched = bLines.filter(
      (l) => l.matchStatus === "UNMATCHED" || l.matchStatus === "DISCREPANCY"
    ).length;
    bankLinesMatched = bankLinesTotal - bankLinesUnmatched;
  }

  const periodTasks = companyTasks.filter((t) => !t.periodId || t.periodId === period.id);
  const docsPosted = periodDocs.filter((d) => d.status === "POSTED").length;
  const docsPending = periodDocs.length - docsPosted;
  const unreviewedDuplicates = periodDocs.filter(
    (d) => Boolean(d.duplicateOfDocumentId) && !d.duplicateReviewedAt
  ).length;
  const tasksDone = periodTasks.filter((t) => t.status === "DONE").length;
  const tasksOpen = periodTasks.length - tasksDone;

  const entriesPosted = periodEntries.filter((e) => e.status === "POSTED").length;
  const entriesReversed = periodEntries.filter((e) => e.status === "REVERSED").length;
  const entriesPending = periodEntries.filter(
    (e) => e.status === "DRAFT" || e.status === "SUBMITTED"
  ).length;
  const effectiveEntries = periodEntries.filter(
    (e) => e.status === "POSTED" || e.status === "REVERSED"
  );

  const activeTemplates = templates.filter((t) => t.isActive);
  const manualMap = new Map(manualChecks.map((m) => [m.templateId, m]));

  const checks = activeTemplates.map((tpl) => {
    let passed = false;
    let detail = "";
    if (tpl.checkKind === "AUTO_NO_PENDING_DOCS") {
      passed = docsPending === 0;
      detail = passed ? "0 pendentes" : `${docsPending} documento(s) por tratar`;
    } else if (tpl.checkKind === "AUTO_NO_UNREVIEWED_DUPLICATES") {
      passed = unreviewedDuplicates === 0;
      detail = passed
        ? "0 duplicados por rever"
        : `${unreviewedDuplicates} possível(eis) duplicado(s)`;
    } else if (tpl.checkKind === "AUTO_NO_DRAFT_ENTRIES") {
      passed = entriesPending === 0;
      detail = passed ? "Todos publicados" : `${entriesPending} rascunho/revisão`;
    } else if (tpl.checkKind === "AUTO_NO_OPEN_TASKS") {
      passed = tasksOpen === 0;
      detail = passed ? "Todas concluídas" : `${tasksOpen} tarefa(s) em aberto`;
    } else if (tpl.checkKind === "AUTO_NO_UNMATCHED_BANK_LINES") {
      passed = bankLinesUnmatched === 0;
      detail = passed
        ? "0 pendências bancárias"
        : `${bankLinesUnmatched} movimento(s) bancário(s) por reconciliar`;
    } else if (tpl.checkKind === "AUTO_TRIAL_BALANCE_RECONCILED") {
      passed = trialBalance.totals.isReconciled;
      detail = passed ? "Débitos = Créditos" : "Balancete desequilibrado";
    } else {
      const mc = manualMap.get(tpl.id);
      passed = Boolean(mc?.isCompleted);
      detail = passed ? "Confirmado manualmente" : "Aguarda confirmação";
    }

    return {
      templateId: tpl.id,
      code: tpl.code,
      title: tpl.title,
      checkKind: tpl.checkKind,
      isBlocking: tpl.isBlocking,
      passed,
      detail,
    };
  });

  // Folha salarial agregada
  const payroll = periodPayrolls.reduce(
    (acc, r) => ({
      runsCount: acc.runsCount + 1,
      employeeCount: acc.employeeCount + Number(r.employeeCount ?? 0),
      totalGrossMinor: acc.totalGrossMinor + Number(r.totalGrossMinor ?? 0),
      totalIrtMinor: acc.totalIrtMinor + Number(r.totalIrtMinor ?? 0),
      totalInssEmployeeMinor: acc.totalInssEmployeeMinor + Number(r.totalInssEmployeeMinor ?? 0),
      totalInssEmployerMinor: acc.totalInssEmployerMinor + Number(r.totalInssEmployerMinor ?? 0),
      totalNetMinor: acc.totalNetMinor + Number(r.totalNetMinor ?? 0),
    }),
    {
      runsCount: 0,
      employeeCount: 0,
      totalGrossMinor: 0,
      totalIrtMinor: 0,
      totalInssEmployeeMinor: 0,
      totalInssEmployerMinor: 0,
      totalNetMinor: 0,
    }
  );

  // Última acção de fecho (para detectar override de Admin)
  const latestCloseAudit = periodAudits.find(
    (a) => a.action === "PERIOD_CLOSED" || a.action === "PERIOD_CLOSED_OVERRIDE"
  );
  let overrideInfo: MonthlyCloseReportData["overrideInfo"] = null;
  if (latestCloseAudit && latestCloseAudit.action === "PERIOD_CLOSED_OVERRIDE") {
    const afterObj = (latestCloseAudit.afterJson ?? {}) as {
      overrideReason?: unknown;
      overriddenBlockers?: unknown;
    };
    const reasonStr =
      typeof afterObj.overrideReason === "string" && afterObj.overrideReason.trim()
        ? afterObj.overrideReason.trim()
        : latestCloseAudit.summary;
    const blockersLen = Array.isArray(afterObj.overriddenBlockers)
      ? afterObj.overriddenBlockers.length
      : 0;
    overrideInfo = {
      actorName: latestCloseAudit.actorName,
      createdAt: asIso(latestCloseAudit.createdAt) ?? new Date().toISOString(),
      overrideReason: reasonStr,
      overriddenBlockersCount: blockersLen,
    };
  }

  // Receita, custos e impostos a partir da Demonstração de Resultados por Natureza
  const drRevenueMinor =
    incomeStatement.summary.volumeNegociosMinor +
    (incomeStatement.lines.find((l) => l.code === "DR.63")?.currentMinor ?? 0);
  const drTaxMinor = incomeStatement.summary.impostoLucroMinor;
  const drNetResultMinor = incomeStatement.summary.resultadoLiquidoMinor;
  const drExpenseMinor = drRevenueMinor - drTaxMinor - drNetResultMinor;

  return {
    company: {
      id: companyRow.id,
      name: companyRow.name,
      nif: companyRow.nif,
      regimeIva: companyRow.regimeIva,
      regimeImpostoIndustrial: companyRow.regimeImpostoIndustrial,
      province: companyRow.province,
      municipality: companyRow.municipality,
      accountantName: companyRow.accountantName,
      ocpcaNumber: companyRow.ocpcaNumber,
      closeDeadlineDay: companyRow.closeDeadlineDay,
    },
    period: {
      id: period.id,
      name: period.name,
      startDate: period.startDate,
      endDate: period.endDate,
      status: period.status,
      closedAt: asIso(period.closedAt),
      closedByName: period.closedBy ? userNameMap.get(period.closedBy) ?? null : null,
      responsibleName: companyRow.responsibleUserId
        ? userNameMap.get(companyRow.responsibleUserId) ?? "Sem responsável atribuído"
        : "Sem responsável atribuído",
    },
    summary: {
      revenueMinor: drRevenueMinor,
      expenseMinor: drExpenseMinor,
      taxMinor: drTaxMinor,
      ebitdaMinor: incomeStatement.summary.ebitdaMinor,
      netResultMinor: drNetResultMinor,
      totalActivoMinor: balanceSheet.summary.totalActivoMinor,
      totalCapitalProprioMinor: balanceSheet.summary.totalCapitalProprioMinor,
      totalPassivoMinor: balanceSheet.summary.totalPassivoMinor,
      disponibilidadesMinor: balanceSheet.summary.disponibilidadesMinor,
      contasReceberMinor: balanceSheet.summary.contasReceberMinor,
      contasPagarMinor: balanceSheet.summary.contasPagarMinor,
      isBalanceSheetBalanced: balanceSheet.summary.isBalanced,
      entriesTotal: periodEntries.length,
      entriesPosted,
      entriesReversed,
      entriesPending,
      docsTotal: periodDocs.length,
      docsPosted,
      docsPending,
      unreviewedDuplicates,
      tasksTotal: periodTasks.length,
      tasksDone,
      tasksOpen,
      bankImportsCount: bankImports.length,
      bankLinesTotal,
      bankLinesMatched,
      bankLinesUnmatched,
      trialBalanceDebitMinor: trialBalance.totals.periodDebitMinor,
      trialBalanceCreditMinor: trialBalance.totals.periodCreditMinor,
      trialBalanceBalanced: trialBalance.totals.isReconciled,
      movedAccountsCount: trialBalance.rows.length,
    },
    checks,
    overrideInfo,
    balanceSheet,
    incomeStatement,
    cashFlow,
    trialBalance,
    vat,
    payroll,
    entries: effectiveEntries.map((e) => ({
      id: e.id,
      entryNumber: e.entryNumber,
      entryDate: e.entryDate,
      journalCode: e.journalCode,
      journalName: e.journalName,
      description: e.description,
      status: e.status,
      totalDebitMinor: Number(e.totalDebitMinor),
      totalCreditMinor: Number(e.totalCreditMinor),
    })),
    auditTrail: periodAudits.map((a) => ({
      id: a.id,
      action: a.action,
      summary: a.summary,
      actorName: a.actorName,
      createdAt: asIso(a.createdAt) ?? "",
    })),
  };
}

function fmtAmount(minor: number, showZeroDash = false): string {
  if (showZeroDash && minor === 0) return "-";
  return formatKz(minor, { showCurrency: false });
}

function fmtSignedAmount(minor: number, showZeroDash = false): string {
  if (showZeroDash && minor === 0) return "-";
  return formatKz(minor, { showCurrency: false, signed: true });
}

function buildMonthlyCloseDocParts(
  report: MonthlyCloseReportData,
  variant: "detailed" | "summary" = "detailed"
): {
  title: string;
  subtitle: string;
  companyName: string;
  companyNif: string;
  periodLabel: string;
  footerNote: string;
  orientation: "portrait";
  sections: PdfSection[];
} {
  const isSummary = variant === "summary";
  const isClosed = report.period.status === "CLOSED";
  const statusPt = isClosed ? "Período Fechado" : "Período Aberto (Pré-visualização)";
  const sections: PdfSection[] = [];

  if (report.overrideInfo) {
    sections.push({
      type: "notice",
      text: `AVISO DE FECHO EXCEPCIONAL (ADMINISTRADOR): Período encerrado por ${report.overrideInfo.actorName} em ${formatDateTimeAO(report.overrideInfo.createdAt)} com autorização excepcional (${report.overrideInfo.overriddenBlockersCount} pendência(s) ultrapassada(s)). Motivo auditado: ${report.overrideInfo.overrideReason}`,
    });
  } else if (!isClosed) {
    sections.push({
      type: "notice",
      text: "Pré-visualização de conferência: este período ainda se encontra ABERTO. Os valores apresentados reflectem os lançamentos publicados até ao momento.",
    });
  }

  // 1. Resumo Executivo e KPIs
  sections.push(
    { type: "heading", text: "1. Resumo Executivo e Indicadores do Período" },
    {
      type: "kpis",
      kpis: [
        {
          label: "Volume de Negócios",
          value: formatKz(report.incomeStatement.summary.volumeNegociosMinor),
        },
        {
          label: "EBITDA",
          value: formatKz(report.summary.ebitdaMinor, { signed: true }),
        },
        {
          label: "Resultado Líquido",
          value: formatKz(report.summary.netResultMinor, { signed: true }),
        },
        {
          label: "Disponibilidades (Caixa/Bancos)",
          value: formatKz(report.summary.disponibilidadesMinor),
        },
      ],
    },
    {
      type: "kpis",
      kpis: [
        {
          label: "Total do Activo",
          value: formatKz(report.summary.totalActivoMinor),
        },
        {
          label: "Capital Próprio",
          value: formatKz(report.summary.totalCapitalProprioMinor, { signed: true }),
        },
        {
          label: "Passivo Total",
          value: formatKz(report.summary.totalPassivoMinor),
        },
        {
          label: "Balancete",
          value: report.summary.trialBalanceBalanced ? "Equilibrado" : "Divergente",
          hint: `${report.summary.entriesPosted} lanç. publicados`,
        },
      ],
    }
  );

  // 2. Identificação do Fecho e Controlo Operacional (175 + 340 = 515)
  sections.push(
    { type: "heading", text: "2. Identificação do Fecho e Controlo Operacional" },
    {
      type: "table",
      columns: [
        { header: "Indicador / Parâmetro", width: 175 },
        { header: "Detalhe", width: 340 },
      ],
      rows: [
        ["Estado do Período", { text: statusPt, bold: isClosed }],
        [
          "Fechado por / Data-Hora",
          report.period.closedAt
            ? `${report.period.closedByName ?? "Utilizador"} · ${formatDateTimeAO(report.period.closedAt)}`
            : "Ainda não encerrado",
        ],
        ["Responsável da Carteira", report.period.responsibleName],
        [
          "Enquadramento Fiscal",
          `IVA: ${report.company.regimeIva} · Imposto Industrial: ${report.company.regimeImpostoIndustrial}`,
        ],
        [
          "Documentos do Período",
          `${report.summary.docsTotal} total (${report.summary.docsPosted} publicados, ${report.summary.docsPending} pendentes, ${report.summary.unreviewedDuplicates} duplicados por rever)`,
        ],
        [
          "Lançamentos Contabilísticos",
          `${report.summary.entriesPosted} publicados, ${report.summary.entriesReversed} estornados, ${report.summary.entriesPending} por publicar`,
        ],
        [
          "Reconciliação Bancária",
          `${report.summary.bankImportsCount} extracto(s) · ${report.summary.bankLinesMatched} reconciliados · ${report.summary.bankLinesUnmatched} por reconciliar`,
        ],
        [
          "Tarefas Operacionais",
          `${report.summary.tasksDone} concluída(s) · ${report.summary.tasksOpen} em aberto`,
        ],
      ],
    }
  );

  // 3. Checklist de Validação (235 + 175 + 55 + 50 = 515)
  sections.push(
    { type: "heading", text: "3. Checklist de Validação de Fecho Mensal" },
    {
      type: "table",
      columns: [
        { header: "Verificação", width: 235 },
        { header: "Detalhe", width: 175 },
        { header: "Tipo", width: 55, align: "center" },
        { header: "Estado", width: 50, align: "center" },
      ],
      rows: report.checks.map((ch) => [
        ch.title,
        ch.detail,
        ch.isBlocking ? "Obrig." : "Opc.",
        { text: ch.passed ? "OK" : ch.isBlocking ? "BLOQ." : "PEND.", bold: !ch.passed },
      ]),
    }
  );

  // 4. Demonstração de Resultados por Natureza (245 + 95 + 95 + 80 = 515)
  sections.push(
    { type: "heading", text: "4. Demonstração de Resultados por Natureza (PGCA — AOA)" },
    {
      type: "table",
      columns: [
        { header: "Rubrica", width: 245 },
        { header: "Período Actual", width: 95, align: "right" },
        { header: "Homólogo N-1", width: 95, align: "right" },
        { header: "Variação", width: 80, align: "right" },
      ],
      rows: report.incomeStatement.lines.map((l) => {
        const isBold = Boolean(l.isSubtotal || l.isTotal);
        return [
          { text: l.label, bold: isBold },
          { text: fmtAmount(l.currentMinor), bold: isBold },
          { text: fmtAmount(l.priorMinor), bold: isBold },
          { text: fmtSignedAmount(l.variationMinor, true), bold: isBold },
        ];
      }),
    }
  );

  // 5. Balanço Patrimonial à Data de Fecho (245 + 95 + 95 + 80 = 515)
  sections.push(
    { type: "heading", text: "5. Balanço Patrimonial à Data de Fecho (PGCA — AOA)" },
    {
      type: "table",
      columns: [
        { header: "Rubrica", width: 245 },
        { header: "Saldo à Data", width: 95, align: "right" },
        { header: "Período Anterior", width: 95, align: "right" },
        { header: "Variação", width: 80, align: "right" },
      ],
      rows: report.balanceSheet.lines.map((l) => {
        const isBold = Boolean(l.isSectionHeader || l.isSubtotal || l.isTotal);
        if (l.isSectionHeader) {
          return [{ text: l.label, bold: true }, "", "", ""];
        }
        return [
          { text: l.label, bold: isBold },
          { text: fmtAmount(l.currentMinor), bold: isBold },
          { text: fmtAmount(l.priorMinor), bold: isBold },
          { text: fmtSignedAmount(l.variationMinor, true), bold: isBold },
        ];
      }),
    }
  );

  // 6. Situação Fiscal do Período (IVA Modelo 7 e Folha Salarial) (265 + 130 + 120 = 515)
  sections.push(
    { type: "heading", text: "5B. Demonstração de Fluxos de Caixa — Método Directo (PGCA — AOA)" },
    {
      type: "table",
      columns: [
        { header: "Rubrica", width: 245 },
        { header: "Período Actual", width: 95, align: "right" },
        { header: "Homólogo N-1", width: 95, align: "right" },
        { header: "Variação", width: 80, align: "right" },
      ],
      rows: report.cashFlow.lines.map((l) => {
        if (l.isSectionHeader) return [{ text: l.label, bold: true }, "", "", ""];
        const isBold = Boolean(l.isSubtotal || l.isTotal);
        return [
          { text: l.label, bold: isBold },
          { text: fmtAmount(l.currentMinor), bold: isBold },
          { text: fmtAmount(l.priorMinor), bold: isBold },
          { text: fmtSignedAmount(l.variationMinor, true), bold: isBold },
        ];
      }),
    }
  );

  sections.push({
    type: "heading",
    text: "6. Situação Fiscal do Período (IVA Modelo 7 e Folha Salarial)",
  });
  if (report.vat) {
    const m7 = report.vat.modelo7;
    sections.push({
      type: "table",
      columns: [
        { header: "Rubrica IVA (Modelo 7)", width: 265 },
        { header: "Conta / Referência", width: 130 },
        { header: "Montante (AOA)", width: 120, align: "right" },
      ],
      rows: [
        ["Base Tributável (Vendas e Serviços)", "Campo 01", fmtAmount(m7.campo01VendasServicosBaseMinor)],
        ["IVA Liquidado", "34.5.3", fmtAmount(m7.ivaLiquidado3453Minor)],
        ["IVA Dedutível (após Pró-rata)", "34.5.2", fmtAmount(m7.ivaDedutivelAposProRataMinor)],
        ["Regularizações de IVA", "34.5.4", fmtAmount(m7.ivaRegularizacoes3454Minor)],
        ["IVA Cativo a Pagar", "34.5.6.2", fmtAmount(m7.ivaCativoPagar34562Minor)],
        ["IVA Cativo a Recuperar", "34.5.7.2", fmtAmount(m7.ivaCativoRecuperar34572Minor)],
        ["IVA a Pagar (Apuramento)", "34.5.6.1", fmtAmount(m7.ivaAPagar34561Minor)],
        ["IVA a Recuperar (Crédito)", "34.5.7.1", fmtAmount(m7.ivaARecuperar34571Minor)],
        [
          { text: "Total IVA a Entregar ao Estado", bold: true },
          { text: report.vat.ruleVersion, bold: true },
          { text: fmtAmount(m7.totalEntregarEstadoMinor), bold: true },
        ],
      ],
    });
    for (const alert of report.vat.thresholdAlerts) {
      sections.push({
        type: "notice",
        text: `[${alert.severity === "CRITICAL" ? "CRÍTICO" : "ATENÇÃO"}] ${alert.message}`,
      });
    }
  } else {
    sections.push({
      type: "paragraph",
      text: "Apuramento automático de IVA (Modelo 7) indisponível para este período.",
    });
  }

  if (report.payroll.runsCount > 0) {
    sections.push({
      type: "table",
      columns: [
        { header: "Processamento Salarial (IRT / INSS)", width: 265 },
        { header: "Detalhe", width: 130 },
        { header: "Montante (AOA)", width: 120, align: "right" },
      ],
      rows: [
        [
          "Remunerações Brutas",
          `${report.payroll.runsCount} folha(s) · ${report.payroll.employeeCount} trab.`,
          fmtAmount(report.payroll.totalGrossMinor),
        ],
        ["IRT Retido na Fonte", "Imposto sobre Rendimento", fmtAmount(report.payroll.totalIrtMinor)],
        ["INSS Trabalhador (3%)", "Encargo do Trabalhador", fmtAmount(report.payroll.totalInssEmployeeMinor)],
        ["INSS Entidade (8%)", "Encargo Patronal", fmtAmount(report.payroll.totalInssEmployerMinor)],
        [
          { text: "Total Líquido a Pagar", bold: true },
          { text: "Salários Líquidos", bold: true },
          { text: fmtAmount(report.payroll.totalNetMinor), bold: true },
        ],
      ],
    });
  }

  // 7–9. Secções analíticas (apenas na versão Detalhada)
  if (!isSummary) {
    // 7. Balancete de Verificação Detalhado (46 + 157 + 78 + 78 + 78 + 78 = 515)
    const tbRows =
      report.trialBalance.rows.length > 0
        ? [
            ...report.trialBalance.rows.map((r) => [
              r.code,
              r.name,
              fmtAmount(r.periodDebitMinor, true),
              fmtAmount(r.periodCreditMinor, true),
              fmtAmount(r.closingDebitMinor, true),
              fmtAmount(r.closingCreditMinor, true),
            ]),
            [
              { text: "TOTAL", bold: true },
              { text: "TOTAIS GERAIS (AOA)", bold: true },
              { text: fmtAmount(report.trialBalance.totals.periodDebitMinor), bold: true },
              { text: fmtAmount(report.trialBalance.totals.periodCreditMinor), bold: true },
              { text: fmtAmount(report.trialBalance.totals.closingDebitMinor), bold: true },
              { text: fmtAmount(report.trialBalance.totals.closingCreditMinor), bold: true },
            ],
          ]
        : [["-", "Sem contas movimentadas até ao fim deste período", "-", "-", "-", "-"]];

    sections.push(
      { type: "heading", text: "7. Balancete de Verificação Detalhado (AOA)" },
      {
        type: "table",
        columns: [
          { header: "Código", width: 46 },
          { header: "Conta", width: 157 },
          { header: "Mov. Débito", width: 78, align: "right" },
          { header: "Mov. Crédito", width: 78, align: "right" },
          { header: "Saldo Dev.", width: 78, align: "right" },
          { header: "Saldo Cred.", width: 78, align: "right" },
        ],
        rows: tbRows,
      }
    );

    // 8. Relação de Lançamentos Publicados no Período (38 + 60 + 42 + 235 + 55 + 85 = 515)
    const maxEntriesShown = 250;
    const displayedEntries = report.entries.slice(0, maxEntriesShown);
    const totalEntriesMinor = report.entries.reduce((s, e) => s + e.totalDebitMinor, 0);
    const entryRows =
      displayedEntries.length > 0
        ? [
            ...displayedEntries.map((e) => [
              String(e.entryNumber),
              formatDateAO(e.entryDate),
              e.journalCode,
              e.description,
              e.status === "REVERSED" ? "Estornado" : "Publicado",
              fmtAmount(e.totalDebitMinor),
            ]),
            [
              { text: "TOTAL", bold: true },
              { text: `${report.entries.length} lanç.`, bold: true },
              { text: "", bold: true },
              { text: "Soma dos lançamentos publicados no período (AOA)", bold: true },
              { text: "", bold: true },
              { text: fmtAmount(totalEntriesMinor), bold: true },
            ],
          ]
        : [["-", "-", "-", "Sem lançamentos publicados neste período", "-", "-"]];

    sections.push(
      { type: "heading", text: "8. Relação de Lançamentos Publicados no Período" },
      {
        type: "table",
        columns: [
          { header: "N.º", width: 38, align: "center" },
          { header: "Data", width: 60, align: "center" },
          { header: "Diário", width: 42, align: "center" },
          { header: "Descrição", width: 235 },
          { header: "Estado", width: 55, align: "center" },
          { header: "Montante (AOA)", width: 85, align: "right" },
        ],
        rows: entryRows,
      }
    );
    if (report.entries.length > maxEntriesShown) {
      sections.push({
        type: "paragraph",
        text: `Nota: listados os primeiros ${maxEntriesShown} de ${report.entries.length} lançamentos publicados no período. Consulte o Livro Diário ou exporte em Excel para a totalidade dos movimentos.`,
      });
    }

    // 9. Registo de Auditoria do Fecho (95 + 110 + 310 = 515)
    if (report.auditTrail.length > 0) {
      sections.push(
        { type: "heading", text: "9. Registo de Auditoria do Fecho" },
        {
          type: "table",
          columns: [
            { header: "Data/Hora", width: 95 },
            { header: "Utilizador", width: 110 },
            { header: "Registo", width: 310 },
          ],
          rows: report.auditTrail.map((a) => [
            formatDateTimeAO(a.createdAt),
            a.actorName,
            a.summary,
          ]),
        }
      );
    }
  }

  sections.push({
    type: "signatures",
    signatures: [
      {
        role: "A Administração / Gerência",
        name: report.company.name,
        credential: `NIF ${report.company.nif}`,
      },
      {
        role: "O Contabilista Certificado",
        name:
          report.company.accountantName ||
          report.period.closedByName ||
          "Contabilista Responsável",
        credential: report.company.ocpcaNumber ? `OCPCA n.º ${report.company.ocpcaNumber}` : "",
      },
    ],
  });

  return {
    title: isSummary
      ? `Relatório Resumido de Fecho Mensal — ${report.period.name}`
      : `Relatório Detalhado de Fecho Mensal — ${report.period.name}`,
    subtitle: `Período ${formatDateAO(report.period.startDate)} a ${formatDateAO(report.period.endDate)} · Estado: ${statusPt} · Regime IVA: ${report.company.regimeIva}`,
    companyName: report.company.name,
    companyNif: report.company.nif,
    periodLabel: report.period.name,
    footerNote: `SOMAQUI · Um produto DISRUPTA · Fecho Mensal (${report.period.name})`,
    orientation: "portrait",
    sections,
  };
}

export function generateMonthlyClosePdf(
  report: MonthlyCloseReportData,
  variant: "detailed" | "summary" = "detailed"
): Buffer {
  return generatePdfBuffer(buildMonthlyCloseDocParts(report, variant));
}

export function generateMonthlyCloseDocx(
  report: MonthlyCloseReportData,
  variant: "detailed" | "summary" = "detailed"
): Buffer {
  return generateDocxBuffer(buildMonthlyCloseDocParts(report, variant));
}

export async function generateMonthlyCloseExcel(report: MonthlyCloseReportData): Promise<Buffer> {
  const rows: Array<{
    section: string;
    item: string;
    detail: string;
    amount: number | null;
  }> = [
    {
      section: "Resumo Financeiro",
      item: "Volume de Negócios (Vendas e Serviços)",
      detail: report.period.name,
      amount: minorToExcelNumber(report.incomeStatement.summary.volumeNegociosMinor),
    },
    {
      section: "Resumo Financeiro",
      item: "EBITDA",
      detail: report.period.name,
      amount: minorToExcelNumber(report.summary.ebitdaMinor),
    },
    {
      section: "Resumo Financeiro",
      item: "Total do Activo",
      detail: report.summary.isBalanceSheetBalanced ? "Balanço equilibrado" : "Balanço divergente",
      amount: minorToExcelNumber(report.summary.totalActivoMinor),
    },
    {
      section: "Resumo Financeiro",
      item: "Capital Próprio",
      detail: report.period.name,
      amount: minorToExcelNumber(report.summary.totalCapitalProprioMinor),
    },
    {
      section: "Resumo Financeiro",
      item: "Passivo Total",
      detail: report.period.name,
      amount: minorToExcelNumber(report.summary.totalPassivoMinor),
    },
    {
      section: "Resumo Financeiro",
      item: "Disponibilidades (Caixa e Bancos)",
      detail: report.period.name,
      amount: minorToExcelNumber(report.summary.disponibilidadesMinor),
    },
    ...report.cashFlow.lines
      .filter((l) => !l.isSectionHeader)
      .map((l) => ({
        section: "Fluxo de Caixa",
        item: l.label,
        detail: l.noteRef ?? report.period.name,
        amount: minorToExcelNumber(l.currentMinor),
      })),
    ...report.checks.map((ch) => ({
      section: ch.isBlocking ? "Checklist Obrig." : "Checklist Opc.",
      item: ch.title,
      detail: `${ch.passed ? "OK" : ch.isBlocking ? "BLOQ." : "PEND."} — ${ch.detail}`,
      amount: null,
    })),
    ...(report.vat
      ? [
          {
            section: "IVA Modelo 7",
            item: "IVA Liquidado (34.5.3)",
            detail: report.vat.ruleVersion,
            amount: minorToExcelNumber(report.vat.modelo7.ivaLiquidado3453Minor),
          },
          {
            section: "IVA Modelo 7",
            item: "IVA Dedutível após Pró-rata (34.5.2)",
            detail: report.vat.ruleVersion,
            amount: minorToExcelNumber(report.vat.modelo7.ivaDedutivelAposProRataMinor),
          },
          {
            section: "IVA Modelo 7",
            item: "Total IVA a Entregar ao Estado",
            detail: report.vat.ruleVersion,
            amount: minorToExcelNumber(report.vat.modelo7.totalEntregarEstadoMinor),
          },
        ]
      : []),
    ...report.trialBalance.rows.map((r) => ({
      section: "Balancete",
      item: `${r.code} — ${r.name}`,
      detail: `Mov. D: ${formatKz(r.periodDebitMinor)} | Mov. C: ${formatKz(r.periodCreditMinor)}`,
      amount: minorToExcelNumber(r.closingDebitMinor - r.closingCreditMinor),
    })),
  ];

  return generateExcelBuffer({
    sheetName: "Fecho Mensal",
    title: `Relatório Detalhado de Fecho Mensal — ${report.period.name}`,
    subtitle: `Estado: ${report.period.status === "CLOSED" ? "Fechado" : "Aberto"} · Balancete: ${report.summary.trialBalanceBalanced ? "Equilibrado" : "Divergente"} · Valores em Kwanzas (AOA)`,
    companyName: report.company.name,
    companyNif: report.company.nif,
    periodLabel: report.period.name,
    columns: [
      { header: "Área / Secção", key: "section", width: 22 },
      { header: "Rubrica / Verificação", key: "item", width: 46 },
      { header: "Estado / Detalhe", key: "detail", width: 38 },
      { header: "Valor (AOA)", key: "amount", width: 20, align: "right", numFmt: AOA_NUM_FMT },
    ],
    rows,
    totalsRow: {
      section: "RESULTADO LÍQUIDO",
      item: `Resultado Líquido do Período — ${report.period.name}`,
      detail: `${report.summary.entriesPosted} lançamento(s) publicado(s)`,
      amount: minorToExcelNumber(report.summary.netResultMinor),
    },
  });
}
