import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  auditLogs,
  bankStatementImports,
  bankStatementLines,
  companies,
  documents,
  industrialTaxFilings,
  inventoryItems,
  journalEntries,
  journalEntryLines,
  journals,
  tasks,
} from "@/db/schema";
import {
  assertActiveLicense,
  assertCompanyAccess,
  assertRole,
  type AuthContext,
} from "@/lib/auth";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer, type PdfSection } from "@/lib/pdf-generator";
import { recordAudit } from "./audit";
import { closePeriod, createPeriod } from "./company-service";
import { createJournalEntry, postJournalEntry } from "./ledger-service";

const LEDGER_EFFECTIVE_STATUSES = ["POSTED", "REVERSED"] as const;

const MONTH_NAMES_PT = [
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

function monthDateRange(year: number, monthIndex0: number) {
  const monthNum = monthIndex0 + 1;
  const lastDay = new Date(year, monthNum, 0).getDate();
  const mm = String(monthNum).padStart(2, "0");
  return {
    name: `${MONTH_NAMES_PT[monthIndex0]} ${year}`,
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
  };
}

function validateFiscalYear(year: number): number {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new ValidationError("Indique um exercício fiscal válido (entre 2000 e 2100).");
  }
  return year;
}

function matchesPrefix(code: string, prefix: string): boolean {
  return code === prefix || code.startsWith(`${prefix}.`);
}

export interface AnnualCloseCheck {
  code: string;
  title: string;
  detail: string;
  isBlocking: boolean;
  passed: boolean;
  resolveHref?: string;
  resolveLabel?: string;
}

export interface AnnualOpenResultAccount {
  accountId: string;
  code: string;
  name: string;
  classCode: string;
  netMinor: number; // >0 devedor, <0 credor
}

/**
 * Cria em 1 clique os períodos mensais de um exercício (12 meses, Dezembro, Janeiro ou próximo mês),
 * ignorando meses que já existam ou se sobreponham sem gerar erros.
 */
export async function createFiscalYearPeriods(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    fiscalYear: number;
    mode?: "FULL_YEAR" | "CLOSING_MONTH" | "FIRST_MONTH" | "NEXT_MONTH";
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar períodos contabilísticos");
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  const fiscalYear = validateFiscalYear(input.fiscalYear);
  const mode = input.mode ?? "FULL_YEAR";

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
    )
    .orderBy(asc(accountingPeriods.startDate));

  let targets: Array<{ year: number; monthIndex0: number }> = [];
  if (mode === "CLOSING_MONTH") {
    targets = [{ year: fiscalYear, monthIndex0: 11 }];
  } else if (mode === "FIRST_MONTH") {
    targets = [{ year: fiscalYear, monthIndex0: 0 }];
  } else if (mode === "NEXT_MONTH") {
    if (existingPeriods.length === 0) {
      targets = [{ year: fiscalYear, monthIndex0: 0 }];
    } else {
      const latest = existingPeriods[existingPeriods.length - 1];
      const [yStr, mStr] = latest.endDate.split("-");
      const y = Number(yStr);
      const m = Number(mStr); // 1..12
      const nextY = m >= 12 ? y + 1 : y;
      const nextM0 = m >= 12 ? 0 : m;
      targets = [{ year: nextY, monthIndex0: nextM0 }];
    }
  } else {
    targets = Array.from({ length: 12 }, (_, idx) => ({ year: fiscalYear, monthIndex0: idx }));
  }

  const createdPeriods = [];
  let skippedCount = 0;

  for (const t of targets) {
    const range = monthDateRange(t.year, t.monthIndex0);
    const hasOverlap = existingPeriods.some(
      (p) =>
        p.name === range.name || (range.startDate <= p.endDate && range.endDate >= p.startDate)
    );
    if (hasOverlap) {
      skippedCount += 1;
      continue;
    }
    const created = await createPeriod(db, ctx, {
      companyId: input.companyId,
      name: range.name,
      startDate: range.startDate,
      endDate: range.endDate,
    });
    createdPeriods.push(created);
    existingPeriods.push({
      id: created.id,
      name: created.name,
      startDate: created.startDate,
      endDate: created.endDate,
    });
  }

  return {
    fiscalYear: mode === "NEXT_MONTH" && createdPeriods[0]
      ? Number(createdPeriods[0].startDate.slice(0, 4))
      : fiscalYear,
    createdPeriods,
    skippedCount,
  };
}

/**
 * Visão completa do Fecho Anual / Encerramento de Exercício (PGCA Decreto n.º 82/01):
 * agrega os 12 meses do ano, calcula o resultado antes/depois do apuramento, verifica
 * bloqueadores em todo o exercício e expõe acções directas para encerrar o ano e abrir o seguinte.
 */
