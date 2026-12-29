"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  History,
  Search,
} from "lucide-react";
import { ExportMenuButton, type ExportMenuItem } from "@/components/export-menu-button";
import { FinancialStatementsPanel, type StatementKind } from "@/components/financial-statements-panel";
import { IfrsAngolaPanel } from "@/components/ifrs-angola-panel";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import {
  formatAuditActionLabel,
  formatAuditEntityLabel,
  sanitizeAuditSummary,
  sanitizeEntryDescriptionForDisplay,
  sanitizeSaftNoticeForUi,
} from "@/lib/audit-labels";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import {
  formatPeriodMonthLabel,
  getAvailablePeriodYears,
  getPeriodsForYear,
  pickDefaultReportPeriod,
} from "@/lib/periods";
import {
  resolveLegacyReportRoute,
  type CanonicalReportTab,
} from "@/lib/report-routes";

interface CompanyOpt {
  id: string;
  name: string;
  status?: string;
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

const REPORT_TABS: Array<[CanonicalReportTab, string]> = [
  ["balancete", "Balancete"],
  ["demonstracoes", "Demonstrações financeiras"],
  ["diario-razao", "Diário e Razão"],
  ["entregas-agt", "Entregas à AGT"],
  ["normas-ifrs", "Normas IAS/IFRS"],
  ["historico", "Histórico de alterações"],
];

function RelatoriosInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialRoute = useMemo(
    () => resolveLegacyReportRoute(searchParams),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [tab, setTab] = useState<CanonicalReportTab>(initialRoute.tab);
  const [urlKind, setUrlKind] = useState<StatementKind | undefined>(initialRoute.kind);
  const [journalSubview, setJournalSubview] = useState<"diario" | "conta">(
    initialRoute.subview ?? "diario"
  );
  const [trialBalanceMode, setTrialBalanceMode] = useState<"analytical" | "razao">(
    initialRoute.mode ?? "analytical"
  );
  const [showAllAccounts, setShowAllAccounts] = useState(false);
  const [expandedRazaoCodes, setExpandedRazaoCodes] = useState<Record<string, boolean>>({});
  const [expandedAuditIds, setExpandedAuditIds] = useState<Record<string, boolean>>({});

  const [companies, setCompanies] = useState<CompanyOpt[]>([]);
  const [periods, setPeriods] = useState<PeriodOpt[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [journals, setJournals] = useState<JournalOpt[]>([]);

  const [companyId, setCompanyId] = useState(searchParams.get("companyId") ?? "");
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [periodId, setPeriodId] = useState(searchParams.get("periodId") ?? "");
  const [showArchivedMonths, setShowArchivedMonths] = useState(false);
  const [journalId, setJournalId] = useState("");
  const [ledgerAccountId, setLedgerAccountId] = useState(searchParams.get("accountId") ?? "");
  const [journalAccountId, setJournalAccountId] = useState(searchParams.get("accountId") ?? "");

  // Filtros de pesquisa adicionais no separador Diário e Razão
  const [searchAccountText, setSearchAccountText] = useState("");
  const [searchDateFrom, setSearchDateFrom] = useState("");
  const [searchDateTo, setSearchDateTo] = useState("");
  const [searchAmountKz, setSearchAmountKz] = useState("");

  const [trialData, setTrialData] = useState<any>(null);
  const [ledgerData, setLedgerData] = useState<any>(null);
  const [journalData, setJournalData] = useState<any>(null);
  const [saftData, setSaftData] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [fsExportItems, setFsExportItems] = useState<ExportMenuItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const reportTopRef = useRef<HTMLDivElement | null>(null);

  // Redireccionar automaticamente rotas antigas para as rotas canónicas
  useEffect(() => {
    const resolved = resolveLegacyReportRoute(searchParams);
    if (resolved.externalRedirect) {
      router.replace(resolved.externalRedirect);
      return;
    }
    setTab(resolved.tab);
    if (resolved.kind) setUrlKind(resolved.kind);
    if (resolved.subview) setJournalSubview(resolved.subview);
    if (resolved.mode) setTrialBalanceMode(resolved.mode);

    const nextCid = searchParams.get("companyId");
    if (nextCid) setCompanyId(nextCid);

    if (resolved.redirected) {
      const nextQs = new URLSearchParams(searchParams.toString());
      nextQs.set("tab", resolved.tab);
      if (resolved.kind) nextQs.set("kind", resolved.kind);
      if (resolved.subview) nextQs.set("view", resolved.subview);
      if (resolved.mode) nextQs.set("mode", resolved.mode);
      router.replace(`/relatorios?${nextQs.toString()}`);
    }
  }, [searchParams, router]);

  function switchTab(nextTab: CanonicalReportTab) {
    setTab(nextTab);
    setLoadError(null);
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", nextTab);
        if (nextTab !== "demonstracoes") url.searchParams.delete("kind");
        if (nextTab !== "diario-razao") url.searchParams.delete("view");
        window.history.replaceState(null, "", `${url.pathname}${url.search}`);
      } catch {
        // ignore history error
      }
    }
  }

