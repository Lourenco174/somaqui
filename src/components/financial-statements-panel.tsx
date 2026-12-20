"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
} from "lucide-react";
import { IfrsAngolaPanel } from "@/components/ifrs-angola-panel";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { formatKz } from "@/lib/money";

export type StatementKind =
  | "balance_sheet"
  | "income_nature"
  | "income_function"
  | "cash_flow_indirect"
  | "cash_flow_direct"
  | "equity_changes"
  | "notes"
  | "ifrs_compliance"
  | "comparative_tb";

interface Props {
  companyId: string;
  periodId: string;
  initialKind?: StatementKind;
  onDrillDownAccount: (accountId: string) => void;
}

const STATEMENT_LABELS: Record<StatementKind, string> = {
  balance_sheet: "Balanço Patrimonial",
  income_nature: "Demonstração de Resultados por Natureza",
  income_function: "Demonstração de Resultados por Funções",
  cash_flow_indirect: "Demonstração de Fluxos de Caixa (Método Indirecto)",
  cash_flow_direct: "Demonstração de Fluxos de Caixa (Método Directo)",
  equity_changes: "Demonstração de Alterações no Capital Próprio (DMCP)",
  notes: "Notas às Contas Automáticas — PGCA & IAS/IFRS",
  ifrs_compliance: "Normas Internacionais (IAS/IFRS) na Contabilidade Angolana",
  comparative_tb: "Balancete Comparativo (N vs N-1)",
};

