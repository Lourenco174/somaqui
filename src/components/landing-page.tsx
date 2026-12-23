"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { SomaquiHomeJsonLd } from "@/components/seo-json-ld";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  CONTACT_EMAIL,
  CONTACT_WHATSAPP_DISPLAY,
  CONTACT_WHATSAPP_NUMBER,
  PUBLIC_SEO_PAGES,
  SOMAQUI_FAQ,
} from "@/lib/seo-data";

function buildCommercialWhatsAppUrl(message: string): string {
  return `https://wa.me/${CONTACT_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

interface PlanItem {
  id: string;
  name: string;
  subtitle: string;
  badge?: string;
  featured?: boolean;
  cycleLabel: string;
  priceMain: string;
  priceUnit: string;
  savingsNote?: string;
  limits: string;
  features: string[];
  whatsappMessage: string;
}

const ALL_INCLUDED_FEATURES: string[] = [
  "Utilizadores ilimitados com controlo de permissões",
  "PGCA oficial (Dec. n.º 82/01), lançamentos rápidos e cofre OCR/QR",
  "Balanço, DR, Fluxo de Caixa (Directo/Indirecto) e Notas PGCA (1–49)",
  "Relatórios editáveis em Word (.docx), PDF A4 assinável e Excel (.xlsx)",
  "DP IVA (Mod. 7), folha salarial (IRT/INSS), retenções 6,5% e SAF-T (AO)",
  "9 bancos AO, fecho mensal/anual, IAS/IFRS e Portal do Cliente",
];

const MONTHLY_PLANS: PlanItem[] = [
  {
    id: "mensal-essencial",
    name: "Essencial",
    subtitle: "Todas as funcionalidades e utilizadores ilimitados para contabilistas e PMEs.",
    cycleLabel: "Mensal · 1 a 11 meses",
    priceMain: "25 000 Kz",
    priceUnit: "/ mês",
    limits: "Até 5 empresas activas · Utilizadores ilimitados",
    features: ALL_INCLUDED_FEATURES,
    whatsappMessage:
      "Olá DISRUPTA! Gostaria de activar o Plano Essencial Mensal (25 000 Kz/mês — até 5 empresas activas, tudo incluído) do SOMAQUI.",
  },
  {
    id: "mensal-escritorio",
    name: "Escritório",
    subtitle: "Todas as funcionalidades e utilizadores ilimitados para carteiras em crescimento.",
    badge: "Mais procurado",
    featured: true,
    cycleLabel: "Mensal · 1 a 11 meses",
    priceMain: "69 000 Kz",
    priceUnit: "/ mês",
    limits: "Até 25 empresas activas · Utilizadores ilimitados",
    features: ALL_INCLUDED_FEATURES,
    whatsappMessage:
      "Olá DISRUPTA! Gostaria de activar o Plano Escritório Mensal (69 000 Kz/mês — até 25 empresas activas, tudo incluído) do SOMAQUI.",
  },
  {
    id: "mensal-corporativo",
    name: "Corporativo",
    subtitle: "Todas as funcionalidades e utilizadores ilimitados sem limite de empresas.",
    cycleLabel: "Mensal · 1 a 11 meses",
    priceMain: "179 000 Kz",
    priceUnit: "/ mês",
    limits: "Empresas ilimitadas · Utilizadores ilimitados",
    features: ALL_INCLUDED_FEATURES,
    whatsappMessage:
      "Olá DISRUPTA! Gostaria de activar o Plano Corporativo Mensal (179 000 Kz/mês — empresas ilimitadas, tudo incluído) do SOMAQUI.",
  },
];

const ANNUAL_PLANS: PlanItem[] = [
  {
    id: "anual-essencial",
    name: "Essencial Anual",
    subtitle: "12 meses completos (2 meses grátis) com tudo incluído.",
    cycleLabel: "Anual · 12 meses (2 meses grátis)",
    priceMain: "250 000 Kz",
    priceUnit: "/ ano",
    savingsNote: "Poupe 50 000 Kz · equiv. 20 833 Kz/mês",
    limits: "Até 5 empresas activas · Utilizadores ilimitados",
    features: ALL_INCLUDED_FEATURES,
    whatsappMessage:
      "Olá DISRUPTA! Gostaria de activar o Plano Essencial Anual (250 000 Kz/ano — até 5 empresas activas, tudo incluído) do SOMAQUI.",
  },
  {
    id: "anual-escritorio",
    name: "Escritório Anual",
    subtitle: "12 meses completos (2 meses grátis) com tudo incluído.",
    badge: "Mais vantajoso",
    featured: true,
    cycleLabel: "Anual · 12 meses (2 meses grátis)",
    priceMain: "690 000 Kz",
    priceUnit: "/ ano",
    savingsNote: "Poupe 138 000 Kz · equiv. 57 500 Kz/mês",
    limits: "Até 25 empresas activas · Utilizadores ilimitados",
    features: ALL_INCLUDED_FEATURES,
    whatsappMessage:
      "Olá DISRUPTA! Gostaria de activar o Plano Escritório Anual (690 000 Kz/ano — até 25 empresas activas, tudo incluído) do SOMAQUI.",
  },
  {
    id: "anual-corporativo",
    name: "Corporativo Anual",
    subtitle: "12 meses completos (2 meses grátis) com tudo incluído.",
    cycleLabel: "Anual · 12 meses (2 meses grátis)",
    priceMain: "1 790 000 Kz",
    priceUnit: "/ ano",
    savingsNote: "Poupe 358 000 Kz · equiv. 149 167 Kz/mês",
    limits: "Empresas ilimitadas · Utilizadores ilimitados",
    features: ALL_INCLUDED_FEATURES,
    whatsappMessage:
      "Olá DISRUPTA! Gostaria de activar o Plano Corporativo Anual (1 790 000 Kz/ano — empresas ilimitadas, tudo incluído) do SOMAQUI.",
  },
];

export function LandingPage() {
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const visiblePlans = billingCycle === "monthly" ? MONTHLY_PLANS : ANNUAL_PLANS;

  const trialWhatsAppUrl = buildCommercialWhatsAppUrl(
    "Olá DISRUPTA! Gostaria de solicitar o teste gratuito de 7 dias do SOMAQUI para o meu escritório."
  );

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#05070B] text-[#090D14] dark:text-white">
      <SomaquiHomeJsonLd />

      {/* Cabeçalho estilo Google Workspace Clean */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#05070B]/95 backdrop-blur-xs border-b border-[#E8EAED] dark:border-[#1B2332]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" aria-label="SOMAQUI — Página inicial" className="flex items-center shrink-0">
            <SomaquiWordmark variant="color" className="h-5 sm:h-6 w-auto" />
          </Link>

          <nav
            aria-label="Navegação da página"
            className="hidden md:flex items-center gap-7 text-sm text-[#525E70] dark:text-[#94A3B8]"
          >
            <a href="#funcionalidades" className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white transition-colors">
              Funcionalidades
            </a>
            <a href="#demonstracoes" className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white transition-colors">
              PGCA &amp; Relatórios
            </a>
            <a href="#planos" className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white transition-colors">
              Planos
            </a>
            <a href="#faq" className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white transition-colors">
              FAQ
            </a>
            <a href="#contactos" className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white transition-colors">
              Contactos
            </a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <ThemeToggle />
            <Link
              href="/login"
              className="h-9 inline-flex items-center justify-center rounded-full border border-[#DADCE0] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-4 text-sm font-medium text-[#090D14] dark:text-white whitespace-nowrap leading-none transition-colors"
            >
              Entrar
            </Link>
            <a
              href={trialWhatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex h-9 items-center justify-center rounded-full bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-5 text-sm font-medium text-white whitespace-nowrap leading-none transition-colors"
            >
              Teste 7 dias
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero limpo estilo Google */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 pt-16 sm:pt-24 pb-16 sm:pb-20 text-center space-y-6">
          <p className="text-xs font-mono uppercase tracking-[0.18em] text-[#005288] dark:text-[#38BDF8]">
            Software de Contabilidade Multiempresa · Angola
          </p>

          <h1 className="text-4xl sm:text-5xl md:text-[54px] font-semibold tracking-tight text-balance text-[#090D14] dark:text-white leading-[1.08]">
            Contabilidade simples e de precisão para escritórios em Angola
          </h1>

          <p className="text-base sm:text-lg text-pretty text-[#525E70] dark:text-[#94A3B8] max-w-2xl mx-auto leading-relaxed">
            PGCA oficial (Decreto n.º 82/01), Fluxo de Caixa Directo e Indirecto, Notas às Contas
            oficiais (1–49), relatórios editáveis em Word (.docx), PDF e Excel, mapas fiscais AGT e
            exportação SAF-T (AO) numa única plataforma.
          </p>

          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <a
              href="#planos"
              className="h-11 inline-flex items-center justify-center rounded-full bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-7 text-sm font-medium text-white whitespace-nowrap leading-none transition-colors"
            >
              Ver planos Mensais e Anuais
            </a>
            <Link
              href="/login"
              className="h-11 inline-flex items-center justify-center rounded-full border border-[#DADCE0] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-7 text-sm font-medium text-[#090D14] dark:text-white whitespace-nowrap leading-none transition-colors"
            >
              Entrar na minha conta
            </Link>
          </div>

          <div className="pt-10 border-t border-[#E8EAED] dark:border-[#1B2332] grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
            <div>
              <p className="text-sm font-semibold text-[#090D14] dark:text-white">PGCA 1–49</p>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">Notas oficiais Dec. 82/01</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#090D14] dark:text-white">Word · PDF · Excel</p>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">Relatórios editáveis</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#090D14] dark:text-white">SAF-T (AO)</p>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">Validado v1.01_01</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#090D14] dark:text-white">Fluxo de Caixa</p>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">Directo e Indirecto</p>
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
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance text-[#090D14] dark:text-white">
                Tudo o que o seu escritório de contabilidade precisa
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <article className="text-left rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-6 space-y-3">
                <p className="text-xs font-mono text-[#005288] dark:text-[#38BDF8]">01</p>
                <h3 className="text-base font-semibold text-[#090D14] dark:text-white">
                  PGCA, Notas 1–49 &amp; Fluxo de Caixa
                </h3>
                <p className="text-sm text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                  Plano de contas angolano oficial, Balancete Analítico e do Razão, Balanço, DR,
                  Demonstração de Fluxos de Caixa (Directo e Indirecto) e todas as 49 Notas às
                  Contas PGCA (incluindo Nota 9 detalhada) com exportação editável em Word (.docx).
                </p>
              </article>

              <article className="text-left rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-6 space-y-3">
                <p className="text-xs font-mono text-[#005288] dark:text-[#38BDF8]">02</p>
                <h3 className="text-base font-semibold text-[#090D14] dark:text-white">
                  Fiscalidade AO &amp; SAF-T (AO)
                </h3>
                <p className="text-sm text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                  Declaração Periódica de IVA (Modelo 7), folha salarial com IRT e INSS (3% e 8%),
                  retenções na fonte de 6,5%, activos fixos (DP 207/15), Imposto Industrial (Modelo
                  1) e ficheiro XML SAF-T (AO) validado segundo o esquema oficial da AGT.
                </p>
              </article>

              <article className="text-left rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-6 space-y-3">
                <p className="text-xs font-mono text-[#005288] dark:text-[#38BDF8]">03</p>
                <h3 className="text-base font-semibold text-[#090D14] dark:text-white">
                  Multiempresa &amp; Isolamento Total
                </h3>
                <p className="text-sm text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                  Gira dezenas de empresas-clientes sem qualquer cruzamento de informação. Permissões
                  por colaborador, reconciliação dos 9 bancos angolanos, fecho mensal e anual
                  controlado e trilho de auditoria completo.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* Secção Demonstrações & Guias Especializados (Links Internos SEO) */}
        <section id="demonstracoes" className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#005288] dark:text-[#38BDF8]">
              Conformidade Angola
            </p>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance text-[#090D14] dark:text-white">
              Demonstrações financeiras, relatórios editáveis e rigor fiscal
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {PUBLIC_SEO_PAGES.map((page) => (
              <Link
                key={page.href}
                href={page.href}
                className="group rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] hover:border-[#005288] dark:hover:border-[#1D9BF0] p-6 flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="space-y-1.5">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-[#005288] dark:text-[#38BDF8]">
                    {page.label}
                  </p>
                  <h3 className="text-base font-semibold text-[#090D14] dark:text-white leading-snug">
                    {page.title}
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#005288] dark:text-[#38BDF8] group-hover:underline">
                  Explorar módulo
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 border-t border-[#E8EAED] dark:border-[#1B2332] pt-8 text-left">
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
                Relatórios Editáveis (.docx)
              </h3>
              <p className="text-xs text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                Exporte Balanço, DR, Fluxo de Caixa, Notas às Contas (1–49) e o Relatório &amp;
                Contas completo em Word (.docx), PDF A4 e Excel (.xlsx).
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
                Planos SOMAQUI
              </p>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance text-[#090D14] dark:text-white">
                Preços simples e transparentes em Kwanzas (AOA)
              </h2>
              <p className="text-sm text-pretty text-[#525E70] dark:text-[#94A3B8]">
                Em <strong className="text-[#090D14] dark:text-white">todos os planos</strong> tem acesso a{" "}
                <strong className="text-[#090D14] dark:text-white">todas as funcionalidades e utilizadores ilimitados</strong>{" "}
                — a única diferença é o número de empresas activas. Na modalidade anual beneficia de{" "}
                <strong className="text-[#090D14] dark:text-white">2 meses grátis</strong>.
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
                  Mensal (3 planos)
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
                  Anual · 2 meses grátis (3 planos)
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
                      <p className="text-[11px] font-mono uppercase tracking-wider text-[#005288] dark:text-[#38BDF8]">
                        {plan.cycleLabel}
                      </p>
                      <h3 className="text-xl font-semibold text-[#090D14] dark:text-white mt-1">
                        {plan.name}
                      </h3>
                      <p className="text-xs text-[#525E70] dark:text-[#94A3B8] mt-1 leading-relaxed lg:min-h-[2.5rem]">
                        {plan.subtitle}
                      </p>
                    </div>

                    <div className="pt-4 border-t border-[#E8EAED] dark:border-[#1B2332] space-y-1">
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span className="text-3xl font-semibold font-mono tabular-nums text-[#090D14] dark:text-white whitespace-nowrap">
                          {plan.priceMain}
                        </span>
                        <span className="text-xs text-[#525E70] dark:text-[#8B95A5]">
                          {plan.priceUnit}
                        </span>
                      </div>
                      {plan.savingsNote ? (
                        <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300 lg:min-h-[2.25rem]">
                          {plan.savingsNote}
                        </p>
                      ) : (
                        <p className="text-xs text-[#525E70] dark:text-[#8B95A5] lg:min-h-[2.25rem]">
                          Escolha 1, 2, 3 ou mais meses conforme a sua necessidade
                        </p>
                      )}
                      <p className="inline-flex items-center rounded-md border border-[#005288]/20 dark:border-[#1D9BF0]/30 bg-[#E6F0F8] dark:bg-[#1D9BF0]/15 px-2.5 py-1 text-xs font-semibold text-[#005288] dark:text-[#7DD3FC] mt-1">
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
                    <a
                      href={buildCommercialWhatsAppUrl(plan.whatsappMessage)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`w-full h-10 inline-flex items-center justify-center rounded-full text-sm font-medium transition-colors ${
                        plan.featured
                          ? "bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] text-white"
                          : "border border-[#DADCE0] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] text-[#090D14] dark:text-white"
                      }`}
                    >
                      Escolher {plan.name} via WhatsApp
                    </a>
                    <a
                      href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Subscrição SOMAQUI — ${plan.name}`)}`}
                      className="block text-center text-xs text-[#525E70] dark:text-[#8B95A5] hover:text-[#005288] dark:hover:text-[#38BDF8] py-1"
                    >
                      Ou solicitar por e-mail ({CONTACT_EMAIL})
                    </a>
                  </div>
                </div>
              ))}
            </div>

            {/* Extra opcional */}
            <div className="rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5 sm:p-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#090D14] dark:text-white">
                    Empresa adicional (Planos Essencial e Escritório)
                  </h3>
                  <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">
                    Todos os módulos e utilizadores ilimitados já estão incluídos em qualquer plano — adicione empresas sempre que precisar.
                  </p>
                </div>
                <div className="text-xs shrink-0">
                  <div className="rounded-lg border border-[#E8EAED] dark:border-[#1B2332] bg-[#F8F9FA] dark:bg-[#080B12] px-4 py-2.5">
                    <p className="font-medium text-[#090D14] dark:text-white">Empresa adicional</p>
                    <p className="font-mono tabular-nums text-[#005288] dark:text-[#38BDF8] mt-0.5 whitespace-nowrap">
                      + 2 500 Kz / mês <span className="text-[#525E70] dark:text-[#8B95A5]">(25 000 Kz / ano)</span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Secção FAQ (indexada pelo Google e espelhada no JSON-LD FAQPage) */}
        <section id="faq" className="max-w-4xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-8">
          <div className="text-center space-y-2">
            <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#005288] dark:text-[#38BDF8]">
              Perguntas Frequentes
            </p>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance text-[#090D14] dark:text-white">
              Dúvidas comuns sobre o SOMAQUI
            </h2>
          </div>

          <div className="divide-y divide-[#E8EAED] dark:divide-[#1B2332] rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018]">
            {SOMAQUI_FAQ.map((item) => (
              <details key={item.question} className="group px-5 sm:px-6 py-4">
                <summary className="flex items-center justify-between gap-4 text-sm sm:text-[15px] font-medium text-[#090D14] dark:text-white cursor-pointer list-none">
                  <span>{item.question}</span>
                  <ChevronDown
                    className="h-4 w-4 text-[#525E70] dark:text-[#8B95A5] shrink-0 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <p className="pt-3 text-sm text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </section>

        {/* Contactos Comerciais DISRUPTA */}
        <section
          id="contactos"
          className="max-w-6xl mx-auto px-4 sm:px-6 pb-16 sm:pb-20"
        >
          <div className="rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-[#F8F9FA] dark:bg-[#0C1018] p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-1.5 max-w-xl">
              <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#005288] dark:text-[#38BDF8]">
                Atendimento Comercial · DISRUPTA
              </p>
              <h2 className="text-xl sm:text-2xl font-semibold text-balance text-[#090D14] dark:text-white">
                Pronto para testar o SOMAQUI durante 7 dias?
              </h2>
              <p className="text-sm text-pretty text-[#525E70] dark:text-[#94A3B8]">
                Fale directamente com a equipa da DISRUPTA por WhatsApp ou e-mail para activar a
                conta do seu escritório e receber o link de acesso imediato.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <a
                href={trialWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 inline-flex items-center justify-center rounded-full bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-5 text-sm font-medium text-white whitespace-nowrap transition-colors"
              >
                WhatsApp {CONTACT_WHATSAPP_DISPLAY}
              </a>
              <a
                href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Pedido de informações — SOMAQUI")}`}
                className="h-10 inline-flex items-center justify-center rounded-full border border-[#DADCE0] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-5 text-sm font-medium text-[#090D14] dark:text-white whitespace-nowrap transition-colors"
              >
                {CONTACT_EMAIL}
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* Rodapé minimalista Google com links internos SEO e assinatura DISRUPTA */}
      <footer className="bg-white dark:bg-[#05070B] border-t border-[#E8EAED] dark:border-[#1B2332]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <SomaquiWordmark variant="color" className="h-5 w-auto" />
            <div className="flex flex-wrap items-center gap-5 text-xs text-[#525E70] dark:text-[#8B95A5]">
              {PUBLIC_SEO_PAGES.map((p) => (
                <Link key={p.href} href={p.href} className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white">
                  {p.label}
                </Link>
              ))}
              <a href="#planos" className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white">
                Planos
              </a>
              <a
                href={`https://wa.me/${CONTACT_WHATSAPP_NUMBER}`}
                target="_blank"
                rel="noopener noreferrer"
                className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white"
              >
                {CONTACT_WHATSAPP_DISPLAY}
              </a>
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white"
              >
                {CONTACT_EMAIL}
              </a>
              <Link href="/login" className="whitespace-nowrap hover:text-[#090D14] dark:hover:text-white">
                Entrar
              </Link>
            </div>
          </div>

          <div className="pt-6 border-t border-[#E8EAED] dark:border-[#1B2332] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#525E70] dark:text-[#8B95A5]">
            <p className="font-medium text-[#090D14] dark:text-white">
              Um produto{" "}
              <strong className="tracking-wide text-[#005288] dark:text-[#38BDF8]">DISRUPTA</strong>
            </p>
            <p>© {new Date().getFullYear()} SOMAQUI · Luanda, Angola</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
