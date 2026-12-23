import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FFFFFF",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://somaqui.online"),
  applicationName: "SOMAQUI",
  title: {
    default: "SOMAQUI — Software de Contabilidade em Angola (PGCA, SAF-T AO e AGT)",
    template: "%s | SOMAQUI",
  },
  description:
    "Plataforma de contabilidade multiempresa para escritórios em Angola. PGCA oficial (Decreto n.º 82/01), Balanço, DR, Fluxo de Caixa, Notas às Contas 1–49, relatórios editáveis em Word/PDF/Excel, SAF-T (AO), IVA Modelo 7, IRT/INSS e Imposto Industrial Modelo 1. Um produto DISRUPTA.",
  keywords: [
    "software de contabilidade angola",
    "contabilidade angola",
    "PGCA angola",
    "Decreto 82/01",
    "SAF-T AO",
    "SAF-T angola AGT",
    "notas às contas PGCA",
    "demonstração de fluxos de caixa angola",
    "balanço patrimonial angola",
    "IVA modelo 7 angola",
    "folha salarial IRT INSS angola",
    "imposto industrial modelo 1",
    "escritório de contabilidade luanda",
    "SOMAQUI",
    "DISRUPTA",
  ],
  authors: [{ name: "DISRUPTA", url: "https://somaqui.online" }],
  creator: "DISRUPTA",
  publisher: "DISRUPTA",
  category: "business",
  alternates: {
    canonical: "/",
    languages: {
      "pt-AO": "/",
      pt: "/",
    },
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48", type: "image/x-icon" },
      { url: "/icon-48.png", sizes: "48x48", type: "image/png" },
      { url: "/icon-96.png", sizes: "96x96", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.webmanifest",
  openGraph: {
    type: "website",
    locale: "pt_AO",
    url: "https://somaqui.online",
    siteName: "SOMAQUI",
    title: "SOMAQUI — Software de Contabilidade em Angola (PGCA, SAF-T AO e AGT)",
    description:
      "Contabilidade multiempresa para escritórios em Angola: PGCA oficial, Balanço, DR, Fluxo de Caixa, Notas às Contas 1–49, exportação Word (.docx), PDF e Excel, SAF-T (AO) e Fiscalidade AGT.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "SOMAQUI — Software de Contabilidade em Angola",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "SOMAQUI — Software de Contabilidade em Angola",
    description:
      "PGCA oficial (Dec. 82/01), Fluxo de Caixa, Notas às Contas 1–49, relatórios editáveis em Word/PDF/Excel e SAF-T (AO) validado para a AGT.",
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? { verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION } }
    : {}),
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "SOMAQUI",
  },
};

// Abre sempre em Modo Claro (Branco) por defeito; só activa o Modo Escuro se o utilizador tiver escolhido
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("somaqui:theme");var d=t==="dark";document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",d?"#05070B":"#FFFFFF");}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="pt-AO"
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-[#FFFFFF] dark:bg-[#05070B] text-[#090D14] dark:text-white font-sans font-normal antialiased selection:bg-[#1D9BF0]/25 selection:text-[#005288] dark:selection:text-white">
        {children}
      </body>
    </html>
  );
}