export function FinancialStatementsPanel({
  companyId,
  periodId,
  initialKind = "balance_sheet",
  onDrillDownAccount,
}: Props) {
  const [kind, setKind] = useState<StatementKind>(initialKind);
  const [unit, setUnit] = useState<"AOA" | "THOUSANDS">("AOA");
  const [notesFramework, setNotesFramework] = useState<"PGCA_IFRS" | "PGCA">("PGCA_IFRS");
  const [onlyActiveNotes, setOnlyActiveNotes] = useState(false);
  const [tbStage, setTbStage] = useState<"BEFORE_CLOSING" | "AFTER_CLOSING">("AFTER_CLOSING");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});
  const [pendingNoteScroll, setPendingNoteScroll] = useState<number | null>(null);

  useEffect(() => {
    if (initialKind) {
      setKind(initialKind);
    }
  }, [initialKind]);

  async function load() {
    if (!companyId || kind === "ifrs_compliance") return;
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
      if (kind === "notes") qs.set("framework", notesFramework);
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
  }, [companyId, periodId, kind, unit, tbStage, notesFramework]);

  useEffect(() => {
    if (kind === "notes" && pendingNoteScroll !== null && !loading) {
      const el = document.getElementById(`nota-${pendingNoteScroll}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        setPendingNoteScroll(null);
      }
    }
  }, [kind, pendingNoteScroll, loading, data]);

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
    const targetPid = periodId || data?.periodId;
    if (!targetPid) {
      setErr("Seleccione ou crie um período contabilístico para guardar edições manuais.");
      return;
    }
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
          periodId: targetPid,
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

  async function handleResetNotes(noteNumber?: number) {
    const targetPid = periodId || data?.periodId;
    if (!targetPid) return;
    if (
      !window.confirm(
        noteNumber
          ? `Repor a Nota ${noteNumber} para o texto automático mais recente?`
          : "Repor TODAS as notas deste período para geração automática a partir do razão?"
      )
    ) {
      return;
    }
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/reports/financial-statements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reset_note",
          companyId,
          periodId: targetPid,
          ...(noteNumber !== undefined ? { noteNumber } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao repor nota(s).");
      setMsg(
        noteNumber
          ? `Nota ${noteNumber} reposta para o texto automático mais recente.`
          : `${json.resetCount ?? 0} nota(s) reposta(s) para geração automática.`
      );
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
    if (kind === "notes") qs.set("framework", notesFramework);
    return `/api/reports/financial-statements?${qs.toString()}`;
  };

  function jumpToNoteRef(noteRef: string) {
    const m = noteRef.match(/(\d+)/);
    if (!m) return;
    setKind("notes");
    setPendingNoteScroll(Number(m[1]));
  }

  const canExportStatement = kind !== "comparative_tb" && kind !== "ifrs_compliance";
  const docTitle = data?.title || STATEMENT_LABELS[kind];
  const companyName = data?.company?.name ?? "";
  const companyNif = data?.company?.nif ?? "";
  const periodLabel = data?.periodLabel ?? "";
  const accountantName = data?.company?.accountantName ?? "";
  const ocpcaNum = data?.company?.ocpcaNumber ?? "";

  const visibleNotes: any[] =
    kind === "notes" && Array.isArray(data?.notes)
      ? onlyActiveNotes
        ? data.notes.filter((n: any) => n.hasActivity)
        : data.notes
      : [];

  return (
    <div className="space-y-4">
      {/* Barra de ferramentas estilo Google Docs Material 3 */}
      <div className="no-print rounded-3xl border border-[#E0E3EB] bg-[#F8FAFD] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["balance_sheet", "Balanço Patrimonial"],
              ["income_nature", "DR Natureza"],
              ["income_function", "DR Funções"],
              ["cash_flow_indirect", "DFC Indirecto"],
              ["cash_flow_direct", "DFC Directo"],
              ["equity_changes", "Alterações Cap. Próprio"],
              ["notes", "Notas Automáticas (PGCA + IFRS)"],
              ["ifrs_compliance", "Normas IAS/IFRS"],
              ["comparative_tb", "Balancete Comparativo"],
            ] as Array<[StatementKind, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setKind(id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                kind === id
                  ? "bg-[#C2E7FF] text-[#001D35]"
                  : "bg-white border border-[#E0E3EB] text-[#444746] hover:bg-[#EDF2FA]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E0E3EB] text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Unidade monetária"
              value={unit}
              onChange={(e) => setUnit(e.target.value as "AOA" | "THOUSANDS")}
              className="rounded-full border border-[#C4C7C5] bg-white px-3.5 py-1.5 text-xs text-[#1F1F1F]"
            >
              <option value="AOA">Unidade: Kz (AOA)</option>
              <option value="THOUSANDS">Unidade: Milhares de Kz</option>
            </select>

            {kind === "notes" ? (
              <>
                <select
                  aria-label="Normativo das Notas às Contas"
                  value={notesFramework}
                  onChange={(e) => setNotesFramework(e.target.value as "PGCA_IFRS" | "PGCA")}
                  className="rounded-full border border-[#C4C7C5] bg-white px-3.5 py-1.5 text-xs text-[#1F1F1F]"
                >
                  <option value="PGCA_IFRS">PGCA + IAS/IFRS (22 Notas)</option>
                  <option value="PGCA">PGCA Clássico (18 Notas)</option>
                </select>
                <label className="inline-flex items-center gap-1.5 px-2 text-xs text-[#444746] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyActiveNotes}
                    onChange={(e) => setOnlyActiveNotes(e.target.checked)}
                    className="accent-[#0B57D0]"
                  />
                  <span>Só notas com movimento</span>
                </label>
              </>
            ) : null}

            {kind === "comparative_tb" ? (
              <select
                aria-label="Fase do balancete"
                value={tbStage}
                onChange={(e) => setTbStage(e.target.value as "BEFORE_CLOSING" | "AFTER_CLOSING")}
                className="rounded-full border border-[#C4C7C5] bg-white px-3.5 py-1.5 text-xs text-[#1F1F1F]"
              >
                <option value="AFTER_CLOSING">Depois do Apuramento</option>
                <option value="BEFORE_CLOSING">Antes do Apuramento</option>
              </select>
            ) : null}
          </div>

          {kind !== "ifrs_compliance" ? (
            <div className="flex flex-wrap items-center gap-2">
              {kind === "notes" ? (
                <button
                  type="button"
                  disabled={busy || !(periodId || data?.periodId)}
                  onClick={() => handleResetNotes()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#EDF2FA] text-[#1F1F1F] px-3.5 py-1.5 font-medium cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[#0B57D0]" aria-hidden="true" />
                  Regenerar Automáticas
                </button>
              ) : null}

              {canExportStatement ? (
                <>
                  <a
                    href={exportUrl("pdf")}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] text-white px-4 py-1.5 font-medium shadow-xs transition-colors"
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    PDF Assinável
                  </a>
                  <a
                    href={exportUrl("xlsx")}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#EDF2FA] text-[#1F1F1F] px-3.5 py-1.5 font-medium transition-colors"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-[#0F967D]" aria-hidden="true" />
                    Excel
                  </a>
                  <a
                    href={exportUrl("csv")}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#EDF2FA] text-[#1F1F1F] px-3.5 py-1.5 font-medium transition-colors"
                  >
                    <Download className="h-3.5 w-3.5 text-[#0B57D0]" aria-hidden="true" />
                    CSV
                  </a>
                </>
              ) : null}

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#EDF2FA] text-[#1F1F1F] px-3.5 py-1.5 font-medium transition-colors cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5 text-[#444746]" aria-hidden="true" />
                Imprimir
              </button>

              {kind !== "notes" ? (
                <button
                  type="button"
                  disabled={busy || !periodId}
                  onClick={() => handleGenerateResultClosing(false)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#E8F0FE] hover:bg-[#D2E3FC] text-[#001D35] border border-[#C2E7FF] px-3.5 py-1.5 font-medium cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <Lock className="h-3.5 w-3.5 text-[#0B57D0]" aria-hidden="true" />
                  Apurar Resultados (6/7 → 88)
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {msg ? (
        <div className="no-print rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-950">
          {msg}
        </div>
      ) : null}
      {err ? (
        <div role="alert" className="no-print rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-950">
          {err}
        </div>
      ) : null}

      {/* Painel dedicado de Normas Internacionais IAS/IFRS */}
      {kind === "ifrs_compliance" ? (
        <IfrsAngolaPanel companyId={companyId} periodId={periodId} unit={unit} />
      ) : (
        <div className="rounded-3xl border border-[#E0E3EB] bg-[#F9FBFD] p-3 sm:p-8">
          {loading ? (
            <div className="google-docs-sheet max-w-[900px] mx-auto rounded-sm p-12 text-center text-sm text-[#444746] flex items-center justify-center gap-2">
              <RefreshCw className="h-4 w-4 animate-spin text-[#0B57D0]" aria-hidden="true" />
              A preparar folha oficial PGCA / IAS-IFRS...
            </div>
          ) : (
            <article className="google-docs-sheet max-w-[900px] mx-auto rounded-sm px-5 sm:px-11 py-7 sm:py-10 space-y-6">
              {/* Cabeçalho da folha A4 estilo Google Docs */}
              <header className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <SomaquiWordmark variant="color" className="h-6 w-auto" />
                    <h2 className="text-xl sm:text-2xl font-normal tracking-tight text-[#1F1F1F]">
                      {docTitle}
                    </h2>
                    {(companyName || companyNif || periodLabel) ? (
                      <p className="text-xs text-[#444746]">
                        {[
                          companyName ? `Entidade: ${companyName}` : null,
                          companyNif ? `NIF: ${companyNif}` : null,
                          periodLabel ? `Período: ${periodLabel}` : null,
                        ]
                          .filter(Boolean)
                          .join("  ·  ")}
                      </p>
                    ) : null}
                  </div>

                  <div className="text-left sm:text-right text-[11px] text-[#5F6368] space-y-0.5">
                    <p className="font-medium text-[#0B57D0]">
                      PGCA · Dec. n.º 82/01{kind === "notes" && notesFramework === "PGCA_IFRS" ? " + IAS/IFRS" : ""}
                    </p>
                    <p>Moeda: {unit === "THOUSANDS" ? "Milhares de Kwanzas (mKz)" : "Kwanza Angolano (AOA)"}</p>
                    {data?.priorRange ? <p>Comparativo N-1: {data.priorRange}</p> : null}
                  </div>
                </div>
                <div className="h-[2px] w-full bg-[#0B57D0] rounded-full" />
              </header>

              {/* Conteúdo 1: Notas às Contas Automáticas (1–18 PGCA ou 1–22 PGCA + IAS/IFRS) */}
              {kind === "notes" && data?.notes ? (
                <div className="space-y-6">
                  {visibleNotes.map((n: any) => (
                    <section
                      key={n.noteNumber}
                      id={`nota-${n.noteNumber}`}
                      className="pb-5 border-b border-[#E8EAED] last:border-b-0 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <h3 className="text-sm font-semibold text-[#1F1F1F]">
                            Nota {n.noteNumber} — {n.title}
                          </h3>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="rounded-full bg-[#F0F4F9] px-2 py-0.5 text-[#444746] font-mono">
                              {n.pgcaRef}
                            </span>
                            {(n.ifrsRefs ?? []).map((ref: string) => (
                              <span
                                key={ref}
                                className="rounded-full bg-[#E8F0FE] px-2 py-0.5 text-[#0B57D0] font-mono font-medium"
                              >
                                {ref}
                              </span>
                            ))}
                            {n.isCustomized ? (
                              <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-amber-800">
                                Editada
                              </span>
                            ) : (
                              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800">
                                Auto
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="no-print flex items-center gap-1.5">
                          <span className="text-[11px] text-[#5F6368]">v{n.version}</span>
                          {n.isCustomized ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleResetNotes(n.noteNumber)}
                              className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#F0F4F9] px-2.5 py-1 text-[11px] text-[#444746] cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              Repor auto
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleSaveNote(n.noteNumber, n.title)}
                            className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#E8F0FE] hover:border-[#0B57D0] px-3 py-1 text-xs font-medium text-[#1F1F1F] cursor-pointer transition-colors"
                          >
                            <Save className="h-3 w-3 text-[#0B57D0]" aria-hidden="true" />
                            Guardar
                          </button>
                        </div>
                      </div>

                      <textarea
                        rows={3}
                        value={noteDrafts[n.noteNumber] ?? ""}
                        onChange={(e) => setNoteDrafts((d) => ({ ...d, [n.noteNumber]: e.target.value }))}
                        className="no-print w-full rounded-xl border border-[#E0E3EB] bg-[#F8FAFD] focus:bg-white focus:border-[#0B57D0] p-3 text-xs text-[#1F1F1F] leading-relaxed outline-none transition-colors"
                      />
                      <div className="hidden print:block whitespace-pre-wrap break-words text-xs text-[#1F1F1F] leading-relaxed">
                        {noteDrafts[n.noteNumber] ?? ""}
                      </div>

                      {(n.tables ?? []).map((tbl: any, tIdx: number) => (
                        <div key={tIdx} className="overflow-x-auto rounded-xl border border-[#E0E3EB]">
                          <table className="w-full text-[11px]">
                            <thead>
                              <tr className="bg-[#E8F0FE] text-[#001D35] border-b border-[#C2E7FF]">
                                <th className="px-3 py-1.5 text-left font-semibold">Conta</th>
                                <th className="px-3 py-1.5 text-left font-semibold">{tbl.title}</th>
                                <th className="px-3 py-1.5 text-right font-semibold whitespace-nowrap">Período N</th>
                                <th className="px-3 py-1.5 text-right font-semibold whitespace-nowrap">Período N-1</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EDF0F5]">
                              {tbl.rows.map((r: any, rIdx: number) => (
                                <tr key={rIdx} className={r.isTotal ? "bg-[#F0F4F9] font-semibold" : ""}>
                                  <td className="px-3 py-1.5 font-mono whitespace-nowrap">{r.code}</td>
                                  <td className="px-3 py-1.5">{r.label}</td>
                                  <td className="px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                                    {fmtVal(r.currentMinor)}
                                  </td>
                                  <td className="px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                                    {fmtVal(r.priorMinor)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </section>
                  ))}
                </div>
              ) : null}

              {/* Conteúdo 2: DMCP (Matriz de Alterações no Capital Próprio) */}
              {kind === "equity_changes" && data?.matrix ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#E8F0FE] text-[#001D35] border-b border-[#C2E7FF]">
                        <th className="px-3 py-2.5 text-left font-semibold">Movimento</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Capital (51–54)</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Reservas (55–59)</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Res. Transitados (81)</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Resultado Líquido</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Total Cap. Próprio</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EDF0F5]">
                      {data.matrix.map((row: any, idx: number) => (
                        <tr
                          key={idx}
                          className={row.isTotal ? "bg-[#E8F0FE]/70 font-semibold text-[#001D35]" : ""}
                        >
                          <td className="px-3 py-2.5">{row.row}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(row.capitalMinor)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(row.reservesMinor)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(row.retainedMinor)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(row.netResultMinor)}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(row.totalMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {/* Conteúdo 3: Balancete Comparativo */}
              {kind === "comparative_tb" && data?.rows ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#E8F0FE] text-[#001D35] border-b border-[#C2E7FF]">
                        <th className="px-3 py-2.5 text-left font-semibold">Conta PGCA</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Saldo N</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Saldo N-1</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Variação</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Var. %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EDF0F5]">
                      {data.rows.map((r: any) => (
                        <tr key={r.accountId} className="hover:bg-[#F8FAFD]">
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => onDrillDownAccount(r.accountId)}
                              className="text-left text-[#0B57D0] hover:underline font-medium cursor-pointer"
                            >
                              <span className="font-mono">{r.code}</span> — {r.name}
                            </button>
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(r.closingNetMinor)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(r.priorClosingNetMinor)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(r.variationMinor)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                            {r.variationPct !== null ? `${r.variationPct}%` : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {/* Conteúdo 4: Demonstrações (Balanço, DR, DFC) */}
              {kind !== "equity_changes" && data?.lines ? (
                <div className="space-y-4">
                  {data.statement === "BALANCE_SHEET" && data.summary ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E0E3EB] bg-[#F8FAFD] px-4 py-3 text-xs">
                      <span className="text-[#1F1F1F]">
                        <strong>Equação Patrimonial:</strong> Activo ({fmtVal(data.summary.totalActivoMinor)}) = Capital Próprio + Passivo ({fmtVal(data.summary.totalCpPassivoMinor)})
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 font-medium ${
                          data.summary.isBalanced
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            : "bg-rose-50 text-rose-800 border border-rose-200"
                        }`}
                      >
                        {data.summary.isBalanced ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Balanço Equilibrado
                          </>
                        ) : (
                          `Diferença: ${fmtVal(data.summary.differenceMinor)}`
                        )}
                      </span>
                    </div>
                  ) : null}

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-[13px]">
                      <thead>
                        <tr className="bg-[#E8F0FE] text-[#001D35] border-b border-[#C2E7FF]">
                          <th className="px-3 py-2.5 text-left font-semibold">Rubrica PGCA</th>
                          <th className="px-3 py-2.5 text-center font-semibold">Nota</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Período N</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Período N-1</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Var. %</th>
                          <th className="no-print px-3 py-2.5 text-left font-semibold">Drill-down</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EDF0F5]">
                        {data.lines.map((l: any) => (
                          <tr
                            key={l.code}
                            className={
                              l.isTotal
                                ? "bg-[#E8F0FE]/70 font-semibold text-[#001D35]"
                                : l.isSubtotal
                                ? "bg-[#F8FAFD] font-semibold text-[#1F1F1F]"
                                : l.isSectionHeader
                                ? "bg-[#F0F4F9] font-semibold uppercase tracking-wider text-[11px] text-[#0B57D0]"
                                : "hover:bg-[#F8FAFD]/70"
                            }
                          >
                            <td className="px-3 py-2.5">{l.label}</td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              {l.noteRef ? (
                                <button
                                  type="button"
                                  onClick={() => jumpToNoteRef(l.noteRef)}
                                  className="text-[#0B57D0] hover:underline font-medium cursor-pointer"
                                >
                                  {l.noteRef}
                                </button>
                              ) : (
                                ""
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                              {l.isSectionHeader ? "" : fmtVal(l.currentMinor)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                              {l.isSectionHeader ? "" : fmtVal(l.priorMinor)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                              {l.isSectionHeader ? "" : l.variationPct !== null ? `${l.variationPct}%` : "—"}
                            </td>
                            <td className="no-print px-3 py-2.5">
                              {l.accountIds?.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => onDrillDownAccount(l.accountIds[0])}
                                  className="text-[#0B57D0] hover:underline font-mono text-[11px] cursor-pointer"
                                >
                                  Razão ({l.accountCodes.slice(0, 3).join(", ")}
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

              {/* Bloco de assinaturas oficiais da folha A4 */}
              <footer className="pt-8 mt-6 border-t border-[#E8EAED] space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-10 pt-4">
                  <div className="text-center space-y-1">
                    <div className="h-10 border-b border-[#5F6368] mx-4" />
                    <p className="text-xs font-semibold text-[#1F1F1F]">A Administração / Gerência</p>
                    <p className="text-[11px] text-[#5F6368]">{companyName || "Entidade"}</p>
                  </div>
                  <div className="text-center space-y-1">
                    <div className="h-10 border-b border-[#5F6368] mx-4" />
                    <p className="text-xs font-semibold text-[#1F1F1F]">O Contabilista Certificado</p>
                    <p className="text-[11px] text-[#5F6368]">
                      {accountantName
                        ? `${accountantName}${ocpcaNum ? ` · OCPCA n.º ${ocpcaNum}` : ""}`
                        : ocpcaNum
                        ? `OCPCA n.º ${ocpcaNum}`
                        : "Inscrito na OCPCA"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#5F6368] pt-2 border-t border-[#F0F4F9]">
                  <span>Emitido em Somaqui · Contabilidade Multiempresa Angola</span>
                  <span>PGCA (Decreto n.º 82/01) · Convergência IAS/IFRS</span>
                </div>
              </footer>
            </article>
          )}
        </div>
      )}
    </div>
  );
}
