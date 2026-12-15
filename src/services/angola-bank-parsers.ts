/**
 * Parsers pré-configurados dos 9 principais bancos angolanos:
 * BAI, BFA, BIC, Millennium Atlântico, Standard Bank, BPC, Banco Sol, Banco Keve e Access Bank.
 * Inclui classificação automática de Comissões Bancárias + Imposto de Selo (75.2.27 / 75.3.1)
 * e motor de correspondência 1-para-N (1 transferência paga múltiplas facturas).
 */

export type AngolaBankCode =
  | "BAI"
  | "BFA"
  | "BIC"
  | "MILLENNIUM_ATLANTICO"
  | "STANDARD_BANK"
  | "BPC"
  | "BANCO_SOL"
  | "BANCO_KEVE"
  | "ACCESS_BANK"
  | "GENERIC";

export interface AngolaBankProfile {
  code: AngolaBankCode;
  name: string;
  headerSignatures: string[];
  stampDutyRateBps: number; // Imposto de Selo sobre comissões bancárias
}

export const ANGOLA_BANK_PROFILES: AngolaBankProfile[] = [
  { code: "BAI", name: "Banco Angolano de Investimentos (BAI)", headerSignatures: ["data mov", "data valor", "montante", "bai"], stampDutyRateBps: 100 },
  { code: "BFA", name: "Banco de Fomento Angola (BFA)", headerSignatures: ["data operacao", "descritivo", "debito", "credito", "bfa"], stampDutyRateBps: 100 },
  { code: "BIC", name: "Banco BIC", headerSignatures: ["data movimento", "descricao", "valor", "saldo contabilistico", "bic"], stampDutyRateBps: 100 },
  { code: "MILLENNIUM_ATLANTICO", name: "Banco Millennium Atlântico (BMA)", headerSignatures: ["data lancamento", "movimento", "atlântico", "atlantico", "bma"], stampDutyRateBps: 100 },
  { code: "STANDARD_BANK", name: "Standard Bank Angola (SBA)", headerSignatures: ["posting date", "value date", "narrative", "standard bank"], stampDutyRateBps: 100 },
  { code: "BPC", name: "Banco de Poupança e Crédito (BPC)", headerSignatures: ["data", "historico", "documento", "bpc"], stampDutyRateBps: 100 },
  { code: "BANCO_SOL", name: "Banco Sol", headerSignatures: ["banco sol", "movimento", "saldo apos"], stampDutyRateBps: 100 },
  { code: "BANCO_KEVE", name: "Banco Keve", headerSignatures: ["banco keve", "keve", "ref. operacao"], stampDutyRateBps: 100 },
  { code: "ACCESS_BANK", name: "Access Bank Angola", headerSignatures: ["access bank", "finibanco", "transaction date"], stampDutyRateBps: 100 },
];

export interface ParsedBankFeeClassification {
  category: "BANK_COMMISSION" | "STAMP_DUTY" | "COMMISSION_WITH_STAMP" | "TAX_PAYMENT_AGT" | "PAYROLL_TRANSFER" | "STANDARD";
  suggestedPgcCode: string | null;
  estimatedStampDutyMinor: number;
  explanation: string;
}

export function detectAngolaBankProfile(textSample: string, explicitBank?: string): AngolaBankProfile {
  if (explicitBank && explicitBank !== "AUTO") {
    const found = ANGOLA_BANK_PROFILES.find((b) => b.code === explicitBank);
    if (found) return found;
  }
  const lower = textSample
    .slice(0, 4000)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  let best: AngolaBankProfile | null = null;
  let bestHits = 0;
  for (const profile of ANGOLA_BANK_PROFILES) {
    const hits = profile.headerSignatures.filter((sig) => lower.includes(sig)).length;
    if (hits > bestHits) {
      bestHits = hits;
      best = profile;
    }
  }
  return (
    best ?? {
      code: "GENERIC",
      name: "Formato Genérico Angola (CSV/XLSX)",
      headerSignatures: [],
      stampDutyRateBps: 100,
    }
  );
}

/**
 * Classifica automaticamente movimentos de extracto bancário angolano
 * (Comissões bancárias, Imposto de Selo, pagamentos RUPE/AGT, salários).
 */
