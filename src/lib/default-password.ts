export const MIN_PASSWORD_LENGTH = 4;

/**
 * Devolve a palavra-passe predefinida baseada no ano corrente em Angola (ex.: "2026", "2027").
 * Actualiza automaticamente na viragem do ano para que novos clientes e utilizadores
 * recebam o ano actual como senha inicial, podendo alterá-la livremente depois.
 */
export function getDefaultYearPassword(date: Date = new Date()): string {
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: "Africa/Luanda",
      year: "numeric",
    }).format(date);
    if (/^\d{4}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Fallback caso o ambiente não suporte timeZone
  }
  return String(date.getFullYear());
}
