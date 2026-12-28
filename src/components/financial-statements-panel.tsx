"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
} from "lucide-react";
import type { ExportMenuItem } from "@/components/export-menu-button";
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

type NoteCategoryFilter =
  | "ALL"
  | "INTRODUCAO"
  | "BALANCO"
  | "RESULTADOS"
  | "OUTRAS"
  | "FLUXOS_CAIXA"
  | "IFRS";

interface Props {
  companyId: string;
  periodId: string;
  fiscalYear?: number;
  initialKind?: StatementKind;
  lockedCashFlowView?: boolean;
  hideExportToolbar?: boolean;
  onExportItemsChange?: (items: ExportMenuItem[]) => void;
  onDrillDownAccount: (accountId: string) => void;
}

const STATEMENT_LABELS: Record<StatementKind, string> = {
  balance_sheet: "Balanço",
  income_nature: "Demonstração de Resultados por Natureza",
  income_function: "Demonstração de Resultados por Funções",
  cash_flow_indirect: "Fluxo de Caixa (Método Indirecto)",
  cash_flow_direct: "Fluxo de Caixa (Método Directo)",
  equity_changes: "Alterações no Capital Próprio",
  notes: "Notas às Contas",
  ifrs_compliance: "Normas internacionais (IAS/IFRS)",
  comparative_tb: "Balancete Comparativo",
};

const NOTE_CATEGORY_CHIPS: Array<[NoteCategoryFilter, string]> = [
  ["ALL", "Todas"],
  ["INTRODUCAO", "Introdução (1–3)"],
  ["BALANCO", "Balanço (4–21)"],
  ["RESULTADOS", "Resultados (22–35)"],
  ["OUTRAS", "Outras (36–42)"],
  ["FLUXOS_CAIXA", "Fluxos de Caixa (43–49)"],
  ["IFRS", "IAS/IFRS (50–52)"],
];

