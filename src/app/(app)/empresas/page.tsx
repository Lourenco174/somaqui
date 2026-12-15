"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Building2, Plus, Search, X } from "lucide-react";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { ANGOLA_PROVINCES_21 } from "@/lib/angola-tax";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO } from "@/lib/format";

interface Company {
  id: string;
  name: string;
  nif: string;
  defaultCurrency: string;
  status: string;
  notes: string;
  isDemo: boolean;
  createdAt: string;
}

function EmpresasInner() {
  const searchParams = useSearchParams();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState(searchParams.get("search") ?? "");
  const [statusFilter, setStatusFilter] = useState<"ACTIVE" | "ARCHIVED" | "ALL">("ACTIVE");
  const [showCreate, setShowCreate] = useState(false);

  const [name, setName] = useState("");
  const [nif, setNif] = useState("");
  const [address, setAddress] = useState("");
  const [municipality, setMunicipality] = useState("");
  const [province, setProvince] = useState("");
  const [commercialRegistry, setCommercialRegistry] = useState("");
  const [phone, setPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [sectorRegime, setSectorRegime] = useState<"COMMERCIAL_PGC" | "OTHER_CUSTOM">(
    "COMMERCIAL_PGC"
  );
  const [notes, setNotes] = useState("");
  const [seedStarterChart, setSeedStarterChart] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [role, setRole] = useState<string>("TECHNICIAN");

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ status: statusFilter });
      if (search.trim()) params.set("search", search.trim());
      const [compData, meData] = await Promise.all([
        apiFetchJson<{ companies?: Company[] }>(`/api/companies?${params}`),
        apiFetchJson<{ role?: string }>("/api/auth/me"),
      ]);
      setCompanies(compData.companies ?? []);
      if (meData.role) setRole(meData.role);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar empresas.");
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          nif,
          address,
          municipality,
          city: municipality,
          province,
          commercialRegistry,
          phone,
          contactEmail,
          defaultCurrency: "AOA",
          sectorRegime,
          notes,
          seedStarterChart: sectorRegime === "COMMERCIAL_PGC" ? seedStarterChart : false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error ?? "Erro ao criar empresa.");
        return;
      }
      setName("");
      setNif("");
      setAddress("");
      setMunicipality("");
      setProvince("");
      setCommercialRegistry("");
      setPhone("");
      setContactEmail("");
      setNotes("");
      setShowCreate(false);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  const canManage = role === "ADMIN" || role === "ACCOUNTANT";

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
            Empresas-clientes
          </h1>
          <p className="text-sm text-[#5A6578] mt-0.5">
            Cada empresa tem períodos, plano de contas, documentos, tarefas e lançamentos isolados.
          </p>
        </div>
        {canManage ? (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-medium text-white cursor-pointer self-start"
          >
            {showCreate ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4 text-[#16B89A]" />}
            <span>{showCreate ? "Fechar formulário" : "Nova empresa"}</span>
          </button>
        ) : null}
      </div>

      {showCreate ? (
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-[#16B89A]/50 bg-white p-5 space-y-4"
        >
          <h2 className="text-base font-semibold text-[#17243A]">Registar nova empresa-cliente</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label htmlFor="c-name" className="block text-xs font-semibold text-[#17243A] mb-1">
                Denominação social
              </label>
              <input
                id="c-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Huambo Comércio e Serviços, Lda."
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-nif" className="block text-xs font-semibold text-[#17243A] mb-1">
                NIF Angolano
              </label>
              <input
                id="c-nif"
                required
                value={nif}
                onChange={(e) => setNif(e.target.value)}
                placeholder="Ex.: 5401000033 ou 004512345LA042"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
              />
              <p className="text-[11px] text-[#5A6578] mt-1">
                10 dígitos começando por 5 (colectivas) ou 14 caracteres BI (singulares).
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label htmlFor="c-address" className="block text-xs font-semibold text-[#17243A] mb-1">
                Endereço fiscal (SAF-T AO)
              </label>
              <input
                id="c-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Ex.: Rua Amílcar Cabral, n.º 45, Maianga"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-registry" className="block text-xs font-semibold text-[#17243A] mb-1">
                Conservatória / Registo Comercial
              </label>
              <input
                id="c-registry"
                value={commercialRegistry}
                onChange={(e) => setCommercialRegistry(e.target.value)}
                placeholder="Ex.: Luanda 12345"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-muni" className="block text-xs font-semibold text-[#17243A] mb-1">
                Município / Cidade
              </label>
              <input
                id="c-muni"
                value={municipality}
                onChange={(e) => setMunicipality(e.target.value)}
                placeholder="Ex.: Belas / Luanda"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-prov" className="block text-xs font-semibold text-[#17243A] mb-1">
                Província
              </label>
              <select
                id="c-prov"
                value={province}
                onChange={(e) => setProvince(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
              >
                <option value="">Seleccione a província...</option>
                {ANGOLA_PROVINCES_21.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="c-phone" className="block text-xs font-semibold text-[#17243A] mb-1">
                  Telefone
                </label>
                <input
                  id="c-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+244 9..."
                  className="w-full rounded-lg border border-[#D8D3C8] px-2.5 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="c-email" className="block text-xs font-semibold text-[#17243A] mb-1">
                  E-mail
                </label>
                <input
                  id="c-email"
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="geral@..."
                  className="w-full rounded-lg border border-[#D8D3C8] px-2.5 py-2 text-sm"
                />
              </div>
            </div>
          </div>
          <div>
            <label htmlFor="c-regime" className="block text-xs font-semibold text-[#17243A] mb-1">
              Âmbito do plano de contas (Decreto n.º 82/01)
            </label>
            <select
              id="c-regime"
              value={sectorRegime}
              onChange={(e) => {
                const next = e.target.value as "COMMERCIAL_PGC" | "OTHER_CUSTOM";
                setSectorRegime(next);
                if (next === "OTHER_CUSTOM") setSeedStarterChart(false);
                else setSeedStarterChart(true);
              }}
              className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
            >
              <option value="COMMERCIAL_PGC">
                Sociedade Comercial / Empresa Pública — PGC Angolano (Decreto n.º 82/01 + IVA)
              </option>
              <option value="OTHER_CUSTOM">
                Sector regulado ou plano próprio (Banca, Seguros, Estado — não carregar PGC comercial)
              </option>
            </select>
            <p className="text-[11px] text-[#5A6578] mt-1">
              O PGC empresarial (Decreto n.º 82/01, Art. 3.º) exclui instituições financeiras,
              seguradoras e o Plano de Contas do Estado (Decreto Executivo n.º 179/23).
            </p>
          </div>
          <div>
            <label htmlFor="c-notes" className="block text-xs font-semibold text-[#17243A] mb-1">
              Observações internas do escritório
            </label>
            <textarea
              id="c-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notas sobre regime, contacto ou rotina de fecho..."
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          {sectorRegime === "COMMERCIAL_PGC" ? (
            <label className="inline-flex items-start gap-2 text-xs text-[#4A576B] cursor-pointer">
              <input
                type="checkbox"
                checked={seedStarterChart}
                onChange={(e) => setSeedStarterChart(e.target.checked)}
                className="mt-0.5 accent-[#16B89A]"
              />
              <span>
                Carregar o catálogo completo do <strong>PGC Angolano (Classes 1 a 8 · Decreto n.º 82/01 + IVA Dec. Pres. n.º 180/19)</strong>{" "}
                e diários iniciais em AOA.
              </span>
            </label>
          ) : (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              A empresa será criada sem o PGC comercial. Após a criação, importe o plano sectorial
              próprio (CSV/XLSX) no separador <strong>Plano de Contas</strong>.
            </div>
          )}
          {formError ? (
            <div role="alert" className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-900">
              {formError}
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-semibold text-white cursor-pointer"
            >
              {submitting ? "A guardar..." : "Guardar empresa"}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-lg border border-[#E5E1D7] px-4 py-2 text-sm text-[#4A576B] hover:bg-[#FAF8F2] cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="h-4 w-4 text-[#6D7A8E] absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar empresa por nome ou NIF..."
            className="w-full rounded-lg border border-[#E5E1D7] bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select
          aria-label="Filtrar estado das empresas"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "ACTIVE" | "ARCHIVED" | "ALL")}
          className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
        >
          <option value="ACTIVE">Activas</option>
          <option value="ARCHIVED">Arquivadas</option>
          <option value="ALL">Todas</option>
        </select>
      </div>

      {/* Lista */}
      {loadError ? <LoadErrorBanner message={loadError} onRetry={loadData} /> : null}
      <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-[#5A6578]">A carregar empresas...</div>
        ) : companies.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Building2 className="h-8 w-8 text-[#94A3B8] mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-[#17243A]">Nenhuma empresa encontrada.</p>
            <p className="text-xs text-[#5A6578]">
              Ajuste os filtros ou registe uma nova empresa-cliente para começar.
            </p>
          </div>
        ) : (
          <>
            {/* Cartões mobile para empresas */}
            <div className="md:hidden divide-y divide-[#F1F3F4]">
              {companies.map((c) => (
                <Link
                  key={c.id}
                  href={`/empresas/${c.id}`}
                  className="block p-4 hover:bg-[#F8F9FA] transition-colors space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-sm text-[#202124] truncate">{c.name}</p>
                      <p className="text-xs font-mono text-[#5F6368]">
                        NIF {c.nif} · {c.defaultCurrency}
                      </p>
                    </div>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#5F6368]">
                    <span>Criada em {formatDateAO(c.createdAt)}</span>
                    <span className="font-medium text-[#1A73E8]">Gerir →</span>
                  </div>
                </Link>
              ))}
            </div>

            {/* Tabela desktop */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#FAF8F2] text-xs uppercase tracking-wider text-[#5A6578] border-b border-[#ECE8DF]">
                  <tr>
                    <th className="px-5 py-3 font-semibold">Empresa</th>
                    <th className="px-4 py-3 font-semibold">NIF</th>
                    <th className="px-4 py-3 font-semibold">Moeda</th>
                    <th className="px-4 py-3 font-semibold">Estado</th>
                    <th className="px-4 py-3 font-semibold">Criada em</th>
                    <th className="px-5 py-3 font-semibold text-right">Detalhe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE8DF]">
                  {companies.map((c) => (
                    <tr key={c.id} className="hover:bg-[#FAF8F2]/60">
                      <td className="px-5 py-3.5">
                        <Link
                          href={`/empresas/${c.id}`}
                          className="font-semibold text-[#17243A] hover:text-[#0E8A73]"
                        >
                          {c.name}
                        </Link>
                        {c.notes ? (
                          <p className="text-xs text-[#5A6578] line-clamp-1 mt-0.5">{c.notes}</p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-[#4A576B]">{c.nif}</td>
                      <td className="px-4 py-3.5 text-xs font-medium">{c.defaultCurrency}</td>
                      <td className="px-4 py-3.5">
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="px-4 py-3.5 text-xs text-[#5A6578]">
                        {formatDateAO(c.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Link
                          href={`/empresas/${c.id}`}
                          className="text-xs font-semibold text-[#17243A] hover:text-[#0E8A73]"
                        >
                          Gerir →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function EmpresasPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar empresas...</div>}>
      <EmpresasInner />
    </Suspense>
  );
}
