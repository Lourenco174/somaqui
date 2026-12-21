import { and, asc, eq, gte, inArray, lt, lte } from "drizzle-orm";
import ExcelJS from "exceljs";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  counterparties,
  employees,
  exchangeRates,
  financialStatementNotes,
  fixedAssetDepreciations,
  fixedAssets,
  industrialTaxFilings,
  inventoryItems,
  journalEntries,
  journalEntryLines,
  journals,
  payrollRuns,
  taxLossCarryforwards,
  taxWithholdingItems,
} from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer, type PdfSection } from "@/lib/pdf-generator";
import { comparePgcCodes } from "@/lib/pgc-catalog";
import { recordAudit } from "./audit";
import { createJournalEntry, reverseJournalEntry } from "./ledger-service";

const LEDGER_EFFECTIVE_STATUSES = ["POSTED", "REVERSED"] as const;

export interface AccountBalanceSnapshot {
  accountId: string;
  code: string;
  name: string;
  classCode: string;
  type: string;
  openingNetMinor: number; // >0 devedor, <0 credor
  periodDebitMinor: number;
  periodCreditMinor: number;
  closingNetMinor: number; // >0 devedor, <0 credor
}

export interface StatementLine {
  code: string;
  label: string;
  noteRef?: string;
  currentMinor: number;
  priorMinor: number;
  variationMinor: number;
  variationPct: number | null;
  isSubtotal?: boolean;
  isTotal?: boolean;
  isSectionHeader?: boolean;
  accountIds: string[];
  accountCodes: string[];
}

function matchesAnyPrefix(code: string, prefixes: string[]): boolean {
  return prefixes.some((p) => code === p || code.startsWith(`${p}.`));
}

function calcVar(current: number, prior: number) {
  const variationMinor = current - prior;
  const variationPct = prior !== 0 ? Math.round(((current - prior) / Math.abs(prior)) * 10000) / 100 : null;
  return { variationMinor, variationPct };
}

