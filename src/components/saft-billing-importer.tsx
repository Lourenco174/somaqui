"use client";

import React, { useState } from "react";
import { FileCode2, Upload } from "lucide-react";
import { formatKz } from "@/lib/money";

interface Props {
  companyId: string;
  periodId: string;
}

export function SaftBillingImporter({ companyId, periodId }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function runImport(apply: boolean) {
    if (!file || !companyId || !periodId) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const form = new FormData();
      form.append("companyId", companyId);
      form.append("periodId", periodId);
      form.append("apply", apply ? "true" : "false");
      form.append("file", file);
      const res = await fetch("/api/saft-import", { method: "POST", body: form });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao processar SAF-T.");
      if (apply) {
        if (json.mode === "APPLIED_ACCOUNTING") {
          setMsg(
            `Migração SAF-T Contabilidade concluída (${json.reconciliationReport.sourceSoftware}): ${json.importedEntries} lançamento(s) importado(s) como rascunho, ${json.skippedDuplicates} duplicado(s) ignorado(s), ${json.reconciliationReport.mappedAccountsCount} conta(s) mapeada(s) para o PGCA.`
          );
        } else {
          setMsg(
            `Importação SAF-T Faturação concluída: ${json.importedEntries} rascunho(s) criado(s), ${json.skippedDuplicates} duplicado(s) ignorado(s), ${json.customersCreated} cliente(s) adicionado(s).`
          );
        }
        setPreview(null);
      } else {
        setPreview(json);
      }
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const isAccPreview = preview?.mode === "PREVIEW_ACCOUNTING";

  return (
    <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
      <div>
        <h2 className="text-base font-semibold text-[#17243A] flex items-center gap-1.5">
          <FileCode2 className="h-4 w-4 text-[#0F967D]" aria-hidden="true" />
          Importador Inteligente SAF-T (AO): Faturação (F/R/A) &amp; Migração Contabilidade (C/I)
        </h2>
        <p className="text-xs text-[#5A6578] mt-0.5">
          Detecta automaticamente se o ficheiro XML é de Faturação (PHC, Moloni, Vendus, Factura Já)
          ou de Contabilidade (migração Primavera / Contas Cloud), mapeando contas para o PGCA do
          Somaqui com relatório de reconciliação pós-migração.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD6C8] bg-[#FAF8F2] px-3 py-2 cursor-pointer hover:border-[#16B89A]">
          <Upload className="h-3.5 w-3.5 text-[#0F967D]" aria-hidden="true" />
          <span>{file ? file.name : "Seleccionar ficheiro SAF-T (.xml)"}</span>
          <input
            type="file"
            accept=".xml"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
            }}
            className="sr-only"
          />
        </label>
        <button
          type="button"
          disabled={busy || !file || !periodId}
          onClick={() => runImport(false)}
          className="rounded-lg border border-[#17243A] bg-white text-[#17243A] hover:bg-slate-50 disabled:bg-slate-200 disabled:text-slate-600 disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-3 py-2 font-medium cursor-pointer whitespace-nowrap transition-colors"
        >
          Pré-visualizar SAF-T
        </button>
        {preview ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => runImport(true)}
            className="rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3.5 py-2 font-medium cursor-pointer disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 whitespace-nowrap transition-colors"
          >
            {isAccPreview
              ? `Migrar ${preview.reconciliationReport.balancedTransactions} lançamento(s) (rascunho)`
              : `Gerar ${preview.inPeriodCount} rascunho(s) de faturação`}
          </button>
        ) : null}
      </div>

      {preview && isAccPreview ? (
        <div className="rounded-lg bg-[#FAF8F2] border border-[#ECE8DF] p-3 text-xs space-y-1">
          <div>
            <strong>Relatório de Pré-Reconciliação Contabilística</strong> · Origem:{" "}
            <strong>{preview.reconciliationReport.sourceSoftware}</strong> ({preview.reconciliationReport.saftType})
          </div>
          <div>
            Lançamentos equilibrados: <strong>{preview.reconciliationReport.balancedTransactions}</strong> /{" "}
            {preview.reconciliationReport.totalTransactions} · Contas mapeadas PGCA:{" "}
            <strong>{preview.reconciliationReport.mappedAccountsCount}</strong> · Sem mapeamento:{" "}
            <strong>{preview.reconciliationReport.unmappedAccounts.length}</strong>
          </div>
          <div>
            Débitos: <strong>{formatKz(preview.reconciliationReport.totalDebitMinor)}</strong> · Créditos:{" "}
            <strong>{formatKz(preview.reconciliationReport.totalCreditMinor)}</strong> ·{" "}
            <span className={preview.reconciliationReport.isReconciled ? "text-emerald-700 font-semibold" : "text-amber-800 font-semibold"}>
              {preview.reconciliationReport.isReconciled ? "Reconciliado 100%" : "Rever contas sem mapeamento"}
            </span>
          </div>
        </div>
      ) : preview ? (
        <div className="rounded-lg bg-[#FAF8F2] border border-[#ECE8DF] p-3 text-xs space-y-1">
          <div>
            Software de origem: <strong>{preview.sourceSoftware}</strong> · Tipo:{" "}
            <strong>{preview.saftType}</strong>
          </div>
          <div>
            Facturas no período: <strong>{preview.inPeriodCount}</strong> (fora do período:{" "}
            {preview.outOfPeriodCount}) · Clientes: <strong>{preview.customersFound}</strong> · Total
            Bruto: <strong>{formatKz(preview.totalGrossMinor)}</strong> · IVA:{" "}
            <strong>{formatKz(preview.totalVatMinor)}</strong>
          </div>
        </div>
      ) : null}

      {msg ? <p className="text-xs text-emerald-800">{msg}</p> : null}
      {err ? <p className="text-xs text-rose-700">{err}</p> : null}
    </div>
  );
}
