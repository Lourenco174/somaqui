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
import { generateDocxBuffer, type DocxSection } from "@/lib/docx-generator";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer, type PdfSection } from "@/lib/pdf-generator";
import { comparePgcCodes } from "@/lib/pgc-catalog";
import { recordAudit } from "./audit";
import { createJournalEntry, reverseJournalEntry } from "./ledger-service";
import {
  buildPgcOfficialNoteSpecs,
  type FinancialNoteCategory,
  type NoteTable,
  type NoteTableColumn,
  type NoteTableRow,
} from "./pgc-notes-builder";

export type { FinancialNoteCategory, NoteTable, NoteTableColumn, NoteTableRow };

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
      const codeTrim = acc.code.trim();
      const normalizedClassCode = /^[0-9]/.test(codeTrim)
        ? codeTrim[0]
        : (acc.classCode || "").trim()[0] || "";
      return {
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        classCode: normalizedClassCode,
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
    // Partição mutuamente exclusiva de todas as contas das Classes 1 a 8 (Decreto n.º 82/01)
    // Garante sempre: Total Activo === Total Capital Próprio + Passivo

    // ACTIVO NÃO CORRENTE
    const imobCorp = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["11", "14.1", "14.7", "18.1"]),
      "DEBIT_NET"
    );
    const imobIncorp = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["12", "14.2", "14.8", "18.2"]),
      "DEBIT_NET"
    );
    const invFiliais = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["13.1", "13.2", "19.1", "19.2"]),
      "DEBIT_NET"
    );
    const outrosAtvFin = sumByPredicate(
      snaps,
      (s) =>
        s.classCode === "1" &&
        !matchesAnyPrefix(s.code, [
          "11",
          "12",
          "14.1",
          "14.2",
          "14.7",
          "14.8",
          "18.1",
          "18.2",
          "13.1",
          "13.2",
          "19.1",
          "19.2",
        ]),
      "DEBIT_NET"
    );
    const outrosAnc = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["37.1", "37.2"]) && s.closingNetMinor > 0,
      "DEBIT_NET"
    );

    // ACTIVO CORRENTE (princípio da não compensação)
    const existencias = sumByPredicate(snaps, (s) => s.classCode === "2", "DEBIT_NET");
    const contasReceber = sumByPredicate(
      snaps,
      (s) =>
        matchesAnyPrefix(s.code, ["38"]) ||
        (s.classCode === "3" &&
          !matchesAnyPrefix(s.code, ["38", "37.1", "37.2", "37.4"]) &&
          s.closingNetMinor > 0),
      "DEBIT_NET"
    );
    const disponibilidades = sumByPredicate(
      snaps,
      (s) =>
        matchesAnyPrefix(s.code, ["49"]) ||
        (s.classCode === "4" && !matchesAnyPrefix(s.code, ["49"]) && s.closingNetMinor > 0),
      "DEBIT_NET"
    );
    const outrosAtvCorrentes = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["37.4"]) && s.closingNetMinor > 0,
      "DEBIT_NET"
    );

    // CAPITAL PRÓPRIO
    const capital = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["51", "52", "53", "54"]),
      "CREDIT_NET"
    );
    const reservas = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["55", "56", "57", "58", "59"]),
      "CREDIT_NET"
    );
    const resultadosTransitados = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["81"]),
      "CREDIT_NET"
    );
    const resultadoLiquido = sumByPredicate(
      snaps,
      (s) =>
        s.classCode === "6" ||
        s.classCode === "7" ||
        matchesAnyPrefix(s.code, ["82", "83", "84", "85", "86", "87", "88", "89"]),
      "CREDIT_NET"
    );

    // PASSIVO NÃO CORRENTE
    const emprestimosMlp = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["33.1", "33.2", "33.3"]) && s.closingNetMinor < 0,
      "CREDIT_NET"
    );
    const impostosDiferidos = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["34.1.9"]) && s.closingNetMinor < 0,
      "CREDIT_NET"
    );
    const provisoesPensoes = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["39.1"]) && s.closingNetMinor < 0,
      "CREDIT_NET"
    );
    const provisoesRiscos = sumByPredicate(
      snaps,
      (s) =>
        matchesAnyPrefix(s.code, ["39"]) &&
        !matchesAnyPrefix(s.code, ["39.1"]) &&
        s.closingNetMinor < 0,
      "CREDIT_NET"
    );
    const outrosPnc = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["37.1.9"]) && s.closingNetMinor < 0,
      "CREDIT_NET"
    );

    // PASSIVO CORRENTE (sem compensação com saldos devedores)
    const contasPagar = sumByPredicate(
      snaps,
      (s) =>
        s.classCode === "3" &&
        !matchesAnyPrefix(s.code, ["33", "34.1.9", "37.1.9", "37.5", "37.6", "38", "39"]) &&
        s.closingNetMinor < 0,
      "CREDIT_NET"
    );
    const emprestimosCp = sumByPredicate(
      snaps,
      (s) =>
        ((matchesAnyPrefix(s.code, ["33"]) && !matchesAnyPrefix(s.code, ["33.1", "33.2", "33.3"])) ||
          (s.classCode === "4" && !matchesAnyPrefix(s.code, ["49"]))) &&
        s.closingNetMinor < 0,
      "CREDIT_NET"
    );
    const outrosPassCorrentes = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["37.5", "37.6"]) && s.closingNetMinor < 0,
      "CREDIT_NET"
    );

    const totalAnc =
      imobCorp.total + imobIncorp.total + invFiliais.total + outrosAtvFin.total + outrosAnc.total;
    const totalAc =
      existencias.total + contasReceber.total + disponibilidades.total + outrosAtvCorrentes.total;
    const totalActivo = totalAnc + totalAc;

    const totalCp = capital.total + reservas.total + resultadosTransitados.total + resultadoLiquido.total;
    const totalPnc =
      emprestimosMlp.total +
      impostosDiferidos.total +
      provisoesPensoes.total +
      provisoesRiscos.total +
      outrosPnc.total;
    const totalPc = contasPagar.total + emprestimosCp.total + outrosPassCorrentes.total;
    const totalPassivo = totalPnc + totalPc;
    const totalCpPassivo = totalCp + totalPassivo;

    return {
      imobCorp,
      imobIncorp,
      invFiliais,
      outrosAtvFin,
      outrosAnc,
      existencias,
      contasReceber,
      disponibilidades,
      outrosAtvCorrentes,
      capital,
      reservas,
      resultadosTransitados,
      resultadoLiquido,
      emprestimosMlp,
      impostosDiferidos,
      provisoesPensoes,
      provisoesRiscos,
      outrosPnc,
      contasPagar,
      emprestimosCp,
      outrosPassCorrentes,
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
    makeLine("ANC", "ACTIVOS NÃO CORRENTES", emptyAgg(c.totalAnc), emptyAgg(p.totalAnc), { isSectionHeader: true }),
    makeLine("ANC.1", "Imobilizações corpóreas (líquidas de amortizações)", c.imobCorp, p.imobCorp, { noteRef: "Nota 4" }),
    makeLine("ANC.2", "Imobilizações incorpóreas (líquidas de amortizações)", c.imobIncorp, p.imobIncorp, { noteRef: "Nota 5" }),
    makeLine("ANC.3", "Investimentos em subsidiárias e associadas", c.invFiliais, p.invFiliais, { noteRef: "Nota 6" }),
    makeLine("ANC.4", "Outros activos financeiros", c.outrosAtvFin, p.outrosAtvFin, { noteRef: "Nota 7" }),
    makeLine("ANC.5", "Outros activos não correntes", c.outrosAnc, p.outrosAnc, { noteRef: "Nota 9" }),
    makeLine("ANC.TOT", "Total do Activo Não Corrente", emptyAgg(c.totalAnc), emptyAgg(p.totalAnc), { isSubtotal: true }),

    makeLine("AC", "ACTIVOS CORRENTES", emptyAgg(c.totalAc), emptyAgg(p.totalAc), { isSectionHeader: true }),
    makeLine("AC.1", "Existências (líquidas de provisões)", c.existencias, p.existencias, { noteRef: "Nota 8" }),
    makeLine("AC.2", "Contas a receber (clientes, Estado, pessoal e outros devedores)", c.contasReceber, p.contasReceber, { noteRef: "Nota 9" }),
    makeLine("AC.3", "Disponibilidades (caixa, depósitos e títulos negociáveis)", c.disponibilidades, p.disponibilidades, { noteRef: "Nota 10" }),
    makeLine("AC.4", "Outros activos correntes (encargos a repartir)", c.outrosAtvCorrentes, p.outrosAtvCorrentes, { noteRef: "Nota 11" }),
    makeLine("AC.TOT", "Total do Activo Corrente", emptyAgg(c.totalAc), emptyAgg(p.totalAc), { isSubtotal: true }),
    makeLine("ACTIVO", "TOTAL DO ACTIVO", emptyAgg(c.totalActivo), emptyAgg(p.totalActivo), { isTotal: true }),

    makeLine("CP", "CAPITAL PRÓPRIO", emptyAgg(c.totalCp), emptyAgg(p.totalCp), { isSectionHeader: true }),
    makeLine("CP.1", "Capital (social, quotas próprias, prémios e prestações)", c.capital, p.capital, { noteRef: "Nota 12" }),
    makeLine("CP.2", "Reservas (legais, reavaliação e livres)", c.reservas, p.reservas, { noteRef: "Nota 13" }),
    makeLine("CP.3", "Resultados transitados", c.resultadosTransitados, p.resultadosTransitados, { noteRef: "Nota 14" }),
    makeLine("CP.4", "Resultado líquido do exercício", c.resultadoLiquido, p.resultadoLiquido, { noteRef: "Nota 35" }),
    makeLine("CP.TOT", "Total do Capital Próprio", emptyAgg(c.totalCp), emptyAgg(p.totalCp), { isSubtotal: true }),

    makeLine("PNC", "PASSIVO NÃO CORRENTE", emptyAgg(c.totalPnc), emptyAgg(p.totalPnc), { isSectionHeader: true }),
    makeLine("PNC.1", "Empréstimos de médio e longo prazos", c.emprestimosMlp, p.emprestimosMlp, { noteRef: "Nota 15" }),
    makeLine("PNC.2", "Impostos diferidos", c.impostosDiferidos, p.impostosDiferidos, { noteRef: "Nota 16" }),
    makeLine("PNC.3", "Provisões para pensões", c.provisoesPensoes, p.provisoesPensoes, { noteRef: "Nota 17" }),
    makeLine("PNC.4", "Provisões para outros riscos e encargos", c.provisoesRiscos, p.provisoesRiscos, { noteRef: "Nota 18" }),
    makeLine("PNC.5", "Outros passivos não correntes", c.outrosPnc, p.outrosPnc, { noteRef: "Nota 19" }),
    makeLine("PNC.TOT", "Total do Passivo Não Corrente", emptyAgg(c.totalPnc), emptyAgg(p.totalPnc), { isSubtotal: true }),

    makeLine("PC", "PASSIVO CORRENTE", emptyAgg(c.totalPc), emptyAgg(p.totalPc), { isSectionHeader: true }),
    makeLine("PC.1", "Contas a pagar (fornecedores, Estado, pessoal e clientes credores)", c.contasPagar, p.contasPagar, { noteRef: "Nota 20" }),
    makeLine("PC.2", "Empréstimos de curto prazo, parte corrente e descobertos", c.emprestimosCp, p.emprestimosCp, { noteRef: "Nota 15" }),
    makeLine("PC.3", "Outros passivos correntes (encargos a pagar e proveitos a repartir)", c.outrosPassCorrentes, p.outrosPassCorrentes, { noteRef: "Nota 21" }),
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
      outrosAncMinor: c.outrosAnc.total,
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
    const outrosProvOp = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["63"]), "PERIOD_CREDIT_NET");
    const varProd = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["64"]), "PERIOD_CREDIT_NET");
    const trabPropria = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["65"]), "PERIOD_CREDIT_NET");
    const cmvmc = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["71"]), "PERIOD_DEBIT_NET");
    const pessoal = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["72"]), "PERIOD_DEBIT_NET");
    const amortizacoes = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["73"]), "PERIOD_DEBIT_NET");
    const outrosCustosOp = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["75"]), "PERIOD_DEBIT_NET");
    const finProv66 = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["66"]), "PERIOD_CREDIT_NET");
    const finCust76 = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["76"]), "PERIOD_DEBIT_NET");
    const filProv67 = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["67"]), "PERIOD_CREDIT_NET");
    const filCust77 = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["77"]), "PERIOD_DEBIT_NET");
    const nopProv68 = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["68"]), "PERIOD_CREDIT_NET");
    const nopCust78 = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["78"]), "PERIOD_DEBIT_NET");
    const extProv69 = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["69"]), "PERIOD_CREDIT_NET");
    const extCust79 = sumByPredicate(snaps, (s) => matchesAnyPrefix(s.code, ["79"]), "PERIOD_DEBIT_NET");
    const impostoCorr = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["87"]) && !matchesAnyPrefix(s.code, ["87.2"]),
      "PERIOD_DEBIT_NET"
    );
    const impostoExt = sumByPredicate(
      snaps,
      (s) => matchesAnyPrefix(s.code, ["87.2"]),
      "PERIOD_DEBIT_NET"
    );

    const volumeNegocios = vendas.total + servicos.total;
    const totalProvOp = volumeNegocios + outrosProvOp.total + varProd.total + trabPropria.total;
    const margemBruta = volumeNegocios - cmvmc.total;
    const ebit = totalProvOp - cmvmc.total - pessoal.total - amortizacoes.total - outrosCustosOp.total;
    const ebitda = ebit + amortizacoes.total;
    const resFin = finProv66.total - finCust76.total;
    const resFil = filProv67.total - filCust77.total;
    const resNop = nopProv68.total - nopCust78.total;
    const rai = ebit + resFin + resFil + resNop;
    const resExtLiq = extProv69.total - extCust79.total - impostoExt.total;
    const impostoLucroTotal = impostoCorr.total + impostoExt.total;
    const rl = rai - impostoCorr.total + resExtLiq;

    return {
      vendas,
      servicos,
      outrosProvOp,
      varProd,
      trabPropria,
      cmvmc,
      pessoal,
      amortizacoes,
      outrosCustosOp,
      finProv66,
      finCust76,
      filProv67,
      filCust77,
      nopProv68,
      nopCust78,
      extProv69,
      extCust79,
      impostoCorr,
      impostoExt,
      volumeNegocios,
      totalProvOp,
      margemBruta,
      ebit,
      ebitda,
      resFin,
      resFil,
      resNop,
      resExtLiq,
      rai,
      impostoLucroTotal,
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
          makeLine("DR.61", "Vendas de mercadorias e produtos", c.vendas, p.vendas, { noteRef: "Nota 22" }),
          makeLine("DR.62", "Prestações de serviços", c.servicos, p.servicos, { noteRef: "Nota 23" }),
          makeLine("DR.63", "Outros proveitos operacionais e subsídios", c.outrosProvOp, p.outrosProvOp, { noteRef: "Nota 24" }),
          makeLine("DR.64", "Variações nos produtos acabados e em vias de fabrico", c.varProd, p.varProd, { noteRef: "Nota 25" }),
          makeLine("DR.65", "Trabalhos para a própria empresa", c.trabPropria, p.trabPropria, { noteRef: "Nota 26" }),
          makeLine("DR.71", "(-) Custo das mercadorias vendidas e matérias consumidas", agg(-c.cmvmc.total, c.cmvmc.accountIds, c.cmvmc.accountCodes), agg(-p.cmvmc.total, p.cmvmc.accountIds, p.cmvmc.accountCodes), { noteRef: "Nota 27" }),
          makeLine("DR.72", "(-) Custos com o pessoal", agg(-c.pessoal.total, c.pessoal.accountIds, c.pessoal.accountCodes), agg(-p.pessoal.total, p.pessoal.accountIds, p.pessoal.accountCodes), { noteRef: "Nota 28" }),
          makeLine("DR.73", "(-) Amortizações e reintegrações", agg(-c.amortizacoes.total, c.amortizacoes.accountIds, c.amortizacoes.accountCodes), agg(-p.amortizacoes.total, p.amortizacoes.accountIds, p.amortizacoes.accountCodes), { noteRef: "Nota 29" }),
          makeLine("DR.75", "(-) Outros custos e perdas operacionais", agg(-c.outrosCustosOp.total, c.outrosCustosOp.accountIds, c.outrosCustosOp.accountCodes), agg(-p.outrosCustosOp.total, p.outrosCustosOp.accountIds, p.outrosCustosOp.accountCodes), { noteRef: "Nota 30" }),
          makeLine("DR.EBITDA", "EBITDA (Resultados Operacionais antes de Amortizações)", agg(c.ebitda), agg(p.ebitda), { isSubtotal: true }),
          makeLine("DR.EBIT", "Resultados Operacionais (EBIT)", agg(c.ebit), agg(p.ebit), { isSubtotal: true }),
          makeLine("DR.FIN", "Resultados financeiros líquidos (66 - 76)", agg(c.resFin, [...c.finProv66.accountIds, ...c.finCust76.accountIds], [...c.finProv66.accountCodes, ...c.finCust76.accountCodes]), agg(p.resFin), { noteRef: "Nota 31" }),
          makeLine("DR.FIL", "Resultados de filiais e associadas (67 - 77)", agg(c.resFil, [...c.filProv67.accountIds, ...c.filCust77.accountIds], [...c.filProv67.accountCodes, ...c.filCust77.accountCodes]), agg(p.resFil), { noteRef: "Nota 32" }),
          makeLine("DR.NOP", "Resultados não operacionais (68 - 78)", agg(c.resNop, [...c.nopProv68.accountIds, ...c.nopCust78.accountIds], [...c.nopProv68.accountCodes, ...c.nopCust78.accountCodes]), agg(p.resNop), { noteRef: "Nota 33" }),
          makeLine("DR.RAI", "Resultados Antes de Impostos (RAI)", agg(c.rai), agg(p.rai), { isSubtotal: true }),
          makeLine("DR.87", "(-) Imposto sobre o rendimento — actividades correntes", agg(-c.impostoCorr.total, c.impostoCorr.accountIds, c.impostoCorr.accountCodes), agg(-p.impostoCorr.total, p.impostoCorr.accountIds, p.impostoCorr.accountCodes), { noteRef: "Nota 35" }),
          makeLine("DR.EXT", "Resultados extraordinários líquidos (69 - 79 - 87.2)", agg(c.resExtLiq, [...c.extProv69.accountIds, ...c.extCust79.accountIds, ...c.impostoExt.accountIds], [...c.extProv69.accountCodes, ...c.extCust79.accountCodes, ...c.impostoExt.accountCodes]), agg(p.resExtLiq), { noteRef: "Nota 34" }),
          makeLine("DR.RL", "RESULTADO LÍQUIDO DO EXERCÍCIO", agg(c.rl), agg(p.rl), { isTotal: true }),
        ]
      : [
          makeLine("DRF.VN", "Vendas e prestações de serviços", agg(c.volumeNegocios, [...c.vendas.accountIds, ...c.servicos.accountIds], [...c.vendas.accountCodes, ...c.servicos.accountCodes]), agg(p.volumeNegocios), { noteRef: "Nota 22" }),
          makeLine("DRF.CMV", "(-) Custo das vendas", agg(-c.cmvmc.total, c.cmvmc.accountIds, c.cmvmc.accountCodes), agg(-p.cmvmc.total), { noteRef: "Nota 27" }),
          makeLine("DRF.MB", "Margem Bruta", agg(c.margemBruta), agg(p.margemBruta), { isSubtotal: true }),
          makeLine("DRF.OP", "Outros proveitos operacionais, variações e trabalhos próprios", agg(c.outrosProvOp.total + c.varProd.total + c.trabPropria.total), agg(p.outrosProvOp.total + p.varProd.total + p.trabPropria.total), { noteRef: "Nota 24" }),
          makeLine("DRF.ADM", "(-) Custos administrativos, pessoal, distribuição e amortizações", agg(-(c.pessoal.total + c.amortizacoes.total + c.outrosCustosOp.total), [...c.pessoal.accountIds, ...c.amortizacoes.accountIds, ...c.outrosCustosOp.accountIds], [...c.pessoal.accountCodes, ...c.amortizacoes.accountCodes, ...c.outrosCustosOp.accountCodes]), agg(-(p.pessoal.total + p.amortizacoes.total + p.outrosCustosOp.total)), { noteRef: "Nota 28" }),
          makeLine("DRF.EBIT", "Resultados Operacionais", agg(c.ebit), agg(p.ebit), { isSubtotal: true }),
          makeLine("DRF.FIN", "Resultados financeiros líquidos", agg(c.resFin), agg(p.resFin), { noteRef: "Nota 31" }),
          makeLine("DRF.FIL", "Resultados de filiais e associadas", agg(c.resFil), agg(p.resFil), { noteRef: "Nota 32" }),
          makeLine("DRF.NOP", "Resultados não operacionais", agg(c.resNop), agg(p.resNop), { noteRef: "Nota 33" }),
          makeLine("DRF.87", "(-) Imposto sobre o rendimento — correntes", agg(-c.impostoCorr.total, c.impostoCorr.accountIds, c.impostoCorr.accountCodes), agg(-p.impostoCorr.total), { noteRef: "Nota 35" }),
          makeLine("DRF.EXT", "Resultados extraordinários líquidos", agg(c.resExtLiq), agg(p.resExtLiq), { noteRef: "Nota 34" }),
          makeLine("DRF.RL", "RESULTADO LÍQUIDO DO EXERCÍCIO", agg(c.rl), agg(p.rl), { isTotal: true }),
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
      totalProveitosOperacionaisMinor: c.totalProvOp,
      margemBrutaMinor: c.margemBruta,
      ebitdaMinor: c.ebitda,
      ebitMinor: c.ebit,
      raiMinor: c.rai,
      impostoLucroMinor: c.impostoLucroTotal,
      resultadoLiquidoMinor: c.rl,
      pessoalMinor: c.pessoal.total,
      margemLiquidaPct:
        c.volumeNegocios > 0 ? Math.round((c.rl / c.volumeNegocios) * 10000) / 100 : null,
    },
  };
}

