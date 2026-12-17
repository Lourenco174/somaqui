"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Info,
  Plus,
  Printer,
  Search,
  X,
} from "lucide-react";
import { DocumentVaultPanel } from "@/components/document-vault-panel";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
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
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [search, setSearch] = useState(searchParams.get("search") ?? "");
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);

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

  // Sincronizar com o selector superior "Trocar empresa"
  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setSelectedDocId(null);
      setCompanyFilter(nextId);
      setFCompanyId(nextId);
      const openPeriod = pickDefaultPeriod(periods, nextId);
      setFPeriodId(openPeriod?.id ?? "");
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, [periods]);

  const companyPeriods = periods.filter((p) => p.companyId === fCompanyId);

  const visibleDocs = useMemo(() => {
    if (typeFilter === "ALL") return docs;
    return docs.filter((d) => d.docType === typeFilter);
  }, [docs, typeFilter]);

  const selectedDoc = useMemo(
    () => visibleDocs.find((d) => d.id === selectedDocId) ?? null,
    [visibleDocs, selectedDocId]
  );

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

  function buildDocsExportHref(format: "pdf" | "xlsx"): string {
    const qs = new URLSearchParams({ format });
    if (companyFilter) qs.set("companyId", companyFilter);
    if (statusFilter && statusFilter !== "ALL") qs.set("status", statusFilter);
    if (typeFilter && typeFilter !== "ALL") qs.set("docType", typeFilter);
    if (search.trim()) qs.set("search", search.trim());
    if (onlyDuplicates) qs.set("duplicates", "true");
    return `/api/documents?${qs.toString()}`;
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho limpo estilo Google Drive */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-normal tracking-[-0.015em] text-[#202124]">
            Documentos
          </h1>
          <p className="text-xs text-[#5F6368] mt-0.5">
            Carregue facturas ou registe documentos para lançar em 1 clique.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <a
            href={buildDocsExportHref("pdf")}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-1.5 text-xs font-medium text-[#202124] transition-colors whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
            <span>PDF</span>
          </a>
          <a
            href={buildDocsExportHref("xlsx")}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-1.5 text-xs font-medium text-[#202124] transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
            <span>Excel (.xlsx)</span>
          </a>
          <button
            type="button"
            onClick={() =>
              downloadCsvTemplate(
                "template-movimentos-historicos.csv",
                "lote;data;conta;descricao;debito;credito\nMOV-001;2026-12-02;75.2.12;Consumo energia ENDE;85000,00;0,00\nMOV-001;2026-12-02;43.1.1;Pagamento via Banco AOA;0,00;85000,00"
              )
            }
            className="inline-flex items-center gap-1 rounded-full hover:bg-[#F1F3F4] px-3 py-1.5 text-xs text-[#5F6368] hover:text-[#202124] transition-colors cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> CSV Movimentos
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsvTemplate(
                "template-extracto-bancario.csv",
                "data;descricao;referencia;valor;saldo\n2026-12-02;Transferência recebida Cliente;TRF-001;450000,00;2950000,00\n2026-12-05;Pagamento energia ENDE;PAG-002;-85000,00;2865000,00"
              )
            }
            className="inline-flex items-center gap-1 rounded-full hover:bg-[#F1F3F4] px-3 py-1.5 text-xs text-[#5F6368] hover:text-[#202124] transition-colors cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> CSV Extracto
          </button>
          <Link
            href="/migracao"
            className="inline-flex items-center gap-1 rounded-full hover:bg-[#F1F3F4] px-3 py-1.5 text-xs text-[#5F6368] hover:text-[#202124] transition-colors"
          >
            Importar lote
          </Link>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-xs font-medium text-white transition-colors cursor-pointer"
          >
            {showForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{showForm ? "Fechar" : "Registar documento"}</span>
          </button>
        </div>
      </div>

      {notice ? (
        <div
          role="alert"
          className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
          <span>{notice}</span>
        </div>
      ) : null}

      {/* Painel Documentos A: Google Drive + Inspector OCR */}
      {fCompanyId || companyFilter ? (
        <DocumentVaultPanel companyId={companyFilter || fCompanyId} />
      ) : null}

      {showForm ? (
        <form
          onSubmit={handleCreate}
          className="rounded-3xl border border-[#0B57D0]/30 bg-white p-6 space-y-4 shadow-xs"
        >
          <h2 className="text-base font-medium text-[#1F1F1F]">Registar documento contabilístico</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#444746] mb-1">Empresa</label>
              <select
                required
                value={fCompanyId}
                onChange={(e) => {
                  const cid = e.target.value;
                  setFCompanyId(cid);
                  const p = pickDefaultPeriod(periods, cid);
                  setFPeriodId(p?.id ?? "");
                }}
                className="w-full rounded-xl border border-[#C4C7C5] bg-white px-3 py-2.5 text-sm focus:border-[#0B57D0] outline-none"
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
              <label className="block text-xs font-medium text-[#444746] mb-1">Período</label>
              <select
                required
                value={fPeriodId}
                onChange={(e) => setFPeriodId(e.target.value)}
                className="w-full rounded-xl border border-[#C4C7C5] bg-white px-3 py-2.5 text-sm focus:border-[#0B57D0] outline-none"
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
              <label className="block text-xs font-medium text-[#444746] mb-1">Tipo de documento</label>
              <select
                value={fType}
                onChange={(e) => setFType(e.target.value)}
                className="w-full rounded-xl border border-[#C4C7C5] bg-white px-3 py-2.5 text-sm focus:border-[#0B57D0] outline-none"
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
              <label className="block text-xs font-medium text-[#444746] mb-1">Número do documento</label>
              <input
                required
                value={fNumber}
                onChange={(e) => setFNumber(e.target.value)}
                placeholder="Ex.: FT 2026/210"
                className="w-full rounded-xl border border-[#C4C7C5] px-3 py-2.5 text-sm font-mono focus:border-[#0B57D0] outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#444746] mb-1">Data do documento</label>
              <input
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="w-full rounded-xl border border-[#C4C7C5] px-3 py-2.5 text-sm focus:border-[#0B57D0] outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#444746] mb-1">Valor (AOA / Kz)</label>
              <input
                required
                value={fAmount}
                onChange={(e) => setFAmount(e.target.value)}
                placeholder="Ex.: 150 000,00"
                className="w-full rounded-xl border border-[#C4C7C5] px-3 py-2.5 text-sm tabular-nums focus:border-[#0B57D0] outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#444746] mb-1">Descrição</label>
            <input
              required
              value={fDesc}
              onChange={(e) => setFDesc(e.target.value)}
              placeholder="Ex.: Fornecimento de energia eléctrica — sede Luanda"
              className="w-full rounded-xl border border-[#C4C7C5] px-3 py-2.5 text-sm focus:border-[#0B57D0] outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#444746] mb-1">Notas internas</label>
            <textarea
              rows={2}
              value={fNotes}
              onChange={(e) => setFNotes(e.target.value)}
              className="w-full rounded-xl border border-[#C4C7C5] px-3 py-2.5 text-sm focus:border-[#0B57D0] outline-none"
            />
          </div>

          <div className="rounded-xl border border-[#D2E3FC] bg-[#F0F4F9] px-3.5 py-2.5 text-xs text-[#444746] flex items-start gap-2">
            <Info className="h-4 w-4 text-[#0B57D0] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Para anexar o PDF ou foto original da factura com extracção automática OCR, utilize o{" "}
              <strong className="text-[#1F1F1F]">Arquivo Digital Privado</strong> acima.
            </span>
          </div>

          {error ? (
            <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-900">
              {error}
            </div>
          ) : null}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-full bg-[#0B57D0] hover:bg-[#0842A0] px-5 py-2 text-sm font-medium text-white cursor-pointer"
            >
              {submitting ? "A registar..." : "Guardar documento"}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-full border border-[#C4C7C5] px-5 py-2 text-sm text-[#444746] hover:bg-[#F0F4F9] cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {/* Filtros estilo Google Drive (barra pill + chips) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-[#444746] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar número, tipo ou descrição..."
              className="w-full rounded-full bg-[#E9EEF6] focus:bg-white border border-transparent focus:border-[#0B57D0] pl-10 pr-4 py-2 text-sm text-[#1F1F1F] outline-none transition-colors"
            />
          </div>
          <select
            aria-label="Filtrar por empresa"
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value)}
            className="rounded-full border border-[#E0E3EB] bg-white px-4 py-2 text-sm text-[#1F1F1F]"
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
            className="rounded-full border border-[#E0E3EB] bg-white px-4 py-2 text-sm text-[#1F1F1F]"
          >
            <option value="ALL">Todos os estados</option>
            <option value="TO_PROCESS">Por tratar</option>
            <option value="IN_REVIEW">Em análise</option>
            <option value="PENDING">Pendente</option>
            <option value="POSTED">Publicado / Lançado</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["ALL", "Todos os tipos"],
              ["Fatura", "Faturas"],
              ["Recibo", "Recibos"],
              ["Extrato", "Extractos"],
              ["Nota de Crédito", "Notas de Crédito"],
            ] as Array<[string, string]>
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setTypeFilter(val)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                typeFilter === val
                  ? "bg-[#C2E7FF] text-[#001D35]"
                  : "border border-[#E0E3EB] bg-white text-[#444746] hover:bg-[#F0F4F9]"
              }`}
            >
              {label}
            </button>
          ))}

          <label
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              onlyDuplicates
                ? "bg-amber-100 text-amber-950 border border-amber-300"
                : "border border-[#E0E3EB] bg-white text-[#444746] hover:bg-[#F0F4F9]"
            }`}
          >
            <input
              type="checkbox"
              checked={onlyDuplicates}
              onChange={(e) => setOnlyDuplicates(e.target.checked)}
              className="accent-[#0B57D0]"
            />
            <span>Só possíveis duplicados</span>
          </label>
        </div>
      </div>

      {/* Lista de documentos + Inspector lateral Google Drive */}
      {loadError ? <LoadErrorBanner message={loadError} onRetry={load} /> : null}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div
          className={`${
            selectedDoc ? "lg:col-span-8" : "lg:col-span-12"
          } rounded-3xl border border-[#E0E3EB] bg-white overflow-hidden`}
        >
          {loading ? (
            <div className="p-8 text-sm text-[#444746]">A carregar documentos...</div>
          ) : visibleDocs.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <FileText className="h-8 w-8 text-[#9AA0A6] mx-auto" />
              <p className="text-sm font-medium text-[#1F1F1F]">Sem documentos nesta vista.</p>
              <p className="text-xs text-[#444746]">
                Registe um documento recebido do cliente ou limpe os filtros.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#EDF0F5]">
              {visibleDocs.map((d) => {
                const hasActiveDup = Boolean(d.duplicateOfDocumentId && !d.duplicateReviewedAt);
                const isSelected = selectedDoc?.id === d.id;
                return (
                  <div
                    key={d.id}
                    onClick={() => setSelectedDocId(d.id)}
                    className={`p-4 sm:px-5 space-y-2.5 transition-colors cursor-pointer ${
                      isSelected ? "bg-[#E8F0FE]/75" : "hover:bg-[#F8FAFD]"
                    }`}
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-sm text-[#1F1F1F]">
                            {d.docType} <span className="font-mono text-[#0B57D0]">{d.docNumber}</span>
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
                        <p className="text-sm text-[#444746]">{d.description}</p>
                        <p className="text-xs text-[#5F6368]">
                          {d.companyName} · {d.periodName} · Data {formatDateAO(d.docDate)}
                          {d.assignedToName ? ` · Responsável: ${d.assignedToName}` : ""}
                        </p>
                      </div>

                      <div
                        className="flex flex-wrap items-center gap-2.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-sm font-semibold tabular-nums text-[#1F1F1F]">
                          {formatKz(d.amountMinor)}
                        </span>
                        <select
                          aria-label={`Estado do documento ${d.docNumber}`}
                          value={d.status}
                          onChange={(e) => updateStatus(d.id, e.target.value)}
                          className="rounded-full border border-[#E0E3EB] bg-[#F8FAFD] px-3 py-1.5 text-xs font-medium text-[#1F1F1F]"
                        >
                          <option value="TO_PROCESS">Por tratar</option>
                          <option value="IN_REVIEW">Em análise</option>
                          <option value="PENDING">Pendente</option>
                          <option value="POSTED">Lançado</option>
                        </select>
                        {d.status !== "POSTED" ? (
                          <Link
                            href={`/lancamentos?companyId=${d.companyId}&periodId=${d.periodId}&fromDoc=${d.id}`}
                            className="rounded-full bg-[#0B57D0] hover:bg-[#0842A0] px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
                          >
                            Preparar lançamento
                          </Link>
                        ) : null}
                        <a
                          href={`/api/documents/${d.id}?format=pdf`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Imprimir PDF do documento"
                          className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-2.5 py-1.5 text-[11px] font-medium text-[#202124] transition-colors"
                        >
                          <Printer className="h-3 w-3 text-[#1A73E8]" aria-hidden="true" />
                          <span>PDF</span>
                        </a>
                        <a
                          href={`/api/documents/${d.id}?format=xlsx`}
                          title="Exportar documento para Excel"
                          className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-2.5 py-1.5 text-[11px] font-medium text-[#202124] transition-colors"
                        >
                          <FileSpreadsheet className="h-3 w-3 text-[#188038]" aria-hidden="true" />
                          <span>Excel</span>
                        </a>
                      </div>
                    </div>

                    {hasActiveDup && d.duplicateReason ? (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2"
                      >
                        <span>{d.duplicateReason}</span>
                        <button
                          type="button"
                          onClick={() => confirmNotDuplicate(d.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-400 bg-white px-3 py-1 text-xs font-medium text-amber-950 hover:bg-amber-100 cursor-pointer"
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

        {/* Inspector lateral de documento registado */}
        {selectedDoc ? (
          <aside className="lg:col-span-4 rounded-3xl border border-[#E0E3EB] bg-[#F8FAFD] p-5 space-y-4 text-xs sticky top-20">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#0B57D0]">
                  Inspector de Documento
                </p>
                <h3 className="text-base font-medium text-[#1F1F1F] mt-0.5">
                  {selectedDoc.docType} {selectedDoc.docNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDocId(null)}
                aria-label="Fechar inspector"
                className="rounded-full p-1 text-[#444746] hover:bg-[#E8EAED] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-2xl bg-white border border-[#E0E3EB] divide-y divide-[#EDF0F5]">
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#444746]">Empresa</span>
                <strong className="text-[#1F1F1F] text-right">{selectedDoc.companyName}</strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#444746]">Período</span>
                <strong className="text-[#1F1F1F]">{selectedDoc.periodName}</strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#444746]">Data</span>
                <strong className="text-[#1F1F1F]">{formatDateAO(selectedDoc.docDate)}</strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#444746]">Montante</span>
                <strong className="text-sm font-semibold tabular-nums text-[#0B57D0]">
                  {formatKz(selectedDoc.amountMinor)}
                </strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[#444746]">Estado</span>
                <StatusBadge
                  status={selectedDoc.status}
                  overrideLabel={selectedDoc.status === "POSTED" ? "Lançado" : undefined}
                />
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-[#E0E3EB] p-3.5 space-y-1">
              <p className="text-[11px] font-medium text-[#444746]">Descrição</p>
              <p className="text-xs text-[#1F1F1F]">{selectedDoc.description}</p>
              {selectedDoc.notes ? (
                <>
                  <p className="text-[11px] font-medium text-[#444746] pt-2">Notas internas</p>
                  <p className="text-xs text-[#444746]">{selectedDoc.notes}</p>
                </>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <a
                href={`/api/documents/${selectedDoc.id}?format=pdf`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-3 py-2 text-xs font-medium text-[#202124] transition-colors"
              >
                <Printer className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
                <span>Imprimir PDF</span>
              </a>
              <a
                href={`/api/documents/${selectedDoc.id}?format=xlsx`}
                className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-3 py-2 text-xs font-medium text-[#202124] transition-colors"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
                <span>Excel (.xlsx)</span>
              </a>
            </div>

            {selectedDoc.status !== "POSTED" ? (
              <Link
                href={`/lancamentos?companyId=${selectedDoc.companyId}&periodId=${selectedDoc.periodId}&fromDoc=${selectedDoc.id}`}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] px-4 py-2.5 text-xs font-medium text-white transition-colors"
              >
                <span>Preparar lançamento contabilístico</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}

export default function DocumentosPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#444746]">A carregar documentos...</div>}>
      <DocumentosInner />
    </Suspense>
  );
}
