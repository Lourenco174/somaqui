"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { ThemeToggle } from "@/components/theme-toggle";

interface PlanItem {
  id: string;
  name: string;
  subtitle: string;
  badge?: string;
  featured?: boolean;
  cycleLabel: string;
  limits: string;
  features: string[];
}

const MONTHLY_PLANS: PlanItem[] = [
  {
    id: "mensal-essencial",
    name: "Essencial",
    subtitle: "Para contabilistas independentes e pequenas empresas.",
    cycleLabel: "Subscrição mensal · 1 a 11 meses",
    limits: "Até 5 empresas activas · 3 utilizadores",
    features: [
      "PGCA oficial (Decreto n.º 82/01) por empresa",
      "Diários, lançamentos rápidos, balancete e razão",
      "Declaração Periódica de IVA e mapas de retenções",
      "Folha salarial (IRT 2026 e INSS 3% / 8%)",
      "Exportação SAF-T (AO) validada contra XSD oficial",
      "Suporte técnico por e-mail e WhatsApp",
    ],
  },
  {
    id: "mensal-escritorio",
    name: "Escritório",
    subtitle: "Para escritórios de contabilidade com carteira em crescimento.",
    badge: "Mais procurado",
    featured: true,
    cycleLabel: "Subscrição mensal · 1 a 11 meses",
    limits: "Até 25 empresas activas · 10 utilizadores",
    features: [
      "Tudo o que está incluído no plano Essencial",
      "Reconciliação bancária nativa (9 bancos angolanos)",
      "Fecho mensal multiempresa e calendário fiscal AGT",
      "Activos Fixos (DP 207/15) e Imposto Industrial Mod. 1",
      "Demonstrações financeiras (Balanço, DR, DFC e Notas)",
      "Suporte técnico prioritário",
    ],
  },
  {
    id: "mensal-corporativo",
    name: "Corporativo",
    subtitle: "Para grandes gabinetes contabilísticos e grupos empresariais.",
    cycleLabel: "Subscrição mensal · 1 a 11 meses",
    limits: "Até 100 empresas activas · 30 utilizadores",
    features: [
      "Tudo o que está incluído no plano Escritório",
      "Isolamento rigoroso de acessos por equipa e empresa",
      "Portal do Cliente e partilha organizada de documentos",
      "Importação em lote e migração de saldos anteriores",
      "Relatório executivo mensal em PDF e Excel",
      "Acompanhamento técnico dedicado",
    ],
  },
];

const ANNUAL_PLANS: PlanItem[] = [
  {
    id: "anual-essencial",
    name: "Essencial Anual",
    subtitle: "12 meses contínuos para contabilistas e pequenas empresas.",
    cycleLabel: "Subscrição anual · 12 meses completos",
    limits: "Até 5 empresas activas · 3 utilizadores",
    features: [
      "Todas as funcionalidades do plano Essencial Mensal",
      "Condição anual preferencial com economia garantida",
      "Actualizações fiscais Angola 2026/2027 incluídas",
      "Exportação SAF-T (AO) ilimitada durante todo o exercício",
      "Trilho de auditoria imutável e arquivo digital seguro",
      "Suporte técnico por e-mail e WhatsApp",
    ],
  },
  {
    id: "anual-escritorio",
    name: "Escritório Anual",
    subtitle: "A escolha mais vantajosa para escritórios de contabilidade.",
    badge: "Mais vantajoso",
    featured: true,
    cycleLabel: "Subscrição anual · 12 meses completos",
    limits: "Até 25 empresas activas · 10 utilizadores",
    features: [
      "Todas as funcionalidades do plano Escritório Mensal",
      "Poupança anual face à contratação mês a mês",
      "Sessão inicial de formação para a equipa do escritório",
      "Reconciliação bancária dos 9 bancos angolanos",
      "Fecho mensal multiempresa e alertas de prazos AGT",
      "Suporte técnico prioritário durante todo o ano",
    ],
  },
  {
    id: "anual-corporativo",
    name: "Corporativo Anual",
    subtitle: "Estrutura anual completa para gabinetes de elevada escala.",
    cycleLabel: "Subscrição anual · 12 meses completos",
    limits: "Até 100 empresas activas · 30 utilizadores",
    features: [
      "Todas as funcionalidades do plano Corporativo Mensal",
      "Migração assistida de empresas, contas e saldos iniciais",
      "Formação dedicada para contabilistas e técnicos",
      "Isolamento multi-tenant completo com auditoria integral",
      "Portal do Cliente e relatórios executivos ilimitados",
      "Gestor de suporte dedicado durante os 12 meses",
    ],
  },
];