const CASH_EQUIV_PREFIXES = ["42", "43", "44", "45", "48"];

function isCashEquivCode(code: string): boolean {
  return matchesAnyPrefix(code, CASH_EQUIV_PREFIXES);
}

/**
 * 3. Demonstração de Fluxos de Caixa (DFC) — Método Directo e Indirecto (Decreto n.º 82/01)
 * - Caixa e equivalentes: contas 42, 43, 44, 45 e 48 (Nota 47)
 * - Comparativo real N vs N-1
 * - Reconciliação algébrica exacta no Método Indirecto (diff = 0)
 * - Classificação multi-linha exacta no Método Directo (IVA liquidado/dedutível acompanha a operação)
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

  const [curSnaps, priSnaps, curNoClose, priNoClose] = await Promise.all([
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.startDate, ctxRange.endDate),
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.priorStartDate, ctxRange.priorEndDate),
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.startDate, ctxRange.endDate, {
      excludeClosingEntries: true,
    }),
    getAccountBalanceSnapshots(db, ctx.workspace.id, params.companyId, ctxRange.priorStartDate, ctxRange.priorEndDate, {
      excludeClosingEntries: true,
    }),
  ]);

  const cashSnaps = curSnaps.filter((s) => isCashEquivCode(s.code));
  const openingCashMinor = cashSnaps.reduce((s, a) => s + a.openingNetMinor, 0);
  const closingCashMinor = cashSnaps.reduce((s, a) => s + a.closingNetMinor, 0);
  const netCashVariationMinor = closingCashMinor - openingCashMinor;

  const priCashSnaps = priSnaps.filter((s) => isCashEquivCode(s.code));
  const priOpeningCashMinor = priCashSnaps.reduce((s, a) => s + a.openingNetMinor, 0);
  const priClosingCashMinor = priCashSnaps.reduce((s, a) => s + a.closingNetMinor, 0);
  const priNetCashVariationMinor = priClosingCashMinor - priOpeningCashMinor;

  const cashBreakdown = cashSnaps
    .filter((s) => s.openingNetMinor !== 0 || s.closingNetMinor !== 0 || s.periodDebitMinor !== 0 || s.periodCreditMinor !== 0)
    .map((s) => ({
      code: s.code,
      name: s.name,
      openingMinor: s.openingNetMinor,
      variationMinor: s.closingNetMinor - s.openingNetMinor,
      closingMinor: s.closingNetMinor,
    }))
    .sort((a, b) => comparePgcCodes(a.code, b.code));

  const cfLine = (
    code: string,
    label: string,
    curVal: number,
    priVal: number,
    extra: Partial<StatementLine> = {}
  ): StatementLine => {
    const { variationMinor, variationPct } = calcVar(curVal, priVal);
    return {
      code,
      label,
      currentMinor: curVal,
      priorMinor: priVal,
      variationMinor,
      variationPct,
      accountIds: [],
      accountCodes: [],
      ...extra,
    };
  };

  if (method === "INDIRECT") {
    const computeIndirect = (snaps: AccountBalanceSnapshot[], noCloseSnaps: AccountBalanceSnapshot[]) => {
      const delta = (pred: (s: AccountBalanceSnapshot) => boolean) =>
        snaps.filter(pred).reduce((sum, s) => sum + (s.closingNetMinor - s.openingNetMinor), 0);
      const periodDebit = (pred: (s: AccountBalanceSnapshot) => boolean) =>
        noCloseSnaps.filter(pred).reduce((sum, s) => sum + (s.periodDebitMinor - s.periodCreditMinor), 0);
      const periodCredit = (pred: (s: AccountBalanceSnapshot) => boolean) =>
        noCloseSnaps.filter(pred).reduce((sum, s) => sum + (s.periodCreditMinor - s.periodDebitMinor), 0);

      const rl = periodCredit(
        (s) => s.classCode === "6" || s.classCode === "7" || matchesAnyPrefix(s.code, ["82", "83", "84", "85", "86", "87"])
      );
      const impostoCorr = periodDebit((s) => matchesAnyPrefix(s.code, ["87"]) && !matchesAnyPrefix(s.code, ["87.2"]));
      const impostoExt = periodDebit((s) => matchesAnyPrefix(s.code, ["87.2"]));
      const impostoLucro = impostoCorr + impostoExt;
      const resExtAntesImp = periodCredit((s) => matchesAnyPrefix(s.code, ["69", "79"]));
      const resExt = resExtAntesImp - impostoExt;
      const rai = rl + impostoLucro - resExt;

      const amort = periodDebit((s) => matchesAnyPrefix(s.code, ["73", "76.4", "78.2"])) - periodCredit((s) => matchesAnyPrefix(s.code, ["68.2"]));
      const provisoesInv = periodDebit((s) => matchesAnyPrefix(s.code, ["76.5"])) - periodCredit((s) => matchesAnyPrefix(s.code, ["66.7"]));

      const varExistencias = -delta((s) => s.classCode === "2");
      const varClientes = -delta((s) => matchesAnyPrefix(s.code, ["31", "37.3", "37.4", "38"]));
      const varFornEstadoOutros = -delta(
        (s) =>
          s.classCode === "3" &&
          !matchesAnyPrefix(s.code, ["31", "33", "34.1", "37.1", "37.2", "37.3", "37.4", "38"])
      );
      const impostosLucrosPagos = -impostoLucro - delta((s) => matchesAnyPrefix(s.code, ["34.1"]));
      const fluxoOperacional =
        rai + amort + provisoesInv + varExistencias + varClientes + varFornEstadoOutros + impostosLucrosPagos + resExt;

      // Investimento (partição complementar de Classe 1, 37.1/37.2 e Classe 4 não-caixa)
      const amortCorp = periodDebit((s) => matchesAnyPrefix(s.code, ["73.1"]));
      const amortIncorp = periodDebit((s) => matchesAnyPrefix(s.code, ["73.2"]));
      const invCorp = -delta((s) => matchesAnyPrefix(s.code, ["11", "14.1", "14.7", "18.1", "37.1", "37.2"])) - amortCorp;
      const invIncorp = -delta((s) => matchesAnyPrefix(s.code, ["12", "14.2", "14.8", "18.2"])) - amortIncorp;
      const invFinOutros =
        -delta(
          (s) =>
            (s.classCode === "1" && !matchesAnyPrefix(s.code, ["11", "12", "14.1", "14.2", "14.7", "14.8", "18.1", "18.2"])) ||
            (s.classCode === "4" && !isCashEquivCode(s.code))
        ) -
        (amort - amortCorp - amortIncorp) -
        provisoesInv;
      const fluxoInvestimento = invCorp + invIncorp + invFinOutros;

      // Financiamento (empréstimos 33, capital/reservas Classe 5 e resultados transitados/dividendos)
      const finEmprestimos = -delta((s) => matchesAnyPrefix(s.code, ["33"]));
      const finCapital = -delta((s) => s.classCode === "5");
      const finDividendosOutros = -(
        delta((s) => matchesAnyPrefix(s.code, ["81", "89"])) +
        delta((s) => s.classCode === "6" || s.classCode === "7" || matchesAnyPrefix(s.code, ["82", "83", "84", "85", "86", "87", "88"])) +
        rl
      );
      const fluxoFinanciamento = finEmprestimos + finCapital + finDividendosOutros;

      const totalFluxos = fluxoOperacional + fluxoInvestimento + fluxoFinanciamento;
      return {
        rai,
        amort,
        provisoesInv,
        varExistencias,
        varClientes,
        varFornEstadoOutros,
        impostosLucrosPagos,
        resExt,
        fluxoOperacional,
        invCorp,
        invIncorp,
        invFinOutros,
        fluxoInvestimento,
        finEmprestimos,
        finCapital,
        finDividendosOutros,
        fluxoFinanciamento,
        totalFluxos,
      };
    };

    const c = computeIndirect(curSnaps, curNoClose);
    const p = computeIndirect(priSnaps, priNoClose);
    const diff = netCashVariationMinor - c.totalFluxos;

    return {
      statement: "CASH_FLOW_INDIRECT" as const,
      title: "Demonstração de Fluxos de Caixa — Método Indirecto (PGCA)",
      method,
      company: ctxRange.company,
      periodLabel: ctxRange.periodLabel,
      startDate: ctxRange.startDate,
      endDate: ctxRange.endDate,
      priorRange: `${ctxRange.priorStartDate} a ${ctxRange.priorEndDate}`,
      unit: params.unit ?? "AOA",
      cashBreakdown,
      lines: [
        cfLine("DFC.OP", "FLUXOS DE CAIXA DAS ACTIVIDADES OPERACIONAIS", c.fluxoOperacional, p.fluxoOperacional, { isSectionHeader: true }),
        cfLine("DFC.OP.1", "Resultado antes de impostos e rubricas extraordinárias", c.rai, p.rai),
        cfLine("DFC.OP.2", "(+) Amortizações e reintegrações (73 / 76.4 / 78.2)", c.amort, p.amort, { noteRef: "Nota 29" }),
        cfLine("DFC.OP.3", "(+) Provisões para aplicações financeiras (76.5 / 66.7)", c.provisoesInv, p.provisoesInv),
        cfLine("DFC.OP.4", "Variação de existências (Classe 2)", c.varExistencias, p.varExistencias, { noteRef: "Nota 8" }),
        cfLine("DFC.OP.5", "Variação de clientes e outros activos operacionais (31, 37.3, 37.4, 38)", c.varClientes, p.varClientes, { noteRef: "Nota 9" }),
        cfLine("DFC.OP.6", "Variação de fornecedores, Estado e outros passivos operacionais", c.varFornEstadoOutros, p.varFornEstadoOutros, { noteRef: "Nota 20" }),
        cfLine("DFC.OP.7", "Impostos sobre os lucros pagos (87 / 34.1)", c.impostosLucrosPagos, p.impostosLucrosPagos, { noteRef: "Nota 35" }),
        cfLine("DFC.OP.8", "Rubricas extraordinárias líquidas (69 / 79)", c.resExt, p.resExt, { noteRef: "Nota 34" }),
        cfLine("DFC.OP.TOT", "Caixa líquida proveniente das actividades operacionais", c.fluxoOperacional, p.fluxoOperacional, { isSubtotal: true }),

        cfLine("DFC.INV", "FLUXOS DE CAIXA DAS ACTIVIDADES DE INVESTIMENTO", c.fluxoInvestimento, p.fluxoInvestimento, { isSectionHeader: true }),
        cfLine("DFC.INV.1", "Imobilizações corpóreas (aquisições / alienações)", c.invCorp, p.invCorp, { noteRef: "Nota 4" }),
        cfLine("DFC.INV.2", "Imobilizações incorpóreas (aquisições / alienações)", c.invIncorp, p.invIncorp, { noteRef: "Nota 5" }),
        cfLine("DFC.INV.3", "Investimentos financeiros, filiais e títulos", c.invFinOutros, p.invFinOutros, { noteRef: "Notas 45, 46" }),
        cfLine("DFC.INV.TOT", "Caixa líquida usada nas actividades de investimento", c.fluxoInvestimento, p.fluxoInvestimento, { isSubtotal: true }),

        cfLine("DFC.FIN", "FLUXOS DE CAIXA DAS ACTIVIDADES DE FINANCIAMENTO", c.fluxoFinanciamento, p.fluxoFinanciamento, { isSectionHeader: true }),
        cfLine("DFC.FIN.1", "Empréstimos obtidos / (reembolsados) (33)", c.finEmprestimos, p.finEmprestimos, { noteRef: "Nota 15" }),
        cfLine("DFC.FIN.2", "Aumentos / (reduções) de capital e reservas (Classe 5)", c.finCapital, p.finCapital, { noteRef: "Nota 12" }),
        cfLine("DFC.FIN.3", "Dividendos pagos e outros movimentos de capital próprio (81/89)", c.finDividendosOutros, p.finDividendosOutros),
        cfLine("DFC.FIN.TOT", "Caixa líquida proveniente / usada no financiamento", c.fluxoFinanciamento, p.fluxoFinanciamento, { isSubtotal: true }),

        cfLine("DFC.VAR", "Aumento / (diminuição) líquido de caixa e equivalentes", c.totalFluxos, p.totalFluxos, { isTotal: true }),
        cfLine("DFC.OPEN", "Caixa e equivalentes no início do período", openingCashMinor, priOpeningCashMinor, { noteRef: "Notas 43, 47" }),
        cfLine("DFC.CLOSE", "Caixa e equivalentes no fim do período", closingCashMinor, priClosingCashMinor, { isTotal: true, noteRef: "Notas 43, 47" }),
      ],
      summary: {
        openingCashMinor,
        closingCashMinor,
        netCashVariationMinor,
        fluxoOperacionalMinor: c.fluxoOperacional,
        fluxoInvestimentoMinor: c.fluxoInvestimento,
        fluxoFinanciamentoMinor: c.fluxoFinanciamento,
        reconciliationDiffMinor: diff,
        isReconciled: diff === 0,
      },
    };
  }

  // Método Directo (multi-linha exacto): percorre cada contrapartida de lançamentos que tocam contas 42/43/44/45/48
  const computeDirectForRange = async (startDate: string, endDate: string) => {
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
          gte(journalEntries.entryDate, startDate),
          lte(journalEntries.entryDate, endDate)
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
    let jurosPagos = 0;
    let impostosLucrosPagos = 0;
    let extraOp = 0;
    let outrosOp = 0;
    let invCorpRec = 0;
    let invCorpPag = 0;
    let invIncorpRec = 0;
    let invIncorpPag = 0;
    let invFinRec = 0;
    let invFinPag = 0;
    let invSubJurosDiv = 0;
    let finCapitalRec = 0;
    let finCapitalPag = 0;
    let finEmpRec = 0;
    let finEmpPag = 0;
    let finDivPag = 0;
    let finSubs = 0;

    for (const entryLines of byEntry.values()) {
      const cashNet = entryLines
        .filter((l) => isCashEquivCode(l.code))
        .reduce((s, l) => s + l.d - l.c, 0);
      if (cashNet === 0) continue;

      const contras = entryLines.filter((l) => !isCashEquivCode(l.code));
      if (contras.length === 0) continue; // Transferência interna entre caixa/bancos

      const hasSaleLine = contras.some((l) => matchesAnyPrefix(l.code, ["61", "62"]));
      const hasPurchaseLine = contras.some((l) =>
        matchesAnyPrefix(l.code, ["21", "22", "23", "24", "25", "26", "27", "28", "71", "75"])
      );

      for (const l of contras) {
        const contrib = l.c - l.d; // positivo = entrada de caixa, negativo = saída de caixa
        if (contrib === 0) continue;
        const code = l.code;

        if (matchesAnyPrefix(code, ["11", "14.1", "14.7", "37.1", "37.2"])) {
          if (contrib > 0) invCorpRec += contrib;
          else invCorpPag += contrib;
        } else if (matchesAnyPrefix(code, ["12", "14.2", "14.8"])) {
          if (contrib > 0) invIncorpRec += contrib;
          else invIncorpPag += contrib;
        } else if (matchesAnyPrefix(code, ["13", "14.9", "41"])) {
          if (contrib > 0) invFinRec += contrib;
          else invFinPag += contrib;
        } else if (matchesAnyPrefix(code, ["63.4", "66.1", "66.4", "66.5", "67.1"])) {
          invSubJurosDiv += contrib;
        } else if (matchesAnyPrefix(code, ["51", "52", "53", "54", "55", "56", "57", "58", "59"])) {
          if (contrib > 0) finCapitalRec += contrib;
          else finCapitalPag += contrib;
        } else if (matchesAnyPrefix(code, ["33"])) {
          if (contrib > 0) finEmpRec += contrib;
          else finEmpPag += contrib;
        } else if (matchesAnyPrefix(code, ["81", "89"])) {
          finDivPag += contrib;
        } else if (matchesAnyPrefix(code, ["63.3"])) {
          finSubs += contrib;
        } else if (matchesAnyPrefix(code, ["34.1", "87"])) {
          impostosLucrosPagos += contrib;
        } else if (matchesAnyPrefix(code, ["76.1", "76.2", "76.3", "76.7", "77"])) {
          jurosPagos += contrib;
        } else if (matchesAnyPrefix(code, ["69", "79"])) {
          extraOp += contrib;
        } else if (
          matchesAnyPrefix(code, ["31", "61", "62"]) ||
          (matchesAnyPrefix(code, ["34.5.3"]) && hasSaleLine && contrib > 0)
        ) {
          recClientes += contrib;
        } else if (
          matchesAnyPrefix(code, ["32", "21", "22", "23", "24", "25", "26", "27", "28", "71", "75"]) ||
          (matchesAnyPrefix(code, ["34.5.2"]) && hasPurchaseLine && contrib < 0)
        ) {
          pagFornecedores += contrib;
        } else if (matchesAnyPrefix(code, ["36", "72"])) {
          pagPessoal += contrib;
        } else if (matchesAnyPrefix(code, ["34"])) {
          pagEstado += contrib;
        } else {
          outrosOp += contrib;
        }
      }
    }

    const fluxoOperacional =
      recClientes + pagFornecedores + pagPessoal + pagEstado + jurosPagos + impostosLucrosPagos + extraOp + outrosOp;
    const fluxoInvestimento =
      invCorpRec + invCorpPag + invIncorpRec + invIncorpPag + invFinRec + invFinPag + invSubJurosDiv;
    const fluxoFinanciamento = finCapitalRec + finCapitalPag + finEmpRec + finEmpPag + finDivPag + finSubs;
    const totalFluxos = fluxoOperacional + fluxoInvestimento + fluxoFinanciamento;

    return {
      recClientes,
      pagFornecedores,
      pagPessoal,
      pagEstado,
      jurosPagos,
      impostosLucrosPagos,
      extraOp,
      outrosOp,
      invCorpRec,
      invCorpPag,
      invIncorpRec,
      invIncorpPag,
      invFinRec,
      invFinPag,
      invSubJurosDiv,
      finCapitalRec,
      finCapitalPag,
      finEmpRec,
      finEmpPag,
      finDivPag,
      finSubs,
      fluxoOperacional,
      fluxoInvestimento,
      fluxoFinanciamento,
      totalFluxos,
    };
  };

  const [c, p] = await Promise.all([
    computeDirectForRange(ctxRange.startDate, ctxRange.endDate),
    computeDirectForRange(ctxRange.priorStartDate, ctxRange.priorEndDate),
  ]);
  const diff = netCashVariationMinor - c.totalFluxos;

  return {
    statement: "CASH_FLOW_DIRECT" as const,
    title: "Demonstração de Fluxos de Caixa — Método Directo (PGCA)",
    method,
    company: ctxRange.company,
    periodLabel: ctxRange.periodLabel,
    startDate: ctxRange.startDate,
    endDate: ctxRange.endDate,
    priorRange: `${ctxRange.priorStartDate} a ${ctxRange.priorEndDate}`,
    unit: params.unit ?? "AOA",
    cashBreakdown,
    lines: [
      cfLine("DFCD.OP", "FLUXOS DE CAIXA DAS ACTIVIDADES OPERACIONAIS", c.fluxoOperacional, p.fluxoOperacional, { isSectionHeader: true }),
      cfLine("DFCD.1", "Recebimentos (de caixa) de clientes e vendas a pronto", c.recClientes, p.recClientes),
      cfLine("DFCD.2", "Pagamentos (de caixa) a fornecedores e FSE", c.pagFornecedores, p.pagFornecedores),
      cfLine("DFCD.3", "Pagamentos ao pessoal", c.pagPessoal, p.pagPessoal),
      cfLine("DFCD.4", "Pagamentos / recebimentos do Estado (IVA, IRT e INSS)", c.pagEstado, p.pagEstado),
      cfLine("DFCD.5", "Juros e encargos bancários pagos", c.jurosPagos, p.jurosPagos),
      cfLine("DFCD.6", "Impostos sobre os lucros pagos (87 / 34.1)", c.impostosLucrosPagos, p.impostosLucrosPagos),
      cfLine("DFCD.7", "Outros recebimentos e pagamentos operacionais", c.outrosOp, p.outrosOp),
      cfLine("DFCD.8", "Fluxos de rubricas extraordinárias", c.extraOp, p.extraOp),
      cfLine("DFCD.OP.TOT", "Caixa líquida proveniente das actividades operacionais", c.fluxoOperacional, p.fluxoOperacional, { isSubtotal: true }),

      cfLine("DFCD.INV", "FLUXOS DE CAIXA DAS ACTIVIDADES DE INVESTIMENTO", c.fluxoInvestimento, p.fluxoInvestimento, { isSectionHeader: true }),
      cfLine("DFCD.INV.1", "Recebimentos de imobilizações corpóreas", c.invCorpRec, p.invCorpRec, { noteRef: "Nota 4" }),
      cfLine("DFCD.INV.2", "Pagamentos respeitantes a imobilizações corpóreas", c.invCorpPag, p.invCorpPag, { noteRef: "Nota 4" }),
      cfLine("DFCD.INV.3", "Recebimentos / pagamentos de imobilizações incorpóreas", c.invIncorpRec + c.invIncorpPag, p.invIncorpRec + p.invIncorpPag, { noteRef: "Nota 5" }),
      cfLine("DFCD.INV.4", "Recebimentos de investimentos financeiros e filiais", c.invFinRec, p.invFinRec, { noteRef: "Nota 45" }),
      cfLine("DFCD.INV.5", "Pagamentos de investimentos financeiros e filiais", c.invFinPag, p.invFinPag, { noteRef: "Nota 46" }),
      cfLine("DFCD.INV.6", "Subsídios a investimento, juros e dividendos recebidos", c.invSubJurosDiv, p.invSubJurosDiv),
      cfLine("DFCD.INV.TOT", "Caixa líquida usada nas actividades de investimento", c.fluxoInvestimento, p.fluxoInvestimento, { isSubtotal: true }),

      cfLine("DFCD.FIN", "FLUXOS DE CAIXA DAS ACTIVIDADES DE FINANCIAMENTO", c.fluxoFinanciamento, p.fluxoFinanciamento, { isSectionHeader: true }),
      cfLine("DFCD.FIN.1", "Aumentos de capital, prestações suplementares e reservas", c.finCapitalRec, p.finCapitalRec, { noteRef: "Nota 12" }),
      cfLine("DFCD.FIN.2", "Reduções de capital e prestações suplementares", c.finCapitalPag, p.finCapitalPag, { noteRef: "Nota 12" }),
      cfLine("DFCD.FIN.3", "Empréstimos obtidos (recebimentos)", c.finEmpRec, p.finEmpRec, { noteRef: "Nota 15" }),
      cfLine("DFCD.FIN.4", "Reembolso de empréstimos obtidos", c.finEmpPag, p.finEmpPag, { noteRef: "Nota 15" }),
      cfLine("DFCD.FIN.5", "Dividendos ou lucros pagos", c.finDivPag, p.finDivPag),
      cfLine("DFCD.FIN.6", "Subsídios à exploração e doações", c.finSubs, p.finSubs),
      cfLine("DFCD.FIN.TOT", "Caixa líquida proveniente / usada no financiamento", c.fluxoFinanciamento, p.fluxoFinanciamento, { isSubtotal: true }),

      cfLine("DFCD.VAR", "Aumento / (diminuição) líquido de caixa e equivalentes", c.totalFluxos, p.totalFluxos, { isTotal: true }),
      cfLine("DFCD.OPEN", "Caixa e equivalentes no início do período", openingCashMinor, priOpeningCashMinor, { noteRef: "Notas 43, 47" }),
      cfLine("DFCD.CLOSE", "Caixa e equivalentes no fim do período", closingCashMinor, priClosingCashMinor, { isTotal: true, noteRef: "Notas 43, 47" }),
    ],
    summary: {
      openingCashMinor,
      closingCashMinor,
      netCashVariationMinor,
      fluxoOperacionalMinor: c.fluxoOperacional,
      fluxoInvestimentoMinor: c.fluxoInvestimento,
      fluxoFinanciamentoMinor: c.fluxoFinanciamento,
      reconciliationDiffMinor: diff,
      isReconciled: diff === 0,
    },
  };
}

export interface GeneratedFinancialNote {
  noteNumber: number;
  title: string;
  pgcaRef: string;
  ifrsRefs: string[];
  category: FinancialNoteCategory;
  hasActivity: boolean;
  isMaterial: boolean;
  isCustomized: boolean;
  autoContent: string;
  editedContent: string;
  effectiveContent: string;
  tables: NoteTable[];
  version: number;
  updatedAt: Date | null;
}

/**
 * 4. Notas às Contas Oficiais PGCA (Notas 1 a 49 — Decreto n.º 82/01
 *    e Notas 50 a 52 Complementares IAS/IFRS quando framework="PGCA_IFRS").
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
    dfc,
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
    getCashFlowReport(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      fiscalYear: params.fiscalYear,
      method: "INDIRECT",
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

  const rai = dr.summary.raiMinor;
  const impostoLucro = dr.summary.impostoLucroMinor;

  const latestUsdRate = fxRows.filter((r) => r.currencyCode === "USD").sort((a, b) => b.rateDate.localeCompare(a.rateDate))[0] ?? null;
  const latestEurRate = fxRows.filter((r) => r.currencyCode === "EUR").sort((a, b) => b.rateDate.localeCompare(a.rateDate))[0] ?? null;

  const allSpecs = buildPgcOfficialNoteSpecs({
    company: {
      name: co.name,
      nif: co.nif,
      address: co.address ?? null,
      municipality: co.municipality ?? null,
      city: co.city ?? null,
      province: co.province ?? null,
      caePrincipal: co.caePrincipal ?? null,
      regimeIva: co.regimeIva,
      regimeImpostoIndustrial: co.regimeImpostoIndustrial,
      aipexZone: co.aipexZone ?? null,
      grandeContribuinte: Boolean(co.grandeContribuinte),
      accountantName: co.accountantName ?? null,
      ocpcaNumber: co.ocpcaNumber ?? null,
      defaultCurrency: co.defaultCurrency,
    },
    periodLabel: bs.periodLabel,
    startDate: bs.startDate,
    endDate: bs.endDate,
    fiscalYear,
    framework,
    curSnaps,
    priSnaps,
    findBs,
    findBsPri,
    findDr,
    findDrPri,
    totalActivoMinor: bs.summary.totalActivoMinor,
    proveitosOperacionaisMinor: dr.summary.totalProveitosOperacionaisMinor,
    raiMinor: rai,
    impostoLucroMinor: impostoLucro,
    resultadoLiquidoMinor: dr.summary.resultadoLiquidoMinor,
    pessoalMinor: dr.summary.pessoalMinor,
    volumeNegociosMinor: dr.summary.volumeNegociosMinor,
    assetsCount: assets.length,
    totalAcquisitionCost,
    totalAccumDepr,
    totalExcessDepr,
    totalLossRemaining,
    invItemsCount: invRows.length,
    totalInvCatalogMinor,
    customersCount: parties.filter((p) => p.kind !== "SUPPLIER").length,
    suppliersCount: parties.filter((p) => p.kind !== "CUSTOMER").length,
    activeEmployeesCount: activeEmployees.length,
    payrollGrossSum,
    payrollIrtSum,
    payrollInssSum,
    totalWithholdings,
    indFilingCollectedMinor: indFiling ? Number(indFiling.collectedTaxMinor) : null,
    latestUsdRate: latestUsdRate
      ? { rateToAoaMicro: latestUsdRate.rateToAoaMicro, rateDate: latestUsdRate.rateDate }
      : null,
    latestEurRate: latestEurRate
      ? { rateToAoaMicro: latestEurRate.rateToAoaMicro, rateDate: latestEurRate.rateDate }
      : null,
    cashFlowSummary: dfc.summary,
    cashBreakdown: dfc.cashBreakdown,
  });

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
      isMaterial: spec.isMaterial || isCustomized,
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
  if (input.noteNumber < 1 || input.noteNumber > 52) {
    throw new ValidationError("O número da nota deve estar entre 1 e 52 (PGCA 1–49, IAS/IFRS 50–52).");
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
 * Exportadores PDF pronto a assinar, Word (.docx) editável, Excel (.xlsx) e CSV para Demonstrações Financeiras
 */
