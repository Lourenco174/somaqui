/**
 * Regras fiscais e de identificação fiscal de Angola (2026–2027) versionadas por vigência.
 * Nunca declara certificação formal da AGT enquanto SoftwareValidationNumber for "0".
 */

export const ANGOLA_PROVINCES_21 = [
  "Bengo",
  "Benguela",
  "Bié",
  "Cabinda",
  "Cuando",
  "Cubango",
  "Cuanza Norte",
  "Cuanza Sul",
  "Cunene",
  "Huambo",
  "Huíla",
  "Icolo e Bengo",
  "Luanda",
  "Lunda Norte",
  "Lunda Sul",
  "Malanje",
  "Moxico",
  "Moxico Leste",
  "Namibe",
  "Uíge",
  "Zaire",
] as const;

/** Siglas oficiais de província usadas nos 2 caracteres do BI/NIF singular angolano. */
export const ANGOLA_BI_PROVINCE_CODES = new Set([
  "BA", // Benguela (alguns modelos antigos)
  "BE", // Bengo
  "BG", // Benguela
  "BI", // Bié
  "BO", // Bengo
  "CA", // Cabinda
  "CB", // Cabinda / Cubango
  "CC", // Cuando Cubango
  "CN", // Cuanza Norte
  "CS", // Cuanza Sul
  "CU", // Cunene / Cuando
  "HA", // Huambo
  "HL", // Huíla
  "HO", // Huambo
  "IB", // Icolo e Bengo
  "LA", // Luanda
  "LN", // Lunda Norte
  "LS", // Lunda Sul
  "MA", // Malanje
  "ML", // Moxico Leste
  "MO", // Moxico
  "NA", // Namibe
  "UI", // Uíge
  "ZA", // Zaire
]);

export interface AngolanNifValidation {
  valid: boolean;
  normalized: string;
  entityKind: "LEGAL_ENTITY" | "INDIVIDUAL_BI" | "FOREIGN" | "INVALID";
  error?: string;
  warning?: string;
}

/**
 * Valida o NIF angolano conforme regras reais da AGT:
 * - Pessoa colectiva: exactamente 10 dígitos numéricos começando por `5` (ex.: `5401000033`).
 * - Pessoa singular nacional (BI): exactamente 14 caracteres no formato `9 dígitos + 2 letras de província + 3 dígitos` (ex.: `004512345LA042`).
 */
export function validateAngolanNif(
  raw: string,
  options?: { allowForeign?: boolean; countryCode?: string }
): AngolanNifValidation {
  const normalized = (raw ?? "").replace(/[\s.-]+/g, "").toUpperCase();
  if (!normalized) {
    return {
      valid: false,
      normalized: "",
      entityKind: "INVALID",
      error: "NIF em falta. Indique um NIF angolano válido (10 dígitos iniciados por 5 ou BI com 14 caracteres).",
    };
  }

  const country = (options?.countryCode ?? "AO").trim().toUpperCase();
  if (options?.allowForeign && country && country !== "AO") {
    if (/^[A-Z0-9]{5,20}$/.test(normalized)) {
      return { valid: true, normalized, entityKind: "FOREIGN" };
    }
    return {
      valid: false,
      normalized,
      entityKind: "INVALID",
      error: "NIF estrangeiro inválido (use 5 a 20 caracteres alfanuméricos sem espaços).",
    };
  }

  // Pessoa colectiva angolana: 10 dígitos começando por 5
  if (/^5\d{9}$/.test(normalized)) {
    return { valid: true, normalized, entityKind: "LEGAL_ENTITY" };
  }

  // Pessoa singular nacional (BI): 9 dígitos + 2 letras província + 3 dígitos
  const biMatch = normalized.match(/^(\d{9})([A-Z]{2})(\d{3})$/);
  if (biMatch) {
    const provCode = biMatch[2];
    const warning = ANGOLA_BI_PROVINCE_CODES.has(provCode)
      ? undefined
      : `Sigla de província "${provCode}" no BI/NIF singular não consta na tabela habitual; confirme o documento oficial.`;
    return {
      valid: true,
      normalized,
      entityKind: "INDIVIDUAL_BI",
      warning,
    };
  }

  // Caso especial: número de 10 dígitos que não começa por 5 (ex.: organismos públicos ou legado)
  if (/^\d{10}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      entityKind: "INVALID",
      error: `NIF "${normalized}" inválido para pessoa colectiva em Angola: deve ter 10 dígitos começando por 5 (ou formato BI de 14 caracteres: 9 dígitos + 2 letras + 3 dígitos).`,
    };
  }

  return {
    valid: false,
    normalized,
    entityKind: "INVALID",
    error: `NIF angolano inválido ("${raw.trim()}"). Use 10 dígitos começando por 5 (pessoa colectiva) ou 14 caracteres no formato BI (ex.: 004512345LA042).`,
  };
}

/**
 * Valida o formato oficial de `SoftwareValidationNumber` no XSD `SAFTAO1.01_01.xsd`:
 * `\d+/AGT/\d{4}` ou `0` (quando o software ainda não possui homologação AGT).
 */
export function isValidSoftwareValidationNumber(raw: string): boolean {
  const clean = (raw ?? "").trim();
  return clean === "0" || /^\d+\/AGT\/\d{4}$/.test(clean);
}

export interface SaftTaxTableRate {
  taxType: "IVA" | "IS" | "NS";
  taxCountryRegion: "AO" | "AO-CAB";
  taxCode: "NOR" | "RED" | "INT" | "OUT" | "ISE" | "NS";
  description: string;
  taxPercentage: string; // formato decimal "14.00"
  effectiveFrom: string;
  legalBasis: string;
}

