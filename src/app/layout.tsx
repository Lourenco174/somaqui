import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Somaqui — Contabilidade cloud para escritórios em Angola",
  description:
    "Plataforma de contabilidade multiempresa para escritórios e consultores em Angola. Rigor em partidas dobradas, fechos organizados e trilho auditável.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-AO" className={plusJakarta.variable}>
      <body className="min-h-screen bg-[#FAF8F2] text-[#17243A] font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