export function classifyAngolaBankMovement(
  description: string,
  amountMinor: number
): ParsedBankFeeClassification {
  const norm = description
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (amountMinor < 0) {
    if (norm.includes("imposto de selo") || norm.includes("imp. selo") || norm.includes("imp selo") || /\bselo\b/.test(norm)) {
      return {
        category: "STAMP_DUTY",
        suggestedPgcCode: "75.3.1",
        estimatedStampDutyMinor: Math.abs(amountMinor),
        explanation: "Imposto de Selo bancário identificado automaticamente (conta sugerida 75.3.1).",
      };
    }
    if (
      norm.includes("comissao") ||
      norm.includes("manutencao conta") ||
      norm.includes("despesa bancaria") ||
      norm.includes("taxa transferencia") ||
      norm.includes("tarifa") ||
      norm.includes("swift")
    ) {
      const absAmt = Math.abs(amountMinor);
      return {
        category: "BANK_COMMISSION",
        suggestedPgcCode: "75.2.27",
        estimatedStampDutyMinor: Math.round(absAmt * 0.01),
        explanation:
          "Comissão bancária identificada automaticamente (conta sugerida 75.2.27; verifique lançamento associado de Imposto de Selo 1%).",
      };
    }
    if (norm.includes("rupe") || norm.includes("agt") || norm.includes("dar ") || norm.includes("inss")) {
      return {
        category: "TAX_PAYMENT_AGT",
        suggestedPgcCode: norm.includes("inss") ? "34.9.1" : "34.5.6.1",
        estimatedStampDutyMinor: 0,
        explanation: "Liquidação fiscal/INSS via RUPE/DAR detectada.",
      };
    }
    if (norm.includes("salario") || norm.includes("vencimento") || norm.includes("ordenado")) {
      return {
        category: "PAYROLL_TRANSFER",
        suggestedPgcCode: "36.1.2",
        estimatedStampDutyMinor: 0,
        explanation: "Transferência de salários ao pessoal (conta sugerida 36.1.2).",
      };
    }
  }

  return {
    category: "STANDARD",
    suggestedPgcCode: null,
    estimatedStampDutyMinor: 0,
    explanation: "",
  };
}

/**
 * Motor de correspondência 1-para-N: encontra um subconjunto (2 a 4 itens) de lançamentos/facturas
 * em aberto cuja soma coincide exactamente (± 100 cêntimos) com o valor de 1 transferência bancária!
 */
export function findOneToManyMatches(
  targetAbsMinor: number,
  candidates: Array<{ id: string; label: string; amountAbsMinor: number; date: string }>,
  toleranceMinor = 100
): { matchedIds: string[]; labels: string[]; sumMinor: number; explanation: string } | null {
  const eligible = candidates
    .filter((c) => c.amountAbsMinor > 0 && c.amountAbsMinor < targetAbsMinor)
    .sort((a, b) => b.amountAbsMinor - a.amountAbsMinor)
    .slice(0, 24);

  if (eligible.length < 2) return null;

  // Pesquisa em profundidade limitada (máximo 4 itens por combinação para latência < 2ms)
  let found: typeof eligible | null = null;
  function dfs(startIdx: number, chosen: typeof eligible, currentSum: number) {
    if (found) return;
    if (chosen.length >= 2 && Math.abs(currentSum - targetAbsMinor) <= toleranceMinor) {
      found = [...chosen];
      return;
    }
    if (chosen.length >= 4 || currentSum > targetAbsMinor + toleranceMinor) return;
    for (let i = startIdx; i < eligible.length; i++) {
      chosen.push(eligible[i]);
      dfs(i + 1, chosen, currentSum + eligible[i].amountAbsMinor);
      chosen.pop();
      if (found) return;
    }
  }

  dfs(0, [], 0);
  if (!found) return null;

  const list = found as typeof eligible;
  const sumMinor = list.reduce((s, x) => s + x.amountAbsMinor, 0);
  return {
    matchedIds: list.map((x) => x.id),
    labels: list.map((x) => x.label),
    sumMinor,
    explanation: `Correspondência 1-para-${list.length} encontrada: soma de ${list.map((x) => x.label).join(" + ")} coincide com o movimento bancário.`,
  };
}
