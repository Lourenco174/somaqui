"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download, FolderSync, RotateCcw, Upload } from "lucide-react";
import { FilePicker } from "@/components/file-picker";
import { SaftBillingImporter } from "@/components/saft-billing-importer";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { pickDefaultPeriod } from "@/lib/periods";

const DOC_ROW_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  VALID: { label: "Válido", cls: "bg-emerald-50 text-emerald-900 border-emerald-200" },
  PROBABLE_DUPLICATE: { label: "Possível duplicado", cls: "bg-amber-50 text-amber-900 border-amber-200" },
  ALREADY_IMPORTED: { label: "Já importado", cls: "bg-sky-50 text-sky-900 border-sky-200" },
  ERROR: { label: "Erro", cls: "bg-rose-50 text-rose-900 border-rose-200" },
};

const MIG_KIND_LABELS: Record<string, string> = {
  OPENING_BALANCES: "Saldos de abertura",
  HISTORICAL_ENTRIES: "Movimentos históricos",
  COMPANIES_MIGRATION: "Empresas",
};

const BATCH_STATUS_LABELS: Record<string, string> = {
  PROCESSED: "Processado",
  PARTIAL: "Parcial (com erros isolados)",
  ROLLED_BACK: "Revertido",
};

export default function MigracaoELotesPage() {
  const [companies, setCompanies] = useState<any[]>([]);
  const [periods, setPeriods] = useState<any[]>([]);
  const [journals, setJournals] = useState<any[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [periodId, setPeriodId] = useState("");
  const [journalId, setJournalId] = useState("");

  // Lote de documentos (Fase 3A)
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docPreview, setDocPreview] = useState<any>(null);
  const [docBatches, setDocBatches] = useState<any[]>([]);

  // Migração de sistemas anteriores (Fase 3E)
  const [migKind, setMigKind] = useState<
    "OPENING_BALANCES" | "HISTORICAL_ENTRIES" | "COMPANIES_MIGRATION"
  >("OPENING_BALANCES");
  const [migFile, setMigFile] = useState<File | null>(null);
  const [migPreview, setMigPreview] = useState<any>(null);
  const [migBatches, setMigBatches] = useState<any[]>([]);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadMeta = useCallback(async () => {
    const [cJson, pJson, mJson] = await Promise.all([
      apiFetchJson<{ companies?: any[] }>("/api/companies?status=ACTIVE"),
      apiFetchJson<{ periods?: any[] }>("/api/periods"),
      apiFetchJson<{ batches?: any[] }>("/api/migration/import").catch(() => ({ batches: [] })),
    ]);
    const cs = cJson.companies ?? [];
    const ps = pJson.periods ?? [];
    setCompanies(cs);
    setPeriods(ps);
    setMigBatches(mJson.batches ?? []);
    if (cs[0] && !companyId) {
      const urlCid =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("companyId") ?? ""
          : "";
      const chosen = (urlCid && cs.some((c: any) => c.id === urlCid) && urlCid) || cs[0].id;
      setCompanyId(chosen);
      const openP = pickDefaultPeriod(ps, chosen);
      if (openP) setPeriodId(openP.id);
    }
  }, [companyId]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setCompanyId(nextId);
      const openP = pickDefaultPeriod(periods, nextId);
      setPeriodId(openP?.id ?? "");
      setJournalId("");
      setDocPreview(null);
      setMigPreview(null);
      setDocBatches([]);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, [periods]);

  useEffect(() => {
    if (!companyId) return;
    (async () => {
      const [jJson, bJson] = await Promise.all([
        apiFetchJson<{ journals?: any[] }>(`/api/journals?companyId=${companyId}`),
        apiFetchJson<{ batches?: any[] }>(`/api/documents/batch-import?companyId=${companyId}`).catch(
          () => ({ batches: [] })
        ),
      ]);
      setJournals(jJson.journals ?? []);
      if (jJson.journals?.[0]) setJournalId(jJson.journals[0].id);
      setDocBatches(bJson.batches ?? []);
    })();
  }, [companyId]);

  function downloadTemplate(name: string, csv: string) {
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function runDocBatch(mode: "preview" | "apply") {
    if (!docFile || !companyId || !periodId) return;
    setBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.set("companyId", companyId);
      fd.set("periodId", periodId);
      fd.set("mode", mode);
      fd.set("file", docFile);
      const res = await fetch("/api/documents/batch-import", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro no lote de documentos." });
        return;
      }
      if (mode === "preview") {
        setDocPreview(json);
      } else {
        setDocPreview(null);
        setDocFile(null);
        setMsg({
          type: "ok",
          text: `Lote concluído: ${json.summary.processedCount} importado(s), ${json.summary.errorRows} erro(s) isolado(s), ${json.summary.alreadyImportedSkipped} já concluído(s).`,
        });
        await loadMeta();
      }
    } finally {
      setBusy(false);
    }
  }

  async function runMigration(mode: "preview" | "apply") {
    if (!migFile) return;
    setBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.set("importKind", migKind);
      fd.set("mode", mode);
      if (companyId) fd.set("companyId", companyId);
      if (periodId) fd.set("periodId", periodId);
      if (journalId) fd.set("journalId", journalId);
      fd.set("file", migFile);
      const res = await fetch("/api/migration/import", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro na migração." });
        return;
      }
      if (mode === "preview") {
        setMigPreview(json);
      } else {
        setMigPreview(null);
        setMigFile(null);
        setMsg({
          type: "ok",
          text: "Migração aplicada como rascunho/criação auditada sem sobrescrever dados existentes.",
        });
        await loadMeta();
      }
    } finally {
      setBusy(false);
    }
  }

  async function rollbackBatch(batchId: string) {
    setMsg(null);
    const res = await fetch(`/api/migration/import?batchId=${batchId}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Não foi possível reverter o lote." });
      return;
    }
    setMsg({ type: "ok", text: "Lote de migração revertido com sucesso." });
    await loadMeta();
  }

  const companyPeriods = periods.filter((p) => p.companyId === companyId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#17243A] flex items-center gap-2">
          <FolderSync className="h-6 w-6 text-[#16B89A]" />
          Entrada em lote e migração de sistemas anteriores
        </h1>
        <p className="text-sm text-[#5A6578] mt-0.5">
          Importação CSV/XLSX com validação linha a linha, isolamento de erros, idempotência,
          validação de partidas dobradas e opção de reversão.
        </p>
      </div>

      {msg ? (
        <div
          role="alert"
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            msg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : "border-rose-200 bg-rose-50 text-rose-950"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {/* Contexto Empresa / Período / Diário */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label htmlFor="mig-company" className="block text-xs font-medium text-slate-700 mb-1">
            Empresa
          </label>
          <select
            id="mig-company"
            aria-label="Empresa"
            value={companyId}
            onChange={(e) => {
              const cid = e.target.value;
              setCompanyId(cid);
              const openP = pickDefaultPeriod(periods, cid);
              setPeriodId(openP?.id ?? "");
            }}
            className="w-full rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="mig-period" className="block text-xs font-medium text-slate-700 mb-1">
            Período
          </label>
          <select
            id="mig-period"
            aria-label="Período"
            value={periodId}
            onChange={(e) => setPeriodId(e.target.value)}
            className="w-full rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
          >
            {companyPeriods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-2 lg:col-span-1">
          <label htmlFor="mig-journal" className="block text-xs font-medium text-slate-700 mb-1">
            Diário
          </label>
          <select
            id="mig-journal"
            aria-label="Diário"
            value={journalId}
            onChange={(e) => setJournalId(e.target.value)}
            className="w-full rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
          >
            {journals.map((j) => (
              <option key={j.id} value={j.id}>
                {j.code} — {j.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Secção 0: Importador SAF-T Faturação */}
      {companyId && periodId ? (
        <SaftBillingImporter companyId={companyId} periodId={periodId} />
      ) : null}

      {/* Secção 1: Lote de Documentos */}
      <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#17243A]">
              1. Entrada em lote de documentos (CSV / XLSX)
            </h2>
            <p className="text-xs text-[#5A6578]">
              Processa válidos, isola erros por linha e impede duplicações numa repetição do mesmo lote.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              downloadTemplate(
                "template-documentos-somaqui.csv",
                "tipo;numero;data;descricao;valor;moeda;notas\nFatura;FT 2026/101;2026-12-01;Energia ENDE Luanda;85000,00;AOA;Consumo mensal\nRecibo;RC 2026/055;2026-12-02;Serviços de logística;420000,00;AOA;"
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-3 py-1.5 text-xs font-semibold text-[#17243A] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Template CSV
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <FilePicker
            accept=".csv,.xlsx,.txt"
            file={docFile}
            onChange={(f) => {
              setDocFile(f);
              setDocPreview(null);
            }}
            ariaLabel="Seleccionar ficheiro de lote de documentos"
          />
          <button
            type="button"
            disabled={busy || !docFile}
            onClick={() => runDocBatch("preview")}
            className="rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-4 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
          >
            Pré-visualizar lote
          </button>
          {docPreview ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => runDocBatch("apply")}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 px-4 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              <Upload className="h-3.5 w-3.5" /> Processar válidos
            </button>
          ) : null}
        </div>

        {docPreview ? (
          <div className="rounded-lg border border-[#ECE8DF] bg-[#FAF8F2] p-3 text-xs space-y-3">
            <div className="flex flex-wrap gap-4 font-semibold text-[#17243A]">
              <span>Total: {docPreview.summary.totalRows}</span>
              <span className="text-emerald-800">Válidos: {docPreview.summary.validRows}</span>
              <span className="text-amber-800">
                Possíveis duplicados: {docPreview.summary.probableDuplicates}
              </span>
              <span className="text-sky-800">
                Já importados (ignorados): {docPreview.summary.alreadyImportedSkipped}
              </span>
              <span className="text-rose-800">Erros: {docPreview.summary.errorRows}</span>
            </div>

            {Array.isArray(docPreview.rows) && docPreview.rows.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-[#E5E1D7] bg-white">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF8F2] text-[11px] uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                    <tr>
                      <th className="px-3 py-2">Linha</th>
                      <th className="px-3 py-2">Estado</th>
                      <th className="px-3 py-2">Documento / Data</th>
                      <th className="px-3 py-2">Descrição</th>
                      <th className="px-3 py-2 text-right">Valor</th>
                      <th className="px-3 py-2">Detalhe / Erro</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE8DF]">
                    {docPreview.rows.map((r: any) => {
                      const badge = DOC_ROW_STATUS_LABELS[r.status] ?? {
                        label: r.status,
                        cls: "bg-slate-100 text-slate-700 border-slate-200",
                      };
                      return (
                        <tr key={r.rowNumber}>
                          <td className="px-3 py-2 font-mono font-semibold">{r.rowNumber}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {r.normalized
                              ? `${r.normalized.docType} ${r.normalized.docNumber} · ${formatDateAO(r.normalized.docDate)}`
                              : `${r.raw?.numero ?? r.raw?.doc_number ?? "—"}`}
                          </td>
                          <td className="px-3 py-2 max-w-[220px] truncate">
                            {r.normalized?.description ?? r.raw?.descricao ?? "—"}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                            {r.normalized ? formatKz(r.normalized.amountMinor) : r.raw?.valor ?? "—"}
                          </td>
                          <td className="px-3 py-2 text-[11px]">
                            {r.errorMessage ? (
                              <span className="text-rose-800 font-medium">{r.errorMessage}</span>
                            ) : r.duplicateReason ? (
                              <span className="text-amber-900">{r.duplicateReason}</span>
                            ) : (
                              <span className="text-emerald-800">Pronto a importar</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        ) : null}

        {docBatches.length > 0 ? (
          <div className="border-t border-[#ECE8DF] pt-3 text-xs space-y-1">
            <div className="font-semibold text-[#17243A]">Últimos lotes de documentos</div>
            {docBatches.slice(0, 5).map((b) => (
              <div key={b.id} className="flex justify-between py-1">
                <span>
                  <strong>{b.fileName}</strong> · {b.processedRows}/{b.totalRows} processados ·{" "}
                  {b.errorRows} erro(s)
                </span>
                <span className="text-[#5A6578]">{formatDateTimeAO(b.createdAt)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Secção 2: Migração de sistemas anteriores */}
      <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#17243A]">
              2. Migração de sistemas anteriores (Saldos de abertura, Movimentos e Empresas)
            </h2>
            <p className="text-xs text-[#5A6578]">
              Valida partidas dobradas, reconcilia totais e cria registos em rascunho com opção de
              reversão (sem alegar integração proprietária não testada).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                downloadTemplate(
                  "template-saldos-abertura.csv",
                  "conta;descricao;debito;credito\n43.1.1;Saldo inicial Banco AOA (subconta movimentável);2500000,00;0,00\n51;Capital Social;0,00;2500000,00"
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Template Saldos
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTemplate(
                  "template-movimentos-historicos.csv",
                  "lote;data;conta;descricao;debito;credito\nMOV-001;2026-12-02;75.2.12;Consumo energia ENDE;85000,00;0,00\nMOV-001;2026-12-02;43.1.1;Pagamento via Banco AOA;0,00;85000,00"
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Template Movimentos
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTemplate(
                  "template-extracto-bancario.csv",
                  "data;descricao;referencia;valor;saldo\n2026-12-02;Transferência recebida Cliente;TRF-001;450000,00;2950000,00\n2026-12-05;Pagamento energia ENDE;PAG-002;-85000,00;2865000,00"
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Template Extracto
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTemplate(
                  "template-empresas-migracao.csv",
                  "denominacao;nif;endereco;cidade;provincia;telefone;email\nExemplo Comercial, Lda.;5401999888;Rua 1, Maianga;Luanda;Luanda;+244 923 111 222;geral@exemplo.ao"
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Template Empresas
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={migKind}
            onChange={(e) => {
              setMigKind(e.target.value as any);
              setMigPreview(null);
            }}
            className="rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs bg-white"
          >
            <option value="OPENING_BALANCES">Saldos de abertura (Partidas dobradas)</option>
            <option value="HISTORICAL_ENTRIES">Movimentos históricos (CSV/XLSX)</option>
            <option value="COMPANIES_MIGRATION">Lista de empresas-clientes</option>
          </select>
          <FilePicker
            accept=".csv,.xlsx,.txt"
            file={migFile}
            onChange={(f) => {
              setMigFile(f);
              setMigPreview(null);
            }}
            ariaLabel="Seleccionar ficheiro de migração"
          />
          <button
            type="button"
            disabled={busy || !migFile}
            onClick={() => runMigration("preview")}
            className="rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-4 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
          >
            Pré-visualizar migração
          </button>
          {migPreview && (migPreview.rejections?.length ?? 0) === 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => runMigration("apply")}
              className="rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 px-4 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              Confirmar e aplicar
            </button>
          ) : null}
        </div>

        {migPreview ? (
          <div className="rounded-lg border border-[#ECE8DF] bg-[#FAF8F2] p-3 text-xs space-y-1.5">
            <div className="flex flex-wrap gap-4 font-semibold text-[#17243A]">
              <span>Linhas: {migPreview.totalRows}</span>
              {migPreview.totalDebitMinor !== undefined ? (
                <>
                  <span>Débitos: {formatKz(migPreview.totalDebitMinor)}</span>
                  <span>Créditos: {formatKz(migPreview.totalCreditMinor)}</span>
                  <span
                    className={
                      migPreview.isReconciled ? "text-emerald-800" : "text-rose-800"
                    }
                  >
                    {migPreview.isReconciled ? "Equilibrado" : "Desequilibrado"}
                  </span>
                </>
              ) : null}
              <span className="text-rose-800">
                Rejeições: {migPreview.rejections?.length ?? 0}
              </span>
            </div>
            {(migPreview.rejections ?? []).length > 0 ? (
              <ul className="list-disc pl-5 text-rose-800">
                {migPreview.rejections.slice(0, 8).map((r: any, idx: number) => (
                  <li key={idx}>
                    Linha {r.rowNumber}: {r.message}
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-[#5A6578]">{migPreview.disclaimer}</p>
          </div>
        ) : null}

        {migBatches.length > 0 ? (
          <div className="border-t border-[#ECE8DF] pt-3 text-xs space-y-1.5">
            <div className="font-semibold text-[#17243A]">Lotes de migração recentes</div>
            {migBatches.slice(0, 6).map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span>
                  <strong>{b.fileName}</strong> ({MIG_KIND_LABELS[b.importKind] ?? b.importKind}) ·{" "}
                  {BATCH_STATUS_LABELS[b.status] ?? b.status} · {formatDateTimeAO(b.createdAt)}
                </span>
                {b.status === "PROCESSED" && b.importKind !== "COMPANIES_MIGRATION" ? (
                  <button
                    type="button"
                    onClick={() => rollbackBatch(b.id)}
                    className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-800 font-medium cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" /> Reverter lote
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
