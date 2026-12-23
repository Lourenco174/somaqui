import React from "react";
import {
  COMPANY_NAME,
  CONTACT_EMAIL,
  CONTACT_WHATSAPP_NUMBER,
  SITE_NAME,
  SITE_URL,
  SOMAQUI_FAQ,
} from "@/lib/seo-data";

function JsonLdScript({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\\u003c"),
      }}
    />
  );
}

/**
 * Dados estruturados completos (Organization, WebSite, SoftwareApplication e FAQPage)
 * para ajudar o Google a exibir o nome oficial SOMAQUI, o logo, preços AOA e perguntas frequentes.
 */
export function SomaquiHomeJsonLd() {
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        legalName: COMPANY_NAME,
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/icon-512.png`,
          width: 512,
          height: 512,
        },
        image: `${SITE_URL}/og-image.png`,
        email: CONTACT_EMAIL,
        telephone: `+${CONTACT_WHATSAPP_NUMBER}`,
        address: {
          "@type": "PostalAddress",
          addressLocality: "Luanda",
          addressCountry: "AO",
        },
        contactPoint: {
          "@type": "ContactPoint",
          telephone: `+${CONTACT_WHATSAPP_NUMBER}`,
          email: CONTACT_EMAIL,
          contactType: "sales",
          areaServed: "AO",
          availableLanguage: ["pt-AO", "pt"],
        },
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        alternateName: ["Somaqui Angola", "Somaqui Contabilidade"],
        inLanguage: "pt-AO",
        publisher: {
          "@id": `${SITE_URL}/#organization`,
        },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: SITE_NAME,
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "Accounting Software",
        operatingSystem: "Web",
        inLanguage: "pt-AO",
        url: SITE_URL,
        image: `${SITE_URL}/og-image.png`,
        description:
          "Software de contabilidade multiempresa em Angola com PGCA oficial (Decreto n.º 82/01), Balanço, Demonstração de Resultados, Fluxo de Caixa Directo e Indirecto, Notas às Contas 1–49, relatórios editáveis em Word (.docx), PDF e Excel, SAF-T (AO) validado, IVA Modelo 7, IRT/INSS e Imposto Industrial Modelo 1.",
        provider: {
          "@id": `${SITE_URL}/#organization`,
        },
        areaServed: {
          "@type": "Country",
          name: "Angola",
        },
        featureList: [
          "PGCA oficial (Decreto n.º 82/01) completo e versionado",
          "Balanço Patrimonial, Demonstração de Resultados (Natureza e Funções) e DMCP",
          "Demonstração de Fluxos de Caixa (Método Directo e Indirecto) reconciliada",
          "Notas às Contas Oficiais PGCA (1–49) e IAS/IFRS (50–52) com Nota 9 completa",
          "Exportação editável em Microsoft Word (.docx), PDF A4 assinável, Excel (.xlsx) e CSV",
          "Exportação e validação XML SAF-T (AO) v1.01_01 para a AGT",
          "Declaração Periódica de IVA (Modelo 7) e retenções na fonte de 6,5%",
          "Folha Salarial com IRT e INSS (3% e 8%)",
          "Activos Fixos (DP 207/15), Inventários (Circular 05/2026) e Imposto Industrial (Modelo 1)",
          "Reconciliação bancária dos 9 principais bancos de Angola",
          "Arquitectura multiempresa com isolamento total e trilho de auditoria",
        ],
        offers: {
          "@type": "AggregateOffer",
          priceCurrency: "AOA",
          lowPrice: 25000,
          highPrice: 179000,
          offerCount: 3,
          offers: [
            {
              "@type": "Offer",
              name: "Plano Essencial Mensal (até 5 empresas)",
              price: 25000,
              priceCurrency: "AOA",
              url: `${SITE_URL}/#planos`,
            },
            {
              "@type": "Offer",
              name: "Plano Escritório Mensal (até 25 empresas)",
              price: 69000,
              priceCurrency: "AOA",
              url: `${SITE_URL}/#planos`,
            },
            {
              "@type": "Offer",
              name: "Plano Corporativo Mensal (empresas ilimitadas)",
              price: 179000,
              priceCurrency: "AOA",
              url: `${SITE_URL}/#planos`,
            },
          ],
        },
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE_URL}/#faq`,
        mainEntity: SOMAQUI_FAQ.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };

  return <JsonLdScript data={graph} />;
}

export function BreadcrumbJsonLd({
  items,
}: {
  items: Array<{ name: string; url: string }>;
}) {
  const data = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: item.name,
      item: item.url,
    })),
  };

  return <JsonLdScript data={data} />;
}
