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
