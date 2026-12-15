import type { Metadata, Viewport } from "next";
import { Roboto, Roboto_Mono } from "next/font/google";
import "./globals.css";

const roboto = Roboto({
  subsets: ["latin"],
  weight: ["300", "400", "500", "700"],
  variable: "--font-sans",
  display: "swap",
});

const robotoMono = Roboto_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#F8F9FA",
};

export const metadata: Metadata = {
  title: "Somaqui — Contabilidade Simples para Escritórios em Angola",
  description:
    "Contabilidade multiempresa simples e leve para escritórios em Angola. PGCA oficial, documentos OCR, SAF-T (AO) e fecho mensal rápido.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Somaqui",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-AO" className={`${roboto.variable} ${robotoMono.variable}`}>
      <body className="min-h-screen bg-[#F8F9FA] text-[#202124] font-sans font-normal antialiased selection:bg-[#E8F0FE] selection:text-[#1967D2]">
        {children}
      </body>
    </html>
  );
}