function formatScale(minor: number, unit: "AOA" | "THOUSANDS"): string {
  if (unit === "THOUSANDS") {
    const k = minor / 100_000; // 1.000 Kz = 100.000 cêntimos
    return (
      new Intl.NumberFormat("pt-PT", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(k) + " mKz"
    );
  }
  return formatKz(minor);
}

/**
 * Carrega saldos de abertura, movimento do período e saldo final por conta
 * para uma janela de datas [startDate, endDate] (excluindo opcionalmente lançamentos de encerramento).
 */
export async function getAccountBalanceSnapshots(
  db: AppDb,
  workspaceId: string,
  companyId: string,
  startDate: string,
  endDate: string,
  opts: { excludeClosingEntries?: boolean } = {}
): Promise<AccountBalanceSnapshot[]> {
  const companyAccounts = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.workspaceId, workspaceId), eq(accounts.companyId, companyId)));

  const priorRows = await db
    .select({
      accountId: journalEntryLines.accountId,
      debitMinor: journalEntryLines.debitMinor,
      creditMinor: journalEntryLines.creditMinor,
      description: journalEntries.description,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .where(
      and(
        eq(journalEntries.workspaceId, workspaceId),
        eq(journalEntries.companyId, companyId),
        inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
        lt(journalEntries.entryDate, startDate)
      )
    );

  const periodRows = await db
    .select({
      accountId: journalEntryLines.accountId,
      debitMinor: journalEntryLines.debitMinor,
      creditMinor: journalEntryLines.creditMinor,
      description: journalEntries.description,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .where(
      and(
        eq(journalEntries.workspaceId, workspaceId),
        eq(journalEntries.companyId, companyId),
        inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
        gte(journalEntries.entryDate, startDate),
        lte(journalEntries.entryDate, endDate)
      )
    );

  const openingMap = new Map<string, number>();
  for (const r of priorRows) {
    openingMap.set(r.accountId, (openingMap.get(r.accountId) ?? 0) + r.debitMinor - r.creditMinor);
  }

  const periodMap = new Map<string, { d: number; c: number }>();
  for (const r of periodRows) {
    if (opts.excludeClosingEntries && r.description.startsWith("[APURAMENTO_RESULTADOS]")) {
      continue;
    }
    const cur = periodMap.get(r.accountId) ?? { d: 0, c: 0 };
    cur.d += r.debitMinor;
    cur.c += r.creditMinor;
    periodMap.set(r.accountId, cur);
  }

  return companyAccounts
    .map((acc) => {
      const openingNetMinor = openingMap.get(acc.id) ?? 0;
      const move = periodMap.get(acc.id) ?? { d: 0, c: 0 };
      return {
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        classCode: acc.classCode,
        type: acc.type,
        openingNetMinor,
        periodDebitMinor: move.d,
        periodCreditMinor: move.c,
        closingNetMinor: openingNetMinor + move.d - move.c,
      };
    })
    .sort((a, b) => comparePgcCodes(a.code, b.code));
}

function shiftDateYear(isoDate: string, deltaYears: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const targetYear = y + deltaYears;
  const maxDay = new Date(targetYear, m, 0).getDate();
  const safeDay = Math.min(d, maxDay);
  return `${String(targetYear).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
}

async function resolveRangeForCompany(
  db: AppDb,
  workspaceId: string,
  companyId: string,
  periodId?: string,
  fiscalYear?: number
) {
  const [company] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)))
    .limit(1);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  let startDate: string;
  let endDate: string;
  let periodLabel: string;
  let periodRowId: string | null = null;

  if (periodId) {
    const [period] = await db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, periodId),
          eq(accountingPeriods.companyId, companyId),
          eq(accountingPeriods.workspaceId, workspaceId)
        )
      )
      .limit(1);
    if (!period) throw new NotFoundError("Período não encontrado nesta empresa.");
    startDate = period.startDate;
    endDate = period.endDate;
    periodLabel = period.name;
    periodRowId = period.id;
  } else {
    const nowYear =
      fiscalYear && Number.isInteger(fiscalYear) && fiscalYear >= 2000 && fiscalYear <= 2100
        ? fiscalYear
        : new Date().getFullYear();
    startDate = `${nowYear}-01-01`;
    endDate = `${nowYear}-12-31`;
    periodLabel = `Exercício ${nowYear}`;
  }

  return {
    company,
    periodRowId,
    periodLabel,
    startDate,
    endDate,
    priorStartDate: shiftDateYear(startDate, -1),
    priorEndDate: shiftDateYear(endDate, -1),
  };
}

function sumByPredicate(
  snaps: AccountBalanceSnapshot[],
  predicate: (s: AccountBalanceSnapshot) => boolean,
  mode: "DEBIT_NET" | "CREDIT_NET" | "PERIOD_CREDIT_NET" | "PERIOD_DEBIT_NET"
) {
  let total = 0;
  const accountIds: string[] = [];
  const accountCodes: string[] = [];
  for (const s of snaps) {
    if (!predicate(s)) continue;
    let val = 0;
    if (mode === "DEBIT_NET") val = s.closingNetMinor;
    else if (mode === "CREDIT_NET") val = -s.closingNetMinor;
    else if (mode === "PERIOD_CREDIT_NET") val = s.periodCreditMinor - s.periodDebitMinor;
    else if (mode === "PERIOD_DEBIT_NET") val = s.periodDebitMinor - s.periodCreditMinor;

    if (val !== 0) {
      total += val;
      accountIds.push(s.accountId);
      accountCodes.push(s.code);
    }
  }
  return { total, accountIds, accountCodes };
}

function makeLine(
  code: string,
  label: string,
  cur: { total: number; accountIds: string[]; accountCodes: string[] },
  pri: { total: number; accountIds: string[]; accountCodes: string[] },
  extra: Partial<StatementLine> = {}
): StatementLine {
  const { variationMinor, variationPct } = calcVar(cur.total, pri.total);
  return {
    code,
    label,
    currentMinor: cur.total,
    priorMinor: pri.total,
    variationMinor,
    variationPct,
    accountIds: Array.from(new Set([...cur.accountIds, ...pri.accountIds])),
    accountCodes: Array.from(new Set([...cur.accountCodes, ...pri.accountCodes])).sort(comparePgcCodes),
    ...extra,
  };
}

/**
 * 1. Balanço Patrimonial PGCA (Decreto n.º 82/01)
 * - Activos líquidos de amortizações (18) e provisões (19/29/38/49)
 * - Princípio da não compensação de saldos (clientes credores -> Passivo; fornecedores devedores -> Activo)
 * - Comparativo N vs N-1 com drill-down para o razão
 */
export async function getBalanceSheetReport(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId?: string; fiscalYear?: number; unit?: "AOA" | "THOUSANDS" }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const ctxRange = await resolveRangeForCompany(
    db,
    ctx.workspace.id,
    params.companyId,
    params.periodId,
    params.fiscalYear
  );

  const [curSnaps, priSnaps] = await Promise.all([
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.startDate, ctxRange.endDate),
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.priorStartDate, ctxRange.priorEndDate),
  ]);

  const computeSide = (snaps: AccountBalanceSnapshot[]) => {
    // Activo Não Corrente (líquido de amortizações 18 e provisões 19)
    const imobCorp = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["11", "18.1", "19.1"]),
      "DEBIT_NET"
    );
    const imobIncorp = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["12", "18.2", "19.2"]),
      "DEBIT_NET"
    );
    const invFin = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["13", "14", "18.3", "19.3", "19.4"]),
      "DEBIT_NET"
    );
    const outrosAnc = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["37.1", "37.2", "37.3"]) && s.closingNetMinor > 0,
      "DEBIT_NET"
    );

    // Activo Corrente (princípio da não compensação)
    const existencias = sumByPredicate(
      snaps,
      (s) => s.classCode === "2",
      "DEBIT_NET"
    );
    const contasReceber = sumByPredicate(
      snaps,
      (s) =>
        (matchesAnyPrefix(s.code, ["31", "32", "34", "35", "36", "37.4", "37.5", "37.6", "37.7", "37.8", "37.9"]) &&
          s.closingNetMinor > 0) ||
        matchesAnyPrefix(s.code, ["38"]),
      "DEBIT_NET"
    );
    const disponibilidades = sumByPredicate(
      snaps,
      (s) =>
        (matchesAnyPrefix(s.code, ["41", "42", "43", "44", "45", "48"]) && s.closingNetMinor > 0) ||
        matchesAnyPrefix(s.code, ["49"]),
      "DEBIT_NET"
    );

    // Capital Próprio
    const capital = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["51", "52", "53", "54"]), "CREDIT_NET");
    const reservas = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["55", "56", "57", "58", "59"]), "CREDIT_NET");
    const resultadosTransitados = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["81"]), "CREDIT_NET");
    // Resultado líquido do exercício: se 88 já tiver saldo usa 88 + contas 6/7/82-87 ainda não encerradas
    const resultadoLiquido = sumByPredicate(
      snaps,
      (s) =>
        s.classCode === "6" ||
        s.classCode === "7" ||
        matchesAnyPrefix(s.code, ["82", "83", "84", "85", "86", "87", "88", "89"]),
      "CREDIT_NET"
    );

    // Passivo Não Corrente
    const emprestimosMlp = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["33.1", "33.2", "33.3"]) && s.closingNetMinor < 0,
      "CREDIT_NET"
    );
    const provisoesRiscos = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["39"]) && s.closingNetMinor < 0,
      "CREDIT_NET"
    );

    // Passivo Corrente (inclui clientes credores e descobertos bancários sem compensar!)
    const contasPagar = sumByPredicate(
      snaps,
      (s) =>
        matchesAnyPrefix(s.code, ["31", "32", "34", "35", "36", "37"]) &&
        s.closingNetMinor < 0,
      "CREDIT_NET"
    );
    const emprestimosCp = sumByPredicate(
      snaps,
      (s) =>
        (matchesAnyPrefix(s.code, ["33.4", "33.5", "33.9"]) || matchesAnyPrefix(s.code, ["43", "45"])) &&
        s.closingNetMinor < 0,
      "CREDIT_NET"
    );

    const totalAnc = imobCorp.total + imobIncorp.total + invFin.total + outrosAnc.total;
    const totalAc = existencias.total + contasReceber.total + disponibilidades.total;
    const totalActivo = totalAnc + totalAc;

    const totalCp = capital.total + reservas.total + resultadosTransitados.total + resultadoLiquido.total;
    const totalPnc = emprestimosMlp.total + provisoesRiscos.total;
    const totalPc = contasPagar.total + emprestimosCp.total;
    const totalPassivo = totalPnc + totalPc;
    const totalCpPassivo = totalCp + totalPassivo;

    return {
      imobCorp,
      imobIncorp,
      invFin,
      outrosAnc,
      existencias,
      contasReceber,
      disponibilidades,
      capital,
      reservas,
      resultadosTransitados,
      resultadoLiquido,
      emprestimosMlp,
      provisoesRiscos,
      contasPagar,
      emprestimosCp,
      totalAnc,
      totalAc,
      totalActivo,
      totalCp,
      totalPnc,
      totalPc,
      totalPassivo,
      totalCpPassivo,
    };
  };

  const c = computeSide(curSnaps);
  const p = computeSide(priSnaps);
  const emptyAgg = (t: number) => ({ total: t, accountIds: [], accountCodes: [] });

  const lines: StatementLine[] = [
    makeLine("ANC", "ACTIVO NÃO CORRENTE", emptyAgg(c.totalAnc), emptyAgg(p.totalAnc), { isSectionHeader: true }),
    makeLine("ANC.1", "Imobilizações corpóreas (líquidas de amortizações)", c.imobCorp, p.imobCorp, { noteRef: "Nota 4" }),
    makeLine("ANC.2", "Imobilizações incorpóreas (líquidas de amortizações)", c.imobIncorp, p.imobIncorp, { noteRef: "Nota 5" }),
    makeLine("ANC.3", "Investimentos financeiros e outros activos não correntes", c.invFin, p.invFin, { noteRef: "Nota 6" }),
    makeLine("ANC.4", "Outros activos não correntes", c.outrosAnc, p.outrosAnc, { noteRef: "Nota 7" }),
    makeLine("ANC.TOT", "Total do Activo Não Corrente", emptyAgg(c.totalAnc), emptyAgg(p.totalAnc), { isSubtotal: true }),

    makeLine("AC", "ACTIVO CORRENTE", emptyAgg(c.totalAc), emptyAgg(p.totalAc), { isSectionHeader: true }),
    makeLine("AC.1", "Existências (líquidas de provisões)", c.existencias, p.existencias, { noteRef: "Nota 8" }),
    makeLine("AC.2", "Contas a receber (clientes, Estado e adiantamentos devedores)", c.contasReceber, p.contasReceber, { noteRef: "Nota 9" }),
    makeLine("AC.3", "Disponibilidades (caixa, depósitos à ordem e títulos)", c.disponibilidades, p.disponibilidades, { noteRef: "Nota 10" }),
    makeLine("AC.TOT", "Total do Activo Corrente", emptyAgg(c.totalAc), emptyAgg(p.totalAc), { isSubtotal: true }),
    makeLine("ACTIVO", "TOTAL DO ACTIVO", emptyAgg(c.totalActivo), emptyAgg(p.totalActivo), { isTotal: true }),

    makeLine("CP", "CAPITAL PRÓPRIO", emptyAgg(c.totalCp), emptyAgg(p.totalCp), { isSectionHeader: true }),
    makeLine("CP.1", "Capital social e prestações suplementares", c.capital, p.capital, { noteRef: "Nota 11" }),
    makeLine("CP.2", "Reservas (legais, reavaliação e livres)", c.reservas, p.reservas, { noteRef: "Nota 12" }),
    makeLine("CP.3", "Resultados transitados", c.resultadosTransitados, p.resultadosTransitados, { noteRef: "Nota 12" }),
    makeLine("CP.4", "Resultado líquido do período", c.resultadoLiquido, p.resultadoLiquido, { noteRef: "Nota 18" }),
    makeLine("CP.TOT", "Total do Capital Próprio", emptyAgg(c.totalCp), emptyAgg(p.totalCp), { isSubtotal: true }),

    makeLine("PNC", "PASSIVO NÃO CORRENTE", emptyAgg(c.totalPnc), emptyAgg(p.totalPnc), { isSectionHeader: true }),
    makeLine("PNC.1", "Empréstimos de médio e longo prazo", c.emprestimosMlp, p.emprestimosMlp, { noteRef: "Nota 13" }),
    makeLine("PNC.2", "Provisões para outros riscos e encargos", c.provisoesRiscos, p.provisoesRiscos, { noteRef: "Nota 14" }),
    makeLine("PNC.TOT", "Total do Passivo Não Corrente", emptyAgg(c.totalPnc), emptyAgg(p.totalPnc), { isSubtotal: true }),

    makeLine("PC", "PASSIVO CORRENTE", emptyAgg(c.totalPc), emptyAgg(p.totalPc), { isSectionHeader: true }),
    makeLine("PC.1", "Contas a pagar (fornecedores, Estado, pessoal e clientes credores)", c.contasPagar, p.contasPagar, { noteRef: "Nota 15" }),
    makeLine("PC.2", "Empréstimos de curto prazo e descobertos bancários", c.emprestimosCp, p.emprestimosCp, { noteRef: "Nota 13" }),
    makeLine("PC.TOT", "Total do Passivo Corrente", emptyAgg(c.totalPc), emptyAgg(p.totalPc), { isSubtotal: true }),
    makeLine("PASSIVO", "Total do Passivo", emptyAgg(c.totalPassivo), emptyAgg(p.totalPassivo), { isSubtotal: true }),
    makeLine("CP_PASSIVO", "TOTAL DO CAPITAL PRÓPRIO E PASSIVO", emptyAgg(c.totalCpPassivo), emptyAgg(p.totalCpPassivo), { isTotal: true }),
  ];

  return {
    statement: "BALANCE_SHEET" as const,
    title: "Balanço Patrimonial (PGCA — Decreto n.º 82/01)",
    company: ctxRange.company,
    periodLabel: ctxRange.periodLabel,
    startDate: ctxRange.startDate,
    endDate: ctxRange.endDate,
    priorRange: `${ctxRange.priorStartDate} a ${ctxRange.priorEndDate}`,
    unit: params.unit ?? "AOA",
    lines,
    summary: {
      totalActivoMinor: c.totalActivo,
      totalCapitalProprioMinor: c.totalCp,
      totalPassivoMinor: c.totalPassivo,
      totalCpPassivoMinor: c.totalCpPassivo,
      differenceMinor: c.totalActivo - c.totalCpPassivo,
      isBalanced: c.totalActivo === c.totalCpPassivo,
      currentRatio: c.totalPc > 0 ? Math.round((c.totalAc / c.totalPc) * 100) / 100 : null,
      disponibilidadesMinor: c.disponibilidades.total,
      contasReceberMinor: c.contasReceber.total,
      contasPagarMinor: c.contasPagar.total,
    },
  };
}

/**
 * 2. Demonstração de Resultados por Natureza (e opção por Funções) — Decreto n.º 82/01
 */
export async function getIncomeStatementReport(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId?: string;
    fiscalYear?: number;
    mode?: "NATURE" | "FUNCTION";
    unit?: "AOA" | "THOUSANDS";
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const mode = params.mode ?? "NATURE";
  const ctxRange = await resolveRangeForCompany(
    db,
    ctx.workspace.id,
    params.companyId,
    params.periodId,
    params.fiscalYear
  );

  const [curSnaps, priSnaps] = await Promise.all([
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.startDate, ctxRange.endDate, {
      excludeClosingEntries: true,
    }),
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.priorStartDate, ctxRange.priorEndDate, {
      excludeClosingEntries: true,
    }),
  ]);

  const calc = (snaps: AccountBalanceSnapshot[]) => {
    const vendas = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["61"]), "PERIOD_CREDIT_NET");
    const servicos = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["62"]), "PERIOD_CREDIT_NET");
    const outrosProvOp = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["63", "64", "65"]), "PERIOD_CREDIT_NET");
    const cmvmc = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["71"]), "PERIOD_DEBIT_NET");
    const pessoal = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["72"]), "PERIOD_DEBIT_NET");
    const amortizacoes = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["73"]), "PERIOD_DEBIT_NET");
    const outrosCustosOp = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["75"]), "PERIOD_DEBIT_NET");
    const finProv = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["66", "67"]), "PERIOD_CREDIT_NET");
    const finCust = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["76", "77"]), "PERIOD_DEBIT_NET");
    const naoOpProv = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["68", "69"]), "PERIOD_CREDIT_NET");
    const naoOpCust = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["78", "79"]), "PERIOD_DEBIT_NET");
    const impostoLucro = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["87"]), "PERIOD_DEBIT_NET");

    const volumeNegocios = vendas.total + servicos.total;
    const margemBruta = volumeNegocios - cmvmc.total;
    const ebit = volumeNegocios + outrosProvOp.total - cmvmc.total - pessoal.total - amortizacoes.total - outrosCustosOp.total;
    const ebitda = ebit + amortizacoes.total;
    const resFin = finProv.total - finCust.total;
    const resNaoOp = naoOpProv.total - naoOpCust.total;
    const rai = ebit + resFin + resNaoOp;
    const rl = rai - impostoLucro.total;

    return {
      vendas,
      servicos,
      outrosProvOp,
      cmvmc,
      pessoal,
      amortizacoes,
      outrosCustosOp,
      finProv,
      finCust,
      naoOpProv,
      naoOpCust,
      impostoLucro,
      volumeNegocios,
      margemBruta,
      ebit,
      ebitda,
      resFin,
      resNaoOp,
      rai,
      rl,
    };
  };

  const c = calc(curSnaps);
  const p = calc(priSnaps);
  const agg = (t: number, ids: string[] = [], codes: string[] = []) => ({
    total: t,
    accountIds: ids,
    accountCodes: codes,
  });

  const lines: StatementLine[] =
    mode === "NATURE"
      ? [
          makeLine("DR.61", "Vendas de mercadorias e produtos", c.vendas, p.vendas, { noteRef: "Nota 16" }),
          makeLine("DR.62", "Prestações de serviços", c.servicos, p.servicos, { noteRef: "Nota 16" }),
          makeLine("DR.63", "Outros proveitos operacionais e subsídios", c.outrosProvOp, p.outrosProvOp),
          makeLine("DR.71", "(-) Custo das mercadorias vendidas e matérias consumidas", agg(-c.cmvmc.total, c.cmvmc.accountIds, c.cmvmc.accountCodes), agg(-p.cmvmc.total, p.cmvmc.accountIds, p.cmvmc.accountCodes)),
          makeLine("DR.72", "(-) Custos com o pessoal", agg(-c.pessoal.total, c.pessoal.accountIds, c.pessoal.accountCodes), agg(-p.pessoal.total, p.pessoal.accountIds, p.pessoal.accountCodes), { noteRef: "Nota 17" }),
          makeLine("DR.73", "(-) Amortizações e reintegrações", agg(-c.amortizacoes.total, c.amortizacoes.accountIds, c.amortizacoes.accountCodes), agg(-p.amortizacoes.total, p.amortizacoes.accountIds, p.amortizacoes.accountCodes)),
          makeLine("DR.75", "(-) Outros custos e perdas operacionais", agg(-c.outrosCustosOp.total, c.outrosCustosOp.accountIds, c.outrosCustosOp.accountCodes), agg(-p.outrosCustosOp.total, p.outrosCustosOp.accountIds, p.outrosCustosOp.accountCodes)),
          makeLine("DR.EBITDA", "EBITDA (Resultados Operacionais antes de Amortizações)", agg(c.ebitda), agg(p.ebitda), { isSubtotal: true }),
          makeLine("DR.EBIT", "Resultados Operacionais (EBIT)", agg(c.ebit), agg(p.ebit), { isSubtotal: true }),
          makeLine("DR.FIN", "Resultados financeiros líquidos (66/67 - 76/77)", agg(c.resFin, [...c.finProv.accountIds, ...c.finCust.accountIds], [...c.finProv.accountCodes, ...c.finCust.accountCodes]), agg(p.resFin)),
          makeLine("DR.NOP", "Outros resultados não operacionais e extraordinários", agg(c.resNaoOp, [...c.naoOpProv.accountIds, ...c.naoOpCust.accountIds], [...c.naoOpProv.accountCodes, ...c.naoOpCust.accountCodes]), agg(p.resNaoOp)),
          makeLine("DR.RAI", "Resultado Antes de Impostos (RAI)", agg(c.rai), agg(p.rai), { isSubtotal: true }),
          makeLine("DR.87", "(-) Imposto sobre os lucros (Imposto Industrial)", agg(-c.impostoLucro.total, c.impostoLucro.accountIds, c.impostoLucro.accountCodes), agg(-p.impostoLucro.total, p.impostoLucro.accountIds, p.impostoLucro.accountCodes)),
          makeLine("DR.RL", "RESULTADO LÍQUIDO DO PERÍODO", agg(c.rl), agg(p.rl), { isTotal: true }),
        ]
      : [
          makeLine("DRF.VN", "Vendas e prestações de serviços", agg(c.volumeNegocios, [...c.vendas.accountIds, ...c.servicos.accountIds], [...c.vendas.accountCodes, ...c.servicos.accountCodes]), agg(p.volumeNegocios)),
          makeLine("DRF.CMV", "(-) Custo das vendas", agg(-c.cmvmc.total, c.cmvmc.accountIds, c.cmvmc.accountCodes), agg(-p.cmvmc.total)),
          makeLine("DRF.MB", "Margem Bruta", agg(c.margemBruta), agg(p.margemBruta), { isSubtotal: true }),
          makeLine("DRF.OP", "Outros proveitos operacionais", c.outrosProvOp, p.outrosProvOp),
          makeLine("DRF.ADM", "(-) Custos administrativos, pessoal, distribuição e amortizações", agg(-(c.pessoal.total + c.amortizacoes.total + c.outrosCustosOp.total), [...c.pessoal.accountIds, ...c.amortizacoes.accountIds, ...c.outrosCustosOp.accountIds], [...c.pessoal.accountCodes, ...c.amortizacoes.accountCodes, ...c.outrosCustosOp.accountCodes]), agg(-(p.pessoal.total + p.amortizacoes.total + p.outrosCustosOp.total))),
          makeLine("DRF.EBIT", "Resultados Operacionais", agg(c.ebit), agg(p.ebit), { isSubtotal: true }),
          makeLine("DRF.FIN", "Resultados financeiros e não operacionais", agg(c.resFin + c.resNaoOp), agg(p.resFin + p.resNaoOp)),
          makeLine("DRF.87", "(-) Imposto sobre os lucros", agg(-c.impostoLucro.total, c.impostoLucro.accountIds, c.impostoLucro.accountCodes), agg(-p.impostoLucro.total)),
          makeLine("DRF.RL", "RESULTADO LÍQUIDO DO PERÍODO", agg(c.rl), agg(p.rl), { isTotal: true }),
        ];

  return {
    statement: mode === "NATURE" ? ("INCOME_STATEMENT_NATURE" as const) : ("INCOME_STATEMENT_FUNCTION" as const),
    title:
      mode === "NATURE"
        ? "Demonstração de Resultados por Natureza (PGCA — Decreto n.º 82/01)"
        : "Demonstração de Resultados por Funções (PGCA — Decreto n.º 82/01)",
    mode,
    company: ctxRange.company,
    periodLabel: ctxRange.periodLabel,
    startDate: ctxRange.startDate,
    endDate: ctxRange.endDate,
    priorRange: `${ctxRange.priorStartDate} a ${ctxRange.priorEndDate}`,
    unit: params.unit ?? "AOA",
    lines,
    summary: {
      volumeNegociosMinor: c.volumeNegocios,
      margemBrutaMinor: c.margemBruta,
      ebitdaMinor: c.ebitda,
      ebitMinor: c.ebit,
      raiMinor: c.rai,
      impostoLucroMinor: c.impostoLucro.total,
      resultadoLiquidoMinor: c.rl,
      pessoalMinor: c.pessoal.total,
      margemLiquidaPct:
        c.volumeNegocios > 0 ? Math.round((c.rl / c.volumeNegocios) * 10000) / 100 : null,
    },
  };
}

/**
 * 3. Demonstração de Fluxos de Caixa (DFC) — Método Directo e Indirecto
 */
export async function getCashFlowReport(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId?: string;
    fiscalYear?: number;
    method?: "DIRECT" | "INDIRECT";
    unit?: "AOA" | "THOUSANDS";
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const method = params.method ?? "INDIRECT";
  const ctxRange = await resolveRangeForCompany(
    db,
    ctx.workspace.id,
    params.companyId,
    params.periodId,
    params.fiscalYear
  );

  const [curSnaps, dr] = await Promise.all([
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.startDate, ctxRange.endDate),
    getIncomeStatementReport(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      fiscalYear: params.fiscalYear,
      mode: "NATURE",
    }),
  ]);

  const cashSnaps = curSnaps.filter((s) => matchesAnyPrefix(s.code, ["43", "45"]));
  const openingCashMinor = cashSnaps.reduce((s, a) => s + a.openingNetMinor, 0);
  const closingCashMinor = cashSnaps.reduce((s, a) => s + a.closingNetMinor, 0);
  const netCashVariationMinor = closingCashMinor - openingCashMinor;

  const deltaFor = (pred: (s: AccountBalanceSnapshot) => boolean) =>
    curSnaps.filter(pred).reduce((sum, s) => sum + (s.closingNetMinor - s.openingNetMinor), 0);

  if (method === "INDIRECT") {
    const rl = dr.summary.resultadoLiquidoMinor;
    const amort = curSnaps
      .filter((s) => matchesAnyPrefix(s.code, ["73"]))
      .reduce((s, a) => s + (a.periodDebitMinor - a.periodCreditMinor), 0);
    const varExistencias = -deltaFor((s) => s.classCode === "2");
    const varClientes = -deltaFor((s) => matchesAnyPrefix(s.code, ["31"]));
    const varFornecedoresEstadoOutros = -deltaFor((s) =>
      matchesAnyPrefix(s.code, ["32", "34", "35", "36", "37", "38", "39"])
    );
    const fluxoOperacional = rl + amort + varExistencias + varClientes + varFornecedoresEstadoOutros;
    const fluxoInvestimento = -deltaFor((s) => matchesAnyPrefix(s.code, ["11", "12", "13", "14"]));
    const fluxoFinanciamento = -deltaFor((s) => matchesAnyPrefix(s.code, ["33", "51", "52", "53", "54", "55", "56"]));
    const totalFluxos = fluxoOperacional + fluxoInvestimento + fluxoFinanciamento;

    const line = (code: string, label: string, val: number, extra: Partial<StatementLine> = {}): StatementLine => ({
      code,
      label,
      currentMinor: val,
      priorMinor: 0,
      variationMinor: val,
      variationPct: null,
      accountIds: [],
      accountCodes: [],
      ...extra,
    });

    return {
      statement: "CASH_FLOW_INDIRECT" as const,
      title: "Demonstração de Fluxos de Caixa — Método Indirecto (PGCA)",
      method,
      company: ctxRange.company,
      periodLabel: ctxRange.periodLabel,
      startDate: ctxRange.startDate,
      endDate: ctxRange.endDate,
      unit: params.unit ?? "AOA",
      lines: [
        line("DFC.OP", "FLUXOS DE CAIXA DAS ACTIVIDADES OPERACIONAIS", fluxoOperacional, { isSectionHeader: true }),
        line("DFC.OP.1", "Resultado líquido do período", rl),
        line("DFC.OP.2", "(+) Ajustamento por amortizações e reintegrações (73)", amort),
        line("DFC.OP.3", "Variação de existências (Classe 2)", varExistencias),
        line("DFC.OP.4", "Variação de contas a receber de clientes (31)", varClientes),
        line("DFC.OP.5", "Variação de fornecedores, Estado e outros devedores/credores", varFornecedoresEstadoOutros),
        line("DFC.OP.TOT", "Fluxo Líquido das Actividades Operacionais", fluxoOperacional, { isSubtotal: true }),
        line("DFC.INV.TOT", "Fluxo Líquido das Actividades de Investimento (Classe 1)", fluxoInvestimento, { isSubtotal: true }),
        line("DFC.FIN.TOT", "Fluxo Líquido das Actividades de Financiamento (33 e Classe 5)", fluxoFinanciamento, { isSubtotal: true }),
        line("DFC.VAR", "Variação Líquida de Caixa e Equivalentes", totalFluxos, { isTotal: true }),
        line("DFC.OPEN", "Caixa e equivalentes no início do período (43 + 45)", openingCashMinor),
        line("DFC.CLOSE", "Caixa e equivalentes no fim do período (43 + 45)", closingCashMinor, { isTotal: true }),
      ],
      summary: {
        openingCashMinor,
        closingCashMinor,
        netCashVariationMinor,
        fluxoOperacionalMinor: fluxoOperacional,
        fluxoInvestimentoMinor: fluxoInvestimento,
        fluxoFinanciamentoMinor: fluxoFinanciamento,
        reconciliationDiffMinor: netCashVariationMinor - totalFluxos,
      },
    };
  }

  // Método Directo: analisa os lançamentos publicados que movimentam contas 43/45 e classifica pela contrapartida
  const entriesInRange = await db
    .select({
      entryId: journalEntries.id,
      accountCode: accounts.code,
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
        inArray(journalEntries.status, [...LEDGER_EFFECTIVE_STATUSES]),
        gte(journalEntries.entryDate, ctxRange.startDate),
        lte(journalEntries.entryDate, ctxRange.endDate)
      )
    );

  const byEntry = new Map<string, Array<{ code: string; d: number; c: number }>>();
  for (const row of entriesInRange) {
    const arr = byEntry.get(row.entryId) ?? [];
    arr.push({ code: row.accountCode, d: row.debitMinor, c: row.creditMinor });
    byEntry.set(row.entryId, arr);
  }

  let recClientes = 0;
  let pagFornecedores = 0;
  let pagPessoal = 0;
  let pagEstado = 0;
  let outrosOp = 0;
  let investimento = 0;
  let financiamento = 0;

  for (const entryLines of byEntry.values()) {
    const cashNet = entryLines
      .filter((l) => matchesAnyPrefix(l.code, ["43", "45"]))
      .reduce((s, l) => s + l.d - l.c, 0);
    if (cashNet === 0) continue;

    const contras = entryLines.filter((l) => !matchesAnyPrefix(l.code, ["43", "45"]));
    if (contras.length === 0) continue; // Transferência interna banco <-> caixa (neutra no total)

    const primary = contras[0].code;
    if (matchesAnyPrefix(primary, ["11", "12", "13", "14"])) investimento += cashNet;
    else if (matchesAnyPrefix(primary, ["33", "51", "52", "53", "54", "55", "56"])) financiamento += cashNet;
    else if (matchesAnyPrefix(primary, ["31", "61", "62"])) recClientes += cashNet;
    else if (matchesAnyPrefix(primary, ["32", "21", "71", "75"])) pagFornecedores += cashNet;
    else if (matchesAnyPrefix(primary, ["36", "72"])) pagPessoal += cashNet;
    else if (matchesAnyPrefix(primary, ["34"])) pagEstado += cashNet;
    else outrosOp += cashNet;
  }

  const fluxoOperacional = recClientes + pagFornecedores + pagPessoal + pagEstado + outrosOp;
  const totalFluxos = fluxoOperacional + investimento + financiamento;
  const line = (code: string, label: string, val: number, extra: Partial<StatementLine> = {}): StatementLine => ({
    code,
    label,
    currentMinor: val,
    priorMinor: 0,
    variationMinor: val,
    variationPct: null,
    accountIds: [],
    accountCodes: [],
    ...extra,
  });

  return {
    statement: "CASH_FLOW_DIRECT" as const,
    title: "Demonstração de Fluxos de Caixa — Método Directo (PGCA)",
    method,
    company: ctxRange.company,
    periodLabel: ctxRange.periodLabel,
    startDate: ctxRange.startDate,
    endDate: ctxRange.endDate,
    unit: params.unit ?? "AOA",
    lines: [
      line("DFCD.OP", "ACTIVIDADES OPERACIONAIS (MÉTODO DIRECTO)", fluxoOperacional, { isSectionHeader: true }),
      line("DFCD.1", "Recebimentos de clientes e prestações a pronto", recClientes),
      line("DFCD.2", "Pagamentos a fornecedores e custos operacionais", pagFornecedores),
      line("DFCD.3", "Pagamentos ao pessoal", pagPessoal),
      line("DFCD.4", "Pagamentos / recebimentos do Estado (impostos e INSS)", pagEstado),
      line("DFCD.5", "Outros recebimentos e pagamentos operacionais", outrosOp),
      line("DFCD.OP.TOT", "Fluxo Líquido das Actividades Operacionais", fluxoOperacional, { isSubtotal: true }),
      line("DFCD.INV.TOT", "Fluxo Líquido das Actividades de Investimento", investimento, { isSubtotal: true }),
      line("DFCD.FIN.TOT", "Fluxo Líquido das Actividades de Financiamento", financiamento, { isSubtotal: true }),
      line("DFCD.VAR", "Variação Líquida de Caixa e Equivalentes", totalFluxos, { isTotal: true }),
      line("DFCD.OPEN", "Caixa e equivalentes no início do período", openingCashMinor),
      line("DFCD.CLOSE", "Caixa e equivalentes no fim do período", closingCashMinor, { isTotal: true }),
    ],
    summary: {
      openingCashMinor,
      closingCashMinor,
      netCashVariationMinor,
      fluxoOperacionalMinor: fluxoOperacional,
      fluxoInvestimentoMinor: investimento,
      fluxoFinanciamentoMinor: financiamento,
      reconciliationDiffMinor: netCashVariationMinor - totalFluxos,
    },
  };
}

export interface NoteTableRow {
  code: string;
  label: string;
  currentMinor: number;
  priorMinor: number;
  isTotal?: boolean;
}

export interface NoteTable {
  title: string;
  rows: NoteTableRow[];
}

export interface GeneratedFinancialNote {
  noteNumber: number;
  title: string;
  pgcaRef: string;
  ifrsRefs: string[];
  category: "GERAL" | "BALANCO" | "RESULTADOS" | "FISCAL_IFRS";
  hasActivity: boolean;
  isCustomized: boolean;
  autoContent: string;
  editedContent: string;
  effectiveContent: string;
  tables: NoteTable[];
  version: number;
  updatedAt: Date | null;
}

function buildSubaccountTable(
  title: string,
  curSnaps: AccountBalanceSnapshot[],
  priSnaps: AccountBalanceSnapshot[],
  predicate: (s: AccountBalanceSnapshot) => boolean,
  mode: "DEBIT_NET" | "CREDIT_NET" | "PERIOD_CREDIT_NET" | "PERIOD_DEBIT_NET"
): NoteTable[] {
  const priMap = new Map(priSnaps.map((s) => [s.code, s]));
  const rows: NoteTableRow[] = [];
  let sumCur = 0;
  let sumPri = 0;

  for (const s of curSnaps) {
    if (!predicate(s)) continue;
    const p = priMap.get(s.code);
    const valCur =
      mode === "DEBIT_NET"
        ? s.closingNetMinor
        : mode === "CREDIT_NET"
        ? -s.closingNetMinor
        : mode === "PERIOD_CREDIT_NET"
        ? s.periodCreditMinor - s.periodDebitMinor
        : s.periodDebitMinor - s.periodCreditMinor;
    const valPri = p
      ? mode === "DEBIT_NET"
        ? p.closingNetMinor
        : mode === "CREDIT_NET"
        ? -p.closingNetMinor
        : mode === "PERIOD_CREDIT_NET"
        ? p.periodCreditMinor - p.periodDebitMinor
        : p.periodDebitMinor - p.periodCreditMinor
      : 0;
    if (valCur === 0 && valPri === 0) continue;
    sumCur += valCur;
    sumPri += valPri;
    rows.push({
      code: s.code,
      label: s.name,
      currentMinor: valCur,
      priorMinor: valPri,
    });
  }

  if (rows.length === 0) return [];
  rows.sort((a, b) => comparePgcCodes(a.code, b.code));
  rows.push({
    code: "TOTAL",
    label: `Total — ${title}`,
    currentMinor: sumCur,
    priorMinor: sumPri,
    isTotal: true,
  });
  return [{ title, rows }];
}

function fmtVarSuffix(cur: number, pri: number): string {
  if (pri === 0) return "";
  const pct = Math.round(((cur - pri) / Math.abs(pri)) * 1000) / 10;
  const sign = pct > 0 ? "+" : "";
  return ` (N-1: ${formatKz(pri)}, var. ${sign}${pct}%)`;
}

/**
 * 4. Notas às Contas Automáticas (Notas 1 a 18 PGCA — Decreto n.º 82/01
 *    e Notas 19 a 22 Divulgações Internacionais IAS/IFRS quando framework="PGCA_IFRS").
 */
export async function getOrGenerateFinancialNotes(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId?: string;
    fiscalYear?: number;
    framework?: "PGCA" | "PGCA_IFRS";
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const framework = params.framework ?? "PGCA";
  const ctxRange = await resolveRangeForCompany(
    db,
    ctx.workspace.id,
    params.companyId,
    params.periodId,
    params.fiscalYear
  );
  const fiscalYear = Number(ctxRange.endDate.slice(0, 4)) || new Date().getFullYear();

  // Resolver período para ler/gravar notas quando periodId não for passado
  let targetPeriodId = params.periodId ?? null;
  if (!targetPeriodId) {
    const coPeriods = await db
      .select({ id: accountingPeriods.id, endDate: accountingPeriods.endDate })
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.workspaceId, ctx.workspace.id),
          eq(accountingPeriods.companyId, params.companyId),
          gte(accountingPeriods.startDate, `${fiscalYear}-01-01`),
          lte(accountingPeriods.endDate, `${fiscalYear}-12-31`)
        )
      )
      .orderBy(asc(accountingPeriods.endDate));
    targetPeriodId = coPeriods[coPeriods.length - 1]?.id ?? null;
  }

  const [
    bs,
    dr,
    curSnaps,
    priSnaps,
    assets,
    deprs,
    parties,
    empRows,
    payrollRows,
    indFiling,
    lossRows,
    invRows,
    fxRows,
    whRows,
    saved,
  ] = await Promise.all([
    getBalanceSheetReport(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      fiscalYear: params.fiscalYear,
    }),
    getIncomeStatementReport(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      fiscalYear: params.fiscalYear,
    }),
    getAccountBalanceSnapshots(
      db,
      ctx.workspace.id,
      params.companyId,
      ctxRange.startDate,
      ctxRange.endDate
    ),
    getAccountBalanceSnapshots(
      db,
      ctx.workspace.id,
      params.companyId,
      ctxRange.priorStartDate,
      ctxRange.priorEndDate
    ),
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
      .from(counterparties)
      .where(and(eq(counterparties.workspaceId, ctx.workspace.id), eq(counterparties.companyId, params.companyId))),
    db
      .select()
      .from(employees)
      .where(and(eq(employees.workspaceId, ctx.workspace.id), eq(employees.companyId, params.companyId))),
    db
      .select()
      .from(payrollRuns)
      .where(and(eq(payrollRuns.workspaceId, ctx.workspace.id), eq(payrollRuns.companyId, params.companyId))),
    db
      .select()
      .from(industrialTaxFilings)
      .where(
        and(
          eq(industrialTaxFilings.workspaceId, ctx.workspace.id),
          eq(industrialTaxFilings.companyId, params.companyId),
          eq(industrialTaxFilings.fiscalYear, fiscalYear)
        )
      )
      .limit(1)
      .then((r) => r[0] ?? null),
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
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.workspaceId, ctx.workspace.id),
          eq(inventoryItems.companyId, params.companyId),
          eq(inventoryItems.fiscalYear, fiscalYear)
        )
      ),
    db
      .select()
      .from(exchangeRates)
      .where(eq(exchangeRates.workspaceId, ctx.workspace.id)),
    db
      .select()
      .from(taxWithholdingItems)
      .where(
        and(
          eq(taxWithholdingItems.workspaceId, ctx.workspace.id),
          eq(taxWithholdingItems.companyId, params.companyId)
        )
      ),
    targetPeriodId
      ? db
          .select()
          .from(financialStatementNotes)
          .where(
            and(
              eq(financialStatementNotes.workspaceId, ctx.workspace.id),
              eq(financialStatementNotes.companyId, params.companyId),
              eq(financialStatementNotes.periodId, targetPeriodId)
            )
          )
          .orderBy(asc(financialStatementNotes.noteNumber))
      : Promise.resolve([]),
  ]);

  const savedMap = new Map(saved.map((n) => [n.noteNumber, n]));
  const findBsLine = (code: string) => bs.lines.find((l) => l.code === code);
  const findDrLine = (code: string) => dr.lines.find((l) => l.code === code);
  const findBs = (code: string) => findBsLine(code)?.currentMinor ?? 0;
  const findBsPri = (code: string) => findBsLine(code)?.priorMinor ?? 0;
  const findDr = (code: string) => findDrLine(code)?.currentMinor ?? 0;
  const findDrPri = (code: string) => findDrLine(code)?.priorMinor ?? 0;
  const co = bs.company;

  // Agregações complementares para narrativa automática
  const totalAcquisitionCost = assets.reduce((s, a) => s + Number(a.acquisitionCostMinor), 0);
  const totalAccumDepr = assets.reduce((s, a) => s + Number(a.accumulatedDeprMinor), 0);
  const totalExcessDepr = deprs.reduce((s, d) => s + Number(d.excessNonDeductibleMinor), 0);
  const totalLossRemaining = lossRows
    .filter((l) => l.expiresYear >= fiscalYear)
    .reduce((s, l) => s + Number(l.remainingMinor), 0);
  const totalInvCatalogMinor = invRows.reduce((s, i) => s + Number(i.totalValueMinor), 0);
  const activeEmployees = empRows.filter((e) => e.isActive);
  const payrollGrossSum = payrollRows.reduce((s, p) => s + Number(p.totalGrossMinor), 0);
  const payrollIrtSum = payrollRows.reduce((s, p) => s + Number(p.totalIrtMinor), 0);
  const payrollInssSum = payrollRows.reduce(
    (s, p) => s + Number(p.totalInssEmployeeMinor) + Number(p.totalInssEmployerMinor),
    0
  );
  const totalWithholdings = whRows.reduce((s, w) => s + Number(w.withholdingMinor), 0);

  const finProv = sumByPredicate(curSnaps, (s) => matchesAnyPrefix(s.code, ["66", "67"]), "PERIOD_CREDIT_NET").total;
  const finCust = sumByPredicate(curSnaps, (s) => matchesAnyPrefix(s.code, ["76", "77"]), "PERIOD_DEBIT_NET").total;
  const sociosBal = sumByPredicate(curSnaps, (s) => matchesAnyPrefix(s.code, ["35"]), "DEBIT_NET").total;
  const boardRemun = sumByPredicate(curSnaps, (s) => matchesAnyPrefix(s.code, ["72.1"]), "PERIOD_DEBIT_NET").total;

  const nominalRate = co.regimeImpostoIndustrial === "REDUZIDO" ? 10 : 25;
  const rai = dr.summary.raiMinor;
  const impostoLucro = dr.summary.impostoLucroMinor;
  const effectiveTaxRatePct = rai > 0 ? Math.round((impostoLucro / rai) * 1000) / 10 : 0;
  const deferredTaxAssetMinor = Math.round(((totalExcessDepr + totalLossRemaining) * 25) / 100);

  const latestUsdRate = fxRows.filter((r) => r.currencyCode === "USD").sort((a, b) => b.rateDate.localeCompare(a.rateDate))[0];
  const latestEurRate = fxRows.filter((r) => r.currencyCode === "EUR").sort((a, b) => b.rateDate.localeCompare(a.rateDate))[0];

  const baseSpecs: Array<{
    num: number;
    title: string;
    pgcaRef: string;
    ifrsRefs: string[];
    category: "GERAL" | "BALANCO" | "RESULTADOS" | "FISCAL_IFRS";
    hasActivity: boolean;
    autoContent: string;
    tables: NoteTable[];
  }> = [
    {
      num: 1,
      title: "Identificação da entidade e actividade",
      pgcaRef: "PGCA Nota 1 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 1.138"],
      category: "GERAL",
      hasActivity: true,
      autoContent: `${co.name}, NIF ${co.nif}, com sede em ${[co.address, co.municipality || co.city, co.province].filter(Boolean).join(", ") || "Angola"}, CAE principal ${co.caePrincipal || "por preencher"}. Regime IVA: ${co.regimeIva}. Regime de Imposto Industrial: ${co.regimeImpostoIndustrial}${co.aipexZone && co.aipexZone !== "NONE" ? ` (Zona AIPEX: ${co.aipexZone})` : ""}${co.grandeContribuinte ? " · Grande Contribuinte AGT" : ""}. Contabilista responsável: ${co.accountantName || "a designar"}${co.ocpcaNumber ? ` (OCPCA n.º ${co.ocpcaNumber})` : ""}.`,
      tables: [],
    },
    {
      num: 2,
      title: "Bases de apresentação e políticas contabilísticas",
      pgcaRef: "PGCA Nota 2 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 1", "IFRS para PMEs"],
      category: "GERAL",
      hasActivity: true,
      autoContent: `As demonstrações financeiras do período ${bs.periodLabel} (${bs.startDate} a ${bs.endDate}) foram preparadas em conformidade com o Plano Geral de Contabilidade Angolano (Decreto n.º 82/01)${framework === "PGCA_IFRS" ? ", complementadas por divulgações de convergência para as Normas Internacionais de Relato Financeiro (IAS/IFRS)" : ""}. A moeda funcional e de apresentação é o ${co.defaultCurrency} (Kwanza Angolano), adoptando-se os pressupostos da continuidade das operações e do regime de acréscimo.`,
      tables: [],
    },
    {
      num: 3,
      title: "Alterações nas políticas contabilísticas e estimativas",
      pgcaRef: "PGCA Nota 3 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 8"],
      category: "GERAL",
      hasActivity: true,
      autoContent: "Durante o período não foram registadas alterações materiais nas políticas contabilísticas face ao exercício anterior. Eventuais correcções de erros ou revisões de estimativas (vidas úteis, provisões e imparidades) seguem aplicação prospectiva ou retrospectiva conforme previsto no PGCA e na IAS 8.",
      tables: [],
    },
    {
      num: 4,
      title: "Imobilizações corpóreas",
      pgcaRef: "PGCA Classe 11 / 18.1 / 19.1",
      ifrsRefs: ["IAS 16", "IAS 36"],
      category: "BALANCO",
      hasActivity: findBs("ANC.1") !== 0 || findBsPri("ANC.1") !== 0 || assets.length > 0,
      autoContent: `Valor líquido contabilístico em ${bs.endDate}: ${formatKz(findBs("ANC.1"))}${fmtVarSuffix(findBs("ANC.1"), findBsPri("ANC.1"))}. Ficheiro de imobilizado com ${assets.length} bem(ns) registado(s), custo de aquisição bruto de ${formatKz(totalAcquisitionCost)} e amortizações acumuladas de ${formatKz(totalAccumDepr)}, segundo taxas máximas do Decreto Presidencial n.º 207/15.${totalExcessDepr > 0 ? ` Excesso de amortização não aceite fiscalmente acumulado: ${formatKz(totalExcessDepr)} (acrescer no Modelo 1 II).` : ""}`,
      tables: buildSubaccountTable(
        "Imobilizações Corpóreas e Amortizações",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["11", "18.1", "19.1"]),
        "DEBIT_NET"
      ),
    },
    {
      num: 5,
      title: "Imobilizações incorpóreas",
      pgcaRef: "PGCA Classe 12 / 18.2 / 19.2",
      ifrsRefs: ["IAS 38"],
      category: "BALANCO",
      hasActivity: findBs("ANC.2") !== 0 || findBsPri("ANC.2") !== 0,
      autoContent: `Valor líquido de imobilizações incorpóreas (software, licenças, patentes e trespasses) em ${bs.endDate}: ${formatKz(findBs("ANC.2"))}${fmtVarSuffix(findBs("ANC.2"), findBsPri("ANC.2"))}. Amortizadas pelo método das quotas constantes de acordo com a vida útil estimada (DP n.º 207/15 / IAS 38).`,
      tables: buildSubaccountTable(
        "Imobilizações Incorpóreas",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["12", "18.2", "19.2"]),
        "DEBIT_NET"
      ),
    },
    {
      num: 6,
      title: "Investimentos financeiros",
      pgcaRef: "PGCA Classes 13 e 14",
      ifrsRefs: ["IFRS 9", "IAS 28"],
      category: "BALANCO",
      hasActivity: findBs("ANC.3") !== 0 || findBsPri("ANC.3") !== 0,
      autoContent: `Investimentos financeiros líquidos de provisões/ajustamentos em ${bs.endDate}: ${formatKz(findBs("ANC.3"))}${fmtVarSuffix(findBs("ANC.3"), findBsPri("ANC.3"))}.`,
      tables: buildSubaccountTable(
        "Investimentos Financeiros",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["13", "14", "18.3", "19.3", "19.4"]),
        "DEBIT_NET"
      ),
    },
    {
      num: 7,
      title: "Outros activos não correntes",
      pgcaRef: "PGCA 37.1 a 37.3",
      ifrsRefs: ["IAS 1"],
      category: "BALANCO",
      hasActivity: findBs("ANC.4") !== 0 || findBsPri("ANC.4") !== 0,
      autoContent: `Outros valores a receber de médio e longo prazo em ${bs.endDate}: ${formatKz(findBs("ANC.4"))}${fmtVarSuffix(findBs("ANC.4"), findBsPri("ANC.4"))}.`,
      tables: buildSubaccountTable(
        "Outros Activos Não Correntes",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["37.1", "37.2", "37.3"]) && s.closingNetMinor > 0,
        "DEBIT_NET"
      ),
    },
    {
      num: 8,
      title: "Existências / Inventários",
      pgcaRef: "PGCA Classe 2",
      ifrsRefs: ["IAS 2"],
      category: "BALANCO",
      hasActivity: findBs("AC.1") !== 0 || findBsPri("AC.1") !== 0 || invRows.length > 0,
      autoContent: `Saldo líquido de existências (Classe 2) em ${bs.endDate}: ${formatKz(findBs("AC.1"))}${fmtVarSuffix(findBs("AC.1"), findBsPri("AC.1"))}. Mapa de inventários (Circular 05/2026) com ${invRows.length} artigo(s) valorizado(s) num total de ${formatKz(totalInvCatalogMinor)}. Valorimetria pelo menor valor entre o custo e o valor realizável líquido.`,
      tables: buildSubaccountTable(
        "Existências (Classe 2)",
        curSnaps,
        priSnaps,
        (s) => s.classCode === "2",
        "DEBIT_NET"
      ),
    },
    {
      num: 9,
      title: "Contas a receber",
      pgcaRef: "PGCA 31, 34, 35, 36, 37 e 38",
      ifrsRefs: ["IFRS 9"],
      category: "BALANCO",
      hasActivity: findBs("AC.2") !== 0 || findBsPri("AC.2") !== 0,
      autoContent: `Total de contas a receber correntes (apresentadas sem compensação com saldos credores): ${formatKz(findBs("AC.2"))}${fmtVarSuffix(findBs("AC.2"), findBsPri("AC.2"))}. Cadastro actual com ${parties.filter((p) => p.kind !== "SUPPLIER").length} cliente(s). As perdas de crédito esperadas (IFRS 9) e provisões (conta 38) devem ser revistas em cada fecho anual.`,
      tables: buildSubaccountTable(
        "Contas a Receber (Saldos Devedores)",
        curSnaps,
        priSnaps,
        (s) =>
          (matchesAnyPrefix(s.code, ["31", "32", "34", "35", "36", "37.4", "37.5", "37.6", "37.7", "37.8", "37.9"]) &&
            s.closingNetMinor > 0) ||
          matchesAnyPrefix(s.code, ["38"]),
        "DEBIT_NET"
      ),
    },
    {
      num: 10,
      title: "Disponibilidades (Caixa e Bancos)",
      pgcaRef: "PGCA Classe 4 (41–45, 48, 49)",
      ifrsRefs: ["IAS 7"],
      category: "BALANCO",
      hasActivity: findBs("AC.3") !== 0 || findBsPri("AC.3") !== 0,
      autoContent: `Saldo de caixa, depósitos bancários e títulos negociáveis em ${bs.endDate}: ${formatKz(findBs("AC.3"))}${fmtVarSuffix(findBs("AC.3"), findBsPri("AC.3"))}. Os saldos em moeda estrangeira são convertidos à taxa de câmbio de referência do Banco Nacional de Angola (BNA).`,
      tables: buildSubaccountTable(
        "Disponibilidades (Caixa e Bancos)",
        curSnaps,
        priSnaps,
        (s) =>
          (matchesAnyPrefix(s.code, ["41", "42", "43", "44", "45", "48"]) && s.closingNetMinor > 0) ||
          matchesAnyPrefix(s.code, ["49"]),
        "DEBIT_NET"
      ),
    },
    {
      num: 11,
      title: "Capital social e prestações suplementares",
      pgcaRef: "PGCA 51–54",
      ifrsRefs: ["IAS 1.79"],
      category: "BALANCO",
      hasActivity: findBs("CP.1") !== 0 || findBsPri("CP.1") !== 0,
      autoContent: `Capital realizado e instrumentos de capital próprio em ${bs.endDate}: ${formatKz(findBs("CP.1"))}${fmtVarSuffix(findBs("CP.1"), findBsPri("CP.1"))}.`,
      tables: buildSubaccountTable(
        "Capital Próprio — Subscrição e Prestações",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["51", "52", "53", "54"]),
        "CREDIT_NET"
      ),
    },
    {
      num: 12,
      title: "Reservas e resultados transitados",
      pgcaRef: "PGCA 55–59 e 81",
      ifrsRefs: ["IAS 1.106"],
      category: "BALANCO",
      hasActivity:
        findBs("CP.2") !== 0 ||
        findBsPri("CP.2") !== 0 ||
        findBs("CP.3") !== 0 ||
        findBsPri("CP.3") !== 0,
      autoContent: `Reservas (legais, reavaliação e livres): ${formatKz(findBs("CP.2"))}${fmtVarSuffix(findBs("CP.2"), findBsPri("CP.2"))}. Resultados transitados de exercícios anteriores (conta 81): ${formatKz(findBs("CP.3"))}${fmtVarSuffix(findBs("CP.3"), findBsPri("CP.3"))}.`,
      tables: buildSubaccountTable(
        "Reservas e Resultados Transitados",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["55", "56", "57", "58", "59", "81"]),
        "CREDIT_NET"
      ),
    },
    {
      num: 13,
      title: "Empréstimos obtidos (médio/longo e curto prazo)",
      pgcaRef: "PGCA 33 e descobertos 43/45",
      ifrsRefs: ["IFRS 9", "IFRS 7"],
      category: "BALANCO",
      hasActivity: findBs("PNC.1") !== 0 || findBs("PC.2") !== 0,
      autoContent: `Empréstimos de médio e longo prazo: ${formatKz(findBs("PNC.1"))}${fmtVarSuffix(findBs("PNC.1"), findBsPri("PNC.1"))}. Empréstimos de curto prazo e descobertos bancários: ${formatKz(findBs("PC.2"))}${fmtVarSuffix(findBs("PC.2"), findBsPri("PC.2"))}.`,
      tables: buildSubaccountTable(
        "Financiamentos Obtidos",
        curSnaps,
        priSnaps,
        (s) =>
          (matchesAnyPrefix(s.code, ["33"]) || matchesAnyPrefix(s.code, ["43", "45"])) &&
          s.closingNetMinor < 0,
        "CREDIT_NET"
      ),
    },
    {
      num: 14,
      title: "Provisões para outros riscos e encargos",
      pgcaRef: "PGCA Conta 39",
      ifrsRefs: ["IAS 37"],
      category: "BALANCO",
      hasActivity: findBs("PNC.2") !== 0 || findBsPri("PNC.2") !== 0,
      autoContent: `Provisões constituídas na conta 39 em ${bs.endDate}: ${formatKz(findBs("PNC.2"))}${fmtVarSuffix(findBs("PNC.2"), findBsPri("PNC.2"))}. Reconhecidas apenas quando existe obrigação presente resultante de acontecimento passado e saída provável de recursos (IAS 37).`,
      tables: buildSubaccountTable(
        "Provisões (Conta 39)",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["39"]) && s.closingNetMinor < 0,
        "CREDIT_NET"
      ),
    },
    {
      num: 15,
      title: "Contas a pagar (fornecedores, Estado e outros credores)",
      pgcaRef: "PGCA 31, 32, 34, 35, 36 e 37",
      ifrsRefs: ["IFRS 9", "IAS 1"],
      category: "BALANCO",
      hasActivity: findBs("PC.1") !== 0 || findBsPri("PC.1") !== 0 || totalWithholdings > 0,
      autoContent: `Total de contas a pagar correntes (sem compensação com saldos devedores): ${formatKz(findBs("PC.1"))}${fmtVarSuffix(findBs("PC.1"), findBsPri("PC.1"))}. Cadastro actual com ${parties.filter((p) => p.kind !== "CUSTOMER").length} fornecedor(es).${totalWithholdings > 0 ? ` Total de retenções na fonte registadas no módulo fiscal: ${formatKz(totalWithholdings)}.` : ""}`,
      tables: buildSubaccountTable(
        "Contas a Pagar (Saldos Credores)",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["31", "32", "34", "35", "36", "37"]) && s.closingNetMinor < 0,
        "CREDIT_NET"
      ),
    },
    {
      num: 16,
      title: "Vendas e prestações de serviços",
      pgcaRef: "PGCA 61 e 62",
      ifrsRefs: ["IFRS 15"],
      category: "RESULTADOS",
      hasActivity: dr.summary.volumeNegociosMinor !== 0 || findDrPri("DR.61") !== 0 || findDrPri("DR.62") !== 0,
      autoContent: `Vendas de mercadorias/produtos (61): ${formatKz(findDr("DR.61"))}${fmtVarSuffix(findDr("DR.61"), findDrPri("DR.61"))}. Prestações de serviços (62): ${formatKz(findDr("DR.62"))}${fmtVarSuffix(findDr("DR.62"), findDrPri("DR.62"))}. Volume de negócios total: ${formatKz(dr.summary.volumeNegociosMinor)}. Rédito reconhecido na transferência de controlo ou execução da obrigação de desempenho (IFRS 15).`,
      tables: buildSubaccountTable(
        "Volume de Negócios (61 e 62)",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["61", "62"]),
        "PERIOD_CREDIT_NET"
      ),
    },
    {
      num: 17,
      title: "Custos com o pessoal e encargos sociais",
      pgcaRef: "PGCA Conta 72",
      ifrsRefs: ["IAS 19"],
      category: "RESULTADOS",
      hasActivity: dr.summary.pessoalMinor !== 0 || activeEmployees.length > 0,
      autoContent: `Total de custos com o pessoal (conta 72): ${formatKz(dr.summary.pessoalMinor)}${fmtVarSuffix(Math.abs(dr.summary.pessoalMinor), Math.abs(findDrPri("DR.72")))}. Quadro activo com ${activeEmployees.length} colaborador(es).${payrollGrossSum > 0 ? ` Folhas processadas no sistema: bruto ${formatKz(payrollGrossSum)}, IRT retido ${formatKz(payrollIrtSum)}, contribuições INSS (3% + 8%) ${formatKz(payrollInssSum)} (DP n.º 227/18).` : ""}`,
      tables: buildSubaccountTable(
        "Custos com o Pessoal (72)",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["72"]),
        "PERIOD_DEBIT_NET"
      ),
    },
    {
      num: 18,
      title: "Imposto sobre lucros, resultado líquido e acontecimentos subsequentes",
      pgcaRef: "PGCA 87 e 88",
      ifrsRefs: ["IAS 12", "IAS 10"],
      category: "RESULTADOS",
      hasActivity: rai !== 0 || impostoLucro !== 0 || dr.summary.resultadoLiquidoMinor !== 0,
      autoContent: `Resultado Antes de Impostos (RAI): ${formatKz(rai)}. Imposto sobre lucros (conta 87): ${formatKz(impostoLucro)} (taxa efectiva ${effectiveTaxRatePct}% vs taxa nominal ${nominalRate}%). Resultado Líquido do Período: ${formatKz(dr.summary.resultadoLiquidoMinor)}.${indFiling ? ` Declaração Modelo 1 (${fiscalYear}) calculada com colecta de ${formatKz(indFiling.collectedTaxMinor)}.` : " Recomenda-se o apuramento anual do Imposto Industrial (Modelo 1)."}`,
      tables: buildSubaccountTable(
        "Imposto sobre Lucros e Resultados (82–88)",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["82", "83", "84", "85", "86", "87", "88"]),
        "PERIOD_CREDIT_NET"
      ),
    },
  ];

  const ifrsSpecs: typeof baseSpecs = [
    {
      num: 19,
      title: "Resultados financeiros, diferenças de câmbio e risco cambial",
      pgcaRef: "PGCA 66/67 e 76/77",
      ifrsRefs: ["IAS 21", "IFRS 7"],
      category: "FISCAL_IFRS",
      hasActivity: finProv !== 0 || finCust !== 0 || fxRows.length > 0,
      autoContent: `Proveitos e ganhos financeiros (66/67): ${formatKz(finProv)}. Custos e perdas financeiros (76/77): ${formatKz(finCust)}. Resultado financeiro líquido: ${formatKz(finProv - finCust)}. Taxas de referência BNA registadas: ${latestUsdRate ? `USD/AOA = ${(latestUsdRate.rateToAoaMicro / 1_000_000).toFixed(2)} (${latestUsdRate.rateDate})` : "USD sem registo"}${latestEurRate ? ` · EUR/AOA = ${(latestEurRate.rateToAoaMicro / 1_000_000).toFixed(2)} (${latestEurRate.rateDate})` : ""}. Activos e passivos monetários em moeda estrangeira devem ser reexpressos à taxa de fecho BNA (IAS 21).`,
      tables: buildSubaccountTable(
        "Resultados Financeiros e Diferenças de Câmbio",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["66", "67", "76", "77"]),
        "PERIOD_CREDIT_NET"
      ),
    },
    {
      num: 20,
      title: "Impostos diferidos e conciliação da taxa efectiva (IAS 12)",
      pgcaRef: "PGCA 87 / Modelo 1 CII",
      ifrsRefs: ["IAS 12"],
      category: "FISCAL_IFRS",
      hasActivity: totalExcessDepr > 0 || totalLossRemaining > 0 || rai !== 0,
      autoContent: `Conciliação da taxa efectiva de Imposto Industrial: RAI de ${formatKz(rai)}, imposto corrente (87) de ${formatKz(impostoLucro)} (taxa efectiva ${effectiveTaxRatePct}% vs nominal ${nominalRate}%). Diferenças temporárias dedutíveis identificadas: excesso de amortizações DP 207/15 (${formatKz(totalExcessDepr)}) e prejuízos fiscais reportáveis activos (${formatKz(totalLossRemaining)}). Activo por Imposto Diferido estimado (a 25%): ${formatKz(deferredTaxAssetMinor)}, sujeito a teste de recuperabilidade em lucros tributáveis futuros (IAS 12.24).`,
      tables: [
        {
          title: "Conciliação Fiscal PGCA → IAS 12",
          rows: [
            { code: "RAI", label: "Resultado Antes de Impostos", currentMinor: rai, priorMinor: findDrPri("DR.RAI") },
            { code: "IMP_NOM", label: `Imposto esperado à taxa nominal (${nominalRate}%)`, currentMinor: Math.round((Math.max(0, rai) * nominalRate) / 100), priorMinor: 0 },
            { code: "IMP_87", label: "Imposto corrente contabilizado (conta 87)", currentMinor: impostoLucro, priorMinor: Math.abs(findDrPri("DR.87")) },
            { code: "EXC_DEP", label: "Diferenças temporárias — Amortizações > DP 207/15", currentMinor: totalExcessDepr, priorMinor: 0 },
            { code: "PREJ", label: "Prejuízos fiscais reportáveis activos", currentMinor: totalLossRemaining, priorMinor: 0 },
            { code: "AID", label: "Activo por Imposto Diferido estimado (25%)", currentMinor: deferredTaxAssetMinor, priorMinor: 0, isTotal: true },
          ],
        },
      ],
    },
    {
      num: 21,
      title: "Partes relacionadas, órgãos sociais e passivos contingentes",
      pgcaRef: "PGCA 35 e 72.1",
      ifrsRefs: ["IAS 24", "IAS 37"],
      category: "FISCAL_IFRS",
      hasActivity: sociosBal !== 0 || boardRemun !== 0,
      autoContent: `Saldo líquido com sócios/accionistas (conta 35): ${formatKz(sociosBal)}. Remunerações dos órgãos sociais no período (conta 72.1): ${formatKz(boardRemun)}. A administração declara não ter conhecimento de passivos contingentes fiscais ou judiciais materiais além dos já provisionados na conta 39 (IAS 24 / IAS 37).`,
      tables: buildSubaccountTable(
        "Saldos com Sócios e Órgãos Sociais",
        curSnaps,
        priSnaps,
        (s) => matchesAnyPrefix(s.code, ["35", "72.1"]),
        "DEBIT_NET"
      ),
    },
    {
      num: 22,
      title: "Convergência PGCA → IAS/IFRS, hiperinflação (IAS 29) e eventos subsequentes",
      pgcaRef: "PGCA (Dec. n.º 82/01) ↔ IAS/IFRS",
      ifrsRefs: ["IFRS 1", "IAS 10", "IAS 29"],
      category: "FISCAL_IFRS",
      hasActivity: true,
      autoContent: `Para efeitos de reporte internacional, grupo económico ou auditoria externa, as demonstrações PGCA devem ser acompanhadas da reconciliação de Capital Próprio e Resultado Líquido disponível no separador "Normas IAS/IFRS". Em contexto de inflação acumulada elevada em Angola, a aplicabilidade da IAS 29 (Reexpressão Monetária de Economias Hiperinflacionárias) deve ser avaliada face à orientação anual da OCPCA/CMC. Não foram registados acontecimentos subsequentes após ${bs.endDate} que exijam ajustamento (IAS 10).`,
      tables: [],
    },
  ];

  const allSpecs = framework === "PGCA_IFRS" ? [...baseSpecs, ...ifrsSpecs] : baseSpecs;

  const notes: GeneratedFinancialNote[] = allSpecs.map((spec) => {
    const existing = savedMap.get(spec.num);
    const isCustomized = Boolean(existing?.editedContent?.trim());
    return {
      noteNumber: spec.num,
      title: existing?.title || spec.title,
      pgcaRef: spec.pgcaRef,
      ifrsRefs: spec.ifrsRefs,
      category: spec.category,
      hasActivity: spec.hasActivity,
      isCustomized,
      autoContent: spec.autoContent,
      editedContent: existing?.editedContent || "",
      effectiveContent: isCustomized ? existing!.editedContent : spec.autoContent,
      tables: spec.tables,
      version: existing?.version ?? 1,
      updatedAt: existing?.updatedAt ?? null,
    };
  });

  return {
    company: co,
    periodId: targetPeriodId,
    periodLabel: bs.periodLabel,
    startDate: bs.startDate,
    endDate: bs.endDate,
    framework,
    notes,
  };
}

export async function saveFinancialStatementNote(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; periodId: string; noteNumber: number; title?: string; editedContent: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "editar Notas às Contas");
  await assertCompanyAccess(db, ctx, input.companyId);
  if (input.noteNumber < 1 || input.noteNumber > 22) {
    throw new ValidationError("O número da nota deve estar entre 1 e 22 (PGCA 1–18, IAS/IFRS 19–22).");
  }

  const [existing] = await db
    .select()
    .from(financialStatementNotes)
    .where(
      and(
        eq(financialStatementNotes.workspaceId, ctx.workspace.id),
        eq(financialStatementNotes.companyId, input.companyId),
        eq(financialStatementNotes.periodId, input.periodId),
        eq(financialStatementNotes.noteNumber, input.noteNumber)
      )
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(financialStatementNotes)
      .set({
        ...(input.title ? { title: input.title.trim() } : {}),
        editedContent: input.editedContent.trim(),
        version: existing.version + 1,
        updatedBy: ctx.user.id,
        updatedAt: new Date(),
      })
      .where(eq(financialStatementNotes.id, existing.id))
      .returning();

    await recordAudit(db, {
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "FINANCIAL_NOTE_UPDATED",
      entityType: "financial_statement_note",
      entityId: updated.id,
      summary: `Nota ${updated.noteNumber} às contas actualizada (versão ${updated.version}).`,
      after: { noteNumber: updated.noteNumber, version: updated.version },
    });
    return updated;
  }

  const [created] = await db
    .insert(financialStatementNotes)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      noteNumber: input.noteNumber,
      title: input.title?.trim() || `Nota ${input.noteNumber}`,
      autoContent: "",
      editedContent: input.editedContent.trim(),
      version: 1,
      updatedBy: ctx.user.id,
    })
    .returning();

  return created;
}

/**
 * 5. Balancete Comparativo (N vs N-1) + Balancete Antes e Depois do Apuramento de Resultados
 */
export async function getComparativeTrialBalance(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId?: string;
    fiscalYear?: number;
    stage?: "BEFORE_CLOSING" | "AFTER_CLOSING";
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const ctxRange = await resolveRangeForCompany(
    db,
    ctx.workspace.id,
    params.companyId,
    params.periodId,
    params.fiscalYear
  );
  const excludeClosing = params.stage === "BEFORE_CLOSING";

  const [curSnaps, priSnaps] = await Promise.all([
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.startDate, ctxRange.endDate, {
      excludeClosingEntries: excludeClosing,
    }),
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.priorStartDate, ctxRange.priorEndDate, {
      excludeClosingEntries: excludeClosing,
    }),
  ]);

  const priMap = new Map(priSnaps.map((s) => [s.code, s]));
  const rows = curSnaps
    .map((c) => {
      const p = priMap.get(c.code);
      const priorClosingNetMinor = p?.closingNetMinor ?? 0;
      const { variationMinor, variationPct } = calcVar(c.closingNetMinor, priorClosingNetMinor);
      return {
        accountId: c.accountId,
        code: c.code,
        name: c.name,
        classCode: c.classCode,
        openingNetMinor: c.openingNetMinor,
        periodDebitMinor: c.periodDebitMinor,
        periodCreditMinor: c.periodCreditMinor,
        closingNetMinor: c.closingNetMinor,
        priorClosingNetMinor,
        variationMinor,
        variationPct,
      };
    })
    .filter(
      (r) =>
        r.openingNetMinor !== 0 ||
        r.periodDebitMinor !== 0 ||
        r.periodCreditMinor !== 0 ||
        r.closingNetMinor !== 0 ||
        r.priorClosingNetMinor !== 0
    );

  return {
    company: ctxRange.company,
    periodLabel: ctxRange.periodLabel,
    stage: params.stage ?? "AFTER_CLOSING",
    startDate: ctxRange.startDate,
    endDate: ctxRange.endDate,
    rows,
  };
}

/**
 * 6. Fecho Automático das Classes 6/7 -> 82-88 -> 81 (gera rascunho equilibrado auditável)
 * e Reabertura/Estorno em 1 clique.
 */
export async function generateResultClosingDraft(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string; transferToRetainedEarnings81?: boolean }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "gerar apuramento de resultados");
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
    throw new ConflictError("O período está fechado. Reabra-o antes de gerar o apuramento de resultados.");
  }

  const snaps = await getAccountBalanceSnapshots(
    db,
    ctx.workspace.id,
    params.companyId,
    period.startDate,
    period.endDate
  );

  // Conta destino 88 (Resultado Líquido) ou 81 (Resultados Transitados)
  const companyAccounts = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, params.companyId)));

  const findPostable = (prefixes: string[]) =>
    companyAccounts.find(
      (a) =>
        a.isActive &&
        a.postingPolicy !== "AGGREGATION" &&
        prefixes.some((p) => a.code === p || a.code.startsWith(`${p}.`))
    );

  const acc88 = findPostable(["88.9", "88.1", "88"]);
  const acc81 = findPostable(["81.2.1", "81.1", "81"]);
  const targetResultAcc = params.transferToRetainedEarnings81 ? acc81 ?? acc88 : acc88 ?? acc81;
  if (!targetResultAcc) {
    throw new ValidationError(
      "Não foi encontrada nenhuma conta movimentável na classe 8 (88 ou 81) para apuramento de resultados."
    );
  }

  const class67WithBalance = snaps.filter(
    (s) => (s.classCode === "6" || s.classCode === "7" || matchesAnyPrefix(s.code, ["87"])) && s.closingNetMinor !== 0
  );
  if (class67WithBalance.length === 0) {
    throw new ValidationError(
      "Não existem saldos abertos nas Classes 6, 7 ou conta 87 neste período para apuramento."
    );
  }

  const [journal] = await db
    .select()
    .from(journals)
    .where(and(eq(journals.companyId, params.companyId), eq(journals.workspaceId, ctx.workspace.id)))
    .orderBy(asc(journals.code))
    .limit(1);
  if (!journal) throw new ValidationError("Nenhum diário contabilístico encontrado nesta empresa.");

  const lines: Array<{ accountId: string; description: string; debitMinor: number; creditMinor: number }> = [];
  let netProfitMinor = 0;

  for (const s of class67WithBalance) {
    if (s.closingNetMinor < 0) {
      // Conta credora (ex.: 61/62 Proveitos) -> debita para saldar
      const amt = Math.abs(s.closingNetMinor);
      lines.push({
        accountId: s.accountId,
        description: `Encerramento ${s.code} — ${s.name}`,
        debitMinor: amt,
        creditMinor: 0,
      });
      netProfitMinor += amt;
    } else {
      // Conta devedora (ex.: 71/72/75 Custos ou 87 Imposto) -> credita para saldar
      const amt = s.closingNetMinor;
      lines.push({
        accountId: s.accountId,
        description: `Encerramento ${s.code} — ${s.name}`,
        debitMinor: 0,
        creditMinor: amt,
      });
      netProfitMinor -= amt;
    }
  }

  if (netProfitMinor > 0) {
    lines.push({
      accountId: targetResultAcc.id,
      description: `Apuramento de Resultado Líquido Positivo (${period.name})`,
      debitMinor: 0,
      creditMinor: netProfitMinor,
    });
  } else if (netProfitMinor < 0) {
    lines.push({
      accountId: targetResultAcc.id,
      description: `Apuramento de Resultado Líquido Negativo (${period.name})`,
      debitMinor: Math.abs(netProfitMinor),
      creditMinor: 0,
    });
  }

  const entry = await createJournalEntry(db, ctx, {
    companyId: params.companyId,
    periodId: params.periodId,
    journalId: journal.id,
    entryDate: period.endDate,
    description: `[APURAMENTO_RESULTADOS] Encerramento Classes 6/7/87 -> ${targetResultAcc.code} (${period.name})`,
    lines,
  });

  return {
    entry,
    closedAccountsCount: class67WithBalance.length,
    netProfitMinor,
    targetAccountCode: targetResultAcc.code,
  };
}

export async function reopenResultClosingEntry(
  db: AppDb,
  ctx: AuthContext,
  params: { entryId: string; reason: string }
) {
  return reverseJournalEntry(db, ctx, params.entryId, { reason: params.reason });
}

/**
 * Exportadores PDF pronto a assinar, Excel (.xlsx) e CSV para Demonstrações Financeiras
 */
export async function exportFinancialStatementFile(params: {
  title: string;
  company: { name: string; nif: string; accountantName?: string; ocpcaNumber?: string; softwareValidationNumber?: string };
  periodLabel: string;
  unit: "AOA" | "THOUSANDS";
  lines: StatementLine[];
  format: "pdf" | "xlsx" | "csv";
}): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const safeBase = params.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);

  if (params.format === "csv") {
    const header = "Codigo;Rubrica;Nota;Periodo_N;Periodo_N_1;Variacao;Variacao_Pct\n";
    const rows = params.lines
      .map(
        (l) =>
          `${l.code};"${l.label.replace(/"/g, '""')}";${l.noteRef ?? ""};${(l.currentMinor / 100).toFixed(2)};${(l.priorMinor / 100).toFixed(2)};${(l.variationMinor / 100).toFixed(2)};${l.variationPct ?? ""}`
      )
      .join("\n");
    return {
      buffer: Buffer.from("\uFEFF" + header + rows, "utf-8"),
      contentType: "text/csv; charset=utf-8",
      filename: `${safeBase}.csv`,
    };
  }

  if (params.format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "SOMAQUI · DISRUPTA";
    wb.created = new Date();
    const ws = wb.addWorksheet("Demonstração");
    const colCount = 7;

    const titleRow = ws.addRow([params.title]);
    titleRow.font = { name: "Arial", size: 14, bold: true, color: { argb: "FF1A73E8" } };
    titleRow.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    titleRow.height = 24;
    ws.mergeCells(1, 1, 1, colCount);

    const metaRow = ws.addRow([
      `Entidade: ${params.company.name}  ·  NIF: ${params.company.nif}  ·  Período: ${params.periodLabel}  ·  Unidade: ${
        params.unit === "THOUSANDS" ? "Milhares de Kz" : "AOA (Kz)"
      }`,
    ]);
    metaRow.font = { name: "Arial", size: 10, color: { argb: "FF5F6368" } };
    metaRow.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    metaRow.height = 18;
    ws.mergeCells(2, 1, 2, colCount);

    ws.addRow([]);

    const hdr = ws.addRow(["Código", "Rubrica", "Nota", "Período N", "Período N-1", "Variação", "Var. %"]);
    hdr.height = 22;
    hdr.eachCell((cell, colNumber) => {
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
      cell.alignment = {
        vertical: "middle",
        horizontal: colNumber >= 4 ? "right" : colNumber === 3 ? "center" : "left",
        wrapText: true,
      };
      cell.border = {
        top: { style: "thin", color: { argb: "FF1557B0" } },
        bottom: { style: "thin", color: { argb: "FF1557B0" } },
        left: { style: "thin", color: { argb: "FF4285F4" } },
        right: { style: "thin", color: { argb: "FF4285F4" } },
      };
    });

    const divisor = params.unit === "THOUSANDS" ? 100_000 : 100;
    params.lines.forEach((l, idx) => {
      const r = ws.addRow([
        l.code,
        l.label,
        l.noteRef ?? "",
        l.isSectionHeader ? "" : Number((l.currentMinor / divisor).toFixed(2)),
        l.isSectionHeader ? "" : Number((l.priorMinor / divisor).toFixed(2)),
        l.isSectionHeader ? "" : Number((l.variationMinor / divisor).toFixed(2)),
        l.variationPct !== null ? `${l.variationPct}%` : "—",
      ]);
      const wrappedLabelLines =
        l.label.length > 48 ? Math.ceil(l.label.length / 48) : 1;
      r.height =
        wrappedLabelLines > 1
          ? Math.min(64, wrappedLabelLines * 14.5 + 6)
          : l.isTotal || l.isSubtotal
          ? 21
          : 19;
      const isSection = Boolean(l.isSectionHeader);
      const isTotalLike = Boolean(l.isTotal || l.isSubtotal);
      const isAlt = !isSection && !isTotalLike && idx % 2 === 1;

      r.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        cell.font = {
          name: "Arial",
          size: 10,
          bold: isSection || isTotalLike,
          color: { argb: isSection ? "FF1967D2" : "FF202124" },
        };
        cell.alignment = {
          vertical: "middle",
          horizontal: colNumber >= 4 ? "right" : colNumber === 3 ? "center" : "left",
          wrapText: colNumber <= 3,
        };
        if (colNumber >= 4 && colNumber <= 6 && typeof cell.value === "number") {
          cell.numFmt = "#,##0.00";
        }
        if (isTotalLike) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F0FE" } };
          cell.border = {
            top: { style: "thin", color: { argb: "FF1A73E8" } },
            bottom: { style: l.isTotal ? "double" : "thin", color: { argb: "FF1A73E8" } },
          };
        } else if (isSection) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F3F4" } };
          cell.border = {
            bottom: { style: "thin", color: { argb: "FFDADCE0" } },
          };
        } else {
          if (isAlt) {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8F9FA" } };
          }
          cell.border = {
            bottom: { style: "thin", color: { argb: "FFDADCE0" } },
          };
        }
      });
    });

    ws.addRow([]);
    const footRow = ws.addRow(["SOMAQUI · Um produto DISRUPTA"]);
    footRow.font = { name: "Arial", size: 9, italic: true, color: { argb: "FF5F6368" } };
    footRow.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    ws.mergeCells(footRow.number, 1, footRow.number, colCount);

    ws.columns = [
      { width: 12 },
      { width: 52 },
      { width: 10 },
      { width: 18 },
      { width: 18 },
      { width: 18 },
      { width: 10 },
    ];
    ws.views = [{ state: "frozen", ySplit: 4 }];
    const arr = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arr),
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${safeBase}.xlsx`,
    };
  }

  const sections: PdfSection[] = [
    {
      type: "table",
      columns: [
        { header: "Rubrica", width: 223, align: "left" },
        { header: "Nota", width: 42, align: "center" },
        { header: "Período N", width: 98, align: "right" },
        { header: "Período N-1", width: 98, align: "right" },
        { header: "Var. %", width: 54, align: "right" },
      ],
      rows: params.lines.map((l) => {
        const bold = Boolean(l.isTotal || l.isSubtotal || l.isSectionHeader);
        return [
          { text: l.isSectionHeader ? l.label : `${l.code}  ${l.label}`, bold },
          { text: l.noteRef ?? "", bold },
          { text: l.isSectionHeader ? "" : formatScale(l.currentMinor, params.unit), bold },
          { text: l.isSectionHeader ? "" : formatScale(l.priorMinor, params.unit), bold },
          { text: l.variationPct !== null ? `${l.variationPct}%` : "—", bold },
        ];
      }),
    },
    {
      type: "signatures",
      signatures: [
        {
          role: "A Administração / Gerência",
          name: params.company.name,
          credential: `NIF: ${params.company.nif}`,
        },
        {
          role: "O Contabilista Certificado",
          name: params.company.accountantName || "Contabilista Responsável",
          credential: params.company.ocpcaNumber ? `OCPCA n.º ${params.company.ocpcaNumber}` : "Inscrição OCPCA: ____",
        },
      ],
    },
  ];

  const pdfBuffer = generatePdfBuffer({
    title: params.title,
    subtitle: `Unidade monetária: ${params.unit === "THOUSANDS" ? "Milhares de Kwanzas (mKz)" : "Kwanzas (AOA/Kz)"} · Modelo PGCA (Decreto n.º 82/01)`,
    companyName: params.company.name,
    companyNif: params.company.nif,
    periodLabel: params.periodLabel,
    sections,
  });

  return {
    buffer: pdfBuffer,
    contentType: "application/pdf",
    filename: `${safeBase}.pdf`,
  };
}

/**
 * Repõe uma nota (ou todas as notas de um período) para o texto 100% automático mais recente,
 * mantendo histórico no trilho de auditoria.
 */
export async function resetFinancialStatementNotes(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; periodId: string; noteNumber?: number }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "repor Notas às Contas automáticas");
  await assertCompanyAccess(db, ctx, input.companyId);

  const conds = [
    eq(financialStatementNotes.workspaceId, ctx.workspace.id),
    eq(financialStatementNotes.companyId, input.companyId),
    eq(financialStatementNotes.periodId, input.periodId),
  ];
  if (input.noteNumber !== undefined) {
    conds.push(eq(financialStatementNotes.noteNumber, input.noteNumber));
  }

  const updated = await db
    .update(financialStatementNotes)
    .set({
      editedContent: "",
      updatedBy: ctx.user.id,
      updatedAt: new Date(),
    })
    .where(and(...conds))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "FINANCIAL_NOTES_RESET_AUTO",
    entityType: "financial_statement_note",
    entityId: input.periodId,
    summary: input.noteNumber
      ? `Nota ${input.noteNumber} reposta para geração automática.`
      : `${updated.length} nota(s) reposta(s) para geração automática.`,
    after: { noteNumber: input.noteNumber ?? "ALL", count: updated.length },
  });

  return { resetCount: updated.length };
}

/**
 * 7. Demonstração de Alterações no Capital Próprio (DMCP — IAS 1 / PGCA)
 */
export async function getEquityChangesReport(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId?: string; fiscalYear?: number; unit?: "AOA" | "THOUSANDS" }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const ctxRange = await resolveRangeForCompany(
    db,
    ctx.workspace.id,
    params.companyId,
    params.periodId,
    params.fiscalYear
  );

  const snaps = await getAccountBalanceSnapshots(
    db,
    ctx.workspace.id,
    params.companyId,
    ctxRange.startDate,
    ctxRange.endDate
  );

  const sumOpen = (pred: (s: AccountBalanceSnapshot) => boolean) =>
    snaps.filter(pred).reduce((s, a) => s - a.openingNetMinor, 0);
  const sumMove = (pred: (s: AccountBalanceSnapshot) => boolean) =>
    snaps.filter(pred).reduce((s, a) => s + (a.periodCreditMinor - a.periodDebitMinor), 0);
  const sumClose = (pred: (s: AccountBalanceSnapshot) => boolean) =>
    snaps.filter(pred).reduce((s, a) => s - a.closingNetMinor, 0);

  const isCap = (s: AccountBalanceSnapshot) => matchesAnyPrefix(s.code, ["51", "52", "53", "54"]);
  const isRes = (s: AccountBalanceSnapshot) => matchesAnyPrefix(s.code, ["55", "56", "57", "58", "59"]);
  const isRet = (s: AccountBalanceSnapshot) => matchesAnyPrefix(s.code, ["81"]);
  const isNet = (s: AccountBalanceSnapshot) =>
    s.classCode === "6" ||
    s.classCode === "7" ||
    matchesAnyPrefix(s.code, ["82", "83", "84", "85", "86", "87", "88", "89"]);

  const openCap = sumOpen(isCap);
  const openRes = sumOpen(isRes);
  const openRet = sumOpen(isRet);
  const openNet = sumOpen(isNet);
  const openTotal = openCap + openRes + openRet + openNet;

  const moveCap = sumMove(isCap);
  const moveRes = sumMove(isRes);
  const moveRet = sumMove(isRet);
  const moveNet = sumMove(isNet);
  const moveTotal = moveCap + moveRes + moveRet + moveNet;

  const closeCap = sumClose(isCap);
  const closeRes = sumClose(isRes);
  const closeRet = sumClose(isRet);
  const closeNet = sumClose(isNet);
  const closeTotal = closeCap + closeRes + closeRet + closeNet;

  const agg = (t: number) => ({ total: t, accountIds: [] as string[], accountCodes: [] as string[] });
  const lines: StatementLine[] = [
    makeLine("DMCP.CAP", "Capital social e prestações suplementares (51–54)", agg(closeCap), agg(openCap), { noteRef: "Nota 11" }),
    makeLine("DMCP.RES", "Reservas legais, reavaliação e livres (55–59)", agg(closeRes), agg(openRes), { noteRef: "Nota 12" }),
    makeLine("DMCP.RET", "Resultados transitados (81)", agg(closeRet), agg(openRet), { noteRef: "Nota 12" }),
    makeLine("DMCP.RL", "Resultado líquido do período (6/7/82–88)", agg(closeNet), agg(openNet), { noteRef: "Nota 18" }),
    makeLine("DMCP.TOT", "TOTAL DO CAPITAL PRÓPRIO", agg(closeTotal), agg(openTotal), { isTotal: true }),
  ];

  const matrix = [
    { row: "Saldo de abertura", capitalMinor: openCap, reservesMinor: openRes, retainedMinor: openRet, netResultMinor: openNet, totalMinor: openTotal },
    { row: "Movimentos e resultado do período", capitalMinor: moveCap, reservesMinor: moveRes, retainedMinor: moveRet, netResultMinor: moveNet, totalMinor: moveTotal },
    { row: "Saldo de fecho", capitalMinor: closeCap, reservesMinor: closeRes, retainedMinor: closeRet, netResultMinor: closeNet, totalMinor: closeTotal, isTotal: true },
  ];

  return {
    statement: "EQUITY_CHANGES" as const,
    title: "Demonstração de Alterações no Capital Próprio (DMCP — IAS 1 / PGCA)",
    company: ctxRange.company,
    periodLabel: ctxRange.periodLabel,
    startDate: ctxRange.startDate,
    endDate: ctxRange.endDate,
    priorRange: `${ctxRange.priorStartDate} a ${ctxRange.priorEndDate}`,
    unit: params.unit ?? "AOA",
    lines,
    matrix,
    summary: {
      openingEquityMinor: openTotal,
      closingEquityMinor: closeTotal,
      variationMinor: closeTotal - openTotal,
    },
  };
}

/**
 * Exportação das Notas às Contas Automáticas (18 PGCA ou 22 PGCA + IAS/IFRS)
 * em PDF Assinável, Excel (.xlsx) com 2 folhas ou CSV.
 */
export async function exportFinancialNotesFile(params: {
  company: { name: string; nif: string; accountantName?: string; ocpcaNumber?: string };
  periodLabel: string;
  framework: "PGCA" | "PGCA_IFRS";
  notes: GeneratedFinancialNote[];
  format: "pdf" | "xlsx" | "csv";
}): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const safeSlug = `notas-contas-${params.framework.toLowerCase()}-${params.periodLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32)}`;

  if (params.format === "csv") {
    const header = "Numero;Titulo;Ref_PGCA;Normas_IFRS;Versao;Conteudo\n";
    const rows = params.notes
      .map(
        (n) =>
          `${n.noteNumber};"${n.title.replace(/"/g, '""')}";"${n.pgcaRef.replace(/"/g, '""')}";"${n.ifrsRefs.join(", ")}";${n.version};"${n.effectiveContent.replace(/\r?\n/g, " ").replace(/"/g, '""')}"`
      )
      .join("\n");
    return {
      buffer: Buffer.from("\uFEFF" + header + rows, "utf-8"),
      contentType: "text/csv; charset=utf-8",
      filename: `${safeSlug}.csv`,
    };
  }

  if (params.format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "SOMAQUI · DISRUPTA";
    wb.created = new Date();

    const ws1 = wb.addWorksheet("Notas às Contas");
    const ws1Title = ws1.addRow([
      params.framework === "PGCA_IFRS"
        ? "Anexo às Demonstrações Financeiras — PGCA & IAS/IFRS (Notas 1–22)"
        : "Notas às Contas — PGCA Decreto n.º 82/01 (Notas 1–18)",
    ]);
    ws1Title.font = { name: "Arial", size: 13, bold: true, color: { argb: "FF1A73E8" } };
    ws1Title.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    ws1Title.height = 24;
    ws1.mergeCells(1, 1, 1, 6);
    const ws1Meta = ws1.addRow([`Entidade: ${params.company.name} · NIF: ${params.company.nif} · Período: ${params.periodLabel}`]);
    ws1Meta.font = {
      name: "Arial",
      size: 10,
      color: { argb: "FF5F6368" },
    };
    ws1Meta.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    ws1Meta.height = 18;
    ws1.mergeCells(2, 1, 2, 6);
    ws1.addRow([]);

    const hdr1 = ws1.addRow(["Nota", "Título", "Referência PGCA", "Normas IAS/IFRS", "Versão", "Conteúdo"]);
    hdr1.height = 22;
    hdr1.eachCell((cell, colNumber) => {
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
      cell.alignment = {
        vertical: "middle",
        horizontal: colNumber === 1 || colNumber === 5 ? "center" : "left",
        wrapText: true,
      };
    });

    for (const n of params.notes) {
      const r = ws1.addRow([
        `Nota ${n.noteNumber}`,
        n.title,
        n.pgcaRef,
        n.ifrsRefs.join(", "),
        `v${n.version}`,
        n.effectiveContent,
      ]);
      r.eachCell((cell, colNumber) => {
        cell.font = { name: "Arial", size: 9.5, color: { argb: "FF202124" } };
        cell.alignment = {
          vertical: "top",
          horizontal: colNumber === 1 || colNumber === 5 ? "center" : "left",
          wrapText: true,
        };
      });
    }
    ws1.columns = [
      { width: 10 },
      { width: 32 },
      { width: 22 },
      { width: 18 },
      { width: 8 },
      { width: 72 },
    ];

    const ws2 = wb.addWorksheet("Quadros Analíticos");
    const hdr2 = ws2.addRow(["Nota", "Quadro", "Conta", "Designação", "Período N (Kz)", "Período N-1 (Kz)"]);
    hdr2.height = 22;
    hdr2.eachCell((cell, colNumber) => {
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
      cell.alignment = {
        vertical: "middle",
        horizontal: colNumber >= 5 ? "right" : "left",
        wrapText: true,
      };
    });
    for (const n of params.notes) {
      for (const tbl of n.tables) {
        for (const row of tbl.rows) {
          const added = ws2.addRow([
            `Nota ${n.noteNumber}`,
            tbl.title,
            row.code,
            row.label,
            Number((row.currentMinor / 100).toFixed(2)),
            Number((row.priorMinor / 100).toFixed(2)),
          ]);
          added.getCell(5).numFmt = "#,##0.00";
          added.getCell(6).numFmt = "#,##0.00";
          added.eachCell({ includeEmpty: true }, (c, colNumber) => {
            c.font = {
              name: "Arial",
              size: 9.5,
              bold: Boolean(row.isTotal),
              color: { argb: "FF202124" },
            };
            c.alignment = {
              vertical: "middle",
              horizontal: colNumber >= 5 ? "right" : "left",
              wrapText: colNumber === 2 || colNumber === 4,
            };
            if (row.isTotal) {
              c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F0FE" } };
            }
          });
        }
      }
    }
    ws2.columns = [
      { width: 10 },
      { width: 30 },
      { width: 12 },
      { width: 42 },
      { width: 18 },
      { width: 18 },
    ];

    const arr = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arr),
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${safeSlug}.xlsx`,
    };
  }

  const sections: PdfSection[] = [];
  for (const n of params.notes) {
    const refTag = n.ifrsRefs.length > 0 ? ` [${n.pgcaRef} · ${n.ifrsRefs.join(", ")}]` : ` [${n.pgcaRef}]`;
    sections.push({
      type: "heading",
      text: `Nota ${n.noteNumber} — ${n.title}${refTag}`,
    });
    sections.push({
      type: "paragraph",
      text: n.effectiveContent,
    });
    for (const tbl of n.tables) {
      sections.push({
        type: "table",
        columns: [
          { header: "Conta", width: 68, align: "left" },
          { header: tbl.title, width: 247, align: "left" },
          { header: "Período N", width: 100, align: "right" },
          { header: "Período N-1", width: 100, align: "right" },
        ],
        rows: tbl.rows.map((r) => [
          { text: r.code, bold: Boolean(r.isTotal) },
          { text: r.label, bold: Boolean(r.isTotal) },
          { text: formatKz(r.currentMinor), bold: Boolean(r.isTotal) },
          { text: formatKz(r.priorMinor), bold: Boolean(r.isTotal) },
        ]),
      });
    }
  }

  sections.push({
    type: "signatures",
    signatures: [
      {
        role: "A Administração / Gerência",
        name: params.company.name,
        credential: `NIF: ${params.company.nif}`,
      },
      {
        role: "O Contabilista Certificado",
        name: params.company.accountantName || "Contabilista Responsável",
        credential: params.company.ocpcaNumber ? `OCPCA n.º ${params.company.ocpcaNumber}` : "Inscrição OCPCA: ____",
      },
    ],
  });

  const pdfBuffer = generatePdfBuffer({
    title:
      params.framework === "PGCA_IFRS"
        ? "Anexo às Demonstrações Financeiras (PGCA & IAS/IFRS)"
        : "Notas às Contas — PGCA (Decreto n.º 82/01)",
    subtitle: `Notas 1 a ${params.notes.length} geradas automaticamente a partir do razão contabilístico`,
    companyName: params.company.name,
    companyNif: params.company.nif,
    periodLabel: params.periodLabel,
    sections,
  });

  return {
    buffer: pdfBuffer,
    contentType: "application/pdf",
    filename: `${safeSlug}.pdf`,
  };
}
