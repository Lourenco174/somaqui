/**
 * Utilitários de formatação local (Angola: DD/MM/AAAA, pt-AO) e exportação CSV segura.
 */

export function formatDateAO(isoDate: string | Date | null | undefined): string {
  if (!isoDate) return "—";
  if (typeof isoDate === "string") {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
    if (match) {
      return `${match[3]}/${match[2]}/${match[1]}`;
    }
  }
  const d = typeof isoDate === "string" ? new Date(isoDate) : isoDate;
  if (Number.isNaN(d.getTime())) return "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTimeAO(isoDate: string | Date | null | undefined): string {
  if (!isoDate) return "—";
  const d = typeof isoDate === "string" ? new Date(isoDate) : isoDate;
  if (Number.isNaN(d.getTime())) return "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Prevenção contra CSV formula injection em folhas de cálculo (Excel/Calc)
  if (/^[=+\-@\t\r]/.test(str) && !/^-\d+(\.\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  if (/[",;\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Gera ficheiro CSV com BOM UTF-8 (\uFEFF) e delimitador ponto-e-vírgula (padrão Excel em português).
 */
export function buildCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const delimiter = ";";
  const lines = [
    headers.map(sanitizeCsvCell).join(delimiter),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(delimiter)),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "escritorio";
}
