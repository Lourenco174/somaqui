"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CalendarCheck2,
  CheckCircle2,
  FileCode2,
  FileSpreadsheet,
  FolderPlus,
  Lock,
  Mail,
  Play,
  Printer,
  RefreshCw,
  Send,
  ShieldCheck,
} from "lucide-react";
import { AccountantAutopilotPanel } from "@/components/accountant-autopilot-panel";
import { CloseReportModal, type CloseReportTarget } from "@/components/close-report-modal";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { ACTIVE_COMPANY_EVENT, getStoredCompanyId } from "@/lib/active-company";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";

type CloseTab = "mensal" | "anual";

const CHECK_RESOLVE_ROUTE: Record<string, { path: string; label: string }> = {
  AUTO_NO_PENDING_DOCS: { path: "/documentos", label: "Tratar documentos" },
  AUTO_NO_UNREVIEWED_DUPLICATES: { path: "/documentos", label: "Rever duplicados" },
  AUTO_NO_DRAFT_ENTRIES: { path: "/lancamentos", label: "Rever lançamentos" },
  AUTO_NO_OPEN_TASKS: { path: "/tarefas", label: "Abrir tarefas" },
  AUTO_NO_UNMATCHED_BANK_LINES: { path: "/reconciliacao", label: "Reconciliar bancos" },
  AUTO_TRIAL_BALANCE_RECONCILED: { path: "/relatorios?tab=trial-balance", label: "Ver balancete" },
};

