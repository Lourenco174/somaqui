import rawPgcDataset from "../../data/pgc-angola/pgc-ao-82-01-iva-v1.json";
import type { AccountType, NormalBalance } from "./validation";

export interface PgcCatalogAccount {
  code: string;
  rawCode: string;
  name: string;
  rawName: string;
  classCode: string;
  level: number;
  parentCode: string | null;
  type: AccountType;
  normalBalance: NormalBalance;
  isGroupCandidate: boolean;
  isOfficial: true;
  isIvaExtension: boolean;
  isPlaceholderTemplate: boolean;
  sourceDiploma: string;
  sourceSection: string;
  sourceLine: number;
  hasSourceException: boolean;
  sourceExceptionNote: string | null;
  notes: string;
}

export interface PgcSourceException {
  kind: string;
  rawLine: number;
  rawCode: string;
  normalizedCode: string;
  rawText: string;
  resolution: string;
  requiresAccountantReview: boolean;
}

export interface PgcCatalogDataset {
  versionCode: string;
  name: string;
  countryCode: "AO";
  scope: "COMMERCIAL_AND_PUBLIC_ENTERPRISES";
  excludedSectors: string[];
  excludedDiplomas: string[];
  sourceDiploma: string;
  sourceUrl: string;
  sourceHtmlSha256: string;
  sourceTextSha256: string;
  secondarySourceUrl: string;
  secondarySourceStatus: string;
  consultedAt: string;
  effectiveDate: string;
  validationStatus: "PENDING_PROFESSIONAL_REVIEW" | "VALIDATED";
  includesClass0: boolean;
  includesClass9: boolean;
  totalAccounts: number;
  classCounts: Record<string, number>;
  levelCounts: Record<string, number>;
  exceptionCount: number;
  exceptions: PgcSourceException[];
  accounts: PgcCatalogAccount[];
}

export const PGC_DEFAULT_VERSION_CODE = "PGC-AO-82-01-IVA-2019";

export const PGC_CLASS_LABELS: Record<string, string> = {
  "1": "Classe 1 — Meios fixos e investimentos",
  "2": "Classe 2 — Existências",
  "3": "Classe 3 — Terceiros",
  "4": "Classe 4 — Meios monetários",
  "5": "Classe 5 — Capital e reservas",
  "6": "Classe 6 — Proveitos e ganhos por natureza",
  "7": "Classe 7 — Custos e perdas por natureza",
  "8": "Classe 8 — Resultados",
  "9": "Classe 9 — Contabilidade analítica (opcional)",
  "0": "Classe 0 — Contas de ordem (opcional)",
};

/**
 * Mapeamento explícito do plano provisório anterior (14 contas genéricas, incluindo 4100 incorrectamente
 * atribuída a Prestações de Serviços na Classe 4) para os códigos oficiais do PGC (Decreto n.º 82/01).
 * Nunca é aplicado silenciosamente em empresas existentes: exige pré-visualização e confirmação explícita.
 */
export const LEGACY_STARTER_TO_PGC_MAP: Record<
  string,
  { targetCode: string; rationale: string }
