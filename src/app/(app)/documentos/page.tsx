"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, Check, Download, FileText, Info, Plus, Search, X } from "lucide-react";
import { DocumentVaultPanel } from "@/components/document-vault-panel";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO } from "@/lib/format";
import { formatKz, parseMoneyToMinor } from "@/lib/money";
import { pickDefaultPeriod } from "@/lib/periods";

interface DocItem {
  id: string;
  companyId: string;
  companyName: string;
  periodId: string;
  periodName: string;
  docType: string;
  docNumber: string;
  docDate: string;
  description: string;
  amountMinor: number;
  status: string;
  assignedToName: string | null;
  notes: string;
  duplicateOfDocumentId: string | null;
  duplicateReason: string | null;
  duplicateReviewedAt: string | null;
}

interface CompanyOption {
  id: string;
  name: string;
}

interface PeriodOption {
  id: string;
  companyId: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
}

function DocumentosInner() {
  const searchParams = useSearchParams();
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [periods, setPeriods] = useState<PeriodOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [companyFilter, setCompanyFilter] = useState(searchParams.get("companyId") ?? "");
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") ?? "ALL");
  const [search, setSearch] = useState(searchParams.get("search") ?? "");
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [fCompanyId, setFCompanyId] = useState("");
  const [fPeriodId, setFPeriodId] = useState("");
  const [fType, setFType] = useState("Fatura");
  const [fNumber, setFNumber] = useState("");
  const [fDate, setFDate] = useState(new Date().toISOString().slice(0, 10));
  const [fDesc, setFDesc] = useState("");
  const [fAmount, setFAmount] = useState("");
  const [fNotes, setFNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams();
      if (companyFilter) qs.set("companyId", companyFilter);
      if (statusFilter && statusFilter !== "ALL") qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      if (onlyDuplicates) qs.set("duplicates", "true");

      const [dJson, cJson, pJson] = await Promise.all([
        apiFetchJson<{ documents?: DocItem[] }>(`/api/documents?${qs}`),
        apiFetchJson<{ companies?: CompanyOption[] }>("/api/companies?status=ACTIVE"),
        apiFetchJson<{ periods?: PeriodOption[] }>("/api/periods"),
      ]);
      setDocs(dJson.documents ?? []);
      const comps: CompanyOption[] = cJson.companies ?? [];
      const pers: PeriodOption[] = pJson.periods ?? [];
      setCompanies(comps);
      setPeriods(pers);

      if (!fCompanyId && comps.length > 0) {
        const defaultComp = companyFilter || comps[0].id;
        setFCompanyId(defaultComp);
        const openPeriod = pickDefaultPeriod(pers, defaultComp);
        if (openPeriod) setFPeriodId(openPeriod.id);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar documentos.");
    } finally {
      setLoading(false);
    }
  }, [companyFilter, statusFilter, search, onlyDuplicates, fCompanyId]);

  useEffect(() => {
    load();
  }, [load]);

  const companyPeriods = periods.filter((p) => p.companyId === fCompanyId);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    let amountMinor: number;
    try {
      amountMinor = parseMoneyToMinor(fAmount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Montante inválido.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: fCompanyId,
          periodId: fPeriodId,
          docType: fType,
          docNumber: fNumber,
          docDate: fDate,
          description: fDesc,
          amountMinor,
          notes: fNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Erro ao registar documento.");
        return;
      }
      setFNumber("");
      setFDesc("");
      setFAmount("");
      setFNotes("");
      setShowForm(false);
      if (data.document?.duplicateReason) {
        setNotice(data.document.duplicateReason);
      }
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function updateStatus(docId: string, status: string) {
    await fetch(`/api/documents/${docId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    await load();
  }

  async function confirmNotDuplicate(docId: string) {
    await fetch(`/api/documents/${docId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmNotDuplicate: true }),
    });
    await load();
  }

  function downloadCsvTemplate(fileName: string, csv: string) {
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
            Caixa de entrada de documentos
          </h1>
          <p className="text-sm text-[#5A6578] mt-0.5">
            Registo por empresa e período com detecção prudente de possíveis duplicados para revisão humana.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={() =>
              downloadCsvTemplate(
                "template-movimentos-historicos.csv",
                "lote;data;conta;descricao;debito;credito\nMOV-001;2026-12-02;75.2.12;Consumo energia ENDE;85000,00;0,00\nMOV-001;2026-12-02;43.1.1;Pagamento via Banco AOA;0,00;85000,00"
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] bg-white hover:bg-[#FAF8F2] px-3 py-2 text-xs font-semibold text-[#17243A] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Template Movimentos
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsvTemplate(
                "template-extracto-bancario.csv",
                "data;descricao;referencia;valor;saldo\n2026-12-02;Transferência recebida Cliente;TRF-001;450000,00;2950000,00\n2026-12-05;Pagamento energia ENDE;PAG-002;-85000,00;2865000,00"
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] bg-white hover:bg-[#FAF8F2] px-3 py-2 text-xs font-semibold text-[#17243A] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Template Extracto
          </button>
          <Link
            href="/migracao"
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] bg-white hover:bg-[#FAF8F2] px-3 py-2 text-xs font-semibold text-[#17243A]"
          >
            Importar em lote →
          </Link>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-medium text-white cursor-pointer"
          >
            {showForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4 text-[#16B89A]" />}
            <span>{showForm ? "Fechar" : "Registar documento"}</span>
          </button>
        </div>
      </div>

      {notice ? (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
          <span>{notice}</span>
        </div>
      ) : null}

      {fCompanyId || companyFilter ? (
        <DocumentVaultPanel companyId={companyFilter || fCompanyId} />
      ) : null}

      {showForm ? (
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-[#16B89A]/50 bg-white p-5 space-y-4"
        >
          <h2 className="text-base font-semibold text-[#17243A]">Novo documento contabilístico</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Empresa</label>
              <select
                required
                value={fCompanyId}
                onChange={(e) => {
                  const cid = e.target.value;
                  setFCompanyId(cid);
                  const p = pickDefaultPeriod(periods, cid);
                  setFPeriodId(p?.id ?? "");
                }}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              >
                <option value="">Seleccione...</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Período</label>
              <select
                required
                value={fPeriodId}
                onChange={(e) => setFPeriodId(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              >
                <option value="">Seleccione...</option>
                {companyPeriods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.status === "CLOSED" ? "Fechado" : "Aberto"})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Tipo de documento</label>
              <select
                value={fType}
                onChange={(e) => setFType(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              >
                <option value="Fatura">Fatura</option>
                <option value="Recibo">Recibo</option>
                <option value="Extrato">Extrato Bancário</option>
                <option value="Nota de Crédito">Nota de Crédito</option>
                <option value="Outro">Outro</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Número do documento</label>
              <input
                required
                value={fNumber}
                onChange={(e) => setFNumber(e.target.value)}
                placeholder="Ex.: FT 2026/210"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Data do documento</label>
              <input
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Valor (AOA / Kz)</label>
              <input
                required
                value={fAmount}
                onChange={(e) => setFAmount(e.target.value)}
                placeholder="Ex.: 150 000,00"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Descrição</label>
            <input
              required
              value={fDesc}
              onChange={(e) => setFDesc(e.target.value)}
              placeholder="Ex.: Fornecimento de energia eléctrica — sede Luanda"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Notas internas</label>
            <textarea
              rows={2}
              value={fNotes}
              onChange={(e) => setFNotes(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>

          <div className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-3.5 py-2.5 text-xs text-[#4A576B] flex items-start gap-2">
            <Info className="h-4 w-4 text-[#16B89A] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>Anexação de ficheiros desactivada neste MVP:</strong> por segurança, não
              guardamos documentos contabilísticos sensíveis em armazenamento público. Assim que um
              armazenamento privado (ex.: Vercel Blob privado) for ligado, os anexos ficarão activos.
            </span>
          </div>

          {error ? (
            <div role="alert" className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-900">
              {error}
            </div>
          ) : null}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#17243A] px-4 py-2 text-sm font-semibold text-white cursor-pointer"
            >
              {submitting ? "A registar..." : "Guardar documento"}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-[#E5E1D7] px-4 py-2 text-sm text-[#4A576B] cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-[#6D7A8E] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar número, tipo ou descrição..."
            className="w-full rounded-lg border border-[#E5E1D7] bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select
          aria-label="Filtrar por empresa"
          value={companyFilter}
          onChange={(e) => setCompanyFilter(e.target.value)}
          className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
        >
          <option value="">Todas as empresas</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar por estado"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">Todos os estados</option>
          <option value="TO_PROCESS">Por tratar</option>
          <option value="IN_REVIEW">Em análise</option>
          <option value="PENDING">Pendente</option>
          <option value="POSTED">Publicado / Lançado</option>
        </select>
        <label className="inline-flex items-center gap-2 text-xs font-medium text-[#17243A] bg-white border border-[#E5E1D7] rounded-lg px-3 py-2 cursor-pointer">
          <input
            type="checkbox"
            checked={onlyDuplicates}
            onChange={(e) => setOnlyDuplicates(e.target.checked)}
            className="accent-[#16B89A]"
          />
          <span>Só possíveis duplicados</span>
        </label>
      </div>

      {/* Lista de documentos */}
      {loadError ? <LoadErrorBanner message={loadError} onRetry={load} /> : null}
      <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-[#5A6578]">A carregar documentos...</div>
        ) : docs.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileText className="h-8 w-8 text-[#94A3B8] mx-auto" />
            <p className="text-sm font-medium text-[#17243A]">Sem documentos nesta vista.</p>
            <p className="text-xs text-[#5A6578]">
              Registe um documento recebido do cliente ou limpe os filtros.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#ECE8DF]">
            {docs.map((d) => {
              const hasActiveDup = Boolean(d.duplicateOfDocumentId && !d.duplicateReviewedAt);
              return (
                <div key={d.id} className="p-4 sm:px-5 space-y-2.5 hover:bg-[#FAF8F2]/50">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-[#17243A]">
                          {d.docType} <span className="font-mono">{d.docNumber}</span>
                        </span>
                        <StatusBadge
                          status={d.status}
                          overrideLabel={d.status === "POSTED" ? "Lançado" : undefined}
                        />
                        {hasActiveDup ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 text-xs font-medium text-amber-950">
                            <AlertTriangle className="h-3 w-3" /> Possível duplicado
                          </span>
                        ) : null}
                      </div>
                      <p className="text-sm text-[#4A576B]">{d.description}</p>
                      <p className="text-xs text-[#5A6578]">
                        {d.companyName} · {d.periodName} · Data {formatDateAO(d.docDate)}
                        {d.assignedToName ? ` · Responsável: ${d.assignedToName}` : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <span className="text-sm font-semibold tabular-nums text-[#17243A]">
                        {formatKz(d.amountMinor)}
                      </span>
                      <select
                        aria-label={`Estado do documento ${d.docNumber}`}
                        value={d.status}
                        onChange={(e) => updateStatus(d.id, e.target.value)}
                        className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-2.5 py-1.5 text-xs font-medium"
                      >
                        <option value="TO_PROCESS">Por tratar</option>
                        <option value="IN_REVIEW">Em análise</option>
                        <option value="PENDING">Pendente</option>
                        <option value="POSTED">Lançado</option>
                      </select>
                      {d.status !== "POSTED" ? (
                        <Link
                          href={`/lancamentos?companyId=${d.companyId}&periodId=${d.periodId}&fromDoc=${d.id}`}
                          className="rounded-lg bg-[#17243A] hover:bg-[#233554] px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Preparar lançamento
                        </Link>
                      ) : null}
                    </div>
                  </div>

                  {hasActiveDup && d.duplicateReason ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                      <span>{d.duplicateReason}</span>
                      <button
                        type="button"
                        onClick={() => confirmNotDuplicate(d.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" /> Confirmar que não é duplicado
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default function DocumentosPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar documentos...</div>}>
      <DocumentosInner />
    </Suspense>
  );
}
