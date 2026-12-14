import type { AccountType, NormalBalance } from "@/lib/validation";

/**
 * Plano de contas base meramente configurável de partida.
 * ATENÇÃO: NÃO representa nem substitui validação oficial do PGCA (Plano Geral de Contabilidade de Angola)
 * nem enquadramento fiscal AGT. Todas as contas arrancam com estado PENDING_VALIDATION
 * para revisão obrigatória por contabilista inscrito em Angola.
 */
export interface StarterAccount {
  code: string;
  name: string;
  type: AccountType;
  normalBalance: NormalBalance;
  notes: string;
}

export const STARTER_ACCOUNTS: StarterAccount[] = [
  {
    code: "1100",
    name: "Caixa (AOA)",
    type: "ASSET",
    normalBalance: "DEBIT",
    notes: "Conta base configurável — rever código segundo o plano adoptado pelo escritório.",
  },
  {
    code: "1200",
    name: "Depósitos à Ordem — Bancos (AOA)",
    type: "ASSET",
    normalBalance: "DEBIT",
    notes: "Conta base configurável — validar subcontas por banco.",
  },
  {
    code: "1300",
    name: "Clientes — Conta Corrente",
    type: "ASSET",
    normalBalance: "DEBIT",
    notes: "Conta base configurável — validar desdobramento por cliente.",
  },
  {
    code: "1400",
    name: "Adiantamentos e Outros Devedores",
    type: "ASSET",
    normalBalance: "DEBIT",
    notes: "Conta base configurável — por validar.",
  },
  {
    code: "2100",
    name: "Fornecedores — Conta Corrente",
    type: "LIABILITY",
    normalBalance: "CREDIT",
    notes: "Conta base configurável — validar subcontas por fornecedor.",
  },
  {
    code: "2200",
    name: "Obrigações e Retenções a Liquidar (por configurar)",
    type: "LIABILITY",
    normalBalance: "CREDIT",
    notes: "Por validar: enquadramento fiscal/impostos deve ser definido por contabilista em Angola.",
  },
  {
    code: "2300",
    name: "Outras Contas a Pagar",
    type: "LIABILITY",
    normalBalance: "CREDIT",
    notes: "Conta base configurável — por validar.",
  },
  {
    code: "3100",
    name: "Capital Social",
    type: "EQUITY",
    normalBalance: "CREDIT",
    notes: "Conta base configurável — por validar.",
  },
  {
    code: "3200",
    name: "Resultados Transitados",
    type: "EQUITY",
    normalBalance: "CREDIT",
    notes: "Conta base configurável — por validar.",
  },
  {
    code: "4100",
    name: "Prestações de Serviços",
    type: "REVENUE",
    normalBalance: "CREDIT",
    notes: "Conta base configurável — validar classificação de proveitos.",
  },
  {
    code: "4200",
    name: "Vendas de Mercadorias",
    type: "REVENUE",
    normalBalance: "CREDIT",
    notes: "Conta base configurável — por validar.",
  },
  {
    code: "5100",
    name: "Fornecimentos e Serviços de Terceiros",
    type: "EXPENSE",
    normalBalance: "DEBIT",
    notes: "Conta base configurável — energia, comunicações, rendas, honorários.",
  },
  {
    code: "5200",
    name: "Despesas Administrativas e de Escritório",
    type: "EXPENSE",
    normalBalance: "DEBIT",
    notes: "Conta base configurável — por validar.",
  },
  {
    code: "5300",
    name: "Encargos Bancários e Comissões",
    type: "EXPENSE",
    normalBalance: "DEBIT",
    notes: "Conta base configurável — por validar.",
  },
];

export const STARTER_JOURNALS = [
  { code: "GERAL", name: "Diário Geral" },
  { code: "COMPRAS", name: "Diário de Compras e Fornecedores" },
  { code: "VENDAS", name: "Diário de Vendas e Serviços" },
  { code: "TESOURARIA", name: "Diário de Caixa e Bancos" },
  { code: "OPDIV", name: "Operações Diversas e Fecho" },
];
