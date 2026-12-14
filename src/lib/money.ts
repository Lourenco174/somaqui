/**
 * Precisão monetária em unidades menores (cêntimos de AOA / Kz).
 * 1,00 Kz = 100 cêntimos (armazenado como BIGINT em PostgreSQL).
 * Nunca utiliza aritmética binária de ponto flutuante (float) para cálculos contabilísticos.
 */

export const MAX_SAFE_AMOUNT_MINOR = 900_000_000_000_00; // 900 mil milhões de Kz

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

/**
 * Converte texto formatado em Kz/AOA (ex: "125 000,50", "125.000,50", "125000.50", "125000")
 * para inteiro exacto em cêntimos, sem usar parseFloat.
 */
export function parseMoneyToMinor(input: string | number): number {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) {
      throw new MoneyError("Montante inválido.");
    }
    return parseMoneyToMinor(input.toFixed(2));
  }

  const raw = input
    .trim()
    .replace(/\u00A0|\u202F|\s+/g, "")
    .replace(/(AOA|Kz|kz|KZ)$/i, "");

  if (raw === "") {
    return 0;
  }

  if (raw.startsWith("-")) {
    throw new MoneyError("O montante não pode ser negativo.");
  }

  // Detectar separador decimal (vírgula ou ponto) de forma segura
  const commaCount = (raw.match(/,/g) ?? []).length;
  const dotCount = (raw.match(/\./g) ?? []).length;

  let intPart = "";
  let decPart = "";

  if (commaCount > 0 && dotCount > 0) {
    // Ex: 125.000,50 (pt-AO/pt-PT) ou 125,000.50 (en)
    const lastComma = raw.lastIndexOf(",");
    const lastDot = raw.lastIndexOf(".");
    if (lastComma > lastDot) {
      // Vírgula é decimal, pontos são milhares
      if (commaCount > 1) {
        throw new MoneyError("Formato numérico inválido (múltiplas vírgulas).");
      }
      const parts = raw.split(",");
      intPart = parts[0].replace(/\./g, "");
      decPart = parts[1];
    } else {
      // Ponto é decimal, vírgulas são milhares
      if (dotCount > 1) {
        throw new MoneyError("Formato numérico inválido (múltiplos pontos).");
      }
      const parts = raw.split(".");
      intPart = parts[0].replace(/,/g, "");
      decPart = parts[1];
    }
  } else if (commaCount > 0) {
    if (commaCount > 1) {
      throw new MoneyError("Formato numérico inválido.");
    }
    const [left, right] = raw.split(",");
    intPart = left;
    decPart = right;
  } else if (dotCount > 0) {
    if (dotCount === 1) {
      const [left, right] = raw.split(".");
      // Se tiver exactamente 3 dígitos após ponto e esquerda > 0, pode ser separador de milhar
      // mas em inputs programáticos/ISO (ex: 100.50 ou 100.5) 1-2 dígitos são decimais.
      if (right.length <= 2) {
        intPart = left;
        decPart = right;
      } else if (right.length === 3 && left.length >= 1 && left.length <= 3) {
        intPart = left + right;
        decPart = "";
      } else {
        throw new MoneyError("Use no máximo duas casas decimais (cêntimos).");
      }
    } else {
      // Múltiplos pontos = separadores de milhares (ex: 1.250.000)
      intPart = raw.replace(/\./g, "");
      decPart = "";
    }
  } else {
    intPart = raw;
    decPart = "";
  }

  if (!/^\d+$/.test(intPart) || (decPart !== "" && !/^\d+$/.test(decPart))) {
    throw new MoneyError("Montante inválido. Introduza apenas números, ex.: 150 000,00.");
  }

  if (decPart.length > 2) {
    throw new MoneyError("O montante deve ter no máximo duas casas decimais.");
  }

  const paddedDec = decPart.padEnd(2, "0");
  const bigVal = BigInt(intPart) * 100n + BigInt(paddedDec);

  if (bigVal > BigInt(MAX_SAFE_AMOUNT_MINOR)) {
    throw new MoneyError("Montante excede o limite suportado.");
  }

  return Number(bigVal);
}

/**
 * Formata um valor inteiro em cêntimos para leitura natural em Angola (ex: "125 000,50 Kz").
 */
export function formatKz(
  minor: number,
  options?: { showCurrency?: boolean; currency?: string; signed?: boolean }
): string {
  const showCurrency = options?.showCurrency ?? true;
  const currency = options?.currency ?? "Kz";
  const signed = options?.signed ?? false;

  const safe = Number.isFinite(minor) ? Math.trunc(minor) : 0;
  const isNeg = safe < 0;
  const abs = Math.abs(safe);

  const integerUnits = Math.floor(abs / 100).toString();
  const cents = String(abs % 100).padStart(2, "0");

  // Separador de milhares com espaço (padrão limpo de leitura em Angola)
  const grouped = integerUnits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const sign = isNeg ? "-" : signed && safe > 0 ? "+" : "";

  return showCurrency ? `${sign}${grouped},${cents} ${currency}` : `${sign}${grouped},${cents}`;
}

/**
 * Formata cêntimos para input de formulário ("125000,50") ou vazio se zero.
 */
export function minorToInputString(minor: number): string {
  if (!minor) return "";
  const abs = Math.abs(Math.trunc(minor));
  const integerUnits = Math.floor(abs / 100).toString();
  const cents = String(abs % 100).padStart(2, "0");
  return `${integerUnits},${cents}`;
}

/**
 * Formata cêntimos para CSV com precisão decimal exata (ponto decimal, sem separador de milhar).
 */
export function minorToCsvDecimal(minor: number): string {
  const safe = Math.trunc(minor);
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const integerUnits = Math.floor(abs / 100).toString();
  const cents = String(abs % 100).padStart(2, "0");
  return `${sign}${integerUnits}.${cents}`;
}

/**
 * Soma exacta de inteiros (cêntimos).
 */
export function sumMinor(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    if (!Number.isInteger(v)) {
      throw new MoneyError("Todos os valores monetários internos devem ser inteiros (cêntimos).");
    }
    total += v;
  }
  return total;
}

/**
 * Verifica equilíbrio de partidas dobradas (Débito === Crédito e > 0).
 */
export function checkDoubleEntryBalance(
  lines: readonly { debitMinor: number; creditMinor: number }[]
): {
  totalDebitMinor: number;
  totalCreditMinor: number;
  differenceMinor: number;
  isBalanced: boolean;
} {
  let totalDebitMinor = 0;
  let totalCreditMinor = 0;

  for (const line of lines) {
    totalDebitMinor += Math.trunc(line.debitMinor || 0);
    totalCreditMinor += Math.trunc(line.creditMinor || 0);
  }

  const differenceMinor = totalDebitMinor - totalCreditMinor;
  return {
    totalDebitMinor,
    totalCreditMinor,
    differenceMinor,
    isBalanced: totalDebitMinor > 0 && differenceMinor === 0,
  };
}