export async function exportFinancialStatementFile(params: {
  title: string;
  company: { name: string; nif: string; accountantName?: string; ocpcaNumber?: string; softwareValidationNumber?: string };
  periodLabel: string;
  unit: "AOA" | "THOUSANDS";
  lines: StatementLine[];
  format: "pdf" | "xlsx" | "csv" | "docx";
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

  if (params.format === "docx") {
    const docxBuffer = generateDocxBuffer({
      title: params.title,
      subtitle: `Unidade monetária: ${params.unit === "THOUSANDS" ? "Milhares de Kwanzas (mKz)" : "Kwanzas (AOA/Kz)"} · Modelo PGCA (Decreto n.º 82/01)`,
      companyName: params.company.name,
      companyNif: params.company.nif,
      periodLabel: params.periodLabel,
      sections: sections as DocxSection[],
    });
    return {
      buffer: docxBuffer,
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename: `${safeBase}.docx`,
    };
  }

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

function buildNoteTablePdfSection(tbl: NoteTable): PdfSection {
  if (tbl.columns && tbl.columns.length > 0 && tbl.matrixRows && tbl.matrixRows.length > 0) {
    const colCount = tbl.columns.length;
    const labelW = colCount === 5 ? 195 : 175;
    const remaining = 515 - labelW;
    const otherCount = Math.max(1, colCount - 1);
    const otherW = Math.floor(remaining / otherCount);
    const widths = tbl.columns.map((_, i) =>
      i === 0 ? labelW : i === colCount - 1 ? 515 - labelW - otherW * (otherCount - 1) : otherW
    );
    return {
      type: "table",
      columns: tbl.columns.map((c, i) => ({
        header: c.label,
        width: widths[i],
        align: c.align ?? (c.isMoney ? "right" : "left"),
      })),
      rows: tbl.matrixRows.map((mr) => {
        const bold = Boolean(mr.isTotal || mr.isSection);
        return tbl.columns!.map((c) => {
          const val = mr[c.key];
          if (val === null || val === undefined || val === "") return { text: "", bold };
          if (c.isMoney && typeof val === "number") return { text: formatKz(val), bold };
          return { text: String(val), bold };
        });
      }),
    };
  }
  return {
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
  };
}

function buildNotesSections(notes: GeneratedFinancialNote[]): DocxSection[] {
  const sections: DocxSection[] = [];
  for (const n of notes) {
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
      if (tbl.columns && tbl.columns.length > 0 && tbl.matrixRows && tbl.matrixRows.length > 0) {
        sections.push({
          type: "paragraph",
          text: tbl.title,
        });
      }
      sections.push(buildNoteTablePdfSection(tbl));
    }
  }
  return sections;
}

/**
 * Exportação das Notas às Contas Oficiais (49 PGCA ou 52 PGCA + IAS/IFRS)
 * em PDF Assinável, Word (.docx) Editável, Excel (.xlsx) ou CSV.
 */
export async function exportFinancialNotesFile(params: {
  company: { name: string; nif: string; accountantName?: string; ocpcaNumber?: string };
  periodLabel: string;
  framework: "PGCA" | "PGCA_IFRS";
  notes: GeneratedFinancialNote[];
  filterMode?: "ALL" | "ACTIVE" | "MATERIAL";
  format: "pdf" | "xlsx" | "csv" | "docx";
}): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const filterMode = params.filterMode ?? "ALL";
  const selectedNotes =
    filterMode === "ACTIVE"
      ? params.notes.filter((n) => n.hasActivity || n.isCustomized)
      : filterMode === "MATERIAL"
      ? params.notes.filter((n) => n.isMaterial || n.isCustomized)
      : params.notes;

  const safeSlug = `notas-contas-${params.framework.toLowerCase()}-${params.periodLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32)}`;

  if (params.format === "csv") {
    const header = "Numero;Titulo;Categoria;Material;Ref_PGCA;Normas_IFRS;Versao;Conteudo\n";
    const rows = selectedNotes
      .map(
        (n) =>
          `${n.noteNumber};"${n.title.replace(/"/g, '""')}";${n.category};${n.isMaterial ? "SIM" : "NAO"};"${n.pgcaRef.replace(/"/g, '""')}";"${n.ifrsRefs.join(", ")}";${n.version};"${n.effectiveContent.replace(/\r?\n/g, " ").replace(/"/g, '""')}"`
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
        ? "Anexo às Demonstrações Financeiras — PGCA & IAS/IFRS (Notas 1–52)"
        : "Notas às Contas — PGCA Decreto n.º 82/01 (Notas 1–49)",
    ]);
    ws1Title.font = { name: "Arial", size: 13, bold: true, color: { argb: "FF1A73E8" } };
    ws1Title.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    ws1Title.height = 24;
    ws1.mergeCells(1, 1, 1, 7);
    const ws1Meta = ws1.addRow([
      `Entidade: ${params.company.name} · NIF: ${params.company.nif} · Período: ${params.periodLabel} · Notas incluídas: ${selectedNotes.length}`,
    ]);
    ws1Meta.font = { name: "Arial", size: 10, color: { argb: "FF5F6368" } };
    ws1Meta.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    ws1Meta.height = 18;
    ws1.mergeCells(2, 1, 2, 7);
    ws1.addRow([]);

    const hdr1 = ws1.addRow(["Nota", "Título", "Secção", "Referência PGCA", "Normas IAS/IFRS", "Versão", "Conteúdo"]);
    hdr1.height = 22;
    hdr1.eachCell((cell, colNumber) => {
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
      cell.alignment = {
        vertical: "middle",
        horizontal: colNumber === 1 || colNumber === 6 ? "center" : "left",
        wrapText: true,
      };
    });

    for (const n of selectedNotes) {
      const r = ws1.addRow([
        `Nota ${n.noteNumber}`,
        n.title,
        n.category,
        n.pgcaRef,
        n.ifrsRefs.join(", "),
        `v${n.version}`,
        n.effectiveContent,
      ]);
      r.eachCell((cell, colNumber) => {
        cell.font = { name: "Arial", size: 9.5, color: { argb: "FF202124" } };
        cell.alignment = {
          vertical: "top",
          horizontal: colNumber === 1 || colNumber === 6 ? "center" : "left",
          wrapText: true,
        };
      });
    }
    ws1.columns = [
      { width: 10 },
      { width: 32 },
      { width: 14 },
      { width: 22 },
      { width: 18 },
      { width: 8 },
      { width: 72 },
    ];

    const ws2 = wb.addWorksheet("Quadros Analíticos");
    const hdr2 = ws2.addRow(["Nota", "Quadro", "Conta / Rubrica", "Coluna 1 (Kz)", "Coluna 2 (Kz)", "Coluna 3 (Kz)", "Coluna 4 (Kz)"]);
    hdr2.height = 22;
    hdr2.eachCell((cell, colNumber) => {
      cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
      cell.alignment = {
        vertical: "middle",
        horizontal: colNumber >= 4 ? "right" : "left",
        wrapText: true,
      };
    });
    for (const n of selectedNotes) {
      for (const tbl of n.tables) {
        if (tbl.columns && tbl.columns.length > 0 && tbl.matrixRows && tbl.matrixRows.length > 0) {
          const hdrRow = ws2.addRow([
            `Nota ${n.noteNumber}`,
            tbl.title,
            ...tbl.columns.slice(0, 5).map((c) => c.label),
          ]);
          hdrRow.eachCell((c) => {
            c.font = { name: "Arial", size: 9.5, bold: true, color: { argb: "FF001D35" } };
            c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0F4F9" } };
          });
          for (const mr of tbl.matrixRows) {
            const vals = tbl.columns.slice(0, 5).map((col) => {
              const v = mr[col.key];
              if (v === null || v === undefined || v === "") return "";
              if (col.isMoney && typeof v === "number") return Number((v / 100).toFixed(2));
              return String(v);
            });
            const added = ws2.addRow([`Nota ${n.noteNumber}`, tbl.title, ...vals]);
            tbl.columns.slice(0, 5).forEach((col, ci) => {
              if (col.isMoney) added.getCell(3 + ci).numFmt = "#,##0.00";
            });
            added.eachCell({ includeEmpty: true }, (c, colNumber) => {
              c.font = {
                name: "Arial",
                size: 9.5,
                bold: Boolean(mr.isTotal || mr.isSection),
                color: { argb: mr.isSection ? "FF0B57D0" : "FF202124" },
              };
              c.alignment = {
                vertical: "middle",
                horizontal: colNumber >= 4 ? "right" : "left",
                wrapText: colNumber <= 3,
              };
              if (mr.isTotal) {
                c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F0FE" } };
              }
            });
          }
          continue;
        }
        for (const row of tbl.rows) {
          const added = ws2.addRow([
            `Nota ${n.noteNumber}`,
            tbl.title,
            `${row.code} — ${row.label}`,
            Number((row.currentMinor / 100).toFixed(2)),
            Number((row.priorMinor / 100).toFixed(2)),
            "",
            "",
          ]);
          added.getCell(4).numFmt = "#,##0.00";
          added.getCell(5).numFmt = "#,##0.00";
          added.eachCell({ includeEmpty: true }, (c, colNumber) => {
            c.font = {
              name: "Arial",
              size: 9.5,
              bold: Boolean(row.isTotal),
              color: { argb: "FF202124" },
            };
            c.alignment = {
              vertical: "middle",
              horizontal: colNumber >= 4 ? "right" : "left",
              wrapText: colNumber <= 3,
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
      { width: 42 },
      { width: 18 },
      { width: 18 },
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

  const sections: DocxSection[] = [
    ...buildNotesSections(selectedNotes),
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

  const docTitle =
    params.framework === "PGCA_IFRS"
      ? "Anexo às Demonstrações Financeiras (PGCA & IAS/IFRS)"
      : "Notas às Contas — PGCA (Decreto n.º 82/01)";
  const docSubtitle = `Notas oficiais (${selectedNotes.length} de ${params.notes.length}) geradas automaticamente a partir do razão contabilístico`;

  if (params.format === "docx") {
    const docxBuffer = generateDocxBuffer({
      title: docTitle,
      subtitle: docSubtitle,
      companyName: params.company.name,
      companyNif: params.company.nif,
      periodLabel: params.periodLabel,
      sections,
    });
    return {
      buffer: docxBuffer,
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename: `${safeSlug}.docx`,
    };
  }

  const pdfBuffer = generatePdfBuffer({
    title: docTitle,
    subtitle: docSubtitle,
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

/**
 * Exportação do Balancete Comparativo (N vs N-1) em PDF, Word (.docx), Excel (.xlsx) ou CSV.
 */
export async function exportComparativeTrialBalanceFile(params: {
  company: { name: string; nif: string; accountantName?: string; ocpcaNumber?: string };
  periodLabel: string;
  stage: "BEFORE_CLOSING" | "AFTER_CLOSING";
  rows: Array<{
    code: string;
    name: string;
    closingNetMinor: number;
    priorClosingNetMinor: number;
    variationMinor: number;
    variationPct: number | null;
  }>;
  format: "pdf" | "xlsx" | "csv" | "docx";
}): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const stageLabel = params.stage === "BEFORE_CLOSING" ? "Antes do Apuramento" : "Depois do Apuramento";
  const safeBase = `balancete-comparativo-${params.periodLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32)}`;

  if (params.format === "csv") {
    const header = "Codigo;Conta;Saldo_N;Saldo_N_1;Variacao;Variacao_Pct\n";
    const lines = params.rows
      .map(
        (r) =>
          `${r.code};"${r.name.replace(/"/g, '""')}";${(r.closingNetMinor / 100).toFixed(2)};${(r.priorClosingNetMinor / 100).toFixed(2)};${(r.variationMinor / 100).toFixed(2)};${r.variationPct ?? ""}`
      )
      .join("\n");
    return {
      buffer: Buffer.from("\uFEFF" + header + lines, "utf-8"),
      contentType: "text/csv; charset=utf-8",
      filename: `${safeBase}.csv`,
    };
  }

  if (params.format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "SOMAQUI · DISRUPTA";
    const ws = wb.addWorksheet("Balancete Comparativo");
    ws.addRow([`Balancete Comparativo (N vs N-1) — ${stageLabel}`]).font = {
      name: "Arial",
      size: 13,
      bold: true,
      color: { argb: "FF1A73E8" },
    };
    ws.mergeCells(1, 1, 1, 6);
    ws.addRow([`Entidade: ${params.company.name} · NIF: ${params.company.nif} · Período: ${params.periodLabel}`]);
    ws.mergeCells(2, 1, 2, 6);
    ws.addRow([]);
    const hdr = ws.addRow(["Código", "Conta PGCA", "Saldo N (Kz)", "Saldo N-1 (Kz)", "Variação (Kz)", "Var. %"]);
    hdr.eachCell((c, colNumber) => {
      c.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
      c.alignment = { vertical: "middle", horizontal: colNumber >= 3 ? "right" : "left" };
    });
    for (const r of params.rows) {
      const row = ws.addRow([
        r.code,
        r.name,
        Number((r.closingNetMinor / 100).toFixed(2)),
        Number((r.priorClosingNetMinor / 100).toFixed(2)),
        Number((r.variationMinor / 100).toFixed(2)),
        r.variationPct !== null ? `${r.variationPct}%` : "—",
      ]);
      row.getCell(3).numFmt = "#,##0.00";
      row.getCell(4).numFmt = "#,##0.00";
      row.getCell(5).numFmt = "#,##0.00";
    }
    ws.columns = [{ width: 12 }, { width: 42 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 10 }];
    const arr = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arr),
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${safeBase}.xlsx`,
    };
  }

  const sections: DocxSection[] = [
    {
      type: "table",
      columns: [
        { header: "Código", width: 65, align: "left" },
        { header: "Conta PGCA", width: 205, align: "left" },
        { header: "Saldo N", width: 92, align: "right" },
        { header: "Saldo N-1", width: 92, align: "right" },
        { header: "Var. %", width: 61, align: "right" },
      ],
      rows: params.rows.map((r) => [
        r.code,
        r.name,
        formatKz(r.closingNetMinor, { signed: true }),
        formatKz(r.priorClosingNetMinor, { signed: true }),
        r.variationPct !== null ? `${r.variationPct}%` : "—",
      ]),
    },
    {
      type: "signatures",
      signatures: [
        { role: "A Administração / Gerência", name: params.company.name, credential: `NIF: ${params.company.nif}` },
        {
          role: "O Contabilista Certificado",
          name: params.company.accountantName || "Contabilista Responsável",
          credential: params.company.ocpcaNumber ? `OCPCA n.º ${params.company.ocpcaNumber}` : "Inscrição OCPCA: ____",
        },
      ],
    },
  ];

  const title = `Balancete Comparativo (N vs N-1) — ${stageLabel}`;
  if (params.format === "docx") {
    return {
      buffer: generateDocxBuffer({
        title,
        subtitle: "Plano Geral de Contabilidade Angolano (Decreto n.º 82/01)",
        companyName: params.company.name,
        companyNif: params.company.nif,
        periodLabel: params.periodLabel,
        sections,
      }),
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename: `${safeBase}.docx`,
    };
  }
  return {
    buffer: generatePdfBuffer({
      title,
      subtitle: "Plano Geral de Contabilidade Angolano (Decreto n.º 82/01)",
      companyName: params.company.name,
      companyNif: params.company.nif,
      periodLabel: params.periodLabel,
      sections,
    }),
    contentType: "application/pdf",
    filename: `${safeBase}.pdf`,
  };
}

/**
 * Pacote Completo de Relatório & Contas (PGCA — Decreto n.º 82/01) num único ficheiro editável (.docx),
 * PDF (.pdf) ou Excel multi-folha (.xlsx): Balanço + DR + DFC (Directo e Indirecto) + DMCP + Notas (1–49 ou 1–52).
 */
export async function exportFullAnnualReportPackage(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    periodId?: string;
    fiscalYear?: number;
    framework?: "PGCA" | "PGCA_IFRS";
    filterMode?: "ALL" | "ACTIVE" | "MATERIAL";
    unit?: "AOA" | "THOUSANDS";
    format: "docx" | "pdf" | "xlsx";
  }
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const unit = params.unit ?? "AOA";
  const framework = params.framework ?? "PGCA";
  const filterMode = params.filterMode ?? "ALL";

  const [bs, dr, dfcDirect, dfcIndirect, dmcp, notesData] = await Promise.all([
    getBalanceSheetReport(db, ctx, { companyId: params.companyId, periodId: params.periodId, fiscalYear: params.fiscalYear, unit }),
    getIncomeStatementReport(db, ctx, { companyId: params.companyId, periodId: params.periodId, fiscalYear: params.fiscalYear, mode: "NATURE", unit }),
    getCashFlowReport(db, ctx, { companyId: params.companyId, periodId: params.periodId, fiscalYear: params.fiscalYear, method: "DIRECT", unit }),
    getCashFlowReport(db, ctx, { companyId: params.companyId, periodId: params.periodId, fiscalYear: params.fiscalYear, method: "INDIRECT", unit }),
    getEquityChangesReport(db, ctx, { companyId: params.companyId, periodId: params.periodId, fiscalYear: params.fiscalYear, unit }),
    getOrGenerateFinancialNotes(db, ctx, { companyId: params.companyId, periodId: params.periodId, fiscalYear: params.fiscalYear, framework }),
  ]);

  const selectedNotes =
    filterMode === "ACTIVE"
      ? notesData.notes.filter((n) => n.hasActivity || n.isCustomized)
      : filterMode === "MATERIAL"
      ? notesData.notes.filter((n) => n.isMaterial || n.isCustomized)
      : notesData.notes;

  const safeSlug = `relatorio-contas-pgca-${bs.company.nif}-${bs.periodLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24)}`;

  if (params.format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "SOMAQUI · DISRUPTA";
    wb.created = new Date();
    const divisor = unit === "THOUSANDS" ? 100_000 : 100;

    const addStatementSheet = (name: string, title: string, lines: StatementLine[]) => {
      const ws = wb.addWorksheet(name.slice(0, 31));
      ws.addRow([title]).font = { name: "Arial", size: 13, bold: true, color: { argb: "FF1A73E8" } };
      ws.mergeCells(1, 1, 1, 6);
      ws.addRow([`Entidade: ${bs.company.name} · NIF: ${bs.company.nif} · Período: ${bs.periodLabel}`]);
      ws.mergeCells(2, 1, 2, 6);
      ws.addRow([]);
      const hdr = ws.addRow(["Código", "Rubrica", "Nota", "Período N", "Período N-1", "Var. %"]);
      hdr.eachCell((c, colNumber) => {
        c.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
        c.alignment = { vertical: "middle", horizontal: colNumber >= 4 ? "right" : colNumber === 3 ? "center" : "left" };
      });
      for (const l of lines) {
        const r = ws.addRow([
          l.code,
          l.label,
          l.noteRef ?? "",
          l.isSectionHeader ? "" : Number((l.currentMinor / divisor).toFixed(2)),
          l.isSectionHeader ? "" : Number((l.priorMinor / divisor).toFixed(2)),
          l.variationPct !== null ? `${l.variationPct}%` : "—",
        ]);
        if (typeof r.getCell(4).value === "number") r.getCell(4).numFmt = "#,##0.00";
        if (typeof r.getCell(5).value === "number") r.getCell(5).numFmt = "#,##0.00";
        if (l.isTotal || l.isSubtotal || l.isSectionHeader) {
          r.eachCell((c) => {
            c.font = { name: "Arial", size: 10, bold: true, color: { argb: l.isSectionHeader ? "FF0B57D0" : "FF202124" } };
            c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: l.isTotal ? "FFE8F0FE" : "FFF0F4F9" } };
          });
        }
      }
      ws.columns = [{ width: 12 }, { width: 52 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 10 }];
    };

    addStatementSheet("Balanço", bs.title, bs.lines);
    addStatementSheet("DR Natureza", dr.title, dr.lines);
    addStatementSheet("DFC Directo", dfcDirect.title, dfcDirect.lines);
    addStatementSheet("DFC Indirecto", dfcIndirect.title, dfcIndirect.lines);
    addStatementSheet("DMCP", dmcp.title, dmcp.lines);

    const wsNotes = wb.addWorksheet("Notas às Contas");
    wsNotes.addRow(["Nota", "Título", "Referência PGCA", "Normas IAS/IFRS", "Conteúdo"]).eachCell((c) => {
      c.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A73E8" } };
    });
    for (const n of selectedNotes) {
      const row = wsNotes.addRow([`Nota ${n.noteNumber}`, n.title, n.pgcaRef, n.ifrsRefs.join(", "), n.effectiveContent]);
      row.eachCell((c) => {
        c.alignment = { vertical: "top", wrapText: true };
      });
    }
    wsNotes.columns = [{ width: 10 }, { width: 34 }, { width: 22 }, { width: 18 }, { width: 76 }];

    const arr = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arr),
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${safeSlug}.xlsx`,
    };
  }

  const linesToTable = (lines: StatementLine[]): DocxSection => ({
    type: "table",
    columns: [
      { header: "Rubrica", width: 223, align: "left" },
      { header: "Nota", width: 42, align: "center" },
      { header: "Período N", width: 98, align: "right" },
      { header: "Período N-1", width: 98, align: "right" },
      { header: "Var. %", width: 54, align: "right" },
    ],
    rows: lines.map((l) => {
      const bold = Boolean(l.isTotal || l.isSubtotal || l.isSectionHeader);
      return [
        { text: l.isSectionHeader ? l.label : `${l.code}  ${l.label}`, bold },
        { text: l.noteRef ?? "", bold },
        { text: l.isSectionHeader ? "" : formatScale(l.currentMinor, unit), bold },
        { text: l.isSectionHeader ? "" : formatScale(l.priorMinor, unit), bold },
        { text: l.variationPct !== null ? `${l.variationPct}%` : "—", bold },
      ];
    }),
  });

  const sections: DocxSection[] = [
    {
      type: "kpis",
      kpis: [
        { label: "Total do Activo", value: formatScale(bs.summary.totalActivoMinor, unit) },
        { label: "Capital Próprio", value: formatScale(bs.summary.totalCapitalProprioMinor, unit) },
        { label: "Volume de Negócios", value: formatScale(dr.summary.volumeNegociosMinor, unit) },
        { label: "Resultado Líquido", value: formatScale(dr.summary.resultadoLiquidoMinor, unit) },
      ],
    },
    { type: "heading", text: "1. Balanço Patrimonial (PGCA — Decreto n.º 82/01)" },
    linesToTable(bs.lines),
    { type: "heading", text: "2. Demonstração de Resultados por Natureza (PGCA)", pageBreakBefore: true },
    linesToTable(dr.lines),
    { type: "heading", text: "3. Demonstração de Fluxos de Caixa — Método Directo (PGCA)", pageBreakBefore: true },
    linesToTable(dfcDirect.lines),
    { type: "heading", text: "4. Demonstração de Fluxos de Caixa — Método Indirecto (PGCA)", pageBreakBefore: true },
    linesToTable(dfcIndirect.lines),
    { type: "heading", text: "5. Demonstração de Alterações no Capital Próprio (DMCP)", pageBreakBefore: true },
    linesToTable(dmcp.lines),
    {
      type: "heading",
      text:
        framework === "PGCA_IFRS"
          ? `6. Notas às Contas — PGCA & IAS/IFRS (${selectedNotes.length} notas)`
          : `6. Notas às Contas — PGCA Decreto n.º 82/01 (${selectedNotes.length} notas)`,
      pageBreakBefore: true,
    },
    ...buildNotesSections(selectedNotes),
    {
      type: "signatures",
      signatures: [
        { role: "A Administração / Gerência", name: bs.company.name, credential: `NIF: ${bs.company.nif}` },
        {
          role: "O Contabilista Certificado",
          name: bs.company.accountantName || "Contabilista Responsável",
          credential: bs.company.ocpcaNumber ? `OCPCA n.º ${bs.company.ocpcaNumber}` : "Inscrição OCPCA: ____",
        },
      ],
    },
  ];

  const title = "Relatório e Contas — PGCA (Decreto n.º 82/01)";
  const subtitle = `Unidade: ${unit === "THOUSANDS" ? "Milhares de Kwanzas (mKz)" : "Kwanzas (AOA/Kz)"} · Inclui Balanço, DR, DFC (Directo & Indirecto), DMCP e Notas às Contas`;

  if (params.format === "docx") {
    return {
      buffer: generateDocxBuffer({
        title,
        subtitle,
        companyName: bs.company.name,
        companyNif: bs.company.nif,
        periodLabel: bs.periodLabel,
        sections,
      }),
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename: `${safeSlug}.docx`,
    };
  }
  return {
    buffer: generatePdfBuffer({
      title,
      subtitle,
      companyName: bs.company.name,
      companyNif: bs.company.nif,
      periodLabel: bs.periodLabel,
      sections,
    }),
    contentType: "application/pdf",
    filename: `${safeSlug}.pdf`,
  };
}
