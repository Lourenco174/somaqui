"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

export function QuickSearchBar({
  companies,
}: {
  companies: { companyId: string; companyName: string }[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [scope, setScope] = useState<"documentos" | "lancamentos" | "empresas">("documentos");

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const params = new URLSearchParams();
    if (companyId) params.set("companyId", companyId);
    if (query.trim()) params.set("search", query.trim());
    const qs = params.toString();
    router.push(`/${scope}${qs ? `?${qs}` : ""}`);
  }

  return (
    <form
      onSubmit={handleSearch}
      className="rounded-xl border border-[#E5E1D7] bg-white p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
      role="search"
      aria-label="Pesquisa rápida no escritório"
    >
      <div className="relative flex-1">
        <Search
          className="h-4 w-4 text-[#6D7A8E] absolute left-3 top-1/2 -translate-y-1/2"
          aria-hidden="true"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Pesquisar por documento, número, empresa ou descrição..."
          className="w-full rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] pl-9 pr-3 py-2 text-sm text-[#17243A] placeholder:text-[#7A869A]"
        />
      </div>

      <select
        aria-label="Filtrar empresa"
        value={companyId}
        onChange={(e) => setCompanyId(e.target.value)}
        className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-3 py-2 text-sm text-[#17243A]"
      >
        <option value="">Todas as empresas</option>
        {companies.map((c) => (
          <option key={c.companyId} value={c.companyId}>
            {c.companyName}
          </option>
        ))}
      </select>

      <select
        aria-label="Área de pesquisa"
        value={scope}
        onChange={(e) => setScope(e.target.value as "documentos" | "lancamentos" | "empresas")}
        className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-3 py-2 text-sm text-[#17243A]"
      >
        <option value="documentos">Em Documentos</option>
        <option value="lancamentos">Em Lançamentos</option>
        <option value="empresas">Em Empresas</option>
      </select>

      <button
        type="submit"
        className="rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-medium text-white cursor-pointer"
      >
        Procurar
      </button>
    </form>
  );
}
