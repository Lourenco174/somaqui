import type { MetadataRoute } from "next";

const SITE_URL = "https://somaqui.online";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/pgca-angola",
          "/saft-ao",
          "/fiscalidade-angola",
          "/favicon.ico",
          "/icon.svg",
          "/icon-48.png",
          "/icon-96.png",
          "/icon-192.png",
          "/icon-512.png",
          "/apple-touch-icon.png",
          "/og-image.png",
          "/manifest.webmanifest",
          "/somaqui-indexnow-key.txt",
        ],
        disallow: [
          "/api/",
          "/admin/",
          "/empresas/",
          "/documentos/",
          "/lancamentos/",
          "/reconciliacao/",
          "/fecho/",
          "/fiscalidade/",
          "/relatorios/",
          "/impressao/",
          "/tarefas/",
          "/copilot/",
          "/escritorio/",
          "/migracao/",
          "/equipa/",
          "/portal/",
          "/login",
          "/site",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
