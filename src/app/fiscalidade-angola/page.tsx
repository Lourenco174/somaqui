import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import { BreadcrumbJsonLd } from "@/components/seo-json-ld";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { CONTACT_WHATSAPP_NUMBER, SITE_URL } from "@/lib/seo-data";

export const metadata: Metadata = {
  title: "Fiscalidade Angola — IVA Modelo 7, Folha Salarial IRT/INSS e Imposto Industrial",
  description:
    "Software fiscal para Angola: apuramento de IVA (Modelo 7), retenções na fonte 6,5%, Folha Salarial com IRT e INSS (3%/8%), Activos Fixos (DP 207/15), Inventários (Circular 05/2026) e Imposto Industrial (Modelo 1).",
  alternates: { canonical: "/fiscalidade-angola" },
};

const WHATSAPP_URL = `https://wa.me/${CONTACT_WHATSAPP_NUMBER}?text=${encodeURIComponent(
  "Olá DISRUPTA! Quero conhecer o módulo de Fiscalidade Angola e Folha Salarial do SOMAQUI."
)}`;

export default function FiscalidadeAngolaPage() {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#05070B] text-[#090D14] dark:text-white">
      <BreadcrumbJsonLd
        items={[
          { name: "SOMAQUI", url: `${SITE_URL}/` },
          { name: "Fiscalidade Angola", url: `${SITE_URL}/fiscalidade-angola` },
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
            Impostos &amp; Folha Salarial · Angola
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight leading-tight">
            IVA Modelo 7, Folha Salarial (IRT/INSS), Retenções 6,5% e Imposto Industrial
          </h1>
          <p className="text-base text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
            Automatize os principais mapas fiscais e contabilísticos exigidos pela AGT e pelo INSS
            em Angola, com integração directa no razão PGCA, calendário fiscal vivo e fecho mensal
            e anual guiado.
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            {
              title: "IVA Modelo 7 & Retenções 6,5%",
              text: "Apuramento automático de IVA liquidado, dedutível, pró-rata e IVA cativo, gerando o rascunho contabilístico exacto nas subcontas 34.5.6 e 34.5.7. Controlo de retenções de II (6,5%) e IP.",
            },
            {
              title: "Folha Salarial (IRT & INSS 3% / 8%)",
              text: "Cálculo automático segundo tabelas versionadas, segregando Empregados (72.2 / 36.1.2) e Órgãos Sociais (72.1 / 36.1.1), com integração nas contas 34.3 e 34.9.1.",
            },
            {
              title: "Imposto Industrial (Modelo 1)",
              text: "Cálculo anual da matéria colectável, reporte de prejuízos fiscais, amortizações não aceites (DP n.º 207/15) e pré-preenchimento do crédito de retenções de 6,5%.",
            },
            {
              title: "Activos Fixos, Inventários & 9 Bancos AO",
              text: "Ficheiro de imobilizado com taxas máximas DP n.º 207/15, mapa de inventários (Circular 05/2026) e reconciliação nativa de extractos dos 9 principais bancos em Angola.",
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
            <h2 className="text-lg font-semibold">Simplifique o fecho fiscal das suas empresas</h2>
            <p className="text-sm text-[#525E70] dark:text-[#94A3B8]">
              Peça o teste gratuito de 7 dias com a equipa DISRUPTA.
            </p>
          </div>
          <a
            href={WHATSAPP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#005288] dark:bg-[#1D9BF0] px-5 py-2.5 text-sm font-medium text-white whitespace-nowrap"
          >
            Pedir teste 7 dias
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </section>

        <nav aria-label="Páginas relacionadas" className="pt-4 border-t border-[#E8EAED] dark:border-[#1B2332] flex flex-wrap gap-5 text-xs text-[#005288] dark:text-[#38BDF8]">
          <Link href="/pgca-angola" className="hover:underline">PGCA (Dec. 82/01), Notas 1–49 e Fluxo de Caixa →</Link>
          <Link href="/saft-ao" className="hover:underline">SAF-T (AO) v1.01_01 validado →</Link>
          <Link href="/#planos" className="hover:underline">Ver planos e preços em Kwanzas →</Link>
        </nav>
      </main>
    </div>
  );
}
