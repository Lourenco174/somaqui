"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FileSpreadsheet,
  Gauge,
  History,
  Printer,
} from "lucide-react";
import { FinancialStatementsPanel, type StatementKind } from "@/components/financial-statements-panel";
import { IfrsAngolaPanel } from "@/components/ifrs-angola-panel";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { pickDefaultPeriod } from "@/lib/periods";
import { StatusBadge } from "@/components/status-badge";

type ReportTab = "trial-balance" | "financial-statements" | "cash-flow" | "ifrs" | "ledger" | "journal" | "saft" | "telemetry" | "audit";

interface CompanyOpt {
  id: string;
  name: string;
}
interface PeriodOpt {
  id: string;
  companyId: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
}
interface AccountOpt {
  id: string;
  code: string;
  name: string;
}
interface JournalOpt {
  id: string;
  code: string;
  name: string;
}

function RelatoriosInner() {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<ReportTab>(
    (searchParams.get("tab") as ReportTab) || "trial-balance"
  );
  const urlKind = (searchParams.get("kind") as StatementKind | null) || undefined;
  const [trialBalanceMode, setTrialBalanceMode] = useState<"analytical" | "razao">(
    searchParams.get("mode") === "razao" ? "razao" : "analytical"
  );
  const [expandedRazaoCodes, setExpandedRazaoCodes] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const nextTab = searchParams.get("tab") as ReportTab | null;
    if (nextTab) {
      setTab(nextTab);
    }
    const nextMode = searchParams.get("mode");
    if (nextMode === "razao" || nextMode === "analytical") {
      setTrialBalanceMode(nextMode);
      setExpandedRazaoCodes({});
    }
    const nextCid = searchParams.get("companyId");
    if (nextCid) {
      setCompanyId(nextCid);
    }
  }, [searchParams]);
  const [companies, setCompanies] = useState<CompanyOpt[]>([]);
  const [periods, setPeriods] = useState<PeriodOpt[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [journals, setJournals] = useState<JournalOpt[]>([]);

  const [companyId, setCompanyId] = useState(searchParams.get("companyId") ?? "");
  const [periodId, setPeriodId] = useState(searchParams.get("periodId") ?? "");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [journalId, setJournalId] = useState("");
  const [ledgerAccountId, setLedgerAccountId] = useState(searchParams.get("accountId") ?? "");
  const [journalAccountId, setJournalAccountId] = useState("");

  const [trialData, setTrialData] = useState<any>(null);
  const [ledgerData, setLedgerData] = useState<any>(null);
  const [journalData, setJournalData] = useState<any>(null);
  const [saftData, setSaftData] = useState<any>(null);
  const [telemetryData, setTelemetryData] = useState<any>(null);
  const [saftYear, setSaftYear] = useState(String(new Date().getFullYear()));
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const reportTopRef = useRef<HTMLDivElement | null>(null);

  function openAccountLedger(accountId: string) {
    setLedgerData(null);
    setLedgerAccountId(accountId);
    setTab("ledger");
    if (typeof window !== "undefined") {
      if (reportTopRef.current) {
        reportTopRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  // Carregar empresas e períodos inicialmente
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const statusParam = includeArchived ? "ALL" : "ACTIVE";
        const [cJson, pJson] = await Promise.all([
          apiFetchJson<{ companies?: CompanyOpt[] }>(`/api/companies?status=${statusParam}`),
          apiFetchJson<{ periods?: PeriodOpt[] }>("/api/periods"),
        ]);
        if (!active) return;
        const comps: CompanyOpt[] = cJson.companies ?? [];
        const pers: PeriodOpt[] = pJson.periods ?? [];
        setCompanies(comps);
        setPeriods(pers);

        const hasSelected = companyId && comps.some((c) => c.id === companyId);
        const chosenCompany = hasSelected ? companyId : comps[0]?.id || "";
        if (chosenCompany !== companyId) {
          setCompanyId(chosenCompany);
          const openP = chosenCompany ? pickDefaultPeriod(pers, chosenCompany) : undefined;
          setPeriodId(openP?.id ?? "");
        } else if (chosenCompany && !periodId) {
          const openP = pickDefaultPeriod(pers, chosenCompany);
          if (openP) setPeriodId(openP.id);
        }
      } catch (err) {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Erro ao carregar filtros dos relatórios.");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [companyId, periodId, includeArchived]);

  // Sincronizar com o selector superior "Trocar empresa" sem resíduo de outra empresa
  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setCompanyId(nextId);
      const openP = pickDefaultPeriod(periods, nextId);
      setPeriodId(openP?.id ?? "");
      setJournalId("");
      setLedgerAccountId("");
      setJournalAccountId("");
      setTrialData(null);
      setExpandedRazaoCodes({});
      setLedgerData(null);
      setJournalData(null);
      setSaftData(null);
      setTelemetryData(null);
      setAuditLogs([]);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, [periods]);

  // Carregar contas e diários quando muda a empresa
  useEffect(() => {
    if (!companyId) return;
    let active = true;
    setTrialData(null);
    setExpandedRazaoCodes({});
    setLedgerData(null);
    setJournalData(null);
    setSaftData(null);
    setTelemetryData(null);
    setAuditLogs([]);
    setJournalId("");
    setJournalAccountId("");
    (async () => {
      try {
        const [aJson, jJson, cpJson] = await Promise.all([
          apiFetchJson<{ accounts?: AccountOpt[] }>(`/api/accounts?companyId=${companyId}`),
          apiFetchJson<{ journals?: JournalOpt[] }>(`/api/journals?companyId=${companyId}`),
          apiFetchJson<{ periods?: PeriodOpt[] }>(`/api/periods?companyId=${companyId}`),
        ]);
        if (!active) return;
        const accs: AccountOpt[] = aJson.accounts ?? [];
        setAccounts(accs);
        setJournals(jJson.journals ?? []);
        if (cpJson.periods && cpJson.periods.length > 0) {
          setPeriods((prev) => {
            const others = prev.filter((p) => p.companyId !== companyId);
            return [...others, ...(cpJson.periods ?? [])];
          });
        }
        setLedgerAccountId((prev) =>
          prev && accs.some((a) => a.id === prev) ? prev : accs[0]?.id ?? ""
        );
      } catch (err) {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Erro ao carregar contas e diários.");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [companyId]);

  const loadReport = useCallback(async () => {
    setLoadError(null);
    if (tab === "audit") {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (companyId) qs.set("companyId", companyId);
        const data = await apiFetchJson<{ logs?: any[] }>(`/api/audit?${qs}`);
        setAuditLogs(data.logs ?? []);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Erro ao carregar trilho de auditoria.");
      } finally {
        setLoading(false);
      }
      return;
    }

    if (tab === "telemetry") {
      setLoading(true);
      try {
        setTelemetryData(await apiFetchJson("/api/telemetry?days=30"));
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Erro ao carregar métricas de piloto.");
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!companyId) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ companyId });
      if (periodId) qs.set("periodId", periodId);
      if (journalId) qs.set("journalId", journalId);

      if (tab === "trial-balance") {
        qs.set("mode", trialBalanceMode);
        setTrialData(await apiFetchJson(`/api/reports/trial-balance?${qs}`));
      } else if (tab === "journal") {
        if (journalAccountId) qs.set("accountId", journalAccountId);
        setJournalData(await apiFetchJson(`/api/reports/journal?${qs}`));
      } else if (tab === "ledger" && ledgerAccountId) {
        qs.set("accountId", ledgerAccountId);
        setLedgerData(await apiFetchJson(`/api/reports/ledger?${qs}`));
      } else if (tab === "saft") {
        const sqs = new URLSearchParams({ companyId, mode: "validate", fiscalYear: saftYear });
        if (periodId) sqs.set("periodId", periodId);
        setSaftData(await apiFetchJson(`/api/reports/saft?${sqs}`));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao gerar relatório.");
    } finally {
      setLoading(false);
    }
  }, [tab, companyId, periodId, journalId, ledgerAccountId, journalAccountId, saftYear, trialBalanceMode]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const companyPeriods = periods.filter((p) => p.companyId === companyId);

  function buildReportExportHref(format: "pdf" | "xlsx" | "csv" | "docx"): string | null {
    if (
      !companyId ||
      tab === "audit" ||
      tab === "saft" ||
      tab === "telemetry" ||
      tab === "financial-statements" ||
      tab === "cash-flow" ||
      tab === "ifrs"
    )
      return null;
    const qs = new URLSearchParams({ companyId, format });
    if (periodId) qs.set("periodId", periodId);
    if (journalId) qs.set("journalId", journalId);
    if (tab === "ledger") {
      if (!ledgerAccountId) return null;
      qs.set("accountId", ledgerAccountId);
      return `/api/reports/ledger?${qs}`;
    }
    if (tab === "journal") {
      if (journalAccountId) qs.set("accountId", journalAccountId);
      return `/api/reports/journal?${qs}`;
    }
    qs.set("mode", trialBalanceMode);
    return `/api/reports/trial-balance?${qs}`;
  }

  const pdfHref = buildReportExportHref("pdf");
  const docxHref = buildReportExportHref("docx");
  const xlsxHref = buildReportExportHref("xlsx");
  const csvHref = buildReportExportHref("csv");

  return (
    <div ref={reportTopRef} className="space-y-6">
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
            Relatórios e auditoria
          </h1>
          <p className="text-sm text-[#5A6578] mt-0.5">
            Balancete Analítico e do Razão, Razão por conta e Diário reconciliados com os
            lançamentos publicados, com navegação até ao lançamento e documento de origem.
          </p>
        </div>
        {pdfHref && docxHref && xlsxHref && csvHref ? (
          <div className="flex flex-wrap items-center gap-2 self-start shrink-0">
            <a
              href={docxHref}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#185ABC] hover:bg-[#174EA6] px-4 py-2 text-xs sm:text-sm font-medium text-white whitespace-nowrap transition-colors"
            >
              <FileCode2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              Word (.docx)
            </a>
            <a
              href={pdfHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-xs sm:text-sm font-medium text-white whitespace-nowrap transition-colors"
            >
              <Printer className="h-4 w-4 shrink-0" aria-hidden="true" />
              Imprimir PDF
            </a>
            <a
              href={xlsxHref}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-4 py-2 text-xs sm:text-sm font-medium text-[#202124] whitespace-nowrap transition-colors"
            >
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-[#188038]" aria-hidden="true" />
              Excel (.xlsx)
            </a>
            <a
              href={csvHref}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3.5 py-2 text-xs sm:text-sm font-medium text-[#5F6368] hover:text-[#202124] whitespace-nowrap transition-colors"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              CSV
            </a>
          </div>
        ) : null}
      </div>

      {/* Abas */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-[#E0E3EB]">
        <div className="flex gap-1 overflow-x-auto" role="tablist">
          {(
            [
              ["trial-balance", "Balancete"],
              ["financial-statements", "Demonstrações & Notas"],
              ["cash-flow", "Fluxo de Caixa"],
              ["ifrs", "Normas IAS/IFRS"],
              ["ledger", "Razão"],
              ["journal", "Diário"],
              ["saft", "SAF-T (AO)"],
              ["telemetry", "Métricas"],
              ["audit", "Auditoria"],
            ] as [ReportTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`px-3 py-2.5 text-[13px] font-medium border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                tab === id
                  ? "border-[#1A73E8] text-[#1A73E8]"
                  : "border-transparent text-[#5F6368] hover:text-[#202124]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="inline-flex items-center gap-1.5 pb-2 pr-1 text-xs text-[#5F6368] whitespace-nowrap cursor-pointer">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="rounded border-[#DADCE0] accent-[#1A73E8]"
          />
          Incluir arquivadas
        </label>
      </div>

      {/* Filtros */}
      <div className="no-print grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label htmlFor="rep-company" className="block text-xs font-medium text-slate-700 mb-1">
            Empresa
          </label>
          <select
            id="rep-company"
            aria-label="Empresa"
            value={companyId}
            onChange={(e) => {
              const cid = e.target.value;
              setCompanyId(cid);
              const openP = pickDefaultPeriod(periods, cid);
              setPeriodId(openP?.id ?? "");
              setLedgerAccountId("");
              setJournalAccountId("");
              setJournalId("");
            }}
            className="w-full rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
          >
            {tab === "audit" ? <option value="">Todas as empresas do escritório</option> : null}
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {tab !== "audit" ? (
          <div>
            <label htmlFor="rep-period" className="block text-xs font-medium text-slate-700 mb-1">
              Período
            </label>
            <select
              id="rep-period"
              aria-label="Período"
              value={periodId}
              onChange={(e) => setPeriodId(e.target.value)}
              className="w-full rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
            >
              <option value="">Todos os períodos</option>
              {companyPeriods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.status === "CLOSED" ? "Fechado" : "Aberto"})
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {tab !== "audit" ? (
          <div>
            <label htmlFor="rep-journal" className="block text-xs font-medium text-slate-700 mb-1">
              Diário
            </label>
            <select
              id="rep-journal"
              aria-label="Diário"
              value={journalId}
              onChange={(e) => setJournalId(e.target.value)}
              className="w-full rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
            >
              <option value="">Todos os diários</option>
              {journals.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.code} — {j.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {tab === "ledger" || tab === "journal" ? (
          <div>
            <label htmlFor="rep-account" className="block text-xs font-medium text-slate-700 mb-1">
              Conta
            </label>
            <select
              id="rep-account"
              aria-label="Conta"
              value={tab === "ledger" ? ledgerAccountId : journalAccountId}
              onChange={(e) =>
                tab === "ledger"
                  ? setLedgerAccountId(e.target.value)
                  : setJournalAccountId(e.target.value)
              }
              className="w-full rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
            >
              {tab === "journal" ? <option value="">Todas as contas</option> : null}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      {/* CONTEÚDO: BALANCETE */}
      {loadError ? <LoadErrorBanner message={loadError} onRetry={loadReport} /> : null}
      {tab === "trial-balance" ? (
        <div className="space-y-4">
          <div className="no-print rounded-3xl border border-[#E0E3EB] bg-[#F8FAFD] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Tipo de balancete">
              <button
                type="button"
                onClick={() => {
                  if (trialBalanceMode !== "analytical") {
                    setTrialBalanceMode("analytical");
                    setExpandedRazaoCodes({});
                    setTrialData(null);
                  }
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  trialBalanceMode === "analytical"
                    ? "bg-[#C2E7FF] text-[#001D35]"
                    : "bg-white border border-[#E0E3EB] text-[#444746] hover:bg-[#EDF2FA]"
                }`}
              >
                Balancete Analítico
              </button>
              <button
                type="button"
                onClick={() => {
                  if (trialBalanceMode !== "razao") {
                    setTrialBalanceMode("razao");
                    setExpandedRazaoCodes({});
                    setTrialData(null);
                  }
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  trialBalanceMode === "razao"
                    ? "bg-[#C2E7FF] text-[#001D35]"
                    : "bg-white border border-[#E0E3EB] text-[#444746] hover:bg-[#EDF2FA]"
                }`}
              >
                Balancete do Razão
              </button>
            </div>
            <span className="text-[11px] text-[#5F6368] px-1">
              {trialBalanceMode === "razao"
                ? "Contas principais de 2 dígitos do PGCA (Decreto n.º 82/01)"
                : "Subcontas analíticas de movimento"}
            </span>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
            {loading || !trialData ? (
              <div className="p-8 text-sm text-[#5A6578]">
                {trialBalanceMode === "razao"
                  ? "A calcular Balancete do Razão..."
                  : "A calcular Balancete Analítico..."}
              </div>
            ) : trialData.rows?.length === 0 ? (
              <div className="p-8 text-sm text-[#5A6578]">
                Sem movimentos publicados para esta selecção.
              </div>
            ) : (
              <>
                <div className="px-5 py-3 border-b border-[#ECE8DF] space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[#5A6578]">
                      {trialBalanceMode === "razao" ? (
                        <>
                          Use a seta para ver as <strong>subcontas agregadas</strong> ou clique numa
                          conta para abrir o <strong>Razão consolidado</strong>.
                        </>
                      ) : (
                        <>
                          Clique numa conta para abrir o <strong>Razão detalhado</strong> até ao
                          lançamento de origem.
                        </>
                      )}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {trialBalanceMode === "razao" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF2FA] border border-[#D2E3FC] px-2.5 py-0.5 text-[11px] font-medium text-[#001D35]">
                          {trialData.rows.length} contas do Razão ·{" "}
                          {trialData.validationSummary?.usedAccountsCount ?? 0} subcontas
                        </span>
                      ) : null}
                      {trialData.chartVersion ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF8F2] border border-[#E5E1D7] px-2.5 py-0.5 font-mono text-[11px] text-[#17243A]">
                          PGC: {trialData.chartVersion.code}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[11px] font-medium text-amber-900">
                          Plano sem versão PGC oficial associada
                        </span>
                      )}
                      {trialData.totals?.isReconciled ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 font-semibold text-emerald-900">
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#0E8A73]" />
                          Equilíbrio aritmético (Débitos = Créditos)
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-[#FAF8F2] text-[11px] uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                      <tr>
                        <th className="px-4 py-3">
                          {trialBalanceMode === "razao" ? "Conta do Razão" : "Conta"}
                        </th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Abertura Déb.</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Abertura Créd.</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Mov. Débito</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Mov. Crédito</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Saldo Devedor</th>
                        <th className="px-4 py-3 text-right whitespace-nowrap">Saldo Credor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECE8DF]">
                      {trialData.rows.map((r: any) => {
                        const hasSubs =
                          trialBalanceMode === "razao" &&
                          Array.isArray(r.subaccounts) &&
                          r.subaccounts.length > 0;
                        const isExpanded = Boolean(expandedRazaoCodes[r.code]);
                        return (
                          <React.Fragment key={r.accountId || r.code}>
                            <tr
                              onClick={() => openAccountLedger(r.accountId)}
                              className="hover:bg-[#FAF8F2]/70 cursor-pointer"
                            >
                              <td className="px-4 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  {hasSubs ? (
                                    <button
                                      type="button"
                                      aria-label={
                                        isExpanded
                                          ? `Recolher subcontas de ${r.code}`
                                          : `Expandir subcontas de ${r.code}`
                                      }
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setExpandedRazaoCodes((prev) => ({
                                          ...prev,
                                          [r.code]: !prev[r.code],
                                        }));
                                      }}
                                      className="p-0.5 rounded hover:bg-[#ECE8DF] text-[#5A6578] cursor-pointer shrink-0"
                                    >
                                      {isExpanded ? (
                                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                      ) : (
                                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                                      )}
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openAccountLedger(r.accountId);
                                    }}
                                    className="text-left font-medium text-[#17243A] hover:text-[#0E8A73] cursor-pointer"
                                  >
                                    <span className="font-mono font-semibold">{r.code}</span> —{" "}
                                    {r.name}
                                  </button>
                                  {hasSubs ? (
                                    <span className="ml-1 inline-flex items-center rounded-full bg-[#F1F3F4] px-2 py-0.5 text-[10px] font-medium text-[#5F6368] whitespace-nowrap">
                                      {r.subaccountsCount ?? r.subaccounts.length}{" "}
                                      {(r.subaccountsCount ?? r.subaccounts.length) === 1
                                        ? "subconta"
                                        : "subcontas"}
                                    </span>
                                  ) : null}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[#5A6578]">
                                {r.openingDebitMinor > 0
                                  ? formatKz(r.openingDebitMinor, { showCurrency: false })
                                  : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[#5A6578]">
                                {r.openingCreditMinor > 0
                                  ? formatKz(r.openingCreditMinor, { showCurrency: false })
                                  : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {r.periodDebitMinor > 0
                                  ? formatKz(r.periodDebitMinor, { showCurrency: false })
                                  : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {r.periodCreditMinor > 0
                                  ? formatKz(r.periodCreditMinor, { showCurrency: false })
                                  : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                                {r.closingDebitMinor > 0
                                  ? formatKz(r.closingDebitMinor, { showCurrency: false })
                                  : "—"}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                                {r.closingCreditMinor > 0
                                  ? formatKz(r.closingCreditMinor, { showCurrency: false })
                                  : "—"}
                              </td>
                            </tr>
                            {hasSubs && isExpanded
                              ? r.subaccounts.map((sub: any) => (
                                  <tr
                                    key={sub.accountId}
                                    onClick={() => openAccountLedger(sub.accountId)}
                                    className="bg-[#FAF8F2]/60 hover:bg-[#FAF8F2] text-xs cursor-pointer"
                                  >
                                    <td className="pl-11 pr-4 py-2 text-[#4A576B]">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openAccountLedger(sub.accountId);
                                        }}
                                        className="text-left hover:text-[#0E8A73] cursor-pointer"
                                      >
                                        <span className="font-mono font-medium text-[#17243A]">
                                          {sub.code}
                                        </span>{" "}
                                        — {sub.name}
                                      </button>
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-[#5A6578]">
                                      {sub.openingDebitMinor > 0
                                        ? formatKz(sub.openingDebitMinor, { showCurrency: false })
                                        : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-[#5A6578]">
                                      {sub.openingCreditMinor > 0
                                        ? formatKz(sub.openingCreditMinor, { showCurrency: false })
                                        : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-[#4A576B]">
                                      {sub.periodDebitMinor > 0
                                        ? formatKz(sub.periodDebitMinor, { showCurrency: false })
                                        : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-[#4A576B]">
                                      {sub.periodCreditMinor > 0
                                        ? formatKz(sub.periodCreditMinor, { showCurrency: false })
                                        : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-[#17243A]">
                                      {sub.closingDebitMinor > 0
                                        ? formatKz(sub.closingDebitMinor, { showCurrency: false })
                                        : "—"}
                                    </td>
                                    <td className="px-4 py-2 text-right font-mono tabular-nums whitespace-nowrap text-[#17243A]">
                                      {sub.closingCreditMinor > 0
                                        ? formatKz(sub.closingCreditMinor, { showCurrency: false })
                                        : "—"}
                                    </td>
                                  </tr>
                                ))
                              : null}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-[#FAF8F2] border-t border-[#E5E1D7] font-semibold">
                      <tr>
                        <td className="px-4 py-3 text-xs uppercase text-[#5A6578] whitespace-nowrap">
                          Totais (AOA / Kz)
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(trialData.totals.openingDebitMinor, { showCurrency: false })}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(trialData.totals.openingCreditMinor, { showCurrency: false })}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(trialData.totals.periodDebitMinor, { showCurrency: false })}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(trialData.totals.periodCreditMinor, { showCurrency: false })}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(trialData.totals.closingDebitMinor, { showCurrency: false })}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(trialData.totals.closingCreditMinor, { showCurrency: false })}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            )}
          </div>

          {trialBalanceMode === "razao" &&
          Array.isArray(trialData?.classSummary) &&
          trialData.classSummary.length > 0 ? (
            <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
              <div className="px-5 py-3 border-b border-[#ECE8DF] flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#17243A]">
                  Resumo por Classe (PGCA)
                </h2>
                <span className="text-[11px] text-[#5A6578]">
                  Consolidação das Classes 1 a 8 (AOA / Kz)
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm text-left">
                  <thead className="bg-[#FAF8F2] text-[11px] uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                    <tr>
                      <th className="px-4 py-2.5">Classe</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Abertura Déb.</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Abertura Créd.</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Mov. Débito</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Mov. Crédito</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Saldo Devedor</th>
                      <th className="px-4 py-2.5 text-right whitespace-nowrap">Saldo Credor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE8DF]">
                    {trialData.classSummary.map((c: any) => (
                      <tr key={c.classCode} className="hover:bg-[#FAF8F2]/60">
                        <td className="px-4 py-2.5 font-medium text-[#17243A]">
                          {c.classLabel}
                          <span className="ml-2 text-[11px] font-normal text-[#5A6578]">
                            ({c.accountsCount} {c.accountsCount === 1 ? "conta" : "contas"})
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[#5A6578]">
                          {c.openingDebitMinor > 0
                            ? formatKz(c.openingDebitMinor, { showCurrency: false })
                            : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[#5A6578]">
                          {c.openingCreditMinor > 0
                            ? formatKz(c.openingCreditMinor, { showCurrency: false })
                            : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {c.periodDebitMinor > 0
                            ? formatKz(c.periodDebitMinor, { showCurrency: false })
                            : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {c.periodCreditMinor > 0
                            ? formatKz(c.periodCreditMinor, { showCurrency: false })
                            : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                          {c.closingDebitMinor > 0
                            ? formatKz(c.closingDebitMinor, { showCurrency: false })
                            : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                          {c.closingCreditMinor > 0
                            ? formatKz(c.closingCreditMinor, { showCurrency: false })
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#FAF8F2] border-t border-[#E5E1D7] font-semibold">
                    <tr>
                      <td className="px-4 py-2.5 text-xs uppercase text-[#5A6578] whitespace-nowrap">
                        Totais (AOA / Kz)
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatKz(trialData.totals.openingDebitMinor, { showCurrency: false })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatKz(trialData.totals.openingCreditMinor, { showCurrency: false })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatKz(trialData.totals.periodDebitMinor, { showCurrency: false })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatKz(trialData.totals.periodCreditMinor, { showCurrency: false })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatKz(trialData.totals.closingDebitMinor, { showCurrency: false })}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatKz(trialData.totals.closingCreditMinor, { showCurrency: false })}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* CONTEÚDO: RAZÃO POR CONTA */}
      {tab === "ledger" ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
          {loading || !ledgerData || !ledgerData.account ? (
            <div className="p-8 text-sm text-[#5A6578]">Seleccione uma conta para consultar o Razão...</div>
          ) : (
            <>
              <div className="px-5 py-3.5 border-b border-[#ECE8DF] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-sm">{ledgerData.account.code}</span>{" "}
                  <span className="font-semibold text-sm">{ledgerData.account.name}</span>
                  {ledgerData.isAggregated ? (
                    <span className="ml-2 inline-flex items-center rounded-full bg-[#EDF2FA] border border-[#D2E3FC] px-2 py-0.5 text-[11px] font-medium text-[#001D35]">
                      Razão consolidado ({ledgerData.includedAccountsCount} contas)
                    </span>
                  ) : null}
                  {ledgerData.periodName ? (
                    <span className="text-xs text-[#5A6578] ml-2">· {ledgerData.periodName}</span>
                  ) : null}
                </div>
                <div className="text-xs tabular-nums text-[#4A576B]">
                  Saldo de abertura:{" "}
                  <strong>{formatKz(ledgerData.opening.netMinor, { signed: true })}</strong> · Saldo
                  final: <strong>{formatKz(ledgerData.totals.closingNetMinor, { signed: true })}</strong>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#FAF8F2] text-xs uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                    <tr>
                      <th className="px-5 py-3">Data</th>
                      <th className="px-4 py-3">Lançamento</th>
                      <th className="px-4 py-3">Descrição</th>
                      <th className="px-4 py-3">Doc. Origem</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">Débito</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">Crédito</th>
                      <th className="px-5 py-3 text-right whitespace-nowrap">Saldo Acum.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE8DF]">
                    <tr className="bg-[#FAF8F2]/50 text-xs italic text-[#5A6578]">
                      <td colSpan={4} className="px-5 py-2.5">
                        Saldo de abertura
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {ledgerData.opening.debitMinor > 0 ? formatKz(ledgerData.opening.debitMinor) : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {ledgerData.opening.creditMinor > 0 ? formatKz(ledgerData.opening.creditMinor) : "—"}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                        {formatKz(ledgerData.opening.netMinor)}
                      </td>
                    </tr>
                    {ledgerData.movements.map((m: any) => (
                      <tr key={m.lineId} className="hover:bg-[#FAF8F2]/60">
                        <td className="px-5 py-2.5 text-xs whitespace-nowrap">
                          {formatDateAO(m.entryDate)}
                        </td>
                        <td className="px-4 py-2.5">
                          <Link
                            href={`/lancamentos/${m.entryId}`}
                            className="font-mono text-xs font-semibold text-[#0E8A73] hover:underline"
                          >
                            #{m.entryNumber} ({m.journalCode})
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 text-[#17243A]">
                          {ledgerData.isAggregated && m.accountCode ? (
                            <span className="mr-1.5 inline-flex items-center rounded bg-[#FAF8F2] border border-[#E5E1D7] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4A576B]">
                              {m.accountCode}
                            </span>
                          ) : null}
                          {m.lineDescription}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-[#5A6578]">
                          {m.sourceDocumentNumber ? (
                            <Link
                              href={`/documentos?companyId=${companyId}&search=${encodeURIComponent(m.sourceDocumentNumber)}`}
                              className="hover:underline"
                            >
                              {m.sourceDocumentType} {m.sourceDocumentNumber}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {m.debitMinor > 0 ? formatKz(m.debitMinor) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {m.creditMinor > 0 ? formatKz(m.creditMinor) : "—"}
                        </td>
                        <td className="px-5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                          {formatKz(m.runningBalanceMinor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* CONTEÚDO: DIÁRIO */}
      {tab === "journal" ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
          {loading || !journalData ? (
            <div className="p-8 text-sm text-[#5A6578]">A carregar diário...</div>
          ) : journalData.rows?.length === 0 ? (
            <div className="p-8 text-sm text-[#5A6578]">Sem linhas publicadas neste filtro.</div>
          ) : (
            <table className="w-full text-sm text-left">
              <thead className="bg-[#FAF8F2] text-xs uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                <tr>
                  <th className="px-4 py-3">Data</th>
                  <th className="px-3 py-3">Lanç.</th>
                  <th className="px-3 py-3">Conta</th>
                  <th className="px-3 py-3">Descrição</th>
                  <th className="px-3 py-3">Estado</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Débito</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Crédito</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8DF]">
                {journalData.rows.map((r: any) => (
                  <tr key={r.lineId} className="hover:bg-[#FAF8F2]/60">
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                      {formatDateAO(r.entryDate)}
                    </td>
                    <td className="px-3 py-2.5">
                      <Link
                        href={`/lancamentos/${r.entryId}`}
                        className="font-mono text-xs font-semibold text-[#0E8A73] hover:underline"
                      >
                        #{r.entryNumber}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      <span className="font-mono font-semibold">{r.accountCode}</span> —{" "}
                      {r.accountName}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-[#4A576B]">{r.lineDescription}</td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={r.entryStatus} />
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {r.debitMinor > 0 ? formatKz(r.debitMinor) : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {r.creditMinor > 0 ? formatKz(r.creditMinor) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-[#FAF8F2] border-t border-[#E5E1D7] font-semibold">
                <tr>
                  <td colSpan={5} className="px-4 py-3 text-right text-xs uppercase text-[#5A6578]">
                    Totais do Diário
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatKz(journalData.totals.totalDebitMinor)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatKz(journalData.totals.totalCreditMinor)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      ) : null}

      {/* CONTEÚDO: SAF-T (AO) XML */}
      {tab === "saft" ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#17243A] flex items-center gap-2">
                <FileCode2 className="h-5 w-5 text-[#16B89A]" />
                Exportação SAF-T (AO) v1.01_01 — Portal do Contribuinte AGT
              </h2>
              <p className="text-xs text-[#5A6578] mt-0.5">
                Esquema <code className="font-mono">urn:OECD:StandardAuditFile-Tax:AO_1.01_01</code>{" "}
                (Contabilidade — Tipo C) com Plano de Contas PGC, saldos de abertura/fecho e
                lançamentos publicados.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                aria-label="Exercício fiscal"
                value={saftYear}
                onChange={(e) => setSaftYear(e.target.value)}
                className="w-24 rounded-lg border border-[#D8D3C8] px-2.5 py-2 text-xs font-mono"
              />
              {saftData?.ok ? (
                <a
                  href={`/api/reports/saft?companyId=${companyId}&mode=download&fiscalYear=${saftYear}${
                    periodId ? `&periodId=${periodId}` : ""
                  }`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E8A73] hover:bg-[#0B715E] px-4 py-2 text-xs font-semibold text-white"
                >
                  <Download className="h-4 w-4" /> Descarregar SAF-T (.xml)
                </a>
              ) : null}
            </div>
          </div>

          {loading || !saftData ? (
            <div className="text-xs text-[#5A6578]">A validar estrutura SAF-T (AO)...</div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Intervalo</div>
                  <div className="font-semibold text-[#17243A]">
                    {formatDateAO(saftData.summary.startDate)} → {formatDateAO(saftData.summary.endDate)}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Contas / Terceiros</div>
                  <div className="font-semibold text-[#17243A]">
                    {saftData.summary.accountsCount} / {(saftData.summary.customersCount ?? 0) + (saftData.summary.suppliersCount ?? 0)}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Lançamentos</div>
                  <div className="font-semibold text-[#17243A]">{saftData.summary.entriesCount}</div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Total Débito / Crédito</div>
                  <div className="font-semibold text-[#17243A]">
                    {formatKz(saftData.summary.totalDebitMinor)}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">N.º Validação AGT</div>
                  <div className="font-mono font-semibold text-[#17243A]">
                    {saftData.summary.softwareValidationNumber}
                  </div>
                </div>
              </div>

              {saftData.errors?.length > 0 ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-900 space-y-1">
                  <div className="font-semibold">Erros estruturais que impedem a exportação:</div>
                  <ul className="list-disc pl-5">
                    {saftData.errors.map((e: string, i: number) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {saftData.warnings?.length > 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950 space-y-1">
                  <div className="font-semibold">Avisos antes de submeter no Portal do Contribuinte:</div>
                  <ul className="list-disc pl-5">
                    {saftData.warnings.map((w: string, i: number) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <p className="text-[11px] text-[#5A6578]">{saftData.complianceNote}</p>
            </div>
          )}
        </div>
      ) : null}

      {/* CONTEÚDO: MÉTRICAS DE PILOTO (FASE 4) */}
      {tab === "telemetry" ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 text-base font-semibold text-[#17243A]">
            <Gauge className="h-5 w-5 text-[#16B89A]" />
            Telemetria de produtividade de piloto (últimos 30 dias — sem dados sensíveis)
          </div>
          {loading || !telemetryData ? (
            <div className="text-xs text-[#5A6578]">A carregar métricas medidas...</div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Eventos medidos / Empresas</div>
                  <div className="text-lg font-bold text-[#17243A]">
                    {telemetryData.sample.totalEvents} / {telemetryData.sample.companiesObserved}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Docs em lote (média ms)</div>
                  <div className="text-lg font-bold text-[#17243A]">
                    {telemetryData.metrics.batchDocumentsProcessed} (
                    {telemetryData.metrics.batchImportAvgMs ?? "—"} ms)
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Taxa aceitação sugestões</div>
                  <div className="text-lg font-bold text-[#17243A]">
                    {telemetryData.metrics.suggestionAcceptanceRatePct !== null
                      ? `${telemetryData.metrics.suggestionAcceptanceRatePct}%`
                      : "Sem amostra"}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Duplicados detectados / SAF-T</div>
                  <div className="text-lg font-bold text-[#17243A]">
                    {telemetryData.metrics.duplicatesCaught} /{" "}
                    {telemetryData.metrics.saftExportsCount}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[#5A6578]">{telemetryData.methodologyNote}</p>
            </div>
          )}
        </div>
      ) : null}

      {/* CONTEÚDO: DEMONSTRAÇÕES FINANCEIRAS PGCA & NOTAS AUTOMÁTICAS */}
      {tab === "financial-statements" && companyId ? (
        <FinancialStatementsPanel
          companyId={companyId}
          periodId={periodId}
          initialKind={urlKind}
          onDrillDownAccount={(accId) => {
            setLedgerAccountId(accId);
            setTab("ledger");
          }}
        />
      ) : null}

      {/* CONTEÚDO: FLUXO DE CAIXA DEDICADO (DIRECTO & INDIRECTO) */}
      {tab === "cash-flow" && companyId ? (
        <FinancialStatementsPanel
          companyId={companyId}
          periodId={periodId}
          initialKind="cash_flow_direct"
          lockedCashFlowView
          onDrillDownAccount={(accId) => {
            openAccountLedger(accId);
          }}
        />
      ) : null}

      {/* CONTEÚDO: NORMAS INTERNACIONAIS (IAS/IFRS) NA CONTABILIDADE ANGOLANA */}
      {tab === "ifrs" && companyId ? (
        <IfrsAngolaPanel companyId={companyId} periodId={periodId} />
      ) : null}

      {/* CONTEÚDO: AUDITORIA */}
      {tab === "audit" ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#ECE8DF] flex items-center gap-2 text-sm font-semibold">
            <History className="h-4 w-4 text-[#16B89A]" />
            Registo imutável de auditoria (sem segredos ou palavras-passe)
          </div>
          {loading ? (
            <div className="p-8 text-sm text-[#5A6578]">A carregar auditoria...</div>
          ) : auditLogs.length === 0 ? (
            <div className="p-8 text-sm text-[#5A6578]">Sem eventos registados.</div>
          ) : (
            <ul className="divide-y divide-[#ECE8DF]">
              {auditLogs.map((a) => (
                <li key={a.id} className="px-5 py-3.5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#17243A]">{a.summary}</span>
                    <span className="font-mono text-[11px] rounded bg-[#FAF8F2] border border-[#E5E1D7] px-2 py-0.5 text-[#5A6578]">
                      {a.action}
                    </span>
                  </div>
                  <div className="text-xs text-[#5A6578] mt-1">
                    Por <strong>{a.actorName}</strong> em {formatDateTimeAO(a.createdAt)} · Entidade{" "}
                    <code>{a.entityType}</code>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function RelatoriosPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar relatórios...</div>}>
      <RelatoriosInner />
    </Suspense>
  );
}
