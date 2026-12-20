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
  title: "SOMAQUI — Contabilidade de Precisão para Escritórios em Angola",
  description:
    "Plataforma contabilística multiempresa para escritórios em Angola. PGCA oficial, documentos, SAF-T (AO), Fiscalidade AO e fecho mensal rápido. Um produto DISRUPTA.",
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