export async function getAnnualCloseOverview(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; fiscalYear: number }
) {
  const company = await assertCompanyAccess(db, ctx, params.companyId);
  const fiscalYear = validateFiscalYear(params.fiscalYear);

  const yearStart = `${fiscalYear}-01-01`;
  const yearEnd = `${fiscalYear}-12-31`;
  const nextYear = fiscalYear + 1;
  const nextYearStart = `${nextYear}-01-01`;
  const nextYearEnd = `${nextYear}-12-31`;

  const [
    [companyMeta],
    allPeriods,
    companyAccounts,
    yearAndNextEntries,
    yearLines,
    cum88Lines,
    industrialFiling,
    invItems,
    annualAudits,
  ] = await Promise.all([
    db
      .select({
        regimeIva: companies.regimeIva,
        regimeImpostoIndustrial: companies.regimeImpostoIndustrial,
        accountantName: companies.accountantName,
        ocpcaNumber: companies.ocpcaNumber,
      })
      .from(companies)
      .where(and(eq(companies.workspaceId, ctx.workspace.id), eq(companies.id, company.id)))
      .limit(1),
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.workspaceId, ctx.workspace.id),
          eq(accountingPeriods.companyId, company.id)
        )
      )
      .orderBy(asc(accountingPeriods.startDate)),
    db
      .select({
        id: accounts.id,
        code: accounts.code,
        name: accounts.name,
        classCode: accounts.classCode,
      })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, company.id))),
    db
      .select({
        id: journalEntries.id,
        periodId: journalEntries.periodId,
        entryNumber: journalEntries.entryNumber,
        entryDate: journalEntries.entryDate,
        description: journalEntries.description,
        status: journalEntries.status,
        totalDebitMinor: journalEntries.totalDebitMinor,
      })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, company.id),
          gte(journalEntries.entryDate, yearStart),
          lte(journalEntries.entryDate, nextYearEnd)
        )
      )
      .orderBy(desc(journalEntries.entryNumber)),
    db
      .select({
        accountId: journalEntryLines.accountId,
        code: accounts.code,
        name: accounts.name,
        classCode: accounts.classCode,
        debitMinor: journalEntryLines.debitMinor,
        creditMinor: journalEntryLines.creditMinor,
        entryDescription: journalEntries.description,
      })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
      .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, company.id),
          inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
          gte(journalEntries.entryDate, yearStart),
          lte(journalEntries.entryDate, yearEnd)
        )
      ),
    db
      .select({
        accountId: accounts.id,
        code: accounts.code,
        name: accounts.name,
        debitMinor: journalEntryLines.debitMinor,
        creditMinor: journalEntryLines.creditMinor,
      })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
      .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, company.id),
          inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
          lte(journalEntries.entryDate, `${nextYear}-01-31`)
        )
      ),
    db
      .select()
      .from(industrialTaxFilings)
      .where(
        and(
          eq(industrialTaxFilings.workspaceId, ctx.workspace.id),
          eq(industrialTaxFilings.companyId, company.id),
          eq(industrialTaxFilings.fiscalYear, fiscalYear)
        )
      )
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({ id: inventoryItems.id, totalValueMinor: inventoryItems.totalValueMinor })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.workspaceId, ctx.workspace.id),
          eq(inventoryItems.companyId, company.id),
          eq(inventoryItems.fiscalYear, fiscalYear)
        )
      ),
    db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        summary: auditLogs.summary,
        actorName: auditLogs.actorName,
        createdAt: auditLogs.createdAt,
        entityId: auditLogs.entityId,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.workspaceId, ctx.workspace.id),
          eq(auditLogs.companyId, company.id),
          inArray(auditLogs.action, ["ANNUAL_CLOSE_COMPLETED", "ANNUAL_YEAR_OPENED"])
        )
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(12),
  ]);

  const yearPeriods = allPeriods.filter((p) => p.startDate <= yearEnd && p.endDate >= yearStart);
  const nextYearPeriods = allPeriods.filter(
    (p) => p.startDate <= nextYearEnd && p.endDate >= nextYearStart
  );
  const yearPeriodIds = yearPeriods.map((p) => p.id);
  const closingPeriod =
    yearPeriods.find((p) => p.startDate <= yearEnd && p.endDate >= yearEnd) ?? null;

  const [yearDocs, yearTasks, yearBankImports] =
    yearPeriodIds.length > 0
      ? await Promise.all([
          db
            .select({
              id: documents.id,
              periodId: documents.periodId,
              status: documents.status,
              duplicateOfDocumentId: documents.duplicateOfDocumentId,
              duplicateReviewedAt: documents.duplicateReviewedAt,
            })
            .from(documents)
            .where(
              and(
                eq(documents.workspaceId, ctx.workspace.id),
                eq(documents.companyId, company.id),
                inArray(documents.periodId, yearPeriodIds)
              )
            ),
          db
            .select({ id: tasks.id, periodId: tasks.periodId, status: tasks.status })
            .from(tasks)
            .where(
              and(
                eq(tasks.workspaceId, ctx.workspace.id),
                eq(tasks.companyId, company.id),
                inArray(tasks.periodId, yearPeriodIds)
              )
            ),
          db
            .select({ id: bankStatementImports.id })
            .from(bankStatementImports)
            .where(
              and(
                eq(bankStatementImports.workspaceId, ctx.workspace.id),
                eq(bankStatementImports.companyId, company.id),
                inArray(bankStatementImports.periodId, yearPeriodIds)
              )
            ),
        ])
      : [[], [], []];

  let unmatchedBankLines = 0;
  if (yearBankImports.length > 0) {
    const impIds = yearBankImports.map((b) => b.id);
    const badBankLines = await db
      .select({ id: bankStatementLines.id })
      .from(bankStatementLines)
      .where(
        and(
          eq(bankStatementLines.workspaceId, ctx.workspace.id),
          eq(bankStatementLines.companyId, company.id),
          inArray(bankStatementLines.importId, impIds),
          inArray(bankStatementLines.matchStatus, ["UNMATCHED", "DISCREPANCY"])
        )
      );
    unmatchedBankLines = badBankLines.length;
  }

  // Apuramento de P&L antes do encerramento + saldos ainda abertos em 6/7/87
  let revenueMinor = 0;
  let expenseMinor = 0;
  let taxMinor = 0;
  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  const openMap = new Map<string, AnnualOpenResultAccount>();
  const accountLookup = new Map(companyAccounts.map((a) => [a.id, a]));

  for (const l of yearLines) {
    totalDebitMinor += Number(l.debitMinor);
    totalCreditMinor += Number(l.creditMinor);

    const isClosingLine = l.entryDescription.startsWith("[APURAMENTO_RESULTADOS]");
    if (!isClosingLine) {
      if (l.classCode === "6") {
        revenueMinor += l.creditMinor - l.debitMinor;
      } else if (l.classCode === "7") {
        expenseMinor += l.debitMinor - l.creditMinor;
      } else if (matchesPrefix(l.code, "87")) {
        taxMinor += l.debitMinor - l.creditMinor;
      }
    }

    if (l.classCode === "6" || l.classCode === "7" || matchesPrefix(l.code, "87")) {
      const accMeta = accountLookup.get(l.accountId);
      const cur = openMap.get(l.accountId) ?? {
        accountId: l.accountId,
        code: accMeta?.code ?? l.code,
        name: accMeta?.name ?? l.name,
        classCode: accMeta?.classCode ?? l.classCode,
        netMinor: 0,
      };
      cur.netMinor += l.debitMinor - l.creditMinor;
      openMap.set(l.accountId, cur);
    }
  }

  const netResultMinor = revenueMinor - expenseMinor - taxMinor;
  const openResultAccounts = Array.from(openMap.values()).filter((a) => a.netMinor !== 0);
  const isTrialBalanceBalanced = totalDebitMinor === totalCreditMinor;

  // Saldo acumulado da conta 88 até Janeiro do exercício seguinte (para transição 88 -> 81)
  let account88NetMinor = 0;
  for (const l of cum88Lines) {
    if (matchesPrefix(l.code, "88")) {
      account88NetMinor += l.debitMinor - l.creditMinor;
    }
  }

  const yearEntries = yearAndNextEntries.filter(
    (e) =>
      (e.entryDate >= yearStart && e.entryDate <= yearEnd) ||
      (e.periodId && yearPeriodIds.includes(e.periodId))
  );
  const closingEntries = yearEntries.filter((e) =>
    e.description.startsWith("[APURAMENTO_RESULTADOS]")
  );
  const closingEntry =
    closingEntries.find((e) => e.status === "POSTED") ??
    closingEntries.find((e) => e.status !== "REVERSED") ??
    closingEntries[0] ??
    null;

  const transferEntries = yearAndNextEntries.filter((e) =>
    e.description.startsWith("[TRANSF_RESULTADO_81]")
  );
  const transferEntry =
    transferEntries.find((e) => e.status === "POSTED") ??
    transferEntries.find((e) => e.status !== "REVERSED") ??
    transferEntries[0] ??
    null;

  const pendingDocs = yearDocs.filter((d) => d.status !== "POSTED").length;
  const unreviewedDuplicates = yearDocs.filter(
    (d) => Boolean(d.duplicateOfDocumentId) && !d.duplicateReviewedAt
  ).length;
  const unpostedEntries = yearEntries.filter(
    (e) => e.status === "DRAFT" || e.status === "SUBMITTED"
  ).length;
  const openTasks = yearTasks.filter((t) => t.status !== "DONE").length;
  const openPeriodsCount = yearPeriods.filter((p) => p.status === "OPEN").length;
  const closedPeriodsCount = yearPeriods.filter((p) => p.status === "CLOSED").length;
  const hasMovements = yearLines.length > 0 || yearEntries.length > 0;

  const checks: AnnualCloseCheck[] = [
    {
      code: "YEAR_PERIODS_CONFIGURED",
      title: `Períodos contabilísticos de ${fiscalYear} configurados`,
      detail:
        yearPeriods.length > 0
          ? `${yearPeriods.length} período(s) no exercício (${closedPeriodsCount} fechado(s), ${openPeriodsCount} aberto(s))`
          : `Nenhum período criado para ${fiscalYear}`,
      isBlocking: true,
      passed: yearPeriods.length > 0,
    },
    {
      code: "YEAR_DOCS_PROCESSED",
      title: "Todos os documentos do exercício tratados e revistos",
      detail:
        pendingDocs === 0 && unreviewedDuplicates === 0
          ? "0 documentos pendentes ou duplicados por rever"
          : `${pendingDocs} por tratar · ${unreviewedDuplicates} possível(eis) duplicado(s)`,
      isBlocking: true,
      passed: pendingDocs === 0 && unreviewedDuplicates === 0,
      resolveHref: `/documentos?companyId=${company.id}`,
      resolveLabel: "Tratar documentos",
    },
    {
      code: "YEAR_ENTRIES_POSTED",
      title: "Todos os lançamentos do exercício publicados",
      detail:
        unpostedEntries === 0
          ? "0 rascunhos ou pendentes de revisão"
          : `${unpostedEntries} lançamento(s) por aprovar/publicar`,
      isBlocking: true,
      passed: unpostedEntries === 0,
      resolveHref: `/lancamentos?companyId=${company.id}`,
      resolveLabel: "Rever lançamentos",
    },
    {
      code: "YEAR_BANK_RECONCILED",
      title: "Extractos bancários do exercício reconciliados",
      detail:
        unmatchedBankLines === 0
          ? "0 movimentos bancários em aberto"
          : `${unmatchedBankLines} movimento(s) por reconciliar`,
      isBlocking: true,
      passed: unmatchedBankLines === 0,
      resolveHref: `/reconciliacao?companyId=${company.id}`,
      resolveLabel: "Reconciliar bancos",
    },
    {
      code: "YEAR_TASKS_CLOSED",
      title: "Tarefas operacionais do exercício concluídas",
      detail: openTasks === 0 ? "Todas concluídas" : `${openTasks} tarefa(s) em aberto`,
      isBlocking: true,
      passed: openTasks === 0,
      resolveHref: `/tarefas`,
      resolveLabel: "Abrir tarefas",
    },
    {
      code: "YEAR_TRIAL_BALANCE_OK",
      title: "Balancete anual em equilíbrio (Débitos = Créditos)",
      detail: isTrialBalanceBalanced ? "Débitos = Créditos" : "Divergência detectada no exercício",
      isBlocking: true,
      passed: isTrialBalanceBalanced,
      resolveHref: `/relatorios?tab=trial-balance&companyId=${company.id}`,
      resolveLabel: "Ver balancete",
    },
    {
      code: "YEAR_RESULTS_CLOSED",
      title: "Apuramento de Resultados (Classes 6, 7 e 87 → Conta 88)",
      detail:
        openResultAccounts.length === 0
          ? hasMovements
            ? "Classes 6, 7 e 87 saldadas (Conta 88)"
            : "Sem saldos abertos nas Classes 6/7/87"
          : `${openResultAccounts.length} conta(s) 6/7/87 com saldo aberto`,
      isBlocking: true,
      passed: openResultAccounts.length === 0,
    },
    {
      code: "YEAR_MOD1_CALCULATED",
      title: "Imposto Industrial (Modelo 1) calculado para o exercício",
      detail: industrialFiling
        ? `Calculado (Colecta ${formatKz(industrialFiling.collectedTaxMinor)})`
        : "Recomendado antes de entregar à AGT (Prazo: Maio)",
      isBlocking: false,
      passed: Boolean(industrialFiling),
      resolveHref: `/fiscalidade?tab=industrial&companyId=${company.id}`,
      resolveLabel: "Abrir Modelo 1",
    },
    {
      code: "YEAR_INVENTORY_CHECKED",
      title: "Mapa de Inventários / Existências (Circular 05/2026)",
      detail:
        invItems.length > 0
          ? `${invItems.length} artigo(s) valorizado(s)`
          : "0 artigos (se empresa de serviços, emita Declaração de Inexistência)",
      isBlocking: false,
      passed: invItems.length > 0,
      resolveHref: `/fiscalidade?tab=efatura&companyId=${company.id}`,
      resolveLabel: "Abrir Inventários",
    },
    {
      code: "NEXT_YEAR_OPENED",
      title: `Novo exercício ${nextYear} aberto`,
      detail:
        nextYearPeriods.length > 0
          ? `${nextYearPeriods.length} período(s) criados em ${nextYear}`
          : `Ainda sem períodos criados em ${nextYear}`,
      isBlocking: false,
      passed: nextYearPeriods.length > 0,
    },
  ];

  const blockers = checks.filter((c) => c.isBlocking && !c.passed);
  const annualState: "CLOSED" | "READY" | "BLOCKED" =
    yearPeriods.length > 0 && openPeriodsCount === 0 && openResultAccounts.length === 0
      ? "CLOSED"
      : blockers.length === 0 && openPeriodsCount > 0
      ? "READY"
      : "BLOCKED";

  const inventoryTotalMinor = invItems.reduce((s, i) => s + Number(i.totalValueMinor ?? 0), 0);
  const lastClosedAudit =
    annualAudits.find(
      (a) => a.action === "ANNUAL_CLOSE_COMPLETED" && a.entityId === `${company.id}:${fiscalYear}`
    ) ?? null;

  return {
    company: {
      id: company.id,
      name: company.name,
      nif: company.nif,
      regimeIva: companyMeta?.regimeIva ?? "GERAL",
      regimeImpostoIndustrial: companyMeta?.regimeImpostoIndustrial ?? "GERAL",
      accountantName: companyMeta?.accountantName ?? "",
      ocpcaNumber: companyMeta?.ocpcaNumber ?? "",
    },
    fiscalYear,
    nextYear,
    annualState,
    canCloseYear: openPeriodsCount > 0 && blockers.length === 0,
    blockersCount: blockers.length,
    blockers: blockers.map((b) => `${b.title} (${b.detail})`),
    summary: {
      revenueMinor,
      expenseMinor,
      taxMinor,
      netResultMinor,
      totalDebitMinor,
      totalCreditMinor,
      isTrialBalanceBalanced,
      periodsTotal: yearPeriods.length,
      periodsOpen: openPeriodsCount,
      periodsClosed: closedPeriodsCount,
      pendingDocs,
      unreviewedDuplicates,
      unpostedEntries,
      openTasks,
      unmatchedBankLines,
      openResultAccountsCount: openResultAccounts.length,
    },
    periods: yearPeriods,
    closingPeriod,
    nextYearPeriods,
    closingEntry,
    transferEntry,
    account88NetMinor,
    openResultAccounts,
    industrialFiling,
    inventorySummary: {
      itemCount: invItems.length,
      totalValueMinor: inventoryTotalMinor,
    },
    checks,
    lastClosedAudit,
  };
}