> = {
  "1100": {
    targetCode: "45.1.1",
    rationale: "Caixa passa para Classe 4 — Meios monetários (45.1.1 Caixa — subconta movimentável).",
  },
  "1200": {
    targetCode: "43.1.1",
    rationale: "Depósitos à ordem em AOA passam para Classe 4 (43.1.1 Banco — subconta movimentável).",
  },
  "1300": {
    targetCode: "31.1.2.1",
    rationale: "Clientes correntes nacionais passam para Classe 3 — Terceiros (31.1.2.1).",
  },
  "1400": {
    targetCode: "37.9",
    rationale: "Adiantamentos e outros devedores passam para Classe 3 (37.9 Outros valores a receber e a pagar — rever subconta).",
  },
  "2100": {
    targetCode: "32.1.2.1",
    rationale: "Fornecedores correntes nacionais passam para Classe 3 (32.1.2.1).",
  },
  "2200": {
    targetCode: "34.9",
    rationale: "Obrigações e retenções fiscais passam para Classe 3 — Estado (34.9 — desdobrar por imposto 34.1/34.3/34.5).",
  },
  "2300": {
    targetCode: "37.9",
    rationale: "Outras contas a pagar passam para Classe 3 (37.9 Outros valores a receber e a pagar).",
  },
  "3100": {
    targetCode: "51",
    rationale: "Capital social passa para Classe 5 — Capital e reservas (51 Capital).",
  },
  "3200": {
    targetCode: "81",
    rationale: "Resultados transitados passam para Classe 8 — Resultados (81 Resultados transitados).",
  },
  "4100": {
    targetCode: "62.1.1",
    rationale:
      "CORRECÇÃO CRÍTICA: Classe 4 no PGC é Meios Monetários; Prestações de serviços pertencem à Classe 6 (62.1.1 Serviços principais — Mercado nacional).",
  },
  "4200": {
    targetCode: "61.3.1",
    rationale:
      "CORRECÇÃO CRÍTICA: Vendas de mercadorias pertencem à Classe 6 (61.3.1 Mercadorias — Mercado nacional).",
  },
  "5100": {
    targetCode: "75.2.19",
    rationale:
      "CORRECÇÃO CRÍTICA: Classe 5 no PGC é Capital e Reservas; Fornecimentos e serviços de terceiros pertencem à Classe 7 (75.2.19 Outros fornecimentos — subconta movimentável).",
  },
  "5200": {
    targetCode: "75.2.17",
    rationale:
      "CORRECÇÃO CRÍTICA: Despesas administrativas/escritório pertencem à Classe 7 (75.2.17 Material de escritório — rever subconta FSE).",
  },
  "5300": {
    targetCode: "76.7",
    rationale:
      "CORRECÇÃO CRÍTICA: Encargos e comissões bancárias pertencem à Classe 7 (76.7 Serviços bancários).",
  },
};

export function getOfficialPgcDataset(): PgcCatalogDataset {
  return rawPgcDataset as unknown as PgcCatalogDataset;
}

export function inferAccountHierarchy(code: string): {
  classCode: string;
  level: number;
  parentCode: string | null;
} {
  const clean = code.trim();
  const classCode = /^[0-9]/.test(clean) ? clean[0] : "";
  if (clean.length === 1) {
    return { classCode, level: 1, parentCode: null };
  }
  if (/^\d{2}$/.test(clean)) {
    return { classCode, level: 2, parentCode: clean[0] };
  }
  if (clean.includes(".")) {
    const parts = clean.split(".");
    return {
      classCode,
      level: 2 + parts.length - 1,
      parentCode: parts.slice(0, -1).join("."),
    };
  }
  // Códigos legados ou personalizados sem ponto (ex.: 4100 ou 6211)
  return {
    classCode,
    level: Math.min(5, Math.max(2, clean.length - 1)),
    parentCode: null,
  };
}

export function comparePgcCodes(a: string, b: string): number {
  const pa = a.split(".").map((s) => ( /^\d+$/.test(s) ? Number(s) : s ));
  const pb = b.split(".").map((s) => ( /^\d+$/.test(s) ? Number(s) : s ));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i];
    const vb = pb[i];
    if (va === undefined) return -1;
    if (vb === undefined) return 1;
    if (typeof va === "number" && typeof vb === "number") {
      if (va !== vb) return va - vb;
    } else {
      const cmp = String(va).localeCompare(String(vb));
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

export function validateChartHierarchy(
  items: Array<{ code: string; parentCode?: string | null; classCode?: string }>
): {
  valid: boolean;
  duplicateCodes: string[];
  missingParents: Array<{ code: string; expectedParent: string }>;
  classMismatches: Array<{ code: string; classCode: string }>;
} {
  const seen = new Set<string>();
  const duplicateCodes: string[] = [];
  for (const item of items) {
    const c = item.code.trim();
    if (seen.has(c)) duplicateCodes.push(c);
    seen.add(c);
  }

  const missingParents: Array<{ code: string; expectedParent: string }> = [];
  const classMismatches: Array<{ code: string; classCode: string }> = [];
  for (const item of items) {
    const c = item.code.trim();
    const expectedParent = item.parentCode ?? inferAccountHierarchy(c).parentCode;
    if (expectedParent && !seen.has(expectedParent)) {
      missingParents.push({ code: c, expectedParent });
    }
    if (item.classCode && /^[0-9]/.test(c) && item.classCode !== c[0]) {
      classMismatches.push({ code: c, classCode: item.classCode });
    }
  }

  return {
    valid:
      duplicateCodes.length === 0 &&
      missingParents.length === 0 &&
      classMismatches.length === 0,
    duplicateCodes,
    missingParents,
    classMismatches,
  };
}