export function LandingPage() {
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [selectedPlan, setSelectedPlan] = useState<PlanItem | null>(null);

  const visiblePlans = billingCycle === "monthly" ? MONTHLY_PLANS : ANNUAL_PLANS;

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#05070B] text-[#090D14] dark:text-white">
      {/* Cabeçalho estilo Google Workspace Clean */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#05070B]/95 backdrop-blur-xs border-b border-[#E8EAED] dark:border-[#1B2332]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" aria-label="SOMAQUI — Página inicial" className="flex items-center shrink-0">
            <SomaquiWordmark variant="color" className="h-5 sm:h-6 w-auto" />
          </Link>

          <nav
            aria-label="Navegação da página"
            className="hidden md:flex items-center gap-8 text-sm text-[#525E70] dark:text-[#94A3B8]"
          >
            <a href="#funcionalidades" className="hover:text-[#090D14] dark:hover:text-white transition-colors">
              Funcionalidades
            </a>
            <a href="#fiscalidade" className="hover:text-[#090D14] dark:hover:text-white transition-colors">
              Fiscalidade AO
            </a>
            <a href="#planos" className="hover:text-[#090D14] dark:hover:text-white transition-colors">
              Planos
            </a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <ThemeToggle />
            <Link
              href="/login"
              className="h-9 inline-flex items-center justify-center rounded-full border border-[#DADCE0] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-4 text-sm font-medium text-[#090D14] dark:text-white transition-colors"
            >
              Entrar
            </Link>
            <a
              href="#planos"
              className="hidden sm:inline-flex h-9 items-center justify-center rounded-full bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-5 text-sm font-medium text-white transition-colors"
            >
              Ver planos
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero limpo estilo Google — sem imagem de software nem elementos decorativos */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 pt-16 sm:pt-24 pb-16 sm:pb-20 text-center space-y-6">
          <p className="text-xs font-mono uppercase tracking-[0.18em] text-[#005288] dark:text-[#38BDF8]">
            Software de Contabilidade Multiempresa · Angola
          </p>

          <h1 className="text-4xl sm:text-5xl md:text-[54px] font-semibold tracking-tight text-[#090D14] dark:text-white leading-[1.08]">
            Contabilidade simples e de precisão para escritórios em Angola
          </h1>

          <p className="text-base sm:text-lg text-[#525E70] dark:text-[#94A3B8] max-w-2xl mx-auto leading-relaxed">
            PGCA oficial (Decreto n.º 82/01), isolamento total entre empresas-clientes, mapas fiscais
            AGT, reconciliação bancária e exportação SAF-T (AO) numa única plataforma.
          </p>

          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <a
              href="#planos"
              className="h-11 inline-flex items-center justify-center rounded-full bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-7 text-sm font-medium text-white transition-colors"
            >
              Conhecer planos Mensal e Anual
            </a>
            <Link
              href="/login"
              className="h-11 inline-flex items-center justify-center rounded-full border border-[#DADCE0] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-7 text-sm font-medium text-[#090D14] dark:text-white transition-colors"
            >
              Entrar na minha conta
            </Link>
          </div>

          <div className="pt-10 border-t border-[#E8EAED] dark:border-[#1B2332] grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
            <div>
              <p className="text-sm font-semibold text-[#090D14] dark:text-white">PGCA Oficial</p>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">Decreto n.º 82/01</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#090D14] dark:text-white">SAF-T (AO)</p>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">Validado v1.01_01</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#090D14] dark:text-white">9 Bancos AO</p>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">Reconciliação nativa</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#090D14] dark:text-white">Multi-tenant</p>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">Dados 100% isolados</p>
            </div>
          </div>
        </section>

        {/* Secção Funcionalidades — 3 cartões limpos estilo Google Workspace */}
        <section
          id="funcionalidades"
          className="bg-[#F8F9FA] dark:bg-[#080B12] border-y border-[#E8EAED] dark:border-[#1B2332] py-16 sm:py-20"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="text-center max-w-2xl mx-auto space-y-2">
              <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#005288] dark:text-[#38BDF8]">
                Funcionalidades
              </p>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#090D14] dark:text-white">
                Tudo o que o seu escritório de contabilidade precisa
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <article className="rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-6 space-y-3">
                <p className="text-xs font-mono text-[#005288] dark:text-[#38BDF8]">01</p>
                <h3 className="text-base font-semibold text-[#090D14] dark:text-white">
                  PGCA &amp; Lançamentos Rápidos
                </h3>
                <p className="text-sm text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                  Plano de contas angolano estruturado por empresa, diários configuráveis, grelha
                  rápida com partilha de IVA, balancete interactivo, extracto de razão e
                  demonstrações financeiras prontas a imprimir em A4.
                </p>
              </article>

              <article className="rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-6 space-y-3">
                <p className="text-xs font-mono text-[#005288] dark:text-[#38BDF8]">02</p>
                <h3 className="text-base font-semibold text-[#090D14] dark:text-white">
                  Fiscalidade AO &amp; SAF-T (AO)
                </h3>
                <p className="text-sm text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                  Declaração Periódica de IVA, folha salarial com IRT 2026 e INSS (3% e 8%),
                  retenções na fonte, activos fixos, Imposto Industrial (Modelo 1) e ficheiro XML
                  SAF-T (AO) em conformidade com a AGT.
                </p>
              </article>

              <article className="rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-6 space-y-3">
                <p className="text-xs font-mono text-[#005288] dark:text-[#38BDF8]">03</p>
                <h3 className="text-base font-semibold text-[#090D14] dark:text-white">
                  Multiempresa &amp; Isolamento Total
                </h3>
                <p className="text-sm text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                  Gira dezenas de empresas-clientes sem qualquer cruzamento de informação. Permissões
                  por colaborador, reconciliação dos bancos angolanos, fecho mensal controlado e
                  trilho de auditoria completo.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* Secção Conformidade Fiscal AO */}
        <section id="fiscalidade" className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#005288] dark:text-[#38BDF8]">
              Conformidade Angola
            </p>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#090D14] dark:text-white">
              Construído para o rigor contabilístico e fiscal angolano
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 border-t border-[#E8EAED] dark:border-[#1B2332] pt-8">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[#090D14] dark:text-white">
                Folha Salarial PGCA
              </h3>
              <p className="text-xs text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                Lançamento automático distinto para Empregados (72.2 / 36.1.2) e Órgãos Sociais
                (72.1 / 36.1.1), com INSS a pagar na subconta 34.9.1 e IRT na 34.3.
              </p>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[#090D14] dark:text-white">
                Imposto Industrial (Mod. 1)
              </h3>
              <p className="text-xs text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                Apuramento da matéria colectável, pré-preenchimento do crédito de retenções de 6,5%
                suportadas e controlo de prejuízos fiscais reportáveis.
              </p>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[#090D14] dark:text-white">
                Reconciliação Bancária
              </h3>
              <p className="text-xs text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                Importação de extractos dos 9 principais bancos em Angola com conciliação assistida
                e registo rápido de comissões e Imposto de Selo.
              </p>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[#090D14] dark:text-white">
                Segurança &amp; Auditoria
              </h3>
              <p className="text-xs text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                Segregação de funções entre técnicos e contabilistas, bloqueio de períodos fechados
                e histórico de auditoria inalterável por empresa.
              </p>
            </div>
          </div>
        </section>

        {/* Secção de Planos — 3 Planos no Mensal e 3 Planos no Anual */}
        <section
          id="planos"
          className="bg-[#F8F9FA] dark:bg-[#080B12] border-t border-[#E8EAED] dark:border-[#1B2332] py-16 sm:py-20"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="text-center max-w-2xl mx-auto space-y-3">
              <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#005288] dark:text-[#38BDF8]">
                Planos
              </p>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#090D14] dark:text-white">
                Planos Mensais e Anuais para cada dimensão de escritório
              </h2>
              <p className="text-sm text-[#525E70] dark:text-[#94A3B8]">
                Escolha entre 3 planos na modalidade Mensal ou 3 planos na modalidade Anual.
                Disponível avaliação inicial de 7 dias para novos escritórios.
              </p>

              {/* Alternador Mensal (3 planos) / Anual (3 planos) */}
              <div className="pt-2 inline-flex items-center rounded-full border border-[#DADCE0] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] p-1">
                <button
                  type="button"
                  onClick={() => setBillingCycle("monthly")}
                  className={`rounded-full px-5 py-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                    billingCycle === "monthly"
                      ? "bg-[#005288] dark:bg-[#1D9BF0] text-white"
                      : "text-[#525E70] dark:text-[#94A3B8] hover:text-[#090D14] dark:hover:text-white"
                  }`}
                >
                  Planos Mensais (3)
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle("annual")}
                  className={`rounded-full px-5 py-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                    billingCycle === "annual"
                      ? "bg-[#005288] dark:bg-[#1D9BF0] text-white"
                      : "text-[#525E70] dark:text-[#94A3B8] hover:text-[#090D14] dark:hover:text-white"
                  }`}
                >
                  Planos Anuais (3)
                </button>
              </div>
            </div>

            {/* 3 Cartões de Planos */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {visiblePlans.map((plan) => (
                <div
                  key={plan.id}
                  className={`relative rounded-xl bg-white dark:bg-[#0C1018] p-6 sm:p-7 flex flex-col justify-between space-y-6 transition-colors ${
                    plan.featured
                      ? "border-2 border-[#005288] dark:border-[#1D9BF0]"
                      : "border border-[#E8EAED] dark:border-[#1B2332]"
                  }`}
                >
                  {plan.badge ? (
                    <span className="absolute -top-3 left-6 rounded-full bg-[#005288] dark:bg-[#1D9BF0] px-3 py-0.5 text-[11px] font-medium text-white">
                      {plan.badge}
                    </span>
                  ) : null}

                  <div className="space-y-4">
                    <div>
                      <h3 className="text-lg font-semibold text-[#090D14] dark:text-white">
                        {plan.name}
                      </h3>
                      <p className="text-xs text-[#525E70] dark:text-[#94A3B8] mt-1 leading-relaxed">
                        {plan.subtitle}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-[#E8EAED] dark:border-[#1B2332] space-y-1">
                      <p className="text-xs font-mono uppercase tracking-wider text-[#005288] dark:text-[#38BDF8]">
                        {plan.cycleLabel}
                      </p>
                      <p className="text-sm font-medium text-[#090D14] dark:text-white">
                        {plan.limits}
                      </p>
                    </div>

                    <ul className="space-y-2.5 pt-2">
                      {plan.features.map((feat) => (
                        <li
                          key={feat}
                          className="flex items-start gap-2.5 text-sm text-[#2C3645] dark:text-[#CBD5E1]"
                        >
                          <Check
                            className="h-4 w-4 text-[#005288] dark:text-[#1D9BF0] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-2 space-y-2">
                    <button
                      type="button"
                      onClick={() => setSelectedPlan(plan)}
                      className={`w-full h-10 rounded-full text-sm font-medium transition-colors cursor-pointer ${
                        plan.featured
                          ? "bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] text-white"
                          : "border border-[#DADCE0] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] text-[#090D14] dark:text-white"
                      }`}
                    >
                      Solicitar {plan.name}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Modal simples ao clicar num plano */}
      {selectedPlan ? (
        <div
          className="fixed inset-0 z-50 bg-[#05070B]/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedPlan(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Activar ${selectedPlan.name}`}
            className="w-full max-w-md rounded-xl border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <p className="text-[11px] font-mono uppercase tracking-widest text-[#005288] dark:text-[#38BDF8]">
                {selectedPlan.cycleLabel}
              </p>
              <h3 className="text-lg font-semibold text-[#090D14] dark:text-white">
                Plano {selectedPlan.name}
              </h3>
              <p className="text-xs text-[#525E70] dark:text-[#94A3B8]">
                {selectedPlan.limits}
              </p>
            </div>
            <p className="text-sm text-[#2C3645] dark:text-[#CBD5E1] leading-relaxed">
              A activação de novos escritórios e licenças no <strong>SOMAQUI</strong> é feita
              directamente pela equipa comercial da <strong>DISRUPTA</strong>, incluindo opção de
              teste gratuito de 7 dias.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedPlan(null)}
                className="h-9 rounded-full border border-[#DADCE0] dark:border-[#1E2738] px-4 text-xs font-medium text-[#525E70] dark:text-[#CBD5E1] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] cursor-pointer"
              >
                Fechar
              </button>
              <Link
                href="/login"
                className="h-9 inline-flex items-center rounded-full bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-5 text-xs font-medium text-white"
              >
                Já tenho convite — Entrar
              </Link>
            </div>
          </div>
        </div>
      ) : null}

      {/* Rodapé minimalista Google com assinatura obrigatória da DISRUPTA */}
      <footer className="bg-white dark:bg-[#05070B] border-t border-[#E8EAED] dark:border-[#1B2332]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <SomaquiWordmark variant="color" className="h-5 w-auto" />
            <div className="flex flex-wrap items-center gap-6 text-xs text-[#525E70] dark:text-[#8B95A5]">
              <a href="#funcionalidades" className="hover:text-[#090D14] dark:hover:text-white">
                Funcionalidades
              </a>
              <a href="#fiscalidade" className="hover:text-[#090D14] dark:hover:text-white">
                Fiscalidade AO
              </a>
              <a href="#planos" className="hover:text-[#090D14] dark:hover:text-white">
                Planos
              </a>
              <Link href="/login" className="hover:text-[#090D14] dark:hover:text-white">
                Entrar
              </Link>
            </div>
          </div>

          <div className="pt-6 border-t border-[#E8EAED] dark:border-[#1B2332] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#525E70] dark:text-[#8B95A5]">
            <p className="font-medium text-[#090D14] dark:text-white">
              Este site e o software SOMAQUI foram desenvolvidos pela{" "}
              <strong className="tracking-wide text-[#005288] dark:text-[#38BDF8]">DISRUPTA</strong>.
            </p>
            <p>© {new Date().getFullYear()} SOMAQUI · Luanda, Angola</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
