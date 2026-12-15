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
        setMsg(
          `Importação concluída: ${json.importedEntries} rascunho(s) criado(s), ${json.skippedDuplicates} duplicado(s) ignorado(s), ${json.customersCreated} cliente(s) adicionado(s).`
        );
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

  return (
    <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
      <div>
        <h2 className="text-base font-semibold text-[#17243A] flex items-center gap-1.5">
          <FileCode2 className="h-4 w-4 text-[#0F967D]" aria-hidden="true" />
          Importador Inteligente de SAF-T (AO) de Faturação (F / R / A)
        </h2>
        <p className="text-xs text-[#5A6578] mt-0.5">
          Contabilize centenas de facturas exportadas de softwares de faturação (PHC, Primavera, Moloni,
          Vendus, Factura Já) em segundos como rascunhos auditáveis com separação automática de IVA (14/7/5/1%).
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
          className="rounded-lg border border-[#17243A] px-3 py-2 font-medium cursor-pointer disabled:opacity-50"
        >
          Pré-visualizar SAF-T
        </button>
        {preview ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => runImport(true)}
            className="rounded-lg bg-[#0F967D] text-white px-3.5 py-2 font-medium cursor-pointer disabled:opacity-50"
          >
            Gerar {preview.inPeriodCount} rascunho(s) contabilístico(s)
          </button>
        ) : null}
      </div>

      {preview ? (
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