/**
 * Passo 2 do Fecho Anual: salda todas as contas de Classes 6, 7 e 87 do exercício
 * para a Conta 88 (Resultado Líquido do Exercício) em 31/12/AAAA e publica (se autorizado).
 */
export async function runAnnualResultClosing(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; fiscalYear: number; autoPost?: boolean }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "executar apuramento anual de resultados");
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  const fiscalYear = validateFiscalYear(input.fiscalYear);
  const overview = await getAnnualCloseOverview(db, ctx, {
    companyId: input.companyId,
    fiscalYear,
  });

  if (
    overview.closingEntry &&
    (overview.closingEntry.status === "DRAFT" || overview.closingEntry.status === "SUBMITTED")
  ) {
    throw new ConflictError(
      `Já existe um lançamento de apuramento de resultados (#${overview.closingEntry.entryNumber}) por publicar. Aprove-o ou elimine-o antes de gerar outro.`
    );
  }

  if (overview.openResultAccounts.length === 0) {
    throw new ValidationError(
      `Não existem saldos abertos nas Classes 6, 7 ou conta 87 no exercício ${fiscalYear}.`
    );
  }

  let closingPeriod = overview.closingPeriod;
  if (closingPeriod && closingPeriod.status === "CLOSED") {
    throw new ConflictError(
      `O período de fecho "${closingPeriod.name}" está fechado. Reabra-o antes de apurar resultados.`
    );
  }

  if (!closingPeriod) {
    const created = await createFiscalYearPeriods(db, ctx, {
      companyId: input.companyId,
      fiscalYear,
      mode: "CLOSING_MONTH",
    });
    closingPeriod = created.createdPeriods[0] ?? null;
    if (!closingPeriod) {
      const refreshed = await getAnnualCloseOverview(db, ctx, {
        companyId: input.companyId,
        fiscalYear,
      });
      closingPeriod = refreshed.closingPeriod;
    }
  }

  if (!closingPeriod || closingPeriod.status === "CLOSED") {
    throw new ConflictError(
      `Não foi possível usar um período aberto que cubra 31/12/${fiscalYear} para lançar o apuramento.`
    );
  }

  const [companyAccounts, activeJournals] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(
        and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, input.companyId))
      ),
    db
      .select()
      .from(journals)
      .where(
        and(eq(journals.workspaceId, ctx.workspace.id), eq(journals.companyId, input.companyId))
      )
      .orderBy(asc(journals.code)),
  ]);

  const findPostable = (prefixes: string[]) =>
    companyAccounts.find(
      (a) =>
        a.isActive &&
        a.postingPolicy !== "AGGREGATION" &&
        prefixes.some((p) => matchesPrefix(a.code, p))
    );

  const targetResultAcc =
    findPostable(["88.9", "88.1", "88"]) ?? findPostable(["81.2.1", "81.1", "81"]);
  if (!targetResultAcc) {
    throw new ValidationError(
      "Não foi encontrada nenhuma conta movimentável na Classe 8 (88 ou 81) para apurar o resultado."
    );
  }

  const journal = activeJournals.find((j) => j.isActive) ?? activeJournals[0];
  if (!journal) {
    throw new ValidationError("Nenhum diário contabilístico configurado nesta empresa.");
  }

  const lines: Array<{
    accountId: string;
    description: string;
    debitMinor: number;
    creditMinor: number;
  }> = [];
  let netProfitMinor = 0;

  for (const s of overview.openResultAccounts) {
    if (s.netMinor < 0) {
      const amt = Math.abs(s.netMinor);
      lines.push({
        accountId: s.accountId,
        description: `Encerramento ${fiscalYear}: ${s.code} — ${s.name}`,
        debitMinor: amt,
        creditMinor: 0,
      });
      netProfitMinor += amt;
    } else if (s.netMinor > 0) {
      const amt = s.netMinor;
      lines.push({
        accountId: s.accountId,
        description: `Encerramento ${fiscalYear}: ${s.code} — ${s.name}`,
        debitMinor: 0,
        creditMinor: amt,
      });
      netProfitMinor -= amt;
    }
  }

  if (netProfitMinor > 0) {
    lines.push({
      accountId: targetResultAcc.id,
      description: `Resultado Líquido do Exercício ${fiscalYear} (Lucro)`,
      debitMinor: 0,
      creditMinor: netProfitMinor,
    });
  } else if (netProfitMinor < 0) {
    lines.push({
      accountId: targetResultAcc.id,
      description: `Resultado Líquido do Exercício ${fiscalYear} (Prejuízo)`,
      debitMinor: Math.abs(netProfitMinor),
      creditMinor: 0,
    });
  }

  const entry = await createJournalEntry(db, ctx, {
    companyId: input.companyId,
    periodId: closingPeriod.id,
    journalId: journal.id,
    entryDate: `${fiscalYear}-12-31`,
    description: `[APURAMENTO_RESULTADOS] Encerramento Anual ${fiscalYear} (Classes 6/7/87 -> ${targetResultAcc.code})`,
    lines,
  });

  if (input.autoPost === false) {
    return {
      entry,
      posted: false,
      segregationNotice: null as string | null,
      closedAccountsCount: overview.openResultAccounts.length,
      netProfitMinor,
      targetAccountCode: targetResultAcc.code,
    };
  }

  try {
    const posted = await postJournalEntry(db, ctx, entry.id);
    return {
      entry: posted,
      posted: true,
      segregationNotice: null as string | null,
      closedAccountsCount: overview.openResultAccounts.length,
      netProfitMinor,
      targetAccountCode: targetResultAcc.code,
    };
  } catch (err) {
    if (err instanceof ForbiddenError) {
      return {
        entry,
        posted: false,
        segregationNotice: err.message,
        closedAccountsCount: overview.openResultAccounts.length,
        netProfitMinor,
        targetAccountCode: targetResultAcc.code,
      };
    }
    throw err;
  }
}

