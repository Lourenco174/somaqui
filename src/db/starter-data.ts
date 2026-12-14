import { getOfficialPgcDataset, PGC_DEFAULT_VERSION_CODE } from "@/lib/pgc-catalog";

export { PGC_DEFAULT_VERSION_CODE };

/**
 * Catálogo oficial versionado do PGC Angolano (Decreto n.º 82/01 + IVA Dec. Pres. n.º 180/19)
 * extraído por script reproduzível (`scripts/extract-pgc-angola.ts`).
 * Substitui integralmente o antigo plano provisório de 14 contas (que incluía 4100 incorrectamente na Classe 4).
 */
export function getStarterPgcAccounts() {
  return getOfficialPgcDataset().accounts;
}

export const STARTER_JOURNALS = [
  { code: "GERAL", name: "Diário Geral" },
  { code: "COMPRAS", name: "Diário de Compras e Fornecedores" },
  { code: "VENDAS", name: "Diário de Vendas e Serviços" },
  { code: "TESOURARIA", name: "Diário de Caixa e Bancos" },
  { code: "OPDIV", name: "Operações Diversas e Fecho" },
];
