import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import { BreadcrumbJsonLd } from "@/components/seo-json-ld";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { CONTACT_WHATSAPP_NUMBER, SITE_URL } from "@/lib/seo-data";

export const metadata: Metadata = {
  title: "SAF-T (AO) v1.01_01 Angola — Exportação e Validação XSD para a AGT",
  description:
    "Exporte e valide o ficheiro XML SAF-T (AO) v1.01_01 em conformidade com o esquema oficial da AGT em Angola. Auditoria automática, importação de facturação SAF-T e equilíbrio contabilístico garantido.",
  alternates: { canonical: "/saft-ao" },
};

const WHATSAPP_URL = `https://wa.me/${CONTACT_WHATSAPP_NUMBER}?text=${encodeURIComponent(
  "Olá DISRUPTA! Quero experimentar a exportação e validação SAF-T (AO) do SOMAQUI."
)}`;

export default function SaftAoPage() {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#05070B] text-[#090D14] dark:text-white">
      <BreadcrumbJsonLd
        items={[
          { name: "SOMAQUI", url: `${SITE_URL}/` },
          { name: "SAF-T (AO) Angola", url: `${SITE_URL}/saft-ao` },
        ]}
      />
      <header className="sticky top-0 z-20 bg-white/95 dark:bg-[#05070B]/95 backdrop-blur-xs border-b border-[#E8EAED] dark:border-[#1B2332]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center">
            <SomaquiWordmark variant="color" className="h-5 sm:h-6 w-auto" />
          </Link>
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] dark:border-[#1E2738] px-3.5 py-1.5 text-xs font-medium hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Início
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center rounded-full bg-[#005288] dark:bg-[#1D9BF0] px-4 py-1.5 text-xs font-medium text-white"
            >
              Entrar
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl mx-auto px-4 sm:px-6 py-14 space-y-12">
        <section className="space-y-4 max-w-3xl">
          <p className="text-xs font-mono uppercase tracking-[0.16em] text-[#005288] dark:text-[#38BDF8]">
            Conformidade AGT · Angola
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight leading-tight">
            Exportação e validação real de SAF-T (AO) v1.01_01 para a AGT
          </h1>
          <p className="text-base text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
            Gere o ficheiro XML SAF-T (AO) directamente a partir dos lançamentos contabilísticos
            publicados, com validação automática contra o esquema XSD oficial (SAFTAO1.01_01.xsd)
            antes da submissão à Administração Geral Tributária.
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            {
              title: "Validação XSD oficial sem erros",
              text: "Verificação de hierarquia de contas (GR/GA), equilíbrio Débito = Crédito, ordem DebitLine/CreditLine, tabelas de clientes/fornecedores e TaxTable (14%, 7%, 5%, 1% e 0%).",
            },
            {
              title: "Importação de SAF-T de facturação",
              text: "Importe ficheiros SAF-T emitidos pelo software de facturação do cliente para acelerar o lançamento contabilístico e reduzir erros manuais.",
            },
            {
              title: "Trilho de auditoria completo",
              text: "Cada lançamento exportado mantém referência ao documento de origem, data, diário, utilizador e histórico de estornos.",
            },
            {
              title: "Pronto para vários exercícios e empresas",
              text: "Gira e valide o SAF-T (AO) de dezenas de empresas-clientes de forma isolada, com relatórios de pré-validação em segundos.",
            },
          ].map((card) => (
            <article
              key={card.title}
              className="rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-[#F8F9FA] dark:bg-[#0C1018] p-6 space-y-2"
            >
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#005288] dark:text-[#1D9BF0] shrink-0 mt-1" aria-hidden="true" />
                <h2 className="text-base font-semibold">{card.title}</h2>
              </div>
              <p className="text-sm text-[#525E70] dark:text-[#94A3B8] leading-relaxed pl-6">
                {card.text}
              </p>
            </article>
          ))}
        </section>

        <section className="rounded-xl border border-[#E8EAED] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Teste o SAF-T (AO) no seu escritório</h2>
            <p className="text-sm text-[#525E70] dark:text-[#94A3B8]">
              Active 7 dias de teste gratuito com todas as funcionalidades desbloqueadas.
            </p>
          </div>
          <a
            href={WHATSAPP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#005288] dark:bg-[#1D9BF0] px-5 py-2.5 text-sm font-medium text-white whitespace-nowrap"
          >
            Falar no WhatsApp
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </section>

        <nav aria-label="Páginas relacionadas" className="pt-4 border-t border-[#E8EAED] dark:border-[#1B2332] flex flex-wrap gap-5 text-xs text-[#005288] dark:text-[#38BDF8]">
          <Link href="/pgca-angola" className="hover:underline">PGCA (Dec. 82/01), Notas 1–49 e Fluxo de Caixa →</Link>
          <Link href="/fiscalidade-angola" className="hover:underline">Fiscalidade Angola (IVA, IRT, INSS, II) →</Link>
          <Link href="/#planos" className="hover:underline">Ver planos e preços em Kwanzas →</Link>
        </nav>
      </main>
    </div>
  );
}