/**
 * Passo 3 do Fecho Anual: valida os bloqueios do exercício e fecha todos os períodos em aberto do ano,
 * registando o encerramento anual definitivo em auditoria.
 */
export async function executeAnnualClose(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    fiscalYear: number;
    confirmCompanyId: string;
    overrideBlockers?: boolean;
    overrideReason?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "executar fecho anual do exercício");
  assertActiveLicense(ctx);

  if (input.companyId !== input.confirmCompanyId) {
    throw new ValidationError(
      "Confirmação de contexto falhou: a empresa seleccionada não coincide com a confirmação explícita."
    );
  }

  const fiscalYear = validateFiscalYear(input.fiscalYear);
  const overview = await getAnnualCloseOverview(db, ctx, {
    companyId: input.companyId,
    fiscalYear,
  });

  if (overview.periods.length === 0) {
    throw new ValidationError(`Não existem períodos configurados para o exercício ${fiscalYear}.`);
  }

  const openPeriods = overview.periods.filter((p) => p.status === "OPEN");
  if (openPeriods.length === 0) {
    throw new ConflictError(`Todos os períodos do exercício ${fiscalYear} já estão fechados.`);
  }

  if (overview.blockersCount > 0) {
    if (!input.overrideBlockers) {
      throw new ConflictError(
        `Fecho anual bloqueado (${overview.blockersCount} pendência(s)): ${overview.blockers.join(" · ")}`
      );
    }
    if (ctx.role !== "ADMIN") {
      throw new ForbiddenError(
        "Apenas um Administrador pode autorizar o fecho anual com pendências."
      );
    }
    const cleanReason = input.overrideReason?.trim() ?? "";
    if (cleanReason.length < 8) {
      throw new ValidationError(
        "Indique um motivo obrigatório (mínimo 8 caracteres) para fechar o exercício com pendências."
      );
    }
  }

  const closedPeriodIds: string[] = [];
  for (const p of openPeriods) {
    await closePeriod(db, ctx, p.id, {
      overrideBlockers: input.overrideBlockers,
      overrideReason: input.overrideReason,
    });
    closedPeriodIds.push(p.id);
  }

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ANNUAL_CLOSE_COMPLETED",
    entityType: "fiscal_year",
    entityId: `${input.companyId}:${fiscalYear}`,
    summary: `Fecho anual do exercício ${fiscalYear} concluído por ${ctx.user.name} (${closedPeriodIds.length} período(s) encerrado(s); Resultado Líquido ${formatKz(overview.summary.netResultMinor)}).`,
    after: {
      fiscalYear,
      closedPeriodIds,
      netResultMinor: overview.summary.netResultMinor,
      overrideUsed: Boolean(input.overrideBlockers && overview.blockersCount > 0),
    },
  });

  return {
    fiscalYear,
    closedPeriodIds,
    closedCount: closedPeriodIds.length,
  };
}

