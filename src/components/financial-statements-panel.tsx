"use client";

import React, { useEffect, useState } from "react";
import { Download, FileSpreadsheet, FileText, Lock, RefreshCw, Save } from "lucide-react";
import { formatKz } from "@/lib/money";

interface Props {
  companyId: string;
  periodId: string;
  onDrillDownAccount: (accountId: string) => void;
}

type StatementKind =
  | "balance_sheet"
  | "income_nature"
  | "income_function"
  | "cash_flow_indirect"
  | "cash_flow_direct"
  | "notes"
  | "comparative_tb";

export function FinancialStatementsPanel({ companyId, periodId, onDrillDownAccount }: Props) {
  const [kind, setKind] = useState<StatementKind>("balance_sheet");
  const [unit, setUnit] = useState<"AOA" | "THOUSANDS">("AOA");
  const [tbStage, setTbStage] = useState<"BEFORE_CLOSING" | "AFTER_CLOSING">("AFTER_CLOSING");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});

  async function load() {
    if (!companyId) return;
    setLoading(true);
    setErr(null);
    try {
      const qs = new URLSearchParams({
        companyId,
        statement: kind,
        unit,
        stage: tbStage,
      });
      if (periodId) qs.set("periodId", periodId);
      const res = await fetch(`/api/reports/financial-statements?${qs.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao carregar demonstração financeira.");
      setData(json);
      if (kind === "notes" && Array.isArray(json.notes)) {
        const drafts: Record<number, string> = {};
        for (const n of json.notes) {
          drafts[n.noteNumber] = n.effectiveContent ?? "";
        }
        setNoteDrafts(drafts);
      }
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, periodId, kind, unit, tbStage]);

  function fmtVal(minor: number) {
    if (unit === "THOUSANDS") {
      return `${new Intl.NumberFormat("pt-PT", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(minor / 100_000)} mKz`;
    }
    return formatKz(minor);
  }

  async function handleSaveNote(noteNumber: number, title: string) {
    if (!periodId) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/reports/financial-statements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_note",
          companyId,
          periodId,
          noteNumber,
          title,
          editedContent: noteDrafts[noteNumber] ?? "",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao guardar nota.");
      setMsg(`Nota ${noteNumber} guardada (versão ${json.note.version}).`);
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateResultClosing(to81: boolean) {
    if (!periodId) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/reports/financial-statements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_result_closing",
          companyId,
          periodId,
          transferToRetainedEarnings81: to81,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao gerar apuramento de resultados.");
      setMsg(
        `Rascunho de apuramento criado (${json.entry.entryNumber}): ${json.closedAccountsCount} conta(s) encerrada(s) para ${json.targetAccountCode}. Resultado líquido: ${formatKz(json.netProfitMinor)}.`
      );
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const exportUrl = (format: "pdf" | "xlsx" | "csv") => {
    const qs = new URLSearchParams({ companyId, statement: kind, unit, format });
    if (periodId) qs.set("periodId", periodId);
    return `/api/reports/financial-statements?${qs.toString()}`;
  };

  const canExportStatement =
    kind !== "notes" && kind !== "comparative_tb";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E1D7] bg-white p-4">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["balance_sheet", "Balanço Patrimonial"],
              ["income_nature", "DR Natureza"],
              ["income_function", "DR Funções"],
              ["cash_flow_indirect", "DFC Indirecto"],
              ["cash_flow_direct", "DFC Directo"],
              ["notes", "Notas PGCA (1–18)"],
              ["comparative_tb", "Balancete Comparativo"],
            ] as Array<[StatementKind, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setKind(id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                kind === id
                  ? "bg-[#17243A] text-white"
                  : "border border-[#E5E1D7] bg-[#FAF8F2] text-[#4A576B] hover:text-[#17243A]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Unidade monetária"
            value={unit}
            onChange={(e) => setUnit(e.target.value as "AOA" | "THOUSANDS")}
            className="rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5"
          >
            <option value="AOA">Unidade: Kz (AOA)</option>
            <option value="THOUSANDS">Unidade: Milhares de Kz</option>
          </select>

          {kind === "comparative_tb" ? (
            <select
              aria-label="Fase do balancete"
              value={tbStage}
              onChange={(e) => setTbStage(e.target.value as "BEFORE_CLOSING" | "AFTER_CLOSING")}
              className="rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5"
            >
              <option value="AFTER_CLOSING">Depois do Apuramento</option>
              <option value="BEFORE_CLOSING">Antes do Apuramento</option>
            </select>
          ) : null}

          {canExportStatement ? (
            <>
              <a
                href={exportUrl("pdf")}
                className="inline-flex items-center gap-1 rounded-lg bg-[#17243A] text-white px-2.5 py-1.5 font-medium"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                PDF Assinável
              </a>
              <a
                href={exportUrl("xlsx")}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5 hover:bg-[#FAF8F2]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                Excel
              </a>
              <a
                href={exportUrl("csv")}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5 hover:bg-[#FAF8F2]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                CSV
              </a>
            </>
          ) : null}

          <button
            type="button"
            disabled={busy || !periodId}
            onClick={() => handleGenerateResultClosing(false)}
            className="inline-flex items-center gap-1 rounded-lg bg-[#0F967D] text-white px-2.5 py-1.5 font-medium cursor-pointer disabled:opacity-50"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Apurar Resultados (6/7 → 88)
          </button>
        </div>
      </div>

      {msg ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-950">
          {msg}
        </div>
      ) : null}
      {err ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-950">
          {err}
        </div>
      ) : null}

      {loading ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white p-8 text-center text-sm text-[#5A6578] flex items-center justify-center gap-2">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
          A calcular demonstração financeira PGCA...
        </div>
      ) : kind === "notes" && data?.notes ? (
        <div className="space-y-3">
          {data.notes.map((n: any) => (
            <div key={n.noteNumber} className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#17243A]">
                  Nota {n.noteNumber} — {n.title}
                </h3>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#5A6578]">v{n.version}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleSaveNote(n.noteNumber, n.title)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#17243A] px-2.5 py-1 text-xs font-medium hover:bg-[#FAF8F2] cursor-pointer"
                  >
                    <Save className="h-3 w-3" aria-hidden="true" />
                    Guardar
                  </button>
                </div>
              </div>
              <textarea
                rows={2}
                value={noteDrafts[n.noteNumber] ?? ""}
                onChange={(e) => setNoteDrafts((d) => ({ ...d, [n.noteNumber]: e.target.value }))}
                className="w-full rounded-lg border border-[#DCD6C8] p-2.5 text-xs text-[#17243A]"
              />
            </div>
          ))}
        </div>
      ) : kind === "comparative_tb" && data?.rows ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#FAF8F2] border-b border-[#E5E1D7] text-[#5A6578]">
              <tr>
                <th className="px-3 py-2 text-left">Conta</th>
                <th className="px-3 py-2 text-right">Saldo Período N</th>
                <th className="px-3 py-2 text-right">Saldo Período N-1</th>
                <th className="px-3 py-2 text-right">Variação</th>
                <th className="px-3 py-2 text-right">Var. %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECE8DF]">
              {data.rows.map((r: any) => (
                <tr key={r.accountId} className="hover:bg-[#FAF8F2]">
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => onDrillDownAccount(r.accountId)}
                      className="text-left text-[#0F967D] hover:underline font-medium cursor-pointer"
                    >
                      <span className="font-mono">{r.code}</span> — {r.name}
                    </button>
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{fmtVal(r.closingNetMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmtVal(r.priorClosingNetMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmtVal(r.variationMinor)}</td>
                  <td className="px-3 py-2 text-right font-mono">
                    {r.variationPct !== null ? `${r.variationPct}%` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : data?.lines ? (
        <div className="space-y-3">
          {data.statement === "BALANCE_SHEET" && data.summary ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E1D7] bg-white px-4 py-3 text-xs">
              <span>
                <strong>Equação Patrimonial:</strong> Activo ({fmtVal(data.summary.totalActivoMinor)}) = Capital Próprio + Passivo ({fmtVal(data.summary.totalCpPassivoMinor)})
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 font-semibold ${
                  data.summary.isBalanced
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : "bg-rose-50 text-rose-800 border border-rose-200"
                }`}
              >
                {data.summary.isBalanced ? "Balanço Equilibrado" : `Diferença: ${fmtVal(data.summary.differenceMinor)}`}
              </span>
            </div>
          ) : null}

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#FAF8F2] border-b border-[#E5E1D7] text-[#5A6578]">
                <tr>
                  <th className="px-3 py-2 text-left">Rubrica PGCA</th>
                  <th className="px-3 py-2 text-center">Nota</th>
                  <th className="px-3 py-2 text-right">Período N</th>
                  <th className="px-3 py-2 text-right">Período N-1</th>
                  <th className="px-3 py-2 text-right">Var. %</th>
                  <th className="px-3 py-2 text-left">Contas (Drill-down)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8DF]">
                {data.lines.map((l: any) => (
                  <tr
                    key={l.code}
                    className={
                      l.isTotal
                        ? "bg-[#E9F8F5] font-semibold text-[#17243A]"
                        : l.isSubtotal
                        ? "bg-[#FAF8F2] font-semibold"
                        : l.isSectionHeader
                        ? "bg-[#17243A]/5 font-semibold uppercase tracking-wide text-[11px]"
                        : ""
                    }
                  >
                    <td className="px-3 py-2">{l.label}</td>
                    <td className="px-3 py-2 text-center text-[#5A6578]">{l.noteRef ?? ""}</td>
                    <td className="px-3 py-2 text-right font-mono">
                      {l.isSectionHeader ? "" : fmtVal(l.currentMinor)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {l.isSectionHeader ? "" : fmtVal(l.priorMinor)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {l.isSectionHeader ? "" : l.variationPct !== null ? `${l.variationPct}%` : "—"}
                    </td>
                    <td className="px-3 py-2">
                      {l.accountIds?.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => onDrillDownAccount(l.accountIds[0])}
                          className="text-[#0F967D] hover:underline font-mono text-[11px] cursor-pointer"
                        >
                          Ver razão ({l.accountCodes.slice(0, 3).join(", ")}
                          {l.accountCodes.length > 3 ? "…" : ""})
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
