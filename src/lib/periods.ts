/**
 * Selecção inteligente do período contabilístico por omissão:
 * 1. Prioriza períodos `OPEN` que contenham a data actual (`todayIso`), dando preferência
 *    a períodos de calendário completo (mês/trimestre/ano inteiro >= 28 dias) sobre sub-intervalos.
 * 2. Caso contrário, escolhe o período `OPEN` mais recente de calendário completo (>= 28 dias).
 * 3. Caso contrário, escolhe o período `OPEN` mais recente; se não houver abertos, o mais recente global.
 */
export interface PeriodLike {
  id: string;
  companyId?: string;
  status: string;
  startDate: string;
  endDate: string;
}

function durationDays(startDate: string, endDate: string): number {
  const a = Date.parse(`${startDate}T00:00:00Z`);
  const b = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.round((b - a) / (24 * 60 * 60 * 1000)) + 1;
}

function isFullCalendarPeriod(p: PeriodLike): boolean {
  const days = durationDays(p.startDate, p.endDate);
  const startsOnFirst = p.startDate.endsWith("-01");
  return startsOnFirst && days >= 28;
}

export function pickDefaultPeriod<T extends PeriodLike>(
  periods: T[],
  companyId?: string,
  todayIso: string = new Date().toISOString().slice(0, 10)
): T | null {
  const filtered = companyId ? periods.filter((p) => p.companyId === companyId) : periods;
  if (filtered.length === 0) return null;

  const sortedByStartDesc = [...filtered].sort((a, b) =>
    b.startDate !== a.startDate
      ? b.startDate.localeCompare(a.startDate)
      : durationDays(b.startDate, b.endDate) - durationDays(a.startDate, a.endDate)
  );

  const open = sortedByStartDesc.filter((p) => p.status === "OPEN");
  if (open.length === 0) return sortedByStartDesc[0] ?? null;

  const containingToday = open.filter(
    (p) => p.startDate <= todayIso && todayIso <= p.endDate
  );
  if (containingToday.length > 0) {
    return containingToday.find(isFullCalendarPeriod) ?? containingToday[0];
  }

  return open.find(isFullCalendarPeriod) ?? open[0];
}

/**
 * Selecção inteligente do período por defeito nos Relatórios:
 * 1. Mês em curso (período que abrange `todayIso`), dando preferência a mês completo.
 * 2. Último mês fechado (`status === "CLOSED"` e `startDate <= todayIso`; senão o `CLOSED` mais recente).
 * 3. Período aberto mais recente que não esteja no futuro (`startDate <= todayIso`).
 * 4. Caso todos estejam no futuro, o mais próximo de `todayIso`.
 */
export function pickDefaultReportPeriod<T extends PeriodLike>(
  periods: T[],
  companyId?: string,
  todayIso: string = new Date().toISOString().slice(0, 10)
): T | null {
  const filtered = companyId ? periods.filter((p) => p.companyId === companyId) : periods;
  if (filtered.length === 0) return null;

  const sortedDesc = [...filtered].sort((a, b) =>
    b.startDate !== a.startDate
      ? b.startDate.localeCompare(a.startDate)
      : durationDays(b.startDate, b.endDate) - durationDays(a.startDate, a.endDate)
  );

  // 1. Mês em curso
  const current = sortedDesc.filter(
    (p) => p.startDate <= todayIso && todayIso <= p.endDate
  );
  if (current.length > 0) {
    return current.find(isFullCalendarPeriod) ?? current[0];
  }

  // 2. Último mês fechado (até hoje; fallback: qualquer fechado mais recente)
  const closedUpToToday = sortedDesc.filter(
    (p) => p.status === "CLOSED" && p.startDate <= todayIso
  );
  if (closedUpToToday.length > 0) {
    return closedUpToToday.find(isFullCalendarPeriod) ?? closedUpToToday[0];
  }
  const anyClosed = sortedDesc.filter((p) => p.status === "CLOSED");
  if (anyClosed.length > 0) {
    return anyClosed.find(isFullCalendarPeriod) ?? anyClosed[0];
  }

  // 3. Período aberto mais recente que não esteja no futuro (evita saltar para 2027 quando existe 2026)
  const openNotFuture = sortedDesc.filter(
    (p) => p.status === "OPEN" && p.startDate <= todayIso
  );
  if (openNotFuture.length > 0) {
    return openNotFuture.find(isFullCalendarPeriod) ?? openNotFuture[0];
  }

  // 4. Todos os períodos estão no futuro — escolher o mais próximo de hoje
  const sortedAsc = [...filtered].sort((a, b) =>
    a.startDate !== b.startDate
      ? a.startDate.localeCompare(b.startDate)
      : durationDays(b.startDate, b.endDate) - durationDays(a.startDate, a.endDate)
  );
  return sortedAsc.find(isFullCalendarPeriod) ?? sortedAsc[0];
}

export function getAvailablePeriodYears(periods: PeriodLike[]): number[] {
  const years = new Set<number>();
  for (const p of periods) {
    const y = Number(p.startDate.slice(0, 4));
    if (Number.isInteger(y) && y >= 1900 && y <= 2200) {
      years.add(y);
    }
  }
  return [...years].sort((a, b) => b - a);
}

export function getPeriodsForYear<T extends PeriodLike>(periods: T[], year: number): T[] {
  const prefix = `${year}-`;
  return periods
    .filter((p) => p.startDate.startsWith(prefix))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

const MONTH_LABELS_PT = [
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

export function formatPeriodMonthLabel(p: { name: string; startDate: string; status: string }): string {
  const mIdx = Number(p.startDate.slice(5, 7)) - 1;
  const monthName = mIdx >= 0 && mIdx < 12 ? MONTH_LABELS_PT[mIdx] : p.name;
  const suffix = p.status === "CLOSED" ? " (Fechado)" : "";
  return `${monthName}${suffix}`;
}
