import type { Metadata } from "next";
import { Plus_Jakarta_Sans, Roboto_Mono } from "next/font/google";
import "./globals.css";

const googleSansLike = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const robotoMono = Roboto_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Somaqui — Contabilidade Cloud para Escritórios em Angola",
  description:
    "Plataforma de contabilidade multiempresa para escritórios em Angola. PGCA oficial, SAF-T (AO) validado, fiscalidade 2026 e fecho mensal rápido.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-AO" className={`${googleSansLike.variable} ${robotoMono.variable}`}>
      <body className="min-h-screen bg-[#F8FAFD] text-[#1F1F1F] font-sans antialiased selection:bg-[#C2E7FF] selection:text-[#001D35]">
        {children}
      </body>
    </html>
  );
}
