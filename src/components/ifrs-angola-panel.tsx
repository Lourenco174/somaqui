"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Globe2,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { formatKz } from "@/lib/money";

interface Props {
  companyId: string;
  periodId?: string;
  fiscalYear?: number;
  unit?: "AOA" | "THOUSANDS";
  hideExportToolbar?: boolean;
}

type StdFilter = "ALL" | "APPLICABLE" | "NEEDS_ACTION" | "IAS29";

const STATUS_META: Record<
  string,
  { label: string; cls: string }
> = {
  COMPLIANT: {
    label: "Conforme",
    cls: "bg-emerald-50 text-emerald-800 border border-emerald-200",
  },
  ATTENTION: {
    label: "Atenção",
    cls: "bg-amber-50 text-amber-800 border border-amber-200",
  },
  ACTION_REQUIRED: {
    label: "Acção necessária",
    cls: "bg-rose-50 text-rose-800 border border-rose-200",
  },
  NOT_APPLICABLE: {
    label: "Sem saldo",
    cls: "bg-slate-50 text-slate-600 border border-slate-200",
  },
};

export function IfrsAngolaPanel({
  companyId,
  periodId,
  fiscalYear,
  unit = "AOA",
  hideExportToolbar = false,
}: Props) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<StdFilter>("ALL");

  async function load() {
    if (!companyId) return;
    setLoading(true);
    setErr(null);
    try {
      const qs = new URLSearchParams({
        companyId,
        statement: "ifrs_compliance",
        unit,
      });
      if (periodId) qs.set("periodId", periodId);
      if (fiscalYear) qs.set("fiscalYear", String(fiscalYear));
      const res = await fetch(`/api/reports/financial-statements?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao carregar análise IAS/IFRS.");
      setData(json);
    } catch (e: any) {
      setErr(e.message || "Falha ao carregar normas internacionais.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, periodId, fiscalYear, unit]);

  const exportUrl = (format: "pdf" | "xlsx" | "csv" | "docx") => {
    const qs = new URLSearchParams({
      companyId,
      statement: "ifrs_compliance",
      unit,
      format,
    });
    if (periodId) qs.set("periodId", periodId);
    if (fiscalYear) qs.set("fiscalYear", String(fiscalYear));
    return `/api/reports/financial-statements?${qs.toString()}`;
  };

  function fmtVal(minor: number) {
    if (unit === "THOUSANDS") {
      return `${new Intl.NumberFormat("pt-PT", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(minor / 100_000)} mKz`;
    }
    return formatKz(minor);
  }

  const filteredStandards = useMemo(() => {
    const list: any[] = data?.standards ?? [];
    if (filter === "APPLICABLE") return list.filter((s) => s.status !== "NOT_APPLICABLE");
    if (filter === "NEEDS_ACTION")
      return list.filter((s) => s.status === "ACTION_REQUIRED" || s.status === "ATTENTION");
    if (filter === "IAS29") return list.filter((s) => s.code === "IAS 29" || s.code === "IAS 21");
    return list;
  }, [data, filter]);

  if (!companyId) {
    return (
      <div className="rounded-2xl border border-[#E0E3EB] bg-white p-8 text-center text-sm text-[#444746]">
        Seleccione uma empresa para analisar a convergência PGCA ↔ IAS/IFRS.
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-[#E0E3EB] dark:border-[#2A3447] bg-white dark:bg-[#141B29] p-10 text-center text-sm text-[#444746] dark:text-[#94A3B8] flex items-center justify-center gap-2">
        <RefreshCw className="h-4 w-4 animate-spin text-[#0B57D0]" />
        A carregar…
      </div>
    );
  }

  if (err) {
    return (
      <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
        {err}
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-5">
      {/* Cabeçalho & Exportações */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E0E3EB] dark:border-[#2A3447] bg-[#F8FAFD] dark:bg-[#111827] p-4">
        <div className="flex items-start gap-2.5">
          <span className="h-9 w-9 rounded-xl bg-[#E8F0FE] dark:bg-[#1D4ED8]/20 text-[#0B57D0] dark:text-[#7DD3FC] inline-flex items-center justify-center shrink-0">
            <Globe2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-[#1F1F1F] dark:text-[#F1F5F9]">
              Normas internacionais (IAS/IFRS)
            </h2>
            <p className="text-xs text-[#444746] dark:text-[#94A3B8]">
              Lista de conformidade para {data.periodLabel}, cruzada com os saldos contabilísticos da empresa.
            </p>
          </div>
        </div>
        {!hideExportToolbar ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              href={exportUrl("pdf")}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] text-white px-4 py-1.5 font-medium transition-colors"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              PDF
            </a>
            <a
              href={exportUrl("docx")}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#185ABC] hover:bg-[#174EA6] text-white px-4 py-1.5 font-medium transition-colors"
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              Word (.docx)
            </a>
            <a
              href={exportUrl("xlsx")}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#EDF2FA] text-[#1F1F1F] px-3.5 py-1.5 font-medium transition-colors"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#0F967D]" aria-hidden="true" />
              Excel (.xlsx)
            </a>
            <a
              href={exportUrl("csv")}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#EDF2FA] text-[#1F1F1F] px-3.5 py-1.5 font-medium transition-colors"
            >
              <Download className="h-3.5 w-3.5 text-[#0B57D0]" aria-hidden="true" />
              CSV
            </a>
          </div>
        ) : null}
      </div>

      {/* KPIs de Prontidão & Reconciliação */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-2xl border border-[#E0E3EB] bg-white p-4">
          <div className="text-[#5F6368]">Prontidão IAS/IFRS</div>
          <div className="text-2xl font-semibold text-[#0B57D0] mt-1 tabular-nums">
            {data.summary.readinessScore}%
          </div>
          <div className="text-[11px] text-[#5F6368] mt-1">
            {data.summary.compliantCount} conforme(s) · {data.summary.actionRequiredCount} acção necessária
          </div>
        </div>
        <div className="rounded-2xl border border-[#E0E3EB] bg-white p-4">
          <div className="text-[#5F6368]">Cap. Próprio PGCA → IFRS</div>
          <div className="text-lg font-semibold text-[#1F1F1F] mt-1 tabular-nums">
            {fmtVal(data.summary.ifrsEquityMinor)}
          </div>
          <div className="text-[11px] text-[#5F6368] mt-1 tabular-nums">
            PGCA: {fmtVal(data.summary.pgcaEquityMinor)}
          </div>
        </div>
        <div className="rounded-2xl border border-[#E0E3EB] bg-white p-4">
          <div className="text-[#5F6368]">Resultado PGCA → IFRS</div>
          <div className="text-lg font-semibold text-[#1F1F1F] mt-1 tabular-nums">
            {fmtVal(data.summary.ifrsNetResultMinor)}
          </div>
          <div className="text-[11px] text-[#5F6368] mt-1 tabular-nums">
            PGCA: {fmtVal(data.summary.pgcaNetResultMinor)}
          </div>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
          <div className="text-amber-900">Posição Monetária (IAS 29)</div>
          <div className="text-lg font-semibold text-amber-950 mt-1 tabular-nums">
            {fmtVal(data.ias29.netMonetaryPositionMinor)}
          </div>
          <div className="text-[11px] text-amber-900 mt-1 truncate">
            {data.ias29.exposureLabel}
          </div>
        </div>
      </div>

      {/* Tabela de Reconciliação PGCA -> IAS/IFRS */}
      <div className="rounded-2xl border border-[#E0E3EB] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E8EAED] bg-[#F8FAFD] flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#1F1F1F]">
            Reconciliação PGCA (Decreto n.º 82/01) → IAS/IFRS
          </h3>
          <span className="text-[11px] text-[#5F6368]">
            {data.reconciliation.length} ajustamento(s) estimado(s)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#E8F0FE] text-[#001D35] border-b border-[#C2E7FF]">
                <th className="px-4 py-2.5 text-left font-semibold">Norma</th>
                <th className="px-4 py-2.5 text-left font-semibold">Descrição / Fundamento</th>
                <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Impacto Cap. Próprio</th>
                <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Impacto Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDF0F5]">
              <tr className="bg-[#F8FAFD] font-semibold">
                <td className="px-4 py-2.5 font-mono">PGCA</td>
                <td className="px-4 py-2.5">Saldo contabilístico reportado (Decreto n.º 82/01)</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(data.summary.pgcaEquityMinor)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(data.summary.pgcaNetResultMinor)}</td>
              </tr>
              {data.reconciliation.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-4 text-center text-[#5F6368]">
                    Sem ajustamentos materiais estimados neste período (saldos PGCA alinhados com os critérios verificados).
                  </td>
                </tr>
              ) : (
                data.reconciliation.map((adj: any) => (
                  <tr key={adj.code} className="hover:bg-[#F8FAFD]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#0B57D0] whitespace-nowrap">
                      {adj.standard}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#1F1F1F]">{adj.description}</div>
                      <div className="text-[11px] text-[#5F6368]">{adj.basis}</div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {fmtVal(adj.equityImpactMinor)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {fmtVal(adj.resultImpactMinor)}
                    </td>
                  </tr>
                ))
              )}
              <tr className="bg-[#E8F0FE]/70 font-semibold text-[#001D35]">
                <td className="px-4 py-2.5 font-mono">IFRS</td>
                <td className="px-4 py-2.5">Saldo conciliado estimado IAS/IFRS</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(data.summary.ifrsEquityMinor)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(data.summary.ifrsNetResultMinor)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Nota IAS 29 */}
      <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 text-xs text-amber-950 space-y-2">
        <div className="flex items-center gap-2 font-semibold">
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
          <span>Análise IAS 29 (Economias Hiperinflacionárias — Contexto Angola)</span>
        </div>
        <p className="leading-relaxed">{data.ias29.note}</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 font-mono text-[11px]">
          <div className="rounded-lg bg-white/80 border border-amber-200 px-3 py-2">
            Activos Monetários: <strong>{fmtVal(data.ias29.monetaryAssetsMinor)}</strong>
          </div>
          <div className="rounded-lg bg-white/80 border border-amber-200 px-3 py-2">
            Passivos Monetários: <strong>{fmtVal(data.ias29.monetaryLiabilitiesMinor)}</strong>
          </div>
          <div className="rounded-lg bg-white/80 border border-amber-200 px-3 py-2">
            Activos Não Monetários: <strong>{fmtVal(data.ias29.nonMonetaryAssetsMinor)}</strong>
          </div>
        </div>
      </div>

      {/* Matriz de Normas IAS/IFRS */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#1F1F1F]">
            Matriz de Normas IAS / IFRS (NIC / NIRF) vs PGCA Angola
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ALL", `Todas (${data.standards.length})`],
                ["APPLICABLE", `Aplicáveis (${data.summary.applicableCount})`],
                ["NEEDS_ACTION", `Atenção / Acção (${data.summary.attentionCount + data.summary.actionRequiredCount})`],
                ["IAS29", "Câmbio & IAS 29"],
              ] as Array<[StdFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer transition-colors ${
                  filter === id
                    ? "bg-[#C2E7FF] text-[#001D35]"
                    : "border border-[#E0E3EB] bg-white text-[#444746] hover:bg-[#F0F4F9]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredStandards.map((s: any) => {
            const st = STATUS_META[s.status] ?? STATUS_META.NOT_APPLICABLE;
            return (
              <article
                key={s.code}
                className="rounded-2xl border border-[#E0E3EB] bg-white p-4 space-y-2.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-[#0B57D0]">{s.code}</span>
                      <span className="text-[11px] font-mono text-[#5F6368]">({s.nicCode})</span>
                    </div>
                    <h4 className="font-semibold text-sm text-[#1F1F1F] mt-0.5">{s.title}</h4>
                  </div>
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${st.cls}`}>
                    {s.status === "COMPLIANT" ? (
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    ) : s.status === "ACTION_REQUIRED" ? (
                      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                    ) : null}
                    {st.label}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-1.5 rounded-xl bg-[#F8FAFD] border border-[#EDF0F5] p-2.5 text-[11px]">
                  <p>
                    <strong className="text-[#1F1F1F]">PGCA:</strong>{" "}
                    <span className="text-[#444746]">{s.pgcaTreatment}</span>
                  </p>
                  <p>
                    <strong className="text-[#0B57D0]">IAS/IFRS:</strong>{" "}
                    <span className="text-[#444746]">{s.ifrsTreatment}</span>
                  </p>
                </div>

                <p className="text-[#1F1F1F]">
                  <strong>Diagnóstico:</strong> {s.finding}
                </p>
                <p className="text-[#444746]">
                  <strong>Recomendação:</strong> {s.recommendation}
                </p>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