function FechoMultiempresaInner() {
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab") === "anual" ? "anual" : "mensal";
  const urlCompanyId = searchParams.get("companyId") ?? "";

  const [tab, setTab] = useState<CloseTab>(urlTab);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Filtro mensal
  const [monthlyCompanyFilter, setMonthlyCompanyFilter] = useState<string>(urlCompanyId);

  // Estado do Fecho Anual
  const [companies, setCompanies] = useState<Array<{ id: string; name: string; nif: string }>>([]);
  const [annualCompanyId, setAnnualCompanyId] = useState<string>(urlCompanyId);
  const [fiscalYear, setFiscalYear] = useState<number>(new Date().getFullYear());
  const [annualData, setAnnualData] = useState<any>(null);
  const [annualLoading, setAnnualLoading] = useState(false);
  const [annualBusy, setAnnualBusy] = useState<string | null>(null);
  const [showOverride, setShowOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [createAllNextMonths, setCreateAllNextMonths] = useState(true);

  // Modal de relatório detalhado imprimível (PDF) pós-fecho
  const [reportModal, setReportModal] = useState<CloseReportTarget | null>(null);
  const [lastClosedReport, setLastClosedReport] = useState<CloseReportTarget | null>(null);

  useEffect(() => {
    const nextTab = searchParams.get("tab");
    if (nextTab === "anual" || nextTab === "mensal") {
      setTab(nextTab);
    }
    const nextCid = searchParams.get("companyId");
    if (nextCid) {
      setAnnualCompanyId(nextCid);
      setMonthlyCompanyFilter(nextCid);
    }
  }, [searchParams]);

  const loadMonthly = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const json = await apiFetchJson("/api/close/portfolio");
      setData(json);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar painel de fecho.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMonthly();
  }, [loadMonthly]);

  useEffect(() => {
    fetch("/api/companies?status=ACTIVE", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const list = (d.companies ?? []).map((c: any) => ({
          id: String(c.id),
          name: String(c.name),
          nif: String(c.nif ?? ""),
        }));
        setCompanies(list);
        if (list.length === 0) return;
        const stored = getStoredCompanyId();
        const chosen =
          (urlCompanyId && list.some((c: any) => c.id === urlCompanyId) && urlCompanyId) ||
          (stored && list.some((c: any) => c.id === stored) && stored) ||
          list[0].id;
        setAnnualCompanyId((prev) => (prev && list.some((c: any) => c.id === prev) ? prev : chosen));
      })
      .catch(() => {});
  }, [urlCompanyId]);

  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setAnnualCompanyId(nextId);
      setMonthlyCompanyFilter(nextId);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, []);

  const loadAnnual = useCallback(async () => {
    if (!annualCompanyId) return;
    setAnnualLoading(true);
    setLoadError(null);
    try {
      const json = await apiFetchJson(
        `/api/close/annual?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}`
      );
      setAnnualData(json);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar fecho anual.");
    } finally {
      setAnnualLoading(false);
    }
  }, [annualCompanyId, fiscalYear]);

  useEffect(() => {
    if (tab === "anual" && annualCompanyId) {
      loadAnnual();
    }
  }, [tab, annualCompanyId, fiscalYear, loadAnnual]);

  function selectTab(next: CloseTab) {
    setTab(next);
    setMsg(null);
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", next);
        window.history.replaceState(null, "", `${url.pathname}${url.search}`);
      } catch {
        // ignore
      }
    }
  }

  async function toggleManualCheck(
    companyId: string,
    periodId: string,
    templateId: string,
    nextVal: boolean
  ) {
    setMsg(null);
    setBusyId(`${periodId}-${templateId}`);
    try {
      const res = await fetch("/api/close/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, periodId, templateId, isCompleted: nextVal }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro ao actualizar verificação." });
        return;
      }
      await loadMonthly();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCloseGuarded(
    companyId: string,
    companyName: string,
    periodId: string,
    periodName: string
  ) {
    if (
      !window.confirm(
        `Confirmar fecho do período "${periodName}" da empresa "${companyName}"?\n\nApós o fecho, lançamentos e edições ficam bloqueados até reabertura auditada.`
      )
    ) {
      return;
    }
    setMsg(null);
    setBusyId(periodId);
    try {
      const res = await fetch("/api/close/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CLOSE_PERIOD",
          companyId,
          periodId,
          confirmCompanyId: companyId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Fecho bloqueado." });
        return;
      }
      setMsg({ type: "ok", text: `Período "${periodName}" (${companyName}) fechado com sucesso.` });
      const reportTarget: CloseReportTarget = {
        kind: "MONTHLY",
        companyId,
        companyName,
        periodId,
        periodName,
        justClosed: true,
      };
      setLastClosedReport(reportTarget);
      setReportModal(reportTarget);
      await loadMonthly();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateNextMonth(companyId: string, periodStartDate: string) {
    setMsg(null);
    setBusyId(`next-${companyId}`);
    try {
      const yr = Number(periodStartDate.slice(0, 4)) || new Date().getFullYear();
      const res = await fetch("/api/close/annual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_YEAR_PERIODS",
          companyId,
          fiscalYear: yr,
          mode: "NEXT_MONTH",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro ao criar próximo mês." });
        return;
      }
      const createdName = json.createdPeriods?.[0]?.name;
      setMsg({
        type: "ok",
        text: createdName
          ? `Novo período "${createdName}" criado e pronto para lançamentos.`
          : "O próximo período contabilístico já se encontrava criado.",
      });
      await loadMonthly();
    } finally {
      setBusyId(null);
    }
  }

  async function handlePrepareReminder(companyId: string, periodId: string, recipientEmail: string) {
    setMsg(null);
    const res = await fetch("/api/close/reminders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, periodId, recipientEmail }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro ao preparar lembrete." });
      return;
    }
    setMsg({
      type: "ok",
      text: "Rascunho de lembrete preparado. Reveja o texto e confirme manualmente antes de marcar como enviado.",
    });
    await loadMonthly();
  }

  async function handleConfirmReminder(reminderId: string) {
    if (!window.confirm("Confirmar que o lembrete ao cliente foi revisto e enviado?")) return;
    setMsg(null);
    const res = await fetch("/api/close/reminders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reminderId }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setMsg({ type: "err", text: json.error ?? "Erro ao confirmar envio." });
      return;
    }
    setMsg({ type: "ok", text: "Envio do lembrete confirmado e registado no histórico." });
    await loadMonthly();
  }

  async function handleAnnualAction(
    actionKey: string,
    payload: Record<string, unknown>,
    successMsg: (json: any) => string,
    confirmText?: string
  ) {
    if (confirmText && !window.confirm(confirmText)) return;
    setMsg(null);
    setAnnualBusy(actionKey);
    try {
      const res = await fetch("/api/close/annual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Operação recusada pelo servidor." });
        return;
      }
      setMsg({ type: "ok", text: successMsg(json) });
      setShowOverride(false);
      setOverrideReason("");
      if (payload.action === "CLOSE_YEAR") {
        const companyName =
          annualData?.company?.name ??
          companies.find((c) => c.id === annualCompanyId)?.name ??
          "Empresa";
        const reportTarget: CloseReportTarget = {
          kind: "ANNUAL",
          companyId: annualCompanyId,
          companyName,
          fiscalYear,
          justClosed: true,
          overrideUsed: Boolean(payload.overrideBlockers),
        };
        setLastClosedReport(reportTarget);
        setReportModal(reportTarget);
      }
      await Promise.all([loadAnnual(), loadMonthly()]);
    } finally {
      setAnnualBusy(null);
    }
  }

  const visibleMonthlyPortfolio = (data?.portfolio ?? []).filter((item: any) =>
    monthlyCompanyFilter ? item.companyId === monthlyCompanyFilter : true
  );

  return (
    <div className="space-y-6">
      {/* Cabeçalho e separador Mensal / Anual */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A] flex items-center gap-2">
            <CalendarCheck2 className="h-6 w-6 text-[#1A73E8]" aria-hidden="true" />
            Fechos Contabilísticos (Mensal &amp; Anual)
          </h1>
          <p className="text-sm text-[#5A6578] mt-0.5">
            Controle os fechos mensais da carteira ou execute o encerramento completo do exercício
            (Classes 6/7/87 → 88 → 81 e abertura do ano seguinte).
          </p>
        </div>

        <div className="inline-flex rounded-full border border-[#DADCE0] bg-white p-1 self-start">
          <button
            type="button"
            onClick={() => selectTab("mensal")}
            className={`rounded-full px-4 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              tab === "mensal"
                ? "bg-[#1A73E8] text-white"
                : "text-[#5F6368] hover:text-[#202124]"
            }`}
          >
            Fecho Mensal
          </button>
          <button
            type="button"
            onClick={() => selectTab("anual")}
            className={`rounded-full px-4 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              tab === "anual"
                ? "bg-[#1A73E8] text-white"
                : "text-[#5F6368] hover:text-[#202124]"
            }`}
          >
            Fecho Anual (Exercício)
          </button>
        </div>
      </div>

      {msg ? (
        <div
          role="alert"
          className={`rounded-lg border px-4 py-2.5 text-sm flex flex-wrap items-center justify-between gap-2 ${
            msg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : "border-rose-200 bg-rose-50 text-rose-950"
          }`}
        >
          <span>{msg.text}</span>
          {msg.type === "ok" && lastClosedReport ? (
            <button
              type="button"
              onClick={() => setReportModal(lastClosedReport)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-3.5 py-1 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              Ver / Imprimir Relatório Detalhado (PDF)
            </button>
          ) : null}
        </div>
      ) : null}

      {loadError ? <LoadErrorBanner message={loadError} onRetry={tab === "anual" ? loadAnnual : loadMonthly} /> : null}

      {/* ===================================================================== */}
      {/* ABA 1: FECHO MENSAL MULTIEMPRESA                                      */}
      {/* ===================================================================== */}
      {tab === "mensal" ? (
        loading ? (
          <div className="p-6 text-sm text-[#5A6578]">A carregar carteira de fecho mensal...</div>
        ) : !data ? null : (
          <div className="space-y-5">
            {(() => {
              const target =
                visibleMonthlyPortfolio.find((it: any) => it.period?.status === "OPEN") ??
                visibleMonthlyPortfolio[0] ??
                null;
              if (!target?.companyId || !target?.period?.id) return null;
              return (
                <AccountantAutopilotPanel
                  companyId={target.companyId}
                  periodId={target.period.id}
                  periodName={`${target.companyName} · ${target.period.name}`}
                  onExecuted={loadMonthly}
                />
              );
            })()}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs flex-1">
                <div className="rounded-xl border border-[#E5E1D7] bg-white p-4">
                  <div className="text-[#5A6578]">Empresas na carteira</div>
                  <div className="text-2xl font-bold text-[#17243A] mt-1">{data.summary.total}</div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                  <div className="text-amber-900">Com bloqueadores</div>
                  <div className="text-2xl font-bold text-amber-950 mt-1">{data.summary.blocked}</div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                  <div className="text-emerald-900">Prontas para fecho</div>
                  <div className="text-2xl font-bold text-emerald-950 mt-1">{data.summary.ready}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-slate-700">Período fechado</div>
                  <div className="text-2xl font-bold text-slate-900 mt-1">{data.summary.closed}</div>
                </div>
              </div>

              {companies.length > 1 ? (
                <select
                  aria-label="Filtrar empresa no fecho mensal"
                  value={monthlyCompanyFilter}
                  onChange={(e) => setMonthlyCompanyFilter(e.target.value)}
                  className="rounded-lg border border-[#DADCE0] bg-white px-3 py-2 text-xs text-[#202124] self-start"
                >
                  <option value="">Todas as empresas ({data.summary.total})</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            {visibleMonthlyPortfolio.length === 0 ? (
              <div className="rounded-xl border border-[#E5E1D7] bg-white p-8 text-center text-sm text-[#5A6578]">
                Nenhuma empresa activa com período configurado para este filtro.{" "}
                <Link href="/empresas" className="text-[#1A73E8] font-semibold hover:underline">
                  Gerir empresas →
                </Link>
              </div>
            ) : (
              <div className="space-y-4">
                {visibleMonthlyPortfolio.map((item: any) => (
                  <div
                    key={`${item.companyId}-${item.period.id}`}
                    className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/empresas/${item.companyId}`}
                            className="text-base font-semibold text-[#17243A] hover:text-[#1A73E8]"
                          >
                            {item.companyName}
                          </Link>
                          <StatusBadge status={item.closeState} />
                          <span className="font-mono text-xs text-[#5A6578]">NIF {item.nif}</span>
                        </div>
                        <p className="text-xs text-[#5A6578] mt-0.5">
                          Período: <strong>{item.period.name}</strong> ({formatDateAO(item.period.startDate)} –{" "}
                          {formatDateAO(item.period.endDate)}) · Responsável:{" "}
                          <strong>{item.responsibleName}</strong> · Prazo alvo: dia {item.closeDeadlineDay}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() =>
                            setReportModal({
                              kind: "MONTHLY",
                              companyId: item.companyId,
                              companyName: item.companyName,
                              periodId: item.period.id,
                              periodName: item.period.name,
                            })
                          }
                          className={
                            item.period.status === "CLOSED"
                              ? "inline-flex items-center gap-1 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] px-3 py-1.5 font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                              : "inline-flex items-center gap-1 rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 font-medium text-[#1A73E8] hover:bg-[#E8F0FE] cursor-pointer whitespace-nowrap transition-colors"
                          }
                        >
                          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                          Relatório Fecho PDF
                        </button>
                        <Link
                          href={`/relatorios?companyId=${item.companyId}&periodId=${item.period.id}`}
                          className="rounded-lg border border-[#E5E1D7] px-3 py-1.5 font-medium text-[#17243A] hover:bg-[#FAF8F2]"
                        >
                          Balancete / SAF-T
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setAnnualCompanyId(item.companyId);
                            selectTab("anual");
                          }}
                          className="rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 font-medium text-[#1A73E8] hover:bg-[#E8F0FE] cursor-pointer"
                        >
                          Fecho Anual
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handlePrepareReminder(item.companyId, item.period.id, item.contactEmail || "")
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-3 py-1.5 font-medium text-[#17243A] hover:bg-[#FAF8F2] cursor-pointer"
                        >
                          <Mail className="h-3.5 w-3.5 text-[#0E8A73]" /> Preparar lembrete
                        </button>
                        {item.period.status === "OPEN" ? (
                          <button
                            type="button"
                            onClick={async () => {
                              if (
                                !window.confirm(
                                  `Gerar rascunho de Apuramento de Resultados (6/7 → 88) para "${item.period.name}" (${item.companyName})?`
                                )
                              ) {
                                return;
                              }
                              setMsg(null);
                              const res = await fetch("/api/reports/financial-statements", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  action: "generate_result_closing",
                                  companyId: item.companyId,
                                  periodId: item.period.id,
                                  transferToRetainedEarnings81: false,
                                }),
                              });
                              const j = await res.json().catch(() => ({}));
                              if (!res.ok) {
                                setMsg({
                                  type: "err",
                                  text: j.error ?? "Erro ao gerar apuramento de resultados.",
                                });
                                return;
                              }
                              setMsg({
                                type: "ok",
                                text: `Rascunho de apuramento #${j.entry?.entryNumber ?? "—"} criado (${j.closedAccountsCount} conta(s) encerrada(s) para ${j.targetAccountCode}). Resultado líquido: ${formatKz(j.netProfitMinor)}.`,
                              });
                              await loadMonthly();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#C2E7FF] bg-[#E8F0FE] hover:bg-[#D2E3FC] px-3 py-1.5 font-medium text-[#001D35] cursor-pointer whitespace-nowrap transition-colors"
                          >
                            <Lock className="h-3.5 w-3.5 text-[#0B57D0]" aria-hidden="true" />
                            Apurar Resultados (6/7 → 88)
                          </button>
                        ) : null}
                        {item.period.status === "OPEN" ? (
                          <button
                            type="button"
                            disabled={!item.canClose || busyId === item.period.id}
                            onClick={() =>
                              handleCloseGuarded(
                                item.companyId,
                                item.companyName,
                                item.period.id,
                                item.period.name
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-3.5 py-1.5 font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                          >
                            <Lock className="h-3.5 w-3.5 shrink-0" />
                            {item.canClose ? "Fechar período" : `Bloqueado (${item.blockersCount})`}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === `next-${item.companyId}`}
                            onClick={() => handleCreateNextMonth(item.companyId, item.period.startDate)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#188038] hover:bg-[#136A2E] px-3.5 py-1.5 font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                          >
                            <FolderPlus className="h-3.5 w-3.5 shrink-0" />
                            Criar próximo mês
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Checklist */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                      {item.checks.map((ch: any) => {
                        const resolver = CHECK_RESOLVE_ROUTE[ch.checkKind];
                        const resolveHref = resolver
                          ? resolver.path.includes("?")
                            ? `${resolver.path}&companyId=${item.companyId}`
                            : `${resolver.path}?companyId=${item.companyId}`
                          : null;
                        return (
                          <div
                            key={ch.templateId}
                            className={`rounded-lg border px-3 py-2 flex items-start justify-between gap-2 ${
                              ch.passed
                                ? "border-emerald-200 bg-emerald-50/50 text-emerald-950"
                                : ch.isBlocking
                                ? "border-amber-200 bg-amber-50/60 text-amber-950"
                                : "border-[#ECE8DF] bg-[#FAF8F2] text-[#4A576B]"
                            }`}
                          >
                            <div className="space-y-1">
                              <div className="font-medium flex items-center gap-1.5">
                                {ch.passed ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                                ) : (
                                  <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                                )}
                                <span>{ch.title}</span>
                              </div>
                              <div className="text-[11px] opacity-80">
                                {ch.detail} {ch.isBlocking ? "· Obrigatório" : "· Opcional"}
                              </div>
                              {!ch.passed && resolveHref && resolver ? (
                                <Link
                                  href={resolveHref}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1A73E8] hover:underline"
                                >
                                  <span>{resolver.label}</span>
                                  <ArrowRight className="h-3 w-3" />
                                </Link>
                              ) : null}
                            </div>
                            {ch.checkKind === "MANUAL_CONFIRMATION" && item.period.status === "OPEN" ? (
                              <input
                                type="checkbox"
                                aria-label={ch.title}
                                checked={ch.passed}
                                disabled={busyId === `${item.period.id}-${ch.templateId}`}
                                onChange={(e) =>
                                  toggleManualCheck(
                                    item.companyId,
                                    item.period.id,
                                    ch.templateId,
                                    e.target.checked
                                  )
                                }
                                className="mt-1 accent-[#0E8A73] cursor-pointer"
                              />
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    {/* Relatórios de Fecho Mensal (PDF) de períodos já fechados */}
                    {item.closedPeriods?.length > 0 ? (
                      <div className="border-t border-[#ECE8DF] pt-3 flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-[#17243A]">
                          Relatórios de Fecho Mensal (PDF):
                        </span>
                        {item.closedPeriods.map((cp: any) => (
                          <button
                            key={cp.id}
                            type="button"
                            onClick={() =>
                              setReportModal({
                                kind: "MONTHLY",
                                companyId: item.companyId,
                                companyName: item.companyName,
                                periodId: cp.id,
                                periodName: cp.name,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-[#F8FAFD] hover:bg-[#E8F0FE] px-2.5 py-1 text-[11px] font-medium text-[#1A73E8] cursor-pointer whitespace-nowrap"
                          >
                            <Printer className="h-3 w-3" aria-hidden="true" />
                            {cp.name} · PDF
                          </button>
                        ))}
                      </div>
                    ) : null}

                    {/* Lembretes preparados / enviados */}
                    {item.reminders?.length > 0 ? (
                      <div className="border-t border-[#ECE8DF] pt-3 space-y-2 text-xs">
                        <div className="font-semibold text-[#17243A]">Lembretes de pendências ao cliente</div>
                        {item.reminders.map((rem: any) => (
                          <div
                            key={rem.id}
                            className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="space-y-0.5">
                              <div className="font-semibold text-[#17243A]">{rem.subject}</div>
                              <pre className="whitespace-pre-wrap font-sans text-[11px] text-[#4A576B] max-h-24 overflow-y-auto">
                                {rem.messageBody}
                              </pre>
                            </div>
                            <div className="shrink-0">
                              {rem.status === "DRAFT_PREPARED" ? (
                                <button
                                  type="button"
                                  onClick={() => handleConfirmReminder(rem.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#0E8A73] px-3 py-1.5 text-white font-semibold cursor-pointer"
                                >
                                  <Send className="h-3.5 w-3.5" /> Confirmar envio humano
                                </button>
                              ) : (
                                <span className="text-emerald-800 font-semibold">
                                  Confirmado em {formatDateTimeAO(rem.confirmedAt || rem.createdAt)}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      ) : null}

      {/* ===================================================================== */}
      {/* ABA 2: FECHO ANUAL (ENCERRAMENTO DE EXERCÍCIO PGCA)                   */}
      {/* ===================================================================== */}
      {tab === "anual" ? (
        <div className="space-y-5">
          {/* Filtros do Fecho Anual + Botões PDF/Excel */}
          <div className="rounded-xl border border-[#DADCE0] bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Empresa para fecho anual"
                value={annualCompanyId}
                onChange={(e) => setAnnualCompanyId(e.target.value)}
                className="min-w-[240px] rounded-lg border border-[#DADCE0] bg-white px-3 py-2 text-sm text-[#202124]"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.nif})
                  </option>
                ))}
              </select>

              <select
                aria-label="Exercício fiscal"
                value={fiscalYear}
                onChange={(e) => setFiscalYear(Number(e.target.value))}
                className="rounded-lg border border-[#DADCE0] bg-white px-3 py-2 text-sm text-[#202124]"
              >
                {[2024, 2025, 2026, 2027, 2028].map((yr) => (
                  <option key={yr} value={yr}>
                    Exercício {yr}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={annualLoading || !annualCompanyId}
                onClick={loadAnnual}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-2 text-xs font-medium text-[#202124] cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${annualLoading ? "animate-spin" : ""}`} />
                Actualizar
              </button>
            </div>

            {annualCompanyId ? (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/close/annual?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=docx`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#185ABC] hover:bg-[#174EA6] px-4 py-2 text-xs font-medium text-white whitespace-nowrap transition-colors"
                >
                  <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Word (.docx)
                </a>
                <a
                  href={`/api/close/annual?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-xs font-medium text-white whitespace-nowrap transition-colors"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  Relatório Detalhado Anual (PDF)
                </a>
                <a
                  href={`/api/close/annual?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=xlsx`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-4 py-2 text-xs font-medium text-[#202124] whitespace-nowrap transition-colors"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
                  Excel (.xlsx)
                </a>
              </div>
            ) : null}
          </div>

          {!annualCompanyId ? (
            <div className="rounded-xl border border-[#DADCE0] bg-white p-8 text-center text-sm text-[#5F6368]">
              Crie primeiro uma empresa em{" "}
              <Link href="/empresas" className="text-[#1A73E8] font-medium hover:underline">
                Empresas
              </Link>{" "}
              para executar o fecho anual.
            </div>
          ) : annualLoading || !annualData ? (
            <div className="p-6 text-sm text-[#5F6368]">
              A calcular situação anual do exercício {fiscalYear}...
            </div>
          ) : (
            <div className="space-y-5">
              {/* KPIs do Exercício */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-[#DADCE0] bg-white p-4">
                  <div className="text-[#5F6368]">Proveitos Anuais (Classe 6)</div>
                  <div className="text-xl font-semibold text-[#202124] mt-1 tabular-nums">
                    {formatKz(annualData.summary.revenueMinor)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#DADCE0] bg-white p-4">
                  <div className="text-[#5F6368]">Custos + Imposto (Cl. 7 + 87)</div>
                  <div className="text-xl font-semibold text-[#202124] mt-1 tabular-nums">
                    {formatKz(annualData.summary.expenseMinor + annualData.summary.taxMinor)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#DADCE0] bg-[#E8F0FE]/60 p-4">
                  <div className="text-[#1967D2]">Resultado Líquido ({fiscalYear})</div>
                  <div className="text-xl font-semibold text-[#1A73E8] mt-1 tabular-nums">
                    {formatKz(annualData.summary.netResultMinor, { signed: true })}
                  </div>
                </div>
                <div className="rounded-xl border border-[#DADCE0] bg-white p-4">
                  <div className="text-[#5F6368]">Estado do Exercício</div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <StatusBadge status={annualData.annualState} />
                    <span className="text-[#5F6368] font-mono">
                      {annualData.summary.periodsClosed}/{annualData.summary.periodsTotal} meses
                    </span>
                  </div>
                </div>
              </div>

              {/* Checklist Anual */}
              <div className="rounded-xl border border-[#DADCE0] bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#202124]">
                    Checklist de Prontidão para Fecho Anual — {fiscalYear}
                  </h2>
                  <span className="text-xs text-[#5F6368]">
                    {annualData.blockersCount === 0
                      ? "Sem bloqueios obrigatórios"
                      : `${annualData.blockersCount} bloqueio(s) obrigatório(s)`}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  {annualData.checks.map((ch: any) => (
                    <div
                      key={ch.code}
                      className={`rounded-lg border px-3.5 py-2.5 flex items-start justify-between gap-2 ${
                        ch.passed
                          ? "border-emerald-200 bg-emerald-50/50 text-emerald-950"
                          : ch.isBlocking
                          ? "border-amber-200 bg-amber-50/60 text-amber-950"
                          : "border-[#E8EAED] bg-[#F8F9FA] text-[#3C4043]"
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="font-medium flex items-center gap-1.5">
                          {ch.passed ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                          )}
                          <span>{ch.title}</span>
                        </div>
                        <div className="text-[11px] opacity-85">
                          {ch.detail} · {ch.isBlocking ? "Obrigatório" : "Recomendado / Fiscal"}
                        </div>
                      </div>
                      {!ch.passed && ch.resolveHref ? (
                        <Link
                          href={ch.resolveHref}
                          className="shrink-0 inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1A73E8] hover:bg-[#E8F0FE] whitespace-nowrap"
                        >
                          {ch.resolveLabel || "Resolver"} →
                        </Link>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>

              {/* Fluxo Guiado de Fecho Anual em 4 Passos */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Passo 1: Períodos do Exercício */}
                <div className="rounded-xl border border-[#DADCE0] bg-white p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono uppercase tracking-wider text-[#1A73E8]">
                        Passo 1 de 4
                      </span>
                      <h3 className="text-sm font-semibold text-[#202124]">
                        Períodos do Exercício {fiscalYear}
                      </h3>
                    </div>
                    <span className="text-xs font-mono text-[#5F6368]">
                      {annualData.periods.length}/12 meses
                    </span>
                  </div>
                  <p className="text-xs text-[#5F6368]">
                    Garanta que todos os meses do exercício existem (especialmente Dezembro{" "}
                    {fiscalYear} para lançar o apuramento de 31/12/{fiscalYear}).
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {annualData.periods.map((p: any) =>
                      p.status === "CLOSED" ? (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            setReportModal({
                              kind: "MONTHLY",
                              companyId: annualCompanyId,
                              companyName: annualData.company?.name ?? "Empresa",
                              periodId: p.id,
                              periodName: p.name,
                            })
                          }
                          title={`Abrir relatório detalhado de fecho de ${p.name} (PDF)`}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium border border-[#C2E7FF] bg-[#F8FAFD] hover:bg-[#E8F0FE] text-[#1A73E8] cursor-pointer"
                        >
                          <Printer className="h-3 w-3" aria-hidden="true" />
                          {p.name} (Fechado · PDF)
                        </button>
                      ) : (
                        <span
                          key={p.id}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium border border-emerald-300 bg-emerald-50 text-emerald-900"
                        >
                          {p.name} (Aberto)
                        </span>
                      )
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={annualBusy !== null}
                      onClick={() =>
                        handleAnnualAction(
                          "create-12",
                          {
                            action: "CREATE_YEAR_PERIODS",
                            companyId: annualCompanyId,
                            fiscalYear,
                            mode: "FULL_YEAR",
                          },
                          (j) =>
                            `Criados ${j.createdPeriods?.length ?? 0} novo(s) período(s) em ${fiscalYear} (${j.skippedCount ?? 0} já existentes).`
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-1.5 text-xs font-medium text-[#202124] cursor-pointer"
                    >
                      <FolderPlus className="h-3.5 w-3.5 text-[#1A73E8]" />
                      Criar os 12 meses de {fiscalYear}
                    </button>
                    {!annualData.closingPeriod ? (
                      <button
                        type="button"
                        disabled={annualBusy !== null}
                        onClick={() =>
                          handleAnnualAction(
                            "create-dec",
                            {
                              action: "CREATE_YEAR_PERIODS",
                              companyId: annualCompanyId,
                              fiscalYear,
                              mode: "CLOSING_MONTH",
                            },
                            () => `Período de fecho Dezembro ${fiscalYear} criado com sucesso.`
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#E8F0FE] text-[#1967D2] hover:bg-[#D2E3FC] px-3 py-1.5 text-xs font-medium cursor-pointer"
                      >
                        Criar Dezembro {fiscalYear}
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Passo 2: Apuramento de Resultados */}
                <div className="rounded-xl border border-[#DADCE0] bg-white p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono uppercase tracking-wider text-[#1A73E8]">
                        Passo 2 de 4
                      </span>
                      <h3 className="text-sm font-semibold text-[#202124]">
                        Apuramento de Resultados (6 / 7 / 87 → Conta 88)
                      </h3>
                    </div>
                    {annualData.summary.openResultAccountsCount === 0 ? (
                      <span className="rounded-full bg-emerald-100 text-emerald-900 px-2.5 py-0.5 text-[11px] font-medium">
                        Saldado
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-100 text-amber-950 px-2.5 py-0.5 text-[11px] font-medium">
                        {annualData.summary.openResultAccountsCount} conta(s) abertas
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#5F6368]">
                    Transfere automaticamente os saldos de todas as contas das Classes 6, 7 e 87 para
                    a Conta 88 (Resultado Líquido) em 31/12/{fiscalYear}.
                  </p>
                  {annualData.closingEntry ? (
                    <div className="rounded-lg bg-[#F8F9FA] border border-[#E8EAED] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Último apuramento:{" "}
                        <strong className="font-mono">#{annualData.closingEntry.entryNumber}</strong> (
                        {annualData.closingEntry.status})
                      </span>
                      <Link
                        href={`/lancamentos/${annualData.closingEntry.id}`}
                        className="font-medium text-[#1A73E8] hover:underline"
                      >
                        Abrir lançamento →
                      </Link>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={
                        annualBusy !== null || annualData.summary.openResultAccountsCount === 0
                      }
                      onClick={() =>
                        handleAnnualAction(
                          "close-results-post",
                          {
                            action: "CLOSE_RESULTS",
                            companyId: annualCompanyId,
                            fiscalYear,
                            autoPost: true,
                          },
                          (j) =>
                            j.posted
                              ? `Apuramento anual #${j.entry.entryNumber} criado e publicado (${j.closedAccountsCount} contas saldadas para ${j.targetAccountCode}).`
                              : `Rascunho #${j.entry.entryNumber} criado para aprovação (${j.segregationNotice || "aguarda 2.º utilizador"}).`,
                          `Confirmar apuramento e publicação do encerramento das Classes 6, 7 e 87 de ${fiscalYear} (Resultado ${formatKz(
                            annualData.summary.netResultMinor,
                            { signed: true }
                          )})?`
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 disabled:cursor-not-allowed px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Apurar e Publicar Resultados (1 Clique)
                    </button>
                    <button
                      type="button"
                      disabled={
                        annualBusy !== null || annualData.summary.openResultAccountsCount === 0
                      }
                      onClick={() =>
                        handleAnnualAction(
                          "close-results-draft",
                          {
                            action: "CLOSE_RESULTS",
                            companyId: annualCompanyId,
                            fiscalYear,
                            autoPost: false,
                          },
                          (j) =>
                            `Rascunho de apuramento #${j.entry.entryNumber} criado (${j.closedAccountsCount} contas). Reveja em Lançamentos.`
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] disabled:opacity-50 px-3 py-2 text-xs font-medium text-[#202124] cursor-pointer"
                    >
                      Só gerar rascunho
                    </button>
                  </div>
                </div>

                {/* Passo 3: Encerrar Todos os Períodos do Exercício */}
                <div className="rounded-xl border border-[#DADCE0] bg-white p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono uppercase tracking-wider text-[#1A73E8]">
                        Passo 3 de 4
                      </span>
                      <h3 className="text-sm font-semibold text-[#202124]">
                        Encerrar Exercício {fiscalYear}
                      </h3>
                    </div>
                    <StatusBadge status={annualData.annualState} />
                  </div>
                  <p className="text-xs text-[#5F6368]">
                    Fecha todos os períodos abertos de {fiscalYear} numa única operação auditada,
                    bloqueando lançamentos retroactivos.
                  </p>
                  {annualData.lastClosedAudit ? (
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-950">
                      {annualData.lastClosedAudit.summary}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={annualBusy !== null || !annualData.canCloseYear}
                      onClick={() =>
                        handleAnnualAction(
                          "close-year",
                          {
                            action: "CLOSE_YEAR",
                            companyId: annualCompanyId,
                            fiscalYear,
                            confirmCompanyId: annualCompanyId,
                          },
                          (j) =>
                            `Exercício ${j.fiscalYear} encerrado com sucesso (${j.closedCount} período(s) fechado(s)).`,
                          `Confirmar fecho anual definitivo do exercício ${fiscalYear} (${annualData.summary.periodsOpen} período(s) serão fechados)?`
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#188038] hover:bg-[#136A2E] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 disabled:cursor-not-allowed px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {annualData.summary.periodsOpen === 0 && annualData.periods.length > 0
                        ? `Exercício ${fiscalYear} já fechado`
                        : annualData.canCloseYear
                        ? `Encerrar Exercício ${fiscalYear}`
                        : `Bloqueado (${annualData.blockersCount} pendência(s))`}
                    </button>

                    {annualData.annualState === "CLOSED" ||
                    (annualData.summary.periodsOpen === 0 && annualData.periods.length > 0) ? (
                      <button
                        type="button"
                        onClick={() =>
                          setReportModal({
                            kind: "ANNUAL",
                            companyId: annualCompanyId,
                            companyName: annualData.company?.name ?? "Empresa",
                            fiscalYear,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        Imprimir Relatório Detalhado Anual (PDF)
                      </button>
                    ) : null}

                    {annualData.summary.periodsOpen > 0 && annualData.blockersCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowOverride((v) => !v)}
                        className="text-xs font-medium text-rose-700 hover:underline cursor-pointer"
                      >
                        Fecho excepcional (Admin)
                      </button>
                    ) : null}
                  </div>

                  {showOverride ? (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 space-y-2 text-xs">
                      <p className="text-rose-950 font-medium">
                        Autorizar encerramento excepcional com {annualData.blockersCount} pendência(s)
                        (exige perfil Administrador):
                      </p>
                      <input
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="Motivo auditado (mín. 8 caracteres)..."
                        className="w-full rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={annualBusy !== null || overrideReason.trim().length < 8}
                        onClick={() =>
                          handleAnnualAction(
                            "close-year-override",
                            {
                              action: "CLOSE_YEAR",
                              companyId: annualCompanyId,
                              fiscalYear,
                              confirmCompanyId: annualCompanyId,
                              overrideBlockers: true,
                              overrideReason,
                            },
                            (j) =>
                              `Exercício ${j.fiscalYear} encerrado com autorização excepcional (${j.closedCount} período(s)).`
                          )
                        }
                        className="rounded-lg bg-rose-700 hover:bg-rose-800 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                      >
                        Confirmar encerramento excepcional
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Passo 4: Abrir Novo Exercício + Transitar 88 -> 81 */}
                <div className="rounded-xl border border-[#DADCE0] bg-white p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono uppercase tracking-wider text-[#1A73E8]">
                        Passo 4 de 4
                      </span>
                      <h3 className="text-sm font-semibold text-[#202124]">
                        Abrir Exercício {fiscalYear + 1} &amp; Transitar Resultado (88 → 81)
                      </h3>
                    </div>
                    <span className="text-xs font-mono text-[#5F6368]">
                      {annualData.nextYearPeriods.length}/12 meses
                    </span>
                  </div>
                  <p className="text-xs text-[#5F6368]">
                    Cria os períodos de {fiscalYear + 1} e transfere automaticamente o saldo da Conta
                    88 ({formatKz(Math.abs(annualData.account88NetMinor))}{" "}
                    {annualData.account88NetMinor < 0
                      ? "credor/lucro"
                      : annualData.account88NetMinor > 0
                      ? "devedor/prejuízo"
                      : "zerado"}
                    ) para 81 — Resultados Transitados em 01/01/{fiscalYear + 1}.
                  </p>
                  {annualData.transferEntry ? (
                    <div className="rounded-lg bg-[#F8F9FA] border border-[#E8EAED] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Transferência 88 → 81:{" "}
                        <strong className="font-mono">#{annualData.transferEntry.entryNumber}</strong> (
                        {annualData.transferEntry.status})
                      </span>
                      <Link
                        href={`/lancamentos/${annualData.transferEntry.id}`}
                        className="font-medium text-[#1A73E8] hover:underline"
                      >
                        Ver lançamento →
                      </Link>
                    </div>
                  ) : null}
                  <label className="inline-flex items-center gap-2 text-xs text-[#3C4043] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createAllNextMonths}
                      onChange={(e) => setCreateAllNextMonths(e.target.checked)}
                      className="accent-[#1A73E8]"
                    />
                    Criar todos os 12 meses de {fiscalYear + 1} (se desmarcado, cria apenas Janeiro)
                  </label>
                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={annualBusy !== null}
                      onClick={() =>
                        handleAnnualAction(
                          "open-next-year",
                          {
                            action: "OPEN_NEXT_YEAR",
                            companyId: annualCompanyId,
                            fromFiscalYear: fiscalYear,
                            createAllMonths: createAllNextMonths,
                            transfer88To81: true,
                            autoPost: true,
                          },
                          (j) =>
                            `Exercício ${j.nextFiscalYear} pronto (${j.createdPeriods?.length ?? 0} novo(s) período(s)).${
                              j.transferEntry
                                ? ` Transferência 88 → 81 (#${j.transferEntry.entryNumber}) ${
                                    j.transferPosted ? "publicada" : "criada em rascunho"
                                  }.`
                                : ""
                            }`
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      Abrir {fiscalYear + 1} &amp; Transitar 88 → 81
                    </button>
                  </div>
                </div>
              </div>

              {/* Dossiê Anual de Prestação de Contas (1 Clique) */}
              <div className="rounded-xl border border-[#DADCE0] bg-white p-5 space-y-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#202124]">
                    Dossiê Anual de Prestação de Contas — {fiscalYear}
                  </h2>
                  <p className="text-xs text-[#5F6368]">
                    Descarregue os mapas anuais consolidados do exercício em PDF (A4) ou Excel (.xlsx).
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {(
                    [
                      {
                        title: "Relatório Detalhado de Fecho Anual",
                        pdf: `/api/close/annual?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=pdf`,
                        docx: `/api/close/annual?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=docx`,
                        xlsx: `/api/close/annual?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=xlsx`,
                      },
                      {
                        title: "Balanço Patrimonial (PGCA)",
                        pdf: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=balance_sheet&format=pdf`,
                        docx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=balance_sheet&format=docx`,
                        xlsx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=balance_sheet&format=xlsx`,
                      },
                      {
                        title: "Demonstração de Resultados",
                        pdf: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=income_nature&format=pdf`,
                        docx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=income_nature&format=docx`,
                        xlsx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=income_nature&format=xlsx`,
                      },
                      {
                        title: "Fluxo de Caixa (Directo)",
                        pdf: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=cash_flow_direct&format=pdf`,
                        docx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=cash_flow_direct&format=docx`,
                        xlsx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=cash_flow_direct&format=xlsx`,
                      },
                      {
                        title: "Fluxo de Caixa (Indirecto)",
                        pdf: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=cash_flow_indirect&format=pdf`,
                        docx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=cash_flow_indirect&format=docx`,
                        xlsx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=cash_flow_indirect&format=xlsx`,
                      },
                      {
                        title: "Notas às Contas Oficiais (PGCA 1–49)",
                        pdf: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=notes&framework=PGCA&format=pdf`,
                        docx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=notes&framework=PGCA&format=docx`,
                        xlsx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=notes&framework=PGCA&format=xlsx`,
                      },
                      {
                        title: "Relatório e Contas Completo (Editável)",
                        pdf: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=full_package&framework=PGCA&format=pdf`,
                        docx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=full_package&framework=PGCA&format=docx`,
                        xlsx: `/api/reports/financial-statements?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&statement=full_package&framework=PGCA&format=xlsx`,
                      },
                      {
                        title: "Balancete Anual Consolidado",
                        pdf: `/api/reports/trial-balance?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=pdf`,
                        docx: `/api/reports/trial-balance?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=docx`,
                        xlsx: `/api/reports/trial-balance?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=xlsx`,
                      },
                      {
                        title: "Imposto Industrial (Modelo 1)",
                        pdf: `/api/fiscal/industrial-tax?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=pdf`,
                        xlsx: `/api/fiscal/industrial-tax?companyId=${annualCompanyId}&fiscalYear=${fiscalYear}&format=xlsx`,
                      },
                      {
                        title: "Mapa de Inventários (AGT)",
                        pdf: `/api/fiscal/einvoice-inventory?companyId=${annualCompanyId}&module=inventory&fiscalYear=${fiscalYear}&format=pdf`,
                        xlsx: `/api/fiscal/einvoice-inventory?companyId=${annualCompanyId}&module=inventory&fiscalYear=${fiscalYear}&format=xlsx`,
                      },
                    ] as Array<{ title: string; pdf: string; docx?: string; xlsx: string }>
                  ).map((doc) => (
                    <div
                      key={doc.title}
                      className="rounded-lg border border-[#E8EAED] bg-[#F8F9FA] p-3 flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="font-medium text-[#202124]">{doc.title}</span>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {doc.docx ? (
                          <a
                            href={doc.docx}
                            className="inline-flex items-center gap-1 rounded-full border border-[#C2E7FF] bg-[#E8F0FE] px-2.5 py-1 text-[11px] font-medium text-[#185ABC] hover:bg-[#D2E3FC]"
                          >
                            <FileCode2 className="h-3 w-3" /> Word
                          </a>
                        ) : null}
                        <a
                          href={doc.pdf}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1A73E8] hover:bg-[#E8F0FE]"
                        >
                          <Printer className="h-3 w-3" /> PDF
                        </a>
                        <a
                          href={doc.xlsx}
                          className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#188038] hover:bg-emerald-50"
                        >
                          <FileSpreadsheet className="h-3 w-3" /> Excel
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="pt-1">
                  <Link
                    href={`/relatorios?tab=saft&companyId=${annualCompanyId}`}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1A73E8] hover:underline"
                  >
                    Exportar &amp; validar ficheiro SAF-T (AO) anual para a AGT →
                  </Link>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : null}
      <CloseReportModal target={reportModal} onClose={() => setReportModal(null)} />
    </div>
  );
}

export default function FechoMultiempresaPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar painel de fecho...</div>}>
      <FechoMultiempresaInner />
    </Suspense>
  );
}