/**
 * Passo 4 do Fecho Anual: cria o novo exercício (Janeiro ou os 12 meses) e transfere
 * automaticamente o saldo da Conta 88 (Resultado Líquido) para a Conta 81 (Resultados Transitados) em 01/01.
 */
export async function openNextFiscalYearAndTransferResult(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    fromFiscalYear: number;
    createAllMonths?: boolean;
    transfer88To81?: boolean;
    autoPost?: boolean;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "abrir novo exercício e transitar resultados");
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  const fromYear = validateFiscalYear(input.fromFiscalYear);
  const nextYear = validateFiscalYear(fromYear + 1);

  const created = await createFiscalYearPeriods(db, ctx, {
    companyId: input.companyId,
    fiscalYear: nextYear,
    mode: input.createAllMonths ? "FULL_YEAR" : "FIRST_MONTH",
  });

  let transferEntry: any = null;
  let transferPosted = false;
  let segregationNotice: string | null = null;

  if (input.transfer88To81 !== false) {
    const overview = await getAnnualCloseOverview(db, ctx, {
      companyId: input.companyId,
      fiscalYear: fromYear,
    });

    const janDate = `${nextYear}-01-01`;
    const janEnd = `${nextYear}-01-31`;
    const openingPeriod = overview.nextYearPeriods.find(
      (p) => p.startDate <= janDate && p.endDate >= janDate
    );

    const hasExistingDraftTransfer =
      overview.transferEntry &&
      (overview.transferEntry.status === "DRAFT" || overview.transferEntry.status === "SUBMITTED");

    if (
      openingPeriod &&
      openingPeriod.status === "OPEN" &&
      overview.account88NetMinor !== 0 &&
      !hasExistingDraftTransfer
    ) {
      const [companyAccounts, activeJournals, cum88Rows] = await Promise.all([
        db
          .select()
          .from(accounts)
          .where(
            and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, input.companyId))
          ),
        db
          .select()
          .from(journals)
          .where(
            and(eq(journals.workspaceId, ctx.workspace.id), eq(journals.companyId, input.companyId))
          )
          .orderBy(asc(journals.code)),
        db
          .select({
            accountId: accounts.id,
            code: accounts.code,
            name: accounts.name,
            debitMinor: journalEntryLines.debitMinor,
            creditMinor: journalEntryLines.creditMinor,
          })
          .from(journalEntryLines)
          .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
          .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
          .where(
            and(
              eq(journalEntries.workspaceId, ctx.workspace.id),
              eq(journalEntries.companyId, input.companyId),
              inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
              lte(journalEntries.entryDate, janEnd)
            )
          ),
      ]);

      const acc81 = companyAccounts.find(
        (a) =>
          a.isActive &&
          a.postingPolicy !== "AGGREGATION" &&
          ["81.2.1", "81.1", "81"].some((p) => matchesPrefix(a.code, p))
      );
      const journal = activeJournals.find((j) => j.isActive) ?? activeJournals[0];

      const map88 = new Map<string, { code: string; name: string; net: number }>();
      for (const r of cum88Rows) {
        if (!matchesPrefix(r.code, "88")) continue;
        const cur = map88.get(r.accountId) ?? { code: r.code, name: r.name, net: 0 };
        cur.net += r.debitMinor - r.creditMinor;
        map88.set(r.accountId, cur);
      }

      const open88Accounts = Array.from(map88.entries()).filter(([, v]) => v.net !== 0);

      if (acc81 && journal && open88Accounts.length > 0) {
        const lines: Array<{
          accountId: string;
          description: string;
          debitMinor: number;
          creditMinor: number;
        }> = [];
        let totalTransferCreditTo81 = 0;

        for (const [accId, item] of open88Accounts) {
          if (item.net < 0) {
            const amt = Math.abs(item.net);
            lines.push({
              accountId: accId,
              description: `Transferência resultado ${fromYear} (${item.code} → ${acc81.code})`,
              debitMinor: amt,
              creditMinor: 0,
            });
            totalTransferCreditTo81 += amt;
          } else if (item.net > 0) {
            const amt = item.net;
            lines.push({
              accountId: accId,
              description: `Transferência prejuízo ${fromYear} (${item.code} → ${acc81.code})`,
              debitMinor: 0,
              creditMinor: amt,
            });
            totalTransferCreditTo81 -= amt;
          }
        }

        if (totalTransferCreditTo81 > 0) {
          lines.push({
            accountId: acc81.id,
            description: `Resultados Transitados — Lucro exercício ${fromYear}`,
            debitMinor: 0,
            creditMinor: totalTransferCreditTo81,
          });
        } else if (totalTransferCreditTo81 < 0) {
          lines.push({
            accountId: acc81.id,
            description: `Resultados Transitados — Prejuízo exercício ${fromYear}`,
            debitMinor: Math.abs(totalTransferCreditTo81),
            creditMinor: 0,
          });
        }

        if (lines.length >= 2) {
          transferEntry = await createJournalEntry(db, ctx, {
            companyId: input.companyId,
            periodId: openingPeriod.id,
            journalId: journal.id,
            entryDate: janDate,
            description: `[TRANSF_RESULTADO_81] Transferência do Resultado Líquido ${fromYear} (88 -> ${acc81.code})`,
            lines,
          });

          if (input.autoPost !== false) {
            try {
              transferEntry = await postJournalEntry(db, ctx, transferEntry.id);
              transferPosted = true;
            } catch (err) {
              if (err instanceof ForbiddenError) {
                segregationNotice = err.message;
              } else {
                throw err;
              }
            }
          }
        }
      }
    }
  }

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ANNUAL_YEAR_OPENED",
    entityType: "fiscal_year",
    entityId: `${input.companyId}:${nextYear}`,
    summary: `Exercício ${nextYear} aberto por ${ctx.user.name} (${created.createdPeriods.length} novo(s) período(s)).${
      transferEntry
        ? ` Transferência 88 → 81 (#${transferEntry.entryNumber}) ${transferPosted ? "publicada" : "em rascunho"}.`
        : ""
    }`,
    after: {
      fromFiscalYear: fromYear,
      nextFiscalYear: nextYear,
      createdPeriodsCount: created.createdPeriods.length,
      transferEntryId: transferEntry?.id ?? null,
      transferPosted,
    },
  });

  return {
    nextFiscalYear: nextYear,
    createdPeriods: created.createdPeriods,
    skippedCount: created.skippedCount,
    transferEntry,
    transferPosted,
    segregationNotice,
  };
}

type AnnualCloseOverview = Awaited<ReturnType<typeof getAnnualCloseOverview>>;

export function generateAnnualClosePdf(overview: AnnualCloseOverview): Buffer {
  const statusPt =
    overview.annualState === "CLOSED"
      ? "Exercício Encerrado"
      : overview.annualState === "READY"
      ? "Pronto para Fecho Anual"
      : "Com Pendências";

  const sections: PdfSection[] = [
    {
      type: "kpis",
      kpis: [
        { label: "Proveitos (Classe 6)", value: formatKz(overview.summary.revenueMinor) },
        {
          label: "Custos + Imposto (Cl. 7 + 87)",
          value: formatKz(overview.summary.expenseMinor + overview.summary.taxMinor),
        },
        {
          label: "Resultado Líquido",
          value: formatKz(overview.summary.netResultMinor, { signed: true }),
          hint: overview.summary.openResultAccountsCount === 0 ? "6/7/87 saldadas" : "Apuramento pendente",
        },
        {
          label: "Estado do Exercício",
          value: statusPt,
          hint: `${overview.summary.periodsClosed}/${overview.summary.periodsTotal} períodos fechados`,
        },
      ],
    },
    {
      type: "heading",
      text: `Checklist de Encerramento Anual — ${overview.fiscalYear}`,
    },
    {
      type: "table",
      columns: [
        { header: "Verificação", width: 235 },
        { header: "Detalhe", width: 175 },
        { header: "Tipo", width: 55, align: "center" },
        { header: "Estado", width: 50, align: "center" },
      ],
      rows: overview.checks.map((ch) => [
        ch.title,
        ch.detail,
        ch.isBlocking ? "Obrig." : "Info",
        { text: ch.passed ? "OK" : ch.isBlocking ? "BLOQ." : "PEND.", bold: !ch.passed },
      ]),
    },
    {
      type: "heading",
      text: `Períodos Contabilísticos de ${overview.fiscalYear}`,
    },
    {
      type: "table",
      columns: [
        { header: "Período", width: 190 },
        { header: "Data Início", width: 105, align: "center" },
        { header: "Data Fim", width: 105, align: "center" },
        { header: "Estado", width: 115, align: "center" },
      ],
      rows:
        overview.periods.length > 0
          ? overview.periods.map((p) => [
              p.name,
              formatDateAO(p.startDate),
              formatDateAO(p.endDate),
              { text: p.status === "CLOSED" ? "Fechado" : "Aberto", bold: p.status === "CLOSED" },
            ])
          : [["Sem períodos configurados no exercício", "-", "-", "Pendente"]],
    },
    {
      type: "signatures",
      signatures: [
        {
          role: "A Administração / Gerência",
          name: overview.company.name,
          credential: `NIF ${overview.company.nif}`,
        },
        {
          role: "O Contabilista Certificado",
          name: overview.company.accountantName || "Contabilista Responsável",
          credential: overview.company.ocpcaNumber ? `OCPCA n.º ${overview.company.ocpcaNumber}` : "",
        },
      ],
    },
  ];

  return generatePdfBuffer({
    title: `Dossiê de Fecho Anual — Exercício ${overview.fiscalYear}`,
    subtitle: `Plano Geral de Contabilidade Angolano (Decreto n.º 82/01) · Estado: ${statusPt}`,
    companyName: overview.company.name,
    companyNif: overview.company.nif,
    periodLabel: `Exercício ${overview.fiscalYear}`,
    footerNote: `SOMAQUI · Um produto DISRUPTA · Fecho Anual ${overview.fiscalYear}`,
    orientation: "portrait",
    sections,
  });
}

export async function generateAnnualCloseExcel(overview: AnnualCloseOverview): Promise<Buffer> {
  return generateExcelBuffer({
    sheetName: `Fecho Anual ${overview.fiscalYear}`,
    title: `Dossiê de Fecho Anual — Exercício ${overview.fiscalYear}`,
    subtitle: `Estado: ${overview.annualState} · Períodos fechados: ${overview.summary.periodsClosed}/${overview.summary.periodsTotal} · Valores em Kwanzas (AOA)`,
    companyName: overview.company.name,
    companyNif: overview.company.nif,
    periodLabel: `Exercício ${overview.fiscalYear}`,
    columns: [
      { header: "Área / Secção", key: "section", width: 20 },
      { header: "Rubrica / Verificação", key: "item", width: 46 },
      { header: "Estado / Detalhe", key: "detail", width: 34 },
      { header: "Valor (AOA)", key: "amount", width: 20, align: "right", numFmt: AOA_NUM_FMT },
    ],
    rows: [
      {
        section: "Resumo P&L",
        item: "Proveitos do Exercício (Classe 6)",
        detail: "Acumulado antes do apuramento",
        amount: minorToExcelNumber(overview.summary.revenueMinor),
      },
      {
        section: "Resumo P&L",
        item: "Custos e Perdas (Classe 7)",
        detail: "Acumulado antes do apuramento",
        amount: minorToExcelNumber(overview.summary.expenseMinor),
      },
      {
        section: "Resumo P&L",
        item: "Imposto sobre os Lucros (Conta 87)",
        detail: "Acumulado antes do apuramento",
        amount: minorToExcelNumber(overview.summary.taxMinor),
      },
      ...overview.checks.map((ch) => ({
        section: ch.isBlocking ? "Checklist Obrig." : "Checklist Fiscal",
        item: ch.title,
        detail: `${ch.passed ? "OK" : "PENDENTE"} — ${ch.detail}`,
        amount: null,
      })),
      ...overview.periods.map((p) => ({
        section: "Período",
        item: p.name,
        detail: `${formatDateAO(p.startDate)} a ${formatDateAO(p.endDate)} (${p.status === "CLOSED" ? "Fechado" : "Aberto"})`,
        amount: null,
      })),
    ],
    totalsRow: {
      section: "RESULTADO LÍQUIDO",
      item: `Resultado Líquido do Exercício ${overview.fiscalYear} (Conta 88)`,
      detail:
        overview.summary.openResultAccountsCount === 0
          ? "Apuramento concluído"
          : `${overview.summary.openResultAccountsCount} conta(s) por apurar`,
      amount: minorToExcelNumber(overview.summary.netResultMinor),
    },
  });
}