  function openAccountMovements(accountId: string) {
    setLedgerData(null);
    setLedgerAccountId(accountId);
    setJournalAccountId(accountId);
    setJournalSubview("conta");
    switchTab("diario-razao");
    if (typeof window !== "undefined") {
      reportTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  // Carregar empresas e períodos inicialmente
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const statusParam = showArchivedMonths ? "ALL" : "ACTIVE";
        const [cJson, pJson] = await Promise.all([
          apiFetchJson<{ companies?: CompanyOpt[] }>(`/api/companies?status=${statusParam}`),
          apiFetchJson<{ periods?: PeriodOpt[] }>("/api/periods"),
        ]);
        if (!active) return;
        const comps = cJson.companies ?? [];
        const pers = pJson.periods ?? [];
        setCompanies(comps);
        setPeriods(pers);

        const hasSelected = companyId && comps.some((c) => c.id === companyId);
        const chosenCompany = hasSelected ? companyId : comps[0]?.id || "";
        if (chosenCompany !== companyId) {
          setCompanyId(chosenCompany);
          const defP = chosenCompany ? pickDefaultReportPeriod(pers, chosenCompany) : null;
          if (defP) {
            setPeriodId(defP.id);
            setSelectedYear(Number(defP.startDate.slice(0, 4)));
          } else {
            setPeriodId("");
          }
        } else if (chosenCompany && !periodId) {
          const defP = pickDefaultReportPeriod(pers, chosenCompany);
          if (defP) {
            setPeriodId(defP.id);
            setSelectedYear(Number(defP.startDate.slice(0, 4)));
          }
        }
      } catch (err) {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Erro ao carregar filtros.");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [companyId, periodId, showArchivedMonths]);

  // Sincronizar com o selector superior "Trocar empresa"
  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setCompanyId(nextId);
      const defP = pickDefaultReportPeriod(periods, nextId);
      if (defP) {
        setPeriodId(defP.id);
        setSelectedYear(Number(defP.startDate.slice(0, 4)));
      } else {
        setPeriodId("");
      }
      setJournalId("");
      setLedgerAccountId("");
      setJournalAccountId("");
      setTrialData(null);
      setExpandedRazaoCodes({});
      setLedgerData(null);
      setJournalData(null);
      setSaftData(null);
      setAuditLogs([]);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, [periods]);

  // Carregar contas, diários e períodos da empresa seleccionada
  useEffect(() => {
    if (!companyId) return;
    let active = true;
    setTrialData(null);
    setExpandedRazaoCodes({});
    setLedgerData(null);
    setJournalData(null);
    setSaftData(null);
    setAuditLogs([]);
    setJournalId("");
    (async () => {
      try {
        const [aJson, jJson, cpJson] = await Promise.all([
          apiFetchJson<{ accounts?: AccountOpt[] }>(`/api/accounts?companyId=${companyId}`),
          apiFetchJson<{ journals?: JournalOpt[] }>(`/api/journals?companyId=${companyId}`),
          apiFetchJson<{ periods?: PeriodOpt[] }>(`/api/periods?companyId=${companyId}`),
        ]);
        if (!active) return;
        const accs = aJson.accounts ?? [];
        setAccounts(accs);
        setJournals(jJson.journals ?? []);
        if (cpJson.periods && cpJson.periods.length > 0) {
          setPeriods((prev) => {
            const others = prev.filter((p) => p.companyId !== companyId);
            return [...others, ...(cpJson.periods ?? [])];
          });
          setPeriodId((prev) => {
            if (prev && (cpJson.periods ?? []).some((p) => p.id === prev)) return prev;
            const defP = pickDefaultReportPeriod(cpJson.periods ?? []);
            if (defP) setSelectedYear(Number(defP.startDate.slice(0, 4)));
            return defP?.id ?? "";
          });
        }
        setLedgerAccountId((prev) =>
          prev && accs.some((a) => a.id === prev) ? prev : accs[0]?.id ?? ""
        );
      } catch (err) {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Erro ao carregar dados da empresa.");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [companyId]);

  const companyPeriods = useMemo(
    () => periods.filter((p) => p.companyId === companyId),
    [periods, companyId]
  );

  const visibleCompanyPeriods = useMemo(() => {
    if (showArchivedMonths) return companyPeriods;
    const currentYear = new Date().getFullYear();
    const recent = companyPeriods.filter(
      (p) => p.status === "OPEN" || Number(p.startDate.slice(0, 4)) >= currentYear - 1
    );
    return recent.length > 0 ? recent : companyPeriods;
  }, [companyPeriods, showArchivedMonths]);

  const availableYears = useMemo(() => {
    const years = getAvailablePeriodYears(visibleCompanyPeriods);
    return years.length > 0 ? years : [new Date().getFullYear()];
  }, [visibleCompanyPeriods]);

  const periodsInSelectedYear = useMemo(
    () => getPeriodsForYear(visibleCompanyPeriods, selectedYear),
    [visibleCompanyPeriods, selectedYear]
  );

  // Garantir que selectedYear existe na lista quando os períodos mudam
  useEffect(() => {
    if (periodId) {
      const p = companyPeriods.find((x) => x.id === periodId);
      if (p) {
        const y = Number(p.startDate.slice(0, 4));
        if (y && y !== selectedYear) setSelectedYear(y);
      }
    } else if (!availableYears.includes(selectedYear) && availableYears.length > 0) {
      setSelectedYear(availableYears[0]);
    }
  }, [periodId, companyPeriods, availableYears, selectedYear]);

  const loadReport = useCallback(async () => {
    setLoadError(null);
    if (tab === "historico") {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (companyId) qs.set("companyId", companyId);
        const data = await apiFetchJson<{ logs?: any[] }>(`/api/audit?${qs}`);
        setAuditLogs(data.logs ?? []);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Erro ao carregar histórico.");
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!companyId) return;
    if (tab === "demonstracoes" || tab === "normas-ifrs") return;

    setLoading(true);
    try {
      const qs = new URLSearchParams({ companyId });
      if (periodId) qs.set("periodId", periodId);
      else qs.set("fiscalYear", String(selectedYear));
      if (journalId) qs.set("journalId", journalId);

      if (tab === "balancete") {
        qs.set("mode", trialBalanceMode);
        if (showAllAccounts) qs.set("includeAll", "1");
        setTrialData(await apiFetchJson(`/api/reports/trial-balance?${qs}`));
      } else if (tab === "diario-razao") {
        if (journalSubview === "conta" && ledgerAccountId) {
          qs.set("accountId", ledgerAccountId);
          setLedgerData(await apiFetchJson(`/api/reports/ledger?${qs}`));
        } else {
          if (journalAccountId) qs.set("accountId", journalAccountId);
          setJournalData(await apiFetchJson(`/api/reports/journal?${qs}`));
        }
      } else if (tab === "entregas-agt") {
        const sqs = new URLSearchParams({
          companyId,
          mode: "validate",
          fiscalYear: String(selectedYear),
        });
        if (periodId) sqs.set("periodId", periodId);
        setSaftData(await apiFetchJson(`/api/reports/saft?${sqs}`));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar relatório.");
    } finally {
      setLoading(false);
    }
  }, [
    tab,
    companyId,
    periodId,
    selectedYear,
    journalId,
    trialBalanceMode,
    showAllAccounts,
    journalSubview,
    ledgerAccountId,
    journalAccountId,
  ]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const companyNameById = useMemo(
    () => new Map(companies.map((c) => [c.id, c.name])),
    [companies]
  );

  // Filtragem local de Diário e Razão por texto de conta, data e valor
  const filteredJournalRows = useMemo(() => {
    const rows: any[] = journalData?.rows ?? [];
    const accNeedle = searchAccountText.trim().toLowerCase();
    const rawAmt = searchAmountKz.replace(/\s/g, "").replace(",", ".");
    const amtNum = rawAmt ? Number(rawAmt) : null;
    const amtMinor = amtNum !== null && Number.isFinite(amtNum) && amtNum > 0 ? Math.round(amtNum * 100) : null;

    return rows.filter((r) => {
      if (accNeedle) {
        const hay = `${r.accountCode} ${r.accountName} ${r.entryDescription ?? ""} ${r.lineDescription} ${r.entryNumber}`.toLowerCase();
        if (!hay.includes(accNeedle)) return false;
      }
      if (searchDateFrom && r.entryDate < searchDateFrom) return false;
      if (searchDateTo && r.entryDate > searchDateTo) return false;
      if (amtMinor !== null && r.debitMinor !== amtMinor && r.creditMinor !== amtMinor) {
        return false;
      }
      return true;
    });
  }, [journalData, searchAccountText, searchDateFrom, searchDateTo, searchAmountKz]);

  const filteredLedgerMovements = useMemo(() => {
    const rows: any[] = ledgerData?.movements ?? [];
    const accNeedle = searchAccountText.trim().toLowerCase();
    const rawAmt = searchAmountKz.replace(/\s/g, "").replace(",", ".");
    const amtNum = rawAmt ? Number(rawAmt) : null;
    const amtMinor = amtNum !== null && Number.isFinite(amtNum) && amtNum > 0 ? Math.round(amtNum * 100) : null;

    return rows.filter((m) => {
      if (accNeedle) {
        const hay = `${m.accountCode ?? ""} ${m.entryDescription ?? ""} ${m.lineDescription} ${m.entryNumber}`.toLowerCase();
        if (!hay.includes(accNeedle)) return false;
      }
      if (searchDateFrom && m.entryDate < searchDateFrom) return false;
      if (searchDateTo && m.entryDate > searchDateTo) return false;
      if (amtMinor !== null && m.debitMinor !== amtMinor && m.creditMinor !== amtMinor) {
        return false;
      }
      return true;
    });
  }, [ledgerData, searchAccountText, searchDateFrom, searchDateTo, searchAmountKz]);

  // Botão único "Exportar" sempre no mesmo sítio no topo
  const exportItems = useMemo<ExportMenuItem[]>(() => {
    if (!companyId || tab === "historico") return [];

    if (tab === "demonstracoes") {
      return fsExportItems;
    }

    if (tab === "normas-ifrs") {
      const makeUrl = (format: "docx" | "pdf" | "xlsx" | "csv") => {
        const qs = new URLSearchParams({
          companyId,
          statement: "ifrs_compliance",
          unit: "AOA",
          format,
        });
        if (periodId) qs.set("periodId", periodId);
        else qs.set("fiscalYear", String(selectedYear));
        return `/api/reports/financial-statements?${qs}`;
      };
      return [
        { label: "Word (.docx)", href: makeUrl("docx"), format: "docx" },
        { label: "PDF", href: makeUrl("pdf"), format: "pdf", newTab: true },
        { label: "Excel (.xlsx)", href: makeUrl("xlsx"), format: "xlsx" },
        { label: "CSV", href: makeUrl("csv"), format: "csv" },
      ];
    }

    if (tab === "entregas-agt") {
      if (!saftData?.ok) return [];
      const qs = new URLSearchParams({
        companyId,
        mode: "download",
        fiscalYear: String(selectedYear),
      });
      if (periodId) qs.set("periodId", periodId);
      return [
        {
          label: "SAF-T (AO) (.xml)",
          href: `/api/reports/saft?${qs}`,
          format: "xml",
        },
      ];
    }

    const baseQs = (format: "docx" | "pdf" | "xlsx" | "csv") => {
      const qs = new URLSearchParams({ companyId, format });
      if (periodId) qs.set("periodId", periodId);
      else qs.set("fiscalYear", String(selectedYear));
      if (journalId) qs.set("journalId", journalId);
      if (tab === "balancete") {
        qs.set("mode", trialBalanceMode);
        if (showAllAccounts) qs.set("includeAll", "1");
        return `/api/reports/trial-balance?${qs}`;
      }
      if (journalSubview === "conta" && ledgerAccountId) {
        qs.set("accountId", ledgerAccountId);
        return `/api/reports/ledger?${qs}`;
      }
      if (journalAccountId) qs.set("accountId", journalAccountId);
      return `/api/reports/journal?${qs}`;
    };

    return [
      { label: "Word (.docx)", href: baseQs("docx"), format: "docx" },
      { label: "PDF", href: baseQs("pdf"), format: "pdf", newTab: true },
      { label: "Excel (.xlsx)", href: baseQs("xlsx"), format: "xlsx" },
      { label: "CSV", href: baseQs("csv"), format: "csv" },
    ];
  }, [
    companyId,
    tab,
    fsExportItems,
    periodId,
    selectedYear,
    saftData,
    journalId,
    trialBalanceMode,
    showAllAccounts,
    journalSubview,
    ledgerAccountId,
    journalAccountId,
  ]);

  const handleFsExportItemsChange = useCallback((items: ExportMenuItem[]) => {
    setFsExportItems(items);
  }, []);

  return (
    <div ref={reportTopRef} className="space-y-5">
      {/* Cabeçalho único + Botão "Exportar" único */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A] dark:text-[#F1F5F9]">
            Relatórios
          </h1>
          <p className="text-sm text-[#5A6578] dark:text-[#94A3B8] mt-0.5">
            Consulte saldos, demonstrações financeiras, movimentos, entregas fiscais e alterações registadas.
          </p>
        </div>
        {exportItems.length > 0 ? (
          <div className="self-start shrink-0">
            <ExportMenuButton items={exportItems} />
          </div>
        ) : null}
      </div>

      {/* 6 separadores organizados por tarefa */}
      <div className="no-print border-b border-[#E0E3EB] dark:border-[#2A3447]">
        <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Secções de relatórios">
          {REPORT_TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => switchTab(id)}
              className={`px-3.5 py-2.5 text-[13px] font-medium border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                tab === id
                  ? "border-[#1A73E8] text-[#1A73E8] dark:border-[#60A5FA] dark:text-[#60A5FA]"
                  : "border-transparent text-[#5F6368] dark:text-[#94A3B8] hover:text-[#202124] dark:hover:text-[#F1F5F9]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Filtros principais: Empresa, Ano e Mês */}
      <div className="no-print rounded-xl border border-[#E5E1D7] dark:border-[#2A3447] bg-white dark:bg-[#111827] p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label htmlFor="rep-company" className="block text-xs font-medium text-slate-700 dark:text-[#CBD5E1] mb-1">
              Empresa
            </label>
            <select
              id="rep-company"
              aria-label="Empresa"
              value={companyId}
              onChange={(e) => {
                const cid = e.target.value;
                setCompanyId(cid);
                const defP = pickDefaultReportPeriod(periods, cid);
                if (defP) {
                  setPeriodId(defP.id);
                  setSelectedYear(Number(defP.startDate.slice(0, 4)));
                } else {
                  setPeriodId("");
                }
                setLedgerAccountId("");
                setJournalAccountId("");
                setJournalId("");
              }}
              className="w-full rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-3 py-2 text-sm text-[#17243A] dark:text-[#F1F5F9]"
            >
              {tab === "historico" ? (
                <option value="">Todas as empresas do escritório</option>
              ) : null}
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {tab !== "historico" ? (
            <>
              <div>
                <label htmlFor="rep-year" className="block text-xs font-medium text-slate-700 dark:text-[#CBD5E1] mb-1">
                  Ano
                </label>
                <select
                  id="rep-year"
                  aria-label="Ano"
                  value={selectedYear}
                  onChange={(e) => {
                    const nextYear = Number(e.target.value);
                    setSelectedYear(nextYear);
                    const yearPeriods = getPeriodsForYear(visibleCompanyPeriods, nextYear);
                    const defP = pickDefaultReportPeriod(yearPeriods);
                    setPeriodId(defP?.id ?? "");
                  }}
                  className="w-full rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-3 py-2 text-sm text-[#17243A] dark:text-[#F1F5F9]"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="rep-month" className="block text-xs font-medium text-slate-700 dark:text-[#CBD5E1] mb-1">
                  Mês
                </label>
                <select
                  id="rep-month"
                  aria-label="Mês"
                  value={periodId}
                  onChange={(e) => setPeriodId(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-3 py-2 text-sm text-[#17243A] dark:text-[#F1F5F9]"
                >
                  <option value="">Todo o ano ({selectedYear})</option>
                  {periodsInSelectedYear.map((p) => (
                    <option key={p.id} value={p.id}>
                      {formatPeriodMonthLabel(p)}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#ECE8DF] dark:border-[#1E293B]">
          <div>
            <label className="inline-flex items-center gap-2 text-xs text-[#4A576B] dark:text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={showArchivedMonths}
                onChange={(e) => setShowArchivedMonths(e.target.checked)}
                className="rounded border-[#DADCE0] accent-[#1A73E8]"
              />
              <span className="font-medium">Mostrar meses arquivados</span>
            </label>
            <p className="text-[11px] text-[#5F6368] dark:text-[#94A3B8] mt-0.5 pl-6">
              Inclui empresas arquivadas e períodos encerrados de anos anteriores.
            </p>
          </div>
        </div>
      </div>

      {loadError ? <LoadErrorBanner message={loadError} onRetry={loadReport} /> : null}

      {/* 1. BALANCETE */}
      {tab === "balancete" ? (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-3 px-1">
            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#17243A] dark:text-[#E2E8F0] cursor-pointer select-none">
              <button
                type="button"
                role="switch"
                aria-checked={showAllAccounts}
                onClick={() => setShowAllAccounts((v) => !v)}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  showAllAccounts ? "bg-[#1A73E8]" : "bg-[#CBD5E1] dark:bg-[#334155]"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    showAllAccounts ? "translate-x-4.5" : "translate-x-1"
                  }`}
                />
              </button>
              <span>Mostrar todas as contas</span>
              <span className="text-[11px] font-normal text-[#5F6368] dark:text-[#94A3B8]">
                ({showAllAccounts ? "inclui contas sem movimento" : "apenas contas com movimento ou saldo"})
              </span>
            </label>

            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="tb-view" className="text-[#5F6368] dark:text-[#94A3B8]">
                Visualização:
              </label>
              <select
                id="tb-view"
                value={trialBalanceMode}
                onChange={(e) => {
                  setTrialBalanceMode(e.target.value as "analytical" | "razao");
                  setExpandedRazaoCodes({});
                  setTrialData(null);
                }}
                className="rounded-lg border border-[#DCD6C8] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-2.5 py-1.5 text-xs text-[#17243A] dark:text-[#F1F5F9]"
              >
                <option value="analytical">Detalhada (subcontas)</option>
                <option value="razao">Resumida (contas principais)</option>
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] dark:border-[#2A3447] bg-white dark:bg-[#111827] overflow-hidden">
            {loading || !trialData ? (
              <div className="p-8 text-sm text-[#5A6578] dark:text-[#94A3B8]">A carregar…</div>
            ) : trialData.rows?.length === 0 ? (
              <div className="p-8 text-sm text-[#5A6578] dark:text-[#94A3B8]">
                Sem contas com movimento para o período seleccionado.
              </div>
            ) : (
              <>
                <div className="px-5 py-3 border-b border-[#ECE8DF] dark:border-[#1E293B] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#5A6578] dark:text-[#94A3B8]">
                    Clique numa conta para ver os lançamentos que a movimentaram.
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#F1F5F9] dark:bg-[#1E293B] px-2.5 py-0.5 text-[11px] text-[#475569] dark:text-[#CBD5E1]">
                      {trialData.rows.length} {trialData.rows.length === 1 ? "conta" : "contas"}
                    </span>
                    {trialData.totals?.isReconciled ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 px-2.5 py-0.5 font-semibold text-emerald-900 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Débitos iguais a créditos
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs sm:text-sm text-left">
                    <thead className="bg-[#FAF8F2] dark:bg-[#0F172A] text-[11px] uppercase text-[#5A6578] dark:text-[#94A3B8] border-b border-[#ECE8DF] dark:border-[#1E293B]">
                      <tr>
                        <th className="px-4 py-3">Conta</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Abertura Déb.</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Abertura Créd.</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Mov. Débito</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Mov. Crédito</th>
                        <th className="px-3 py-3 text-right whitespace-nowrap">Saldo Devedor</th>
                        <th className="px-4 py-3 text-right whitespace-nowrap">Saldo Credor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECE8DF] dark:divide-[#1E293B]">
                      {trialData.rows.map((r: any) => {
                        const hasSubs =
                          trialBalanceMode === "razao" &&
                          Array.isArray(r.subaccounts) &&
                          r.subaccounts.length > 0;
                        const isExpanded = Boolean(expandedRazaoCodes[r.code]);
                        return (
                          <React.Fragment key={r.accountId || r.code}>
                            <tr
                              onClick={() => openAccountMovements(r.accountId)}
                              className="hover:bg-[#FAF8F2]/70 dark:hover:bg-[#1E293B]/60 cursor-pointer"
                            >
                              <td className="px-4 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  {hasSubs ? (
                                    <button
                                      type="button"
                                      aria-label={isExpanded ? `Recolher ${r.code}` : `Expandir ${r.code}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setExpandedRazaoCodes((prev) => ({
                                          ...prev,
                                          [r.code]: !prev[r.code],
                                        }));
                                      }}
                                      className="p-0.5 rounded hover:bg-[#ECE8DF] dark:hover:bg-[#334155] text-[#5A6578] cursor-pointer shrink-0"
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
                                      openAccountMovements(r.accountId);
                                    }}
                                    className="text-left font-medium text-[#17243A] dark:text-[#F1F5F9] hover:text-[#0E8A73] dark:hover:text-[#5EEAD4] cursor-pointer"
                                  >
                                    <span className="font-mono font-semibold">{r.code}</span> — {r.name}
                                  </button>
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[#5A6578] dark:text-[#94A3B8]">
                                {r.openingDebitMinor > 0 ? formatKz(r.openingDebitMinor, { showCurrency: false }) : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[#5A6578] dark:text-[#94A3B8]">
                                {r.openingCreditMinor > 0 ? formatKz(r.openingCreditMinor, { showCurrency: false }) : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {r.periodDebitMinor > 0 ? formatKz(r.periodDebitMinor, { showCurrency: false }) : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {r.periodCreditMinor > 0 ? formatKz(r.periodCreditMinor, { showCurrency: false }) : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                                {r.closingDebitMinor > 0 ? formatKz(r.closingDebitMinor, { showCurrency: false }) : "—"}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                                {r.closingCreditMinor > 0 ? formatKz(r.closingCreditMinor, { showCurrency: false }) : "—"}
                              </td>
                            </tr>
                            {hasSubs && isExpanded
                              ? r.subaccounts.map((sub: any) => (
                                  <tr
                                    key={sub.accountId}
                                    onClick={() => openAccountMovements(sub.accountId)}
                                    className="bg-[#FAF8F2]/60 dark:bg-[#0F172A]/60 hover:bg-[#FAF8F2] dark:hover:bg-[#1E293B] text-xs cursor-pointer"
                                  >
                                    <td className="pl-11 pr-4 py-2 text-[#4A576B] dark:text-[#CBD5E1]">
                                      <span className="font-mono font-medium text-[#17243A] dark:text-[#F1F5F9]">
                                        {sub.code}
                                      </span>{" "}
                                      — {sub.name}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                      {sub.openingDebitMinor > 0 ? formatKz(sub.openingDebitMinor, { showCurrency: false }) : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                      {sub.openingCreditMinor > 0 ? formatKz(sub.openingCreditMinor, { showCurrency: false }) : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                      {sub.periodDebitMinor > 0 ? formatKz(sub.periodDebitMinor, { showCurrency: false }) : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                      {sub.periodCreditMinor > 0 ? formatKz(sub.periodCreditMinor, { showCurrency: false }) : "—"}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                      {sub.closingDebitMinor > 0 ? formatKz(sub.closingDebitMinor, { showCurrency: false }) : "—"}
                                    </td>
                                    <td className="px-4 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                      {sub.closingCreditMinor > 0 ? formatKz(sub.closingCreditMinor, { showCurrency: false }) : "—"}
                                    </td>
                                  </tr>
                                ))
                              : null}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-[#FAF8F2] dark:bg-[#0F172A] border-t border-[#E5E1D7] dark:border-[#2A3447] font-semibold">
                      <tr>
                        <td className="px-4 py-3 text-xs uppercase text-[#5A6578] dark:text-[#94A3B8] whitespace-nowrap">
                          Totais (Kz)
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
        </div>
      ) : null}

      {/* 2. DEMONSTRAÇÕES FINANCEIRAS (Balanço, DR, Fluxo de Caixa, Capital Próprio e Notas às Contas) */}
      {tab === "demonstracoes" && companyId ? (
        <FinancialStatementsPanel
          companyId={companyId}
          periodId={periodId}
          fiscalYear={periodId ? undefined : selectedYear}
          initialKind={urlKind}
          hideExportToolbar
          onExportItemsChange={handleFsExportItemsChange}
          onDrillDownAccount={(accId) => openAccountMovements(accId)}
        />
      ) : null}

      {/* 3. DIÁRIO E RAZÃO */}
      {tab === "diario-razao" ? (
        <div className="space-y-4">
          <div className="no-print rounded-xl border border-[#E5E1D7] dark:border-[#2A3447] bg-white dark:bg-[#111827] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[#DCD6C8] dark:border-[#334155] p-0.5 bg-[#FAF8F2] dark:bg-[#0F172A] text-xs">
                <button
                  type="button"
                  onClick={() => setJournalSubview("diario")}
                  className={`rounded-md px-3 py-1.5 font-medium cursor-pointer transition-colors ${
                    journalSubview === "diario"
                      ? "bg-white dark:bg-[#1E293B] text-[#17243A] dark:text-[#F1F5F9] shadow-xs"
                      : "text-[#5A6578] dark:text-[#94A3B8]"
                  }`}
                >
                  Lançamentos detalhados
                </button>
                <button
                  type="button"
                  onClick={() => setJournalSubview("conta")}
                  className={`rounded-md px-3 py-1.5 font-medium cursor-pointer transition-colors ${
                    journalSubview === "conta"
                      ? "bg-white dark:bg-[#1E293B] text-[#17243A] dark:text-[#F1F5F9] shadow-xs"
                      : "text-[#5A6578] dark:text-[#94A3B8]"
                  }`}
                >
                  Extracto por conta
                </button>
              </div>
              <span className="text-[11px] text-[#5F6368] dark:text-[#94A3B8]">
                Clique num lançamento para abrir o documento de origem.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div>
                <label htmlFor="dr-account" className="block font-medium text-slate-700 dark:text-[#CBD5E1] mb-1">
                  Conta
                </label>
                <select
                  id="dr-account"
                  value={journalSubview === "conta" ? ledgerAccountId : journalAccountId}
                  onChange={(e) =>
                    journalSubview === "conta"
                      ? setLedgerAccountId(e.target.value)
                      : setJournalAccountId(e.target.value)
                  }
                  className="w-full rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-2.5 py-2"
                >
                  {journalSubview === "diario" ? <option value="">Todas as contas</option> : null}
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="dr-search" className="block font-medium text-slate-700 dark:text-[#CBD5E1] mb-1">
                  Pesquisar conta ou texto
                </label>
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-[#5F6368] absolute left-2.5 top-2.5" aria-hidden="true" />
                  <input
                    id="dr-search"
                    type="text"
                    placeholder="Ex.: 34.5.6.1, IVA..."
                    value={searchAccountText}
                    onChange={(e) => setSearchAccountText(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] pl-8 pr-2.5 py-2"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="dr-from" className="block font-medium text-slate-700 dark:text-[#CBD5E1] mb-1">
                  Data de
                </label>
                <input
                  id="dr-from"
                  type="date"
                  value={searchDateFrom}
                  onChange={(e) => setSearchDateFrom(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-2.5 py-2"
                />
              </div>
              <div>
                <label htmlFor="dr-to" className="block font-medium text-slate-700 dark:text-[#CBD5E1] mb-1">
                  Data até
                </label>
                <input
                  id="dr-to"
                  type="date"
                  value={searchDateTo}
                  onChange={(e) => setSearchDateTo(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-2.5 py-2"
                />
              </div>
              <div>
                <label htmlFor="dr-amount" className="block font-medium text-slate-700 dark:text-[#CBD5E1] mb-1">
                  Valor exacto (Kz)
                </label>
                <input
                  id="dr-amount"
                  type="text"
                  placeholder="Ex.: 140000"
                  value={searchAmountKz}
                  onChange={(e) => setSearchAmountKz(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-2.5 py-2 font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <label htmlFor="dr-journal" className="text-[#5F6368] dark:text-[#94A3B8]">
                  Diário:
                </label>
                <select
                  id="dr-journal"
                  value={journalId}
                  onChange={(e) => setJournalId(e.target.value)}
                  className="rounded-lg border border-[#E5E1D7] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-2.5 py-1.5"
                >
                  <option value="">Todos os diários</option>
                  {journals.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.code} — {j.name}
                    </option>
                  ))}
                </select>
              </div>
              {(searchAccountText || searchDateFrom || searchDateTo || searchAmountKz) ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchAccountText("");
                    setSearchDateFrom("");
                    setSearchDateTo("");
                    setSearchAmountKz("");
                  }}
                  className="text-[#1A73E8] hover:underline font-medium cursor-pointer"
                >
                  Limpar filtros de pesquisa
                </button>
              ) : null}
            </div>
          </div>

          {journalSubview === "conta" ? (
            <div className="rounded-xl border border-[#E5E1D7] dark:border-[#2A3447] bg-white dark:bg-[#111827] overflow-hidden">
              {loading || !ledgerData || !ledgerData.account ? (
                <div className="p-8 text-sm text-[#5A6578] dark:text-[#94A3B8]">A carregar…</div>
              ) : (
                <>
                  <div className="px-5 py-3.5 border-b border-[#ECE8DF] dark:border-[#1E293B] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-semibold text-sm">{ledgerData.account.code}</span>{" "}
                      <span className="font-semibold text-sm">{ledgerData.account.name}</span>
                      {ledgerData.periodName ? (
                        <span className="text-[#5A6578] dark:text-[#94A3B8] ml-2">· {ledgerData.periodName}</span>
                      ) : null}
                    </div>
                    <div className="tabular-nums text-[#4A576B] dark:text-[#CBD5E1]">
                      Abertura: <strong>{formatKz(ledgerData.opening.netMinor, { signed: true })}</strong> · Final:{" "}
                      <strong>{formatKz(ledgerData.totals.closingNetMinor, { signed: true })}</strong>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-[#FAF8F2] dark:bg-[#0F172A] text-xs uppercase text-[#5A6578] dark:text-[#94A3B8] border-b border-[#ECE8DF] dark:border-[#1E293B]">
                        <tr>
                          <th className="px-4 py-3">Data</th>
                          <th className="px-3 py-3">Lançamento</th>
                          <th className="px-3 py-3">Descrição</th>
                          <th className="px-3 py-3">Documento de origem</th>
                          <th className="px-3 py-3 text-right whitespace-nowrap">Débito</th>
                          <th className="px-3 py-3 text-right whitespace-nowrap">Crédito</th>
                          <th className="px-4 py-3 text-right whitespace-nowrap">Saldo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECE8DF] dark:divide-[#1E293B]">
                        <tr className="bg-[#FAF8F2]/50 dark:bg-[#0F172A]/50 text-xs italic text-[#5A6578]">
                          <td colSpan={4} className="px-4 py-2.5">
                            Saldo de abertura
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {ledgerData.opening.debitMinor > 0 ? formatKz(ledgerData.opening.debitMinor) : "—"}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {ledgerData.opening.creditMinor > 0 ? formatKz(ledgerData.opening.creditMinor) : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                            {formatKz(ledgerData.opening.netMinor)}
                          </td>
                        </tr>
                        {filteredLedgerMovements.map((m: any) => {
                          const targetHref = m.sourceDocumentNumber
                            ? `/documentos?companyId=${companyId}&search=${encodeURIComponent(m.sourceDocumentNumber)}`
                            : `/lancamentos/${m.entryId}`;
                          return (
                            <tr
                              key={m.lineId}
                              onClick={() => router.push(targetHref)}
                              className="hover:bg-[#FAF8F2]/60 dark:hover:bg-[#1E293B]/60 cursor-pointer"
                            >
                              <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDateAO(m.entryDate)}</td>
                              <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                                <Link
                                  href={`/lancamentos/${m.entryId}`}
                                  className="font-mono text-xs font-semibold text-[#0E8A73] dark:text-[#5EEAD4] hover:underline"
                                >
                                  #{m.entryNumber} ({m.journalCode})
                                </Link>
                              </td>
                              <td className="px-3 py-2.5 text-xs">
                                <div className="font-medium text-[#17243A] dark:text-[#F1F5F9]">
                                  {sanitizeEntryDescriptionForDisplay(m.entryDescription || m.lineDescription)}
                                </div>
                                {m.entryDescription && m.lineDescription && sanitizeEntryDescriptionForDisplay(m.lineDescription) !== sanitizeEntryDescriptionForDisplay(m.entryDescription) ? (
                                  <div className="text-[11px] text-[#5F6368] dark:text-[#94A3B8]">
                                    {sanitizeEntryDescriptionForDisplay(m.lineDescription)}
                                  </div>
                                ) : null}
                              </td>
                              <td className="px-3 py-2.5 text-xs" onClick={(e) => e.stopPropagation()}>
                                {m.sourceDocumentNumber ? (
                                  <Link
                                    href={`/documentos?companyId=${companyId}&search=${encodeURIComponent(m.sourceDocumentNumber)}`}
                                    className="inline-flex items-center gap-1 text-[#1A73E8] dark:text-[#60A5FA] hover:underline font-medium"
                                  >
                                    {m.sourceDocumentType} {m.sourceDocumentNumber}
                                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                  </Link>
                                ) : (
                                  <span className="text-[#94A3B8]">—</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {m.debitMinor > 0 ? formatKz(m.debitMinor) : "—"}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {m.creditMinor > 0 ? formatKz(m.creditMinor) : "—"}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                                {formatKz(m.runningBalanceMinor)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#E5E1D7] dark:border-[#2A3447] bg-white dark:bg-[#111827] overflow-x-auto">
              {loading || !journalData ? (
                <div className="p-8 text-sm text-[#5A6578] dark:text-[#94A3B8]">A carregar…</div>
              ) : filteredJournalRows.length === 0 ? (
                <div className="p-8 text-sm text-[#5A6578] dark:text-[#94A3B8]">
                  Nenhum lançamento corresponde aos filtros seleccionados.
                </div>
              ) : (
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#FAF8F2] dark:bg-[#0F172A] text-xs uppercase text-[#5A6578] dark:text-[#94A3B8] border-b border-[#ECE8DF] dark:border-[#1E293B]">
                    <tr>
                      <th className="px-4 py-3">Data</th>
                      <th className="px-3 py-3">Lanç.</th>
                      <th className="px-3 py-3">Conta</th>
                      <th className="px-3 py-3">Descrição</th>
                      <th className="px-3 py-3">Documento de origem</th>
                      <th className="px-3 py-3">Estado</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Débito</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">Crédito</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE8DF] dark:divide-[#1E293B]">
                    {filteredJournalRows.map((r: any) => {
                      const targetHref = r.sourceDocumentNumber
                        ? `/documentos?companyId=${companyId}&search=${encodeURIComponent(r.sourceDocumentNumber)}`
                        : `/lancamentos/${r.entryId}`;
                      return (
                        <tr
                          key={r.lineId}
                          onClick={() => router.push(targetHref)}
                          className="hover:bg-[#FAF8F2]/60 dark:hover:bg-[#1E293B]/60 cursor-pointer"
                        >
                          <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDateAO(r.entryDate)}</td>
                          <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                            <Link
                              href={`/lancamentos/${r.entryId}`}
                              className="font-mono text-xs font-semibold text-[#0E8A73] dark:text-[#5EEAD4] hover:underline"
                            >
                              #{r.entryNumber}
                            </Link>
                          </td>
                          <td className="px-3 py-2.5 text-xs">
                            <span className="font-mono font-semibold">{r.accountCode}</span> — {r.accountName}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-[#4A576B] dark:text-[#CBD5E1]">
                            <div className="font-medium text-[#17243A] dark:text-[#F1F5F9]">
                              {sanitizeEntryDescriptionForDisplay(r.entryDescription || r.lineDescription)}
                            </div>
                            {r.entryDescription && r.lineDescription && sanitizeEntryDescriptionForDisplay(r.lineDescription) !== sanitizeEntryDescriptionForDisplay(r.entryDescription) ? (
                              <div className="text-[11px] text-[#5F6368] dark:text-[#94A3B8]">
                                {sanitizeEntryDescriptionForDisplay(r.lineDescription)}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5 text-xs" onClick={(e) => e.stopPropagation()}>
                            {r.sourceDocumentNumber ? (
                              <Link
                                href={`/documentos?companyId=${companyId}&search=${encodeURIComponent(r.sourceDocumentNumber)}`}
                                className="inline-flex items-center gap-1 text-[#1A73E8] dark:text-[#60A5FA] hover:underline font-medium"
                              >
                                {r.sourceDocumentType} {r.sourceDocumentNumber}
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </Link>
                            ) : (
                              <span className="text-[#94A3B8]">—</span>
                            )}
                          </td>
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
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-[#FAF8F2] dark:bg-[#0F172A] border-t border-[#E5E1D7] dark:border-[#2A3447] font-semibold">
                    <tr>
                      <td colSpan={6} className="px-4 py-3 text-right text-xs uppercase text-[#5A6578] dark:text-[#94A3B8]">
                        Totais
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatKz(filteredJournalRows.reduce((s, r) => s + Number(r.debitMinor), 0))}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatKz(filteredJournalRows.reduce((s, r) => s + Number(r.creditMinor), 0))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* 4. ENTREGAS À AGT */}
      {tab === "entregas-agt" ? (
        <div className="rounded-xl border border-[#E5E1D7] dark:border-[#2A3447] bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#17243A] dark:text-[#F1F5F9] flex items-center gap-2">
                <FileCode2 className="h-5 w-5 text-[#16B89A]" aria-hidden="true" />
                Ficheiro SAF-T (AO) para entrega à AGT
              </h2>
              <p className="text-xs text-[#5A6578] dark:text-[#94A3B8] mt-0.5">
                Gere, valide e exporte o ficheiro oficial de contabilidade para submissão no Portal do Contribuinte.
              </p>
            </div>
            <Link
              href={`/escritorio?tab=calendario${companyId ? `&companyId=${companyId}` : ""}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#DCD6C8] dark:border-[#334155] bg-white dark:bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-[#17243A] dark:text-[#E2E8F0] hover:bg-[#FAF8F2] dark:hover:bg-[#1E293B] whitespace-nowrap self-start"
            >
              <Calendar className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
              Abrir Calendário Fiscal
            </Link>
          </div>

          {loading || !saftData ? (
            <div className="text-sm text-[#5A6578] dark:text-[#94A3B8] py-4">A carregar…</div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold ${
                    saftData.ok
                      ? "bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-300"
                      : "bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-900 dark:text-rose-300"
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {saftData.ok
                    ? "Validado — pronto a exportar no botão Exportar"
                    : "Com erros que impedem a exportação"}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">Intervalo</div>
                  <div className="font-semibold text-[#17243A] dark:text-[#F1F5F9]">
                    {formatDateAO(saftData.summary.startDate)} → {formatDateAO(saftData.summary.endDate)}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">Contas / Terceiros</div>
                  <div className="font-semibold text-[#17243A] dark:text-[#F1F5F9]">
                    {saftData.summary.accountsCount} / {(saftData.summary.customersCount ?? 0) + (saftData.summary.suppliersCount ?? 0)}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">Lançamentos</div>
                  <div className="font-semibold text-[#17243A] dark:text-[#F1F5F9]">
                    {saftData.summary.entriesCount}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">Total Débito / Crédito</div>
                  <div className="font-semibold text-[#17243A] dark:text-[#F1F5F9]">
                    {formatKz(saftData.summary.totalDebitMinor)}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">N.º Validação AGT</div>
                  <div className="font-mono font-semibold text-[#17243A] dark:text-[#F1F5F9]">
                    {saftData.summary.softwareValidationNumber}
                  </div>
                </div>
              </div>

              {saftData.errors?.length > 0 ? (
                <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-rose-900 dark:text-rose-200 space-y-1">
                  <div className="font-semibold">Erros a corrigir antes de exportar:</div>
                  <ul className="list-disc pl-5">
                    {saftData.errors.map((e: string, i: number) => (
                      <li key={i}>{sanitizeSaftNoticeForUi(e)}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {saftData.warnings?.length > 0 ? (
                <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-amber-950 dark:text-amber-200 space-y-1">
                  <div className="font-semibold">Avisos antes de submeter no Portal do Contribuinte:</div>
                  <ul className="list-disc pl-5">
                    {saftData.warnings.map((w: string, i: number) => (
                      <li key={i}>{sanitizeSaftNoticeForUi(w)}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* 5. NORMAS IAS/IFRS */}
      {tab === "normas-ifrs" && companyId ? (
        <IfrsAngolaPanel
          companyId={companyId}
          periodId={periodId}
          fiscalYear={periodId ? undefined : selectedYear}
          hideExportToolbar
        />
      ) : null}

      {/* 6. HISTÓRICO DE ALTERAÇÕES */}
      {tab === "historico" ? (
        <div className="rounded-xl border border-[#E5E1D7] dark:border-[#2A3447] bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#ECE8DF] dark:border-[#1E293B] flex items-center gap-2 text-sm font-semibold text-[#17243A] dark:text-[#F1F5F9]">
            <History className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
            Histórico de alterações
          </div>
          {loading ? (
            <div className="p-8 text-sm text-[#5A6578] dark:text-[#94A3B8]">A carregar…</div>
          ) : auditLogs.length === 0 ? (
            <div className="p-8 text-sm text-[#5A6578] dark:text-[#94A3B8]">
              Sem alterações registadas para esta selecção.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left">
                <thead className="bg-[#FAF8F2] dark:bg-[#0F172A] text-[11px] uppercase text-[#5A6578] dark:text-[#94A3B8] border-b border-[#ECE8DF] dark:border-[#1E293B]">
                  <tr>
                    <th className="px-4 py-3">Acção</th>
                    <th className="px-4 py-3">Empresa</th>
                    <th className="px-4 py-3">Utilizador</th>
                    <th className="px-4 py-3 whitespace-nowrap">Data e hora</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Detalhe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE8DF] dark:divide-[#1E293B]">
                  {auditLogs.map((a) => {
                    const isOpen = Boolean(expandedAuditIds[a.id]);
                    return (
                      <React.Fragment key={a.id}>
                        <tr className="hover:bg-[#FAF8F2]/60 dark:hover:bg-[#1E293B]/60">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="font-medium text-[#17243A] dark:text-[#F1F5F9]">
                              {formatAuditActionLabel(a.action)}
                            </span>
                            <span className="ml-2 text-[11px] text-[#5F6368] dark:text-[#94A3B8]">
                              {formatAuditEntityLabel(a.entityType)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-[#4A576B] dark:text-[#CBD5E1] whitespace-nowrap">
                            {a.companyId ? companyNameById.get(a.companyId) ?? "Empresa" : "Escritório"}
                          </td>
                          <td className="px-4 py-3 text-xs font-medium text-[#17243A] dark:text-[#E2E8F0] whitespace-nowrap">
                            {a.actorName || "Utilizador"}
                          </td>
                          <td className="px-4 py-3 text-xs text-[#5A6578] dark:text-[#94A3B8] whitespace-nowrap tabular-nums">
                            {formatDateTimeAO(a.createdAt)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              onClick={() =>
                                setExpandedAuditIds((prev) => ({
                                  ...prev,
                                  [a.id]: !prev[a.id],
                                }))
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-[#DCD6C8] dark:border-[#334155] px-2.5 py-1 text-[11px] font-medium text-[#17243A] dark:text-[#E2E8F0] hover:bg-[#FAF8F2] dark:hover:bg-[#1E293B] cursor-pointer"
                            >
                              {isOpen ? (
                                <ChevronDown className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-3 w-3" aria-hidden="true" />
                              )}
                              {isOpen ? "Ocultar" : "Ver detalhe"}
                            </button>
                          </td>
                        </tr>
                        {isOpen ? (
                          <tr className="bg-[#FAF8F2]/70 dark:bg-[#0F172A]/70">
                            <td colSpan={5} className="px-4 py-3 text-xs text-[#4A576B] dark:text-[#CBD5E1]">
                              {sanitizeAuditSummary(a.summary)}
                            </td>
                          </tr>
                        ) : null}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function RelatoriosPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578] dark:text-[#94A3B8]">A carregar…</div>}>
      <RelatoriosInner />
    </Suspense>
  );
}
