"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { SomaquiWordmark } from "@/components/somaqui-logo";

export default function GlobalErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="min-h-screen bg-[#FAF8F2] text-[#17243A] flex items-center justify-center px-4 py-10">
      <div className="max-w-lg w-full rounded-2xl border border-[#E5E1D7] bg-white p-7 space-y-4">
        <SomaquiWordmark className="h-8 w-auto" />
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-rose-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-[#17243A]">
              Não foi possível carregar esta página
            </h1>
            <p className="text-sm text-[#4A576B] leading-relaxed">
              {error?.message && error.message.length < 240
                ? error.message
                : "Ocorreu um erro inesperado ao comunicar com o servidor. Os seus registos contabilísticos não foram alterados."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-semibold text-white cursor-pointer"
          >
            <RefreshCw className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
            Tentar novamente
          </button>
          <Link
            href="/login"
            className="rounded-lg border border-[#E5E1D7] px-4 py-2 text-sm font-medium text-[#17243A] hover:bg-[#FAF8F2]"
          >
            Voltar ao início de sessão
          </Link>
        </div>
      </div>
    </main>
  );
}
