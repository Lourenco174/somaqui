export const SITE_URL = "https://somaqui.online";
export const SITE_NAME = "SOMAQUI";
export const COMPANY_NAME = "DISRUPTA";
export const CONTACT_EMAIL = "geral@disrupta.net";
export const CONTACT_WHATSAPP_NUMBER = "244949776797";
export const CONTACT_WHATSAPP_DISPLAY = "+244 949 776 797";

export interface FaqItem {
  question: string;
  answer: string;
}

export const SOMAQUI_FAQ: FaqItem[] = [
  {
    question: "O SOMAQUI segue o Plano Geral de Contabilidade Angolano (PGCA — Decreto n.º 82/01)?",
    answer:
      "Sim. O SOMAQUI inclui o PGCA oficial (Decreto n.º 82/01) completo e versionado por empresa, com contas de agregação protegidas, subcontas fiscais angolanas (IVA, IRT, INSS, Imposto Industrial), Balancete Analítico e do Razão (2 dígitos) e demonstrações financeiras oficiais.",
  },
  {
    question: "O software gera Demonstração de Fluxos de Caixa e todas as Notas às Contas (1 a 49)?",
    answer:
      "Sim. O SOMAQUI gera automaticamente o Balanço Patrimonial, a Demonstração de Resultados (Natureza e Funções), a Demonstração de Fluxos de Caixa (Método Directo e Método Indirecto, reconciliados ao cêntimo com contas 42, 43, 44, 45 e 48), a DMCP e as 49 Notas às Contas oficiais do PGCA — incluindo a Nota 9 completa (outros activos não correntes e contas a receber: clientes, fornecedores devedores, Estado, participantes, pessoal, outros devedores e provisões 38) — mais 3 notas complementares IAS/IFRS (50–52).",
  },
  {
    question: "É possível exportar os relatórios em formato editável (Word) além de PDF e Excel?",
    answer:
      "Sim. Todos os mapas principais — Balanço, Demonstração de Resultados, Fluxo de Caixa, DMCP, Notas às Contas, Balancete, Razão, Diário, Fecho Mensal, Fecho Anual, Normas IAS/IFRS e o Pacote Completo de Relatório & Contas — podem ser descarregados em Microsoft Word (.docx) 100% editável, PDF A4 assinável, Excel (.xlsx) e CSV.",
  },
  {
    question: "O SOMAQUI valida e exporta o ficheiro SAF-T (AO) para a AGT?",
    answer:
      "Sim. O SOMAQUI exporta o ficheiro XML SAF-T (AO) v1.01_01 equilibrado e validado contra o esquema XSD oficial da Administração Geral Tributária (AGT), além de permitir importar SAF-T de facturação.",
  },
  {
    question: "Como funciona a Folha Salarial (IRT e INSS) e a Fiscalidade Angolana?",
    answer:
      "A folha salarial aplica as tabelas actualizadas de IRT e INSS (3% trabalhador e 8% entidade empregadora), diferenciando Empregados (72.2 / 36.1.2) e Órgãos Sociais (72.1 / 36.1.1). O módulo fiscal também apura a Declaração Periódica de IVA (Modelo 7), retenções na fonte de 6,5%, activos fixos (DP n.º 207/15), inventários (Circular 05/2026) e Imposto Industrial (Modelo 1).",
  },
  {
    question: "Um escritório de contabilidade pode gerir várias empresas com dados isolados?",
    answer:
      "Sim. O SOMAQUI é nativamente multiempresa (multi-tenant) com isolamento rigoroso entre escritórios e entre empresas-clientes, permissões por utilizador, segregação de funções entre técnicos e contabilistas certificados e trilho de auditoria inalterável.",
  },
  {
    question: "Quais são os bancos angolanos suportados na reconciliação bancária?",
    answer:
      "O SOMAQUI suporta a importação e reconciliação assistida de extractos dos 9 principais bancos a operar em Angola, identificando automaticamente comissões bancárias, Imposto de Selo e correspondências com lançamentos.",
  },
  {
    question: "Quanto custa o SOMAQUI e como funciona o teste gratuito de 7 dias?",
    answer:
      "Todos os planos incluem utilizadores ilimitados e todas as funcionalidades em Kwanzas (AOA): Essencial (25 000 Kz/mês ou 250 000 Kz/ano, até 5 empresas), Escritório (69 000 Kz/mês ou 690 000 Kz/ano, até 25 empresas) e Corporativo (179 000 Kz/mês ou 1 790 000 Kz/ano, empresas ilimitadas). Pode solicitar um teste gratuito de 7 dias através do WhatsApp +244 949 776 797 ou do e-mail geral@disrupta.net.",
  },
];

export const PUBLIC_SEO_PAGES = [
  {
    href: "/pgca-angola",
    label: "PGCA & Demonstrações",
    title: "PGCA (Decreto n.º 82/01), Notas 1–49 e Fluxo de Caixa",
  },
  {
    href: "/saft-ao",
    label: "SAF-T (AO) AGT",
    title: "Exportação e Validação SAF-T (AO) v1.01_01",
  },
  {
    href: "/fiscalidade-angola",
    label: "Fiscalidade Angola",
    title: "IVA Modelo 7, IRT/INSS, Retenções 6,5% e Imposto Industrial",
  },
] as const;
