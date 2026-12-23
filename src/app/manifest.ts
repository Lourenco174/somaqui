import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SOMAQUI — Software de Contabilidade em Angola",
    short_name: "SOMAQUI",
    description:
      "Plataforma contabilística multiempresa para escritórios em Angola. PGCA oficial (Decreto n.º 82/01), Fluxo de Caixa, Notas às Contas 1–49, SAF-T (AO) e Fiscalidade AGT.",
    start_url: "/",
    display: "standalone",
    background_color: "#FFFFFF",
    theme_color: "#005288",
    lang: "pt-AO",
    icons: [
      {
        src: "/icon-48.png",
        sizes: "48x48",
        type: "image/png",
      },
      {
        src: "/icon-96.png",
        sizes: "96x96",
        type: "image/png",
      },
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
