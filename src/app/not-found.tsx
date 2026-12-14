import React from "react";
import Link from "next/link";
import { ArrowLeft, SearchX } from "lucide-react";
import { SomaquiWordmark } from "@/components/somaqui-logo";

export default function NotFoundPage() {
  return (
    <main className="min-h-screen bg-[#FAF8F2] text-[#17243A] flex items-center justify-center px-4 py-10">
      <div className="max-w-md w-full rounded-2xl border border-[#E5E1D7] bg-white p-7 text-center space-y-4">
        <div className="flex justify-center">
          <SomaquiWordmark className="h-8 w-auto" />
        </div>
        <div className="inline-flex items-center justify-center rounded-full bg-[#FAF8F2] border border-[#E5E1D7] p-3">
          <SearchX className="h-6 w-6 text-[#5A6578]" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold text-[#17243A]">Página não encontrada</h1>
          <p className="text-sm text-[#5A6578]">
            O endereço solicitado não existe ou já não está disponível neste escritório.
          </p>
        </div>
        <div className="flex items-center justify-center gap-3 pt-2">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-semibold text-white"
          >
            <ArrowLeft className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
            Ir para Visão geral
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-[#E5E1D7] px-4 py-2 text-sm font-medium text-[#17243A] hover:bg-[#FAF8F2]"
          >
            Iniciar sessão
          </Link>
        </div>
      </div>
    </main>
  );
}
