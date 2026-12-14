"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";

export default function AppSectionError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-2xl border border-rose-200 bg-white p-6 max-w-2xl mx-auto my-8 space-y-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="h-5 w-5 text-rose-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1">
          <h1 className="text-base font-semibold text-[#17243A]">
            Erro ao carregar esta secção do escritório
          </h1>
          <p className="text-sm text-[#4A576B]">
            {error?.message && error.message.length < 240
              ? error.message
              : "Não foi possível completar o pedido neste momento. Tente novamente ou regresse à Visão geral."}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5 text-[#16B89A]" aria-hidden="true" />
          Tentar novamente
        </button>
        <Link
          href="/"
          className="rounded-lg border border-[#E5E1D7] px-4 py-2 text-xs font-medium text-[#17243A] hover:bg-[#FAF8F2]"
        >
          Voltar à Visão geral
        </Link>
      </div>
    </div>
  );
}
