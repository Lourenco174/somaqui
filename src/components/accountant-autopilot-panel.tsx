"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Play,
  RefreshCw,
  Sparkles,
  Zap,
} from "lucide-react";

interface Props {
  companyId: string;
  periodId: string;
  periodName?: string;
  onExecuted?: () => void;
}

const TASK_LABELS = [
  { key: "processVaultFiles", label: "Contabilizar facturas lidas por OCR / QR", countField: "vaultFilesReady" },
  { key: "classifyPendingDocs", label: "Gerar sugestões para docs pendentes", countField: "pendingDocsWithoutEntry" },
  { key: "runRecurring", label: "Lançamentos recorrentes e diferimentos", countField: "eligibleRecurringTemplates" },
  { key: "runDepreciations", label: "Amortizações mensais (DP 207/15)", countField: "eligibleFixedAssets" },
  { key: "postBankFees", label: "Comissões bancárias e Imposto de Selo", countField: "unpostedBankFees" },
  { key: "draftVatSettlement", label: "Apuramento mensal de IVA (Modelo 7)", countField: "vatReadyForDraft" },
  { key: "learnRules", label: "Aprender regras de lançamentos POSTED", countField: "learnableRulesCandidates" },
] as const;

export function AccountantAutopilotPanel({
  companyId,
  periodId,
  periodName,
  onExecuted,
}: Props) {
  const [preview, setPreview] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [autoPostVault, setAutoPostVault] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({
    processVaultFiles: true,
    classifyPendingDocs: true,
    runRecurring: true,
    runDepreciations: true,
    postBankFees: true,
    draftVatSettlement: true,
    learnRules: true,
  });

  const loadPreview = useCallback(async () => {
    if (!companyId || !periodId) {
      setPreview(null);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(
        `/api/automation/autopilot?companyId=${companyId}&periodId=${periodId}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao calcular pré-visualização do piloto automático.");
      setPreview(json);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [companyId, periodId]);

  useEffect(() => {
    setResult(null);
    loadPreview();
  }, [loadPreview]);

  async function handleRun() {
    if (!companyId || !periodId) return;
    setRunning(true);
    setErr(null);
    setResult(null);
    try {
      const res = await fetch("/api/automation/autopilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "run_autopilot",
          companyId,
          periodId,
          autoPostVaultEntries: autoPostVault,
          tasks: selected,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Falha ao executar piloto automático.");
      setResult(json);
      await loadPreview();
      onExecuted?.();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setRunning(false);
    }
  }

  if (!companyId || !periodId) return null;

  const isClosed = preview?.periodStatus === "CLOSED";
  const mins = preview?.estimatedMinutesSaved ?? 0;

  return (
    <section
      id="autopilot"
      className="rounded-2xl border border-[#C2E7FF] bg-gradient-to-br from-[#F8FAFD] via-white to-[#EEF4FD] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="h-9 w-9 rounded-xl bg-[#0B57D0] text-white inline-flex items-center justify-center shrink-0">
            <Zap className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-semibold text-[#1F1F1F]">
                Piloto Automático Mensal do Contabilista
              </h2>
              {mins > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Poupe ~{mins >= 60 ? `${(mins / 60).toFixed(1)}h` : `${mins} min`}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-[#444746] mt-0.5">
              Automação idempotente para {periodName || preview?.periodName || "o período activo"}: lança facturas OCR/QR, recorrentes, amortizações, comissões bancárias e apuramento IVA em 1 clique.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || running}
            onClick={loadPreview}
            className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#F0F4F9] px-3 py-1.5 text-xs font-medium text-[#1F1F1F] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Actualizar
          </button>
          <button
            type="button"
            disabled={running || isClosed}
            onClick={handleRun}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer transition-colors"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            {running ? "A executar..." : "Executar Piloto Automático"}
          </button>
        </div>
      </div>

      {isClosed ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          O período seleccionado encontra-se fechado. Escolha um período aberto para executar automações.
        </div>
      ) : null}

      {preview ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
            {TASK_LABELS.map((t) => {
              const rawVal = preview[t.countField];
              const count = typeof rawVal === "boolean" ? (rawVal ? 1 : 0) : Number(rawVal ?? 0);
              return (
                <label
                  key={t.key}
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors ${
                    selected[t.key]
                      ? "border-[#0B57D0]/40 bg-white"
                      : "border-[#E0E3EB] bg-[#F8FAFD] opacity-75"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(selected[t.key])}
                    onChange={(e) =>
                      setSelected((prev) => ({ ...prev, [t.key]: e.target.checked }))
                    }
                    className="mt-0.5 accent-[#0B57D0]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-[#1F1F1F] leading-snug">{t.label}</div>
                    <div
                      className={`text-[11px] font-mono mt-0.5 ${
                        count > 0 ? "text-[#0B57D0] font-semibold" : "text-[#5F6368]"
                      }`}
                    >
                      {count > 0 ? `${count} pronto(s)` : "Em dia"}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#444746] cursor-pointer">
            <input
              type="checkbox"
              checked={autoPostVault}
              onChange={(e) => setAutoPostVault(e.target.checked)}
              className="accent-[#0B57D0]"
            />
            <span>Publicar automaticamente facturas OCR/QR (apenas confiança ≥ 90%; caso contrário cria rascunho seguro DRAFT)</span>
          </label>
        </div>
      ) : null}

      {err ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
          {err}
        </div>
      ) : null}

      {result ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-emerald-950 flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Execução concluída: {result.totalCreatedEntries} lançamento(s), {result.totalCreatedDocs} doc(s), {result.totalRulesLearned} regra(s) · ~{result.minutesSaved} min poupados
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/lancamentos?companyId=${companyId}`} className="inline-flex items-center gap-1 font-medium text-[#0B57D0] hover:underline">
                Rever lançamentos <ArrowRight className="h-3 w-3" />
              </Link>
              <Link href={`/relatorios?tab=financial-statements&kind=notes&companyId=${companyId}`} className="inline-flex items-center gap-1 font-medium text-[#0B57D0] hover:underline">
                Notas às Contas <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {result.steps.map((s: any) => (
              <div
                key={s.key}
                className="flex items-start gap-1.5 rounded-lg bg-white/90 border border-emerald-100 px-2.5 py-1.5"
              >
                {s.status === "OK" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0 mt-0.5" />
                ) : s.status === "ERROR" ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0 mt-0.5" />
                ) : (
                  <span className="h-3.5 w-3.5 text-slate-400 shrink-0 text-center">—</span>
                )}
                <div className="min-w-0">
                  <div className="font-medium text-[#1F1F1F]">{s.label}</div>
                  <div className="text-[11px] text-[#444746]">{s.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