export function FinancialStatementsPanel({
  companyId,
  periodId,
  fiscalYear,
  initialKind = "balance_sheet",
  lockedCashFlowView = false,
  hideExportToolbar = false,
  onExportItemsChange,
  onDrillDownAccount,
}: Props) {
  const safeInitial: StatementKind =
    initialKind === "ifrs_compliance" || initialKind === "comparative_tb"
      ? "balance_sheet"
      : initialKind;
  const [kind, setKind] = useState<StatementKind>(safeInitial);
  const [unit, setUnit] = useState<"AOA" | "THOUSANDS">("AOA");
  const [notesFramework, setNotesFramework] = useState<"PGCA" | "PGCA_IFRS">("PGCA");
  const [noteCategory, setNoteCategory] = useState<NoteCategoryFilter>("ALL");
  const [noteSearch, setNoteSearch] = useState("");
  const [onlyActiveNotes, setOnlyActiveNotes] = useState(false);
  const [onlyMaterialNotes, setOnlyMaterialNotes] = useState(false);
  const [tbStage, setTbStage] = useState<"BEFORE_CLOSING" | "AFTER_CLOSING">("AFTER_CLOSING");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});
  const [pendingNoteScroll, setPendingNoteScroll] = useState<number | null>(null);

  useEffect(() => {
    if (initialKind && initialKind !== "ifrs_compliance" && initialKind !== "comparative_tb") {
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
      else if (fiscalYear) qs.set("fiscalYear", String(fiscalYear));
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
  }, [companyId, periodId, fiscalYear, kind, unit, tbStage, notesFramework]);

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

  const notesFilterMode: "ALL" | "ACTIVE" | "MATERIAL" = onlyMaterialNotes
    ? "MATERIAL"
    : onlyActiveNotes
    ? "ACTIVE"
    : "ALL";

  const exportUrl = (format: "pdf" | "xlsx" | "csv" | "docx") => {
    const qs = new URLSearchParams({ companyId, statement: kind, unit, format });
    if (periodId) qs.set("periodId", periodId);
    else if (fiscalYear) qs.set("fiscalYear", String(fiscalYear));
    if (kind === "notes") {
      qs.set("framework", notesFramework);
      qs.set("filterMode", notesFilterMode);
    }
    if (kind === "comparative_tb") qs.set("stage", tbStage);
    return `/api/reports/financial-statements?${qs.toString()}`;
  };

  const fullPackageUrl = (format: "docx" | "pdf" | "xlsx") => {
    const qs = new URLSearchParams({
      companyId,
      statement: "full_package",
      unit,
      format,
      framework: notesFramework,
      filterMode: notesFilterMode,
    });
    if (periodId) qs.set("periodId", periodId);
    else if (fiscalYear) qs.set("fiscalYear", String(fiscalYear));
    return `/api/reports/financial-statements?${qs.toString()}`;
  };

  useEffect(() => {
    if (!onExportItemsChange) return;
    if (!companyId) {
      onExportItemsChange([]);
      return;
    }
    const items: ExportMenuItem[] = [
      { label: "Word (.docx)", href: exportUrl("docx"), format: "docx" },
      { label: "PDF", href: exportUrl("pdf"), format: "pdf", newTab: true },
      { label: "Excel (.xlsx)", href: exportUrl("xlsx"), format: "xlsx" },
      { label: "CSV", href: exportUrl("csv"), format: "csv" },
    ];
    if (!lockedCashFlowView) {
      items.push({
        label: "Relatório e Contas (.docx)",
        href: fullPackageUrl("docx"),
        format: "docx",
        separatorBefore: true,
      });
    }
    items.push({
      label: "Imprimir página",
      onClick: () => window.print(),
      format: "print",
      separatorBefore: true,
    });
    onExportItemsChange(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, periodId, fiscalYear, kind, unit, notesFramework, notesFilterMode, tbStage, lockedCashFlowView, onExportItemsChange]);

  function jumpToNoteRef(noteRef: string) {
    const m = noteRef.match(/(\d+)/);
    if (!m) return;
    // Limpar filtros para garantir que a nota destino fica sempre visível
    setNoteCategory("ALL");
    setNoteSearch("");
    setOnlyActiveNotes(false);
    setOnlyMaterialNotes(false);
    setKind("notes");
    setPendingNoteScroll(Number(m[1]));
  }

  const isCashFlowKind = kind === "cash_flow_direct" || kind === "cash_flow_indirect";
  const isIncomeKind = kind === "income_nature" || kind === "income_function";
  const canExportStatement = true;
  const docTitle = data?.title || STATEMENT_LABELS[kind];
  const companyName = data?.company?.name ?? "";
  const companyNif = data?.company?.nif ?? "";
  const periodLabel = data?.periodLabel ?? "";
  const accountantName = data?.company?.accountantName ?? "";
  const ocpcaNum = data?.company?.ocpcaNumber ?? "";

  const allNotes: any[] = kind === "notes" && Array.isArray(data?.notes) ? data.notes : [];
  const searchNorm = noteSearch.trim().toLowerCase();
  const visibleNotes: any[] =
    kind === "notes"
      ? allNotes.filter((n: any) => {
          if (noteCategory !== "ALL" && n.category !== noteCategory) return false;
          if (onlyActiveNotes && !n.hasActivity && !n.isCustomized) return false;
          if (onlyMaterialNotes && !n.isMaterial && !n.isCustomized) return false;
          if (searchNorm) {
            const hay = `${n.noteNumber} nota ${n.noteNumber} ${n.title} ${n.pgcaRef}`.toLowerCase();
            if (!hay.includes(searchNorm)) return false;
          }
          return true;
        })
      : [];

  const statementTabs: Array<[StatementKind, string]> = lockedCashFlowView
    ? [
        ["cash_flow_direct", "Fluxo de Caixa (Directo)"],
        ["cash_flow_indirect", "Fluxo de Caixa (Indirecto)"],
      ]
    : [
        ["balance_sheet", "Balanço"],
        ["income_nature", "Demonstração de Resultados"],
        ["cash_flow_direct", "Fluxo de Caixa"],
        ["equity_changes", "Alterações no Capital Próprio"],
        ["notes", "Notas às Contas"],
      ];

  const isTabActive = (tabId: StatementKind) => {
    if (tabId === "income_nature") return isIncomeKind;
    if (tabId === "cash_flow_direct") return isCashFlowKind;
    return kind === tabId;
  };

  return (
    <div className="space-y-4">
      {/* Seletor principal das demonstrações financeiras */}
      <div className="no-print rounded-2xl border border-[#E0E3EB] dark:border-[#2A3447] bg-[#F8FAFD] dark:bg-[#111827] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {statementTabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setKind(id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                isTabActive(id)
                  ? "bg-[#C2E7FF] text-[#001D35] dark:bg-[#1D4ED8]/30 dark:text-[#BFDBFE]"
                  : "bg-white dark:bg-[#141B29] border border-[#E0E3EB] dark:border-[#2A3447] text-[#444746] dark:text-[#CBD5E1] hover:bg-[#EDF2FA] dark:hover:bg-[#1E293B]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E0E3EB] dark:border-[#2A3447] text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Unidade monetária"
              value={unit}
              onChange={(e) => setUnit(e.target.value as "AOA" | "THOUSANDS")}
              className="rounded-full border border-[#C4C7C5] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-3.5 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E2E8F0]"
            >
              <option value="AOA">Unidade: Kwanzas (Kz)</option>
              <option value="THOUSANDS">Unidade: Milhares de Kz</option>
            </select>

            {isIncomeKind ? (
              <select
                aria-label="Apresentação da Demonstração de Resultados"
                value={kind}
                onChange={(e) => setKind(e.target.value as StatementKind)}
                className="rounded-full border border-[#C4C7C5] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-3.5 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E2E8F0]"
              >
                <option value="income_nature">Apresentação: Por Natureza</option>
                <option value="income_function">Apresentação: Por Funções</option>
              </select>
            ) : null}

            {isCashFlowKind ? (
              <select
                aria-label="Método do Fluxo de Caixa"
                value={kind}
                onChange={(e) => setKind(e.target.value as StatementKind)}
                className="rounded-full border border-[#C4C7C5] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-3.5 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E2E8F0]"
              >
                <option value="cash_flow_direct">Método: Directo</option>
                <option value="cash_flow_indirect">Método: Indirecto</option>
              </select>
            ) : null}

            {kind === "notes" ? (
              <select
                aria-label="Normativo das Notas às Contas"
                value={notesFramework}
                onChange={(e) => {
                  const next = e.target.value as "PGCA" | "PGCA_IFRS";
                  setNotesFramework(next);
                  if (next === "PGCA" && noteCategory === "IFRS") {
                    setNoteCategory("ALL");
                  }
                }}
                className="rounded-full border border-[#C4C7C5] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-3.5 py-1.5 text-xs text-[#1F1F1F] dark:text-[#E2E8F0]"
              >
                <option value="PGCA">Modelo: PGCA (49 notas)</option>
                <option value="PGCA_IFRS">Modelo: PGCA + IAS/IFRS (52 notas)</option>
              </select>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {kind === "notes" ? (
              <button
                type="button"
                disabled={busy || !(periodId || data?.periodId)}
                onClick={() => handleResetNotes()}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] dark:border-[#334155] bg-white dark:bg-[#0F172A] hover:bg-[#EDF2FA] dark:hover:bg-[#1E293B] text-[#1F1F1F] dark:text-[#E2E8F0] px-3.5 py-1.5 font-medium cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5 text-[#0B57D0] dark:text-[#7DD3FC]" aria-hidden="true" />
                Regenerar automáticas
              </button>
            ) : null}

            {!hideExportToolbar && canExportStatement ? (
              <>
                <a
                  href={exportUrl("docx")}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#185ABC] hover:bg-[#174EA6] text-white px-4 py-1.5 font-medium shadow-xs transition-colors"
                >
                  <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Word (.docx)
                </a>
                <a
                  href={exportUrl("pdf")}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] text-white px-4 py-1.5 font-medium shadow-xs transition-colors"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  PDF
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
                {!lockedCashFlowView ? (
                  <a
                    href={fullPackageUrl("docx")}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#E8F0FE] hover:bg-[#D2E3FC] text-[#001D35] border border-[#C2E7FF] px-3.5 py-1.5 font-medium transition-colors"
                  >
                    <FileText className="h-3.5 w-3.5 text-[#0B57D0]" aria-hidden="true" />
                    Relatório e Contas (.docx)
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#EDF2FA] text-[#1F1F1F] px-3.5 py-1.5 font-medium transition-colors cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5 text-[#444746]" aria-hidden="true" />
                  Imprimir
                </button>
              </>
            ) : null}
          </div>
        </div>

        {/* Filtros dedicados das Notas às Contas PGCA (1–49 / 1–52) */}
        {kind === "notes" ? (
          <div className="pt-2 border-t border-[#E0E3EB] space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {NOTE_CATEGORY_CHIPS.filter(([c]) => c !== "IFRS" || notesFramework === "PGCA_IFRS").map(
                ([cat, label]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setNoteCategory(cat)}
                    className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      noteCategory === cat
                        ? "bg-[#0B57D0] text-white"
                        : "bg-white border border-[#E0E3EB] text-[#444746] hover:bg-[#EDF2FA]"
                    }`}
                  >
                    {label}
                  </button>
                )
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <label className="relative flex items-center">
                  <Search className="h-3.5 w-3.5 text-[#5F6368] absolute left-2.5" aria-hidden="true" />
                  <input
                    type="text"
                    placeholder="Pesquisar nota (ex.: 9, clientes, caixa...)"
                    value={noteSearch}
                    onChange={(e) => setNoteSearch(e.target.value)}
                    className="rounded-full border border-[#C4C7C5] bg-white pl-8 pr-3 py-1 text-xs text-[#1F1F1F] w-64 outline-none focus:border-[#0B57D0]"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-[#444746] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyActiveNotes}
                    onChange={(e) => setOnlyActiveNotes(e.target.checked)}
                    className="accent-[#0B57D0]"
                  />
                  <span>Só com movimento</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-[#444746] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyMaterialNotes}
                    onChange={(e) => setOnlyMaterialNotes(e.target.checked)}
                    className="accent-[#0B57D0]"
                  />
                  <span>Só materiais (≥10% Activo / ≥5% Proveitos)</span>
                </label>
              </div>
              <span className="text-[11px] text-[#5F6368]">
                A mostrar {visibleNotes.length} de {allNotes.length} notas
              </span>
            </div>
          </div>
        ) : null}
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

      {/* Folha de demonstração financeira */}
      <div className="rounded-2xl border border-[#E0E3EB] dark:border-[#2A3447] bg-[#F9FBFD] dark:bg-[#0F172A] p-3 sm:p-8">
        {loading ? (
          <div className="google-docs-sheet max-w-[900px] mx-auto rounded-sm p-12 text-center text-sm text-[#444746] flex items-center justify-center gap-2">
            <RefreshCw className="h-4 w-4 animate-spin text-[#0B57D0]" aria-hidden="true" />
            A carregar…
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

              {/* Conteúdo 1: Notas às Contas Oficiais (1–49 PGCA ou 1–52 PGCA + IAS/IFRS) */}
              {kind === "notes" && data?.notes ? (
                <div className="space-y-6">
                  {visibleNotes.length === 0 ? (
                    <p className="text-xs text-[#5F6368] py-8 text-center">
                      Nenhuma nota corresponde ao filtro seleccionado.
                    </p>
                  ) : null}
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
                            {n.isMaterial ? (
                              <span className="rounded-full bg-[#E6F4EA] border border-[#CEEAD6] px-2 py-0.5 text-[#137333] font-medium">
                                Material
                              </span>
                            ) : null}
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
                        rows={n.noteNumber === 2 || n.noteNumber === 9 ? 5 : 3}
                        value={noteDrafts[n.noteNumber] ?? ""}
                        onChange={(e) => setNoteDrafts((d) => ({ ...d, [n.noteNumber]: e.target.value }))}
                        className="no-print w-full rounded-xl border border-[#E0E3EB] bg-[#F8FAFD] focus:bg-white focus:border-[#0B57D0] p-3 text-xs text-[#1F1F1F] leading-relaxed outline-none transition-colors"
                      />
                      <div className="hidden print:block whitespace-pre-wrap break-words text-xs text-[#1F1F1F] leading-relaxed">
                        {noteDrafts[n.noteNumber] ?? ""}
                      </div>

                      {(n.tables ?? []).map((tbl: any, tIdx: number) => {
                        const isMatrix =
                          Array.isArray(tbl.columns) &&
                          tbl.columns.length > 0 &&
                          Array.isArray(tbl.matrixRows) &&
                          tbl.matrixRows.length > 0;
                        if (isMatrix) {
                          return (
                            <div key={tIdx} className="space-y-1">
                              <p className="text-[11px] font-semibold text-[#001D35]">{tbl.title}</p>
                              <div className="overflow-x-auto rounded-xl border border-[#E0E3EB]">
                                <table className="w-full text-[11px]">
                                  <thead>
                                    <tr className="bg-[#E8F0FE] text-[#001D35] border-b border-[#C2E7FF]">
                                      {tbl.columns.map((col: any) => (
                                        <th
                                          key={col.key}
                                          className={`px-3 py-1.5 font-semibold whitespace-nowrap ${
                                            col.align === "right"
                                              ? "text-right"
                                              : col.align === "center"
                                              ? "text-center"
                                              : "text-left"
                                          }`}
                                        >
                                          {col.label}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#EDF0F5]">
                                    {tbl.matrixRows.map((mr: any, rIdx: number) => (
                                      <tr
                                        key={rIdx}
                                        className={
                                          mr.isSection
                                            ? "bg-[#F0F4F9] font-semibold uppercase tracking-wider text-[10px] text-[#0B57D0]"
                                            : mr.isTotal
                                            ? "bg-[#E8F0FE]/70 font-semibold text-[#001D35]"
                                            : ""
                                        }
                                      >
                                        {tbl.columns.map((col: any) => {
                                          const rawVal = mr[col.key];
                                          const formatted =
                                            rawVal === null || rawVal === undefined || rawVal === ""
                                              ? ""
                                              : col.isMoney && typeof rawVal === "number"
                                              ? fmtVal(rawVal)
                                              : String(rawVal);
                                          return (
                                            <td
                                              key={col.key}
                                              className={`px-3 py-1.5 ${
                                                col.align === "right"
                                                  ? "text-right font-mono tabular-nums whitespace-nowrap"
                                                  : col.align === "center"
                                                  ? "text-center whitespace-nowrap"
                                                  : ""
                                              }`}
                                            >
                                              {formatted}
                                            </td>
                                          );
                                        })}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          );
                        }
                        return (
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
                        );
                      })}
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

              {/* Conteúdo 4: Demonstrações (Balanço, DR, Fluxo de Caixa) */}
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

                  {/* KPIs + selo de reconciliação na vista de Fluxo de Caixa */}
                  {isCashFlowKind && data.summary ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                        {[
                          { label: "Caixa Inicial", value: data.summary.openingCashMinor },
                          { label: "Operacional", value: data.summary.fluxoOperacionalMinor },
                          { label: "Investimento", value: data.summary.fluxoInvestimentoMinor },
                          { label: "Financiamento", value: data.summary.fluxoFinanciamentoMinor },
                          { label: "Variação Líquida", value: data.summary.netCashVariationMinor },
                          { label: "Caixa Final", value: data.summary.closingCashMinor, highlight: true },
                        ].map((k) => (
                          <div
                            key={k.label}
                            className={`rounded-2xl border px-3 py-2.5 ${
                              k.highlight
                                ? "border-[#C2E7FF] bg-[#E8F0FE]/70"
                                : "border-[#E0E3EB] bg-[#F8FAFD]"
                            }`}
                          >
                            <div className="text-[10px] uppercase tracking-wider text-[#5F6368]">{k.label}</div>
                            <div className="font-mono font-semibold text-xs text-[#001D35] mt-0.5 tabular-nums">
                              {fmtVal(k.value)}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E0E3EB] bg-[#F8FAFD] px-4 py-2.5 text-xs">
                        <div>
                          <span className="font-medium text-[#1F1F1F]">Caixa e equivalentes de caixa</span>
                          <span className="ml-2 text-[11px] text-[#5F6368]">Contas 42, 43, 44, 45 e 48</span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 font-medium ${
                            data.summary.isReconciled || data.summary.reconciliationDiffMinor === 0
                              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                              : "bg-rose-50 text-rose-800 border border-rose-200"
                          }`}
                        >
                          {data.summary.isReconciled || data.summary.reconciliationDiffMinor === 0 ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Reconciliado com o saldo de caixa
                            </>
                          ) : (
                            `Diferença: ${fmtVal(data.summary.reconciliationDiffMinor)}`
                          )}
                        </span>
                      </div>
                    </div>
                  ) : null}

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-[13px]">
                      <thead>
                        <tr className="bg-[#E8F0FE] text-[#001D35] border-b border-[#C2E7FF]">
                          <th className="px-3 py-2.5 text-left font-semibold">Descrição</th>
                          <th className="px-3 py-2.5 text-center font-semibold">Ref.</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Período N</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Período N-1</th>
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Var. %</th>
                          <th className="no-print px-3 py-2.5 text-left font-semibold">Movimentos</th>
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
                                  className="text-[#0B57D0] hover:underline text-[11px] font-medium cursor-pointer whitespace-nowrap"
                                >
                                  Ver movimentos
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Decomposição de Caixa e Equivalentes (Nota 47) */}
                  {isCashFlowKind && Array.isArray(data.cashBreakdown) && data.cashBreakdown.length > 0 ? (
                    <div className="space-y-1.5 pt-2">
                      <h3 className="text-xs font-semibold text-[#001D35]">
                        Decomposição de Caixa e Equivalentes de Caixa (Nota 47 — PGCA)
                      </h3>
                      <div className="overflow-x-auto rounded-xl border border-[#E0E3EB]">
                        <table className="w-full text-[11px]">
                          <thead>
                            <tr className="bg-[#F0F4F9] text-[#001D35] border-b border-[#E0E3EB]">
                              <th className="px-3 py-1.5 text-left font-semibold">Conta</th>
                              <th className="px-3 py-1.5 text-left font-semibold">Designação</th>
                              <th className="px-3 py-1.5 text-right font-semibold whitespace-nowrap">Abertura</th>
                              <th className="px-3 py-1.5 text-right font-semibold whitespace-nowrap">Variação</th>
                              <th className="px-3 py-1.5 text-right font-semibold whitespace-nowrap">Fecho</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EDF0F5]">
                            {data.cashBreakdown.map((b: any) => (
                              <tr key={b.code}>
                                <td className="px-3 py-1.5 font-mono">{b.code}</td>
                                <td className="px-3 py-1.5">{b.name}</td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(b.openingMinor)}</td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtVal(b.variationMinor)}</td>
                                <td className="px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">{fmtVal(b.closingMinor)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}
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
    </div>
  );
}