/**
 * Tabela versionada de taxas de imposto para SAF-T (AO) v1.01_01 (vigência 2026 — Lei n.º 14/25 OGE 2026 + CIVA).
 */
export const ANGOLA_SAFT_TAX_TABLE_2026: readonly SaftTaxTableRate[] = [
  {
    taxType: "IVA",
    taxCountryRegion: "AO",
    taxCode: "NOR",
    description: "IVA — Taxa Normal (14%)",
    taxPercentage: "14.00",
    effectiveFrom: "2019-10-01",
    legalBasis: "Art. 19.º do Código do IVA (Lei n.º 7/19)",
  },
  {
    taxType: "IVA",
    taxCountryRegion: "AO",
    taxCode: "RED",
    description: "IVA — Taxa Reduzida / Regime Simplificado (7%)",
    taxPercentage: "7.00",
    effectiveFrom: "2021-01-01",
    legalBasis: "Código do IVA — Regime Simplificado / operações previstas",
  },
  {
    taxType: "IVA",
    taxCountryRegion: "AO",
    taxCode: "INT",
    description:
      "IVA — Taxa Reduzida 5% (Bens alimentares amplo consumo, insumos agrícolas Anexos I/II e equipamentos industriais)",
    taxPercentage: "5.00",
    effectiveFrom: "2024-01-01",
    legalBasis: "Anexos I e II do CIVA e Lei n.º 14/25 (OGE 2026)",
  },
  {
    taxType: "IVA",
    taxCountryRegion: "AO-CAB",
    taxCode: "OUT",
    description:
      "IVA — Regime Especial Província de Cabinda (1%, excepto bens do Anexo III a 14%)",
    taxPercentage: "1.00",
    effectiveFrom: "2022-01-01",
    legalBasis: "Regime Especial Aduaneiro e Fiscal da Província de Cabinda",
  },
  {
    taxType: "IVA",
    taxCountryRegion: "AO",
    taxCode: "ISE",
    description: "IVA — Isento (0%)",
    taxPercentage: "0.00",
    effectiveFrom: "2019-10-01",
    legalBasis: "Art. 12.º, 15.º e 16.º do CIVA",
  },
  {
    taxType: "IS",
    taxCountryRegion: "AO",
    taxCode: "OUT",
    description: "Imposto de Selo — Taxa Geral 1% (Verba 23.3 — Recibos / Quitação)",
    taxPercentage: "1.00",
    effectiveFrom: "2019-10-01",
    legalBasis: "Código do Imposto de Selo (Verba 23.3)",
  },
  {
    taxType: "NS",
    taxCountryRegion: "AO",
    taxCode: "NS",
    description: "Não sujeito a IVA nem a Imposto de Selo",
    taxPercentage: "0.00",
    effectiveFrom: "2019-10-01",
    legalBasis: "Fora do campo de incidência do CIVA e CIS",
  },
] as const;

/**
 * Códigos e menções oficiais de isenção/não liquidação da AGT (SAF-T AO `SAFAOTaxExemptionCode`).
 */
export const ANGOLA_AGT_TAX_EXEMPTION_CODES = [
  { code: "M00", reason: "Regime Transitório" },
  { code: "M02", reason: "Transmissão de bens e serviços não sujeita" },
  { code: "M04", reason: "IVA — Regime de Exclusão (Art. 60.º CIVA)" },
  { code: "M10", reason: "Isento nos termos da alínea a) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M11", reason: "Isento nos termos da alínea b) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M12", reason: "Isento nos termos da alínea c) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M13", reason: "Isento nos termos da alínea d) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M14", reason: "Isento nos termos da alínea e) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M15", reason: "Isento nos termos da alínea f) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M16", reason: "Isento nos termos da alínea g) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M17", reason: "Isento nos termos da alínea h) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M18", reason: "Isento nos termos da alínea i) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M19", reason: "Isento nos termos da alínea j) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M20", reason: "Isento nos termos da alínea k) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M21", reason: "Isento nos termos da alínea l) do n.º 1 do artigo 12.º do CIVA" },
  { code: "M30", reason: "Isento nos termos da alínea a) do artigo 15.º do CIVA (Exportações)" },
  { code: "M31", reason: "Isento nos termos da alínea b) do artigo 15.º do CIVA" },
  { code: "M32", reason: "Isento nos termos da alínea c) do artigo 15.º do CIVA" },
  { code: "M38", reason: "Isento nos termos do artigo 16.º do CIVA (Regimes aduaneiros suspensivos)" },
] as const;

/**
 * Códigos oficiais das 20 contas placeholder do PGCA (Decreto n.º 82/01) cuja designação
 * pode ser personalizada pela empresa preservando o código oficial.
 */
export const PGC_PLACEHOLDER_ACCOUNT_CODES = new Set([
  "42.1.1",
  "42.1.2",
  "42.2.1",
  "42.2.2",
  "43.1.1",
  "43.1.2",
  "43.2.1",
  "43.2.2",
  "44.1.1",
  "44.1.2",
  "44.2.1",
  "44.2.2",
  "45.1.1",
  "45.1.2",
  "48.1",
  "48.2",
  "56.1.1",
  "56.1.2",
  "81.1",
  "81.2",
]);

export function isPgcPlaceholderAccount(code: string, name?: string): boolean {
  if (PGC_PLACEHOLDER_ACCOUNT_CODES.has(code.trim())) return true;
  if (name && /_{3,}/.test(name)) return true;
  return false;
}
