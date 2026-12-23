import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import { BreadcrumbJsonLd } from "@/components/seo-json-ld";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { CONTACT_WHATSAPP_NUMBER, SITE_URL } from "@/lib/seo-data";

export const metadata: Metadata = {
  title: "PGCA Angola (Decreto n.º 82/01) — Balanço, Notas 1–49 e Fluxo de Caixa",
  description:
    "Software de contabilidade em Angola em conformidade com o PGCA (Decreto n.º 82/01): Balanço Patrimonial, DR, Fluxo de Caixa Directo e Indirecto, 49 Notas às Contas (incluindo Nota 9 completa) e relatórios editáveis em Word (.docx), PDF e Excel.",
  alternates: { canonical: "/pgca-angola" },
};

const WHATSAPP_URL = `https://wa.me/${CONTACT_WHATSAPP_NUMBER}?text=${encodeURIComponent(
  "Olá DISRUPTA! Quero saber mais sobre o módulo PGCA, Notas 1–49 e Fluxo de Caixa do SOMAQUI."
)}`;

export default function PgcaAngolaPage() {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#05070B] text-[#090D14] dark:text-white">
      <BreadcrumbJsonLd
        items={[
          { name: "SOMAQUI", url: `${SITE_URL}/` },
          { name: "PGCA Angola (Decreto n.º 82/01)", url: `${SITE_URL}/pgca-angola` },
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
            Plano Geral de Contabilidade Angolano
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight leading-tight">
            PGCA (Decreto n.º 82/01), Notas às Contas 1–49 e Fluxo de Caixa reconciliado
          </h1>
          <p className="text-base text-[#525E70] dark:text-[#94A3B8] leading-relaxed">
            O SOMAQUI prepara automaticamente as demonstrações financeiras completas exigidas em
            Angola — alinhadas ao Decreto n.º 82/01 e prontas para download em{" "}
            <strong className="text-[#090D14] dark:text-white">Microsoft Word (.docx) editável</strong>,
            PDF A4 assinável e Excel (.xlsx).
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            {
              title: "Balanço Patrimonial & DR (Natureza e Funções)",
              text: "Partição estanque das Classes 1 a 8 garantindo equilíbrio permanente (Activo = Capital Próprio + Passivo), comparativo N vs N-1 e drill-down directo para o Razão.",
            },
            {
              title: "Notas às Contas Oficiais (1–49 PGCA + 50–52 IAS/IFRS)",
              text: "Geração automática de todas as 49 notas oficiais (Introdução, Balanço, Resultados, Outras e Fluxos de Caixa), com critério legal de materialidade (10% do Activo / 5% dos Proveitos).",
            },
            {
              title: "Nota 9 completa (muito além de Clientes)",
              text: "Decomposição em 3 quadros: Valor Bruto, Provisões (38) e Valor Líquido N vs N-1 para Não Corrente (37.1/37.2) e Corrente (31, 32.9, 34, 35, 36, 37), movimentos da conta 38 e subcontas.",
            },
            {
              title: "Demonstração de Fluxos de Caixa (Directo e Indirecto)",
              text: "Caixa e Equivalentes (42, 43, 44, 45 e 48) reconciliados com a Nota 47, classificação multi-linha incluindo IVA na operação e diferença algébrica 0,00 Kz.",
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
            <h2 className="text-lg font-semibold">Pacote Completo Relatório &amp; Contas em Word (.docx)</h2>
            <p className="text-sm text-[#525E70] dark:text-[#94A3B8]">
              Gere Balanço, DR, DFC, DMCP e as 49 Notas num único ficheiro editável pronto para revisão e assinatura.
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
          <Link href="/saft-ao" className="hover:underline">SAF-T (AO) v1.01_01 validado →</Link>
          <Link href="/fiscalidade-angola" className="hover:underline">Fiscalidade Angola (IVA, IRT, INSS, II) →</Link>
          <Link href="/#planos" className="hover:underline">Ver planos e preços em Kwanzas →</Link>
        </nav>
      </main>
    </div>
  );
}
