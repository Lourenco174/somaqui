"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  BookOpen,
  Briefcase,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Landmark,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Printer,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { LoadErrorBanner } from "@/components/load-error-banner";
import {
  ACTIVE_COMPANY_EVENT,
  getStoredCompanyId,
} from "@/lib/active-company";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import type { PrintCenterData } from "@/services/print-center-service";

interface CompanyOpt {
  id: string;
  name: string;
  nif?: string;
  status?: string;
}

interface ActiveDocument {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  category: string;
  pdfInlineUrl: string;
  pdfDownloadUrl: string;
  docxUrl?: string;
  xlsxUrl?: string;
  csvUrl?: string;
  optionsMode?:
    | "statement"
    | "notes"
    | "full_package"
    | "ledger"
    | "journal"
    | "close_variant"
    | "tb_variant"
    | "none";
  metaRef?: {
    kind: "monthly" | "annual";
    periodId?: string;
    periodName?: string;
    fiscalYear?: number;
    statusBadge?: string;
  };
}

type LeftTab = "processed" | "catalog";

type CatalogStatementId =
  | "full_package"
  | "balance_sheet"
  | "income_nature"
  | "income_function"
  | "cash_flow_indirect"
  | "cash_flow_direct"
  | "equity_changes"
  | "notes"
  | "comparative_tb"
  | "ifrs_compliance";

function PrintCenterInner() {
  const searchParams = useSearchParams();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const [companies, setCompanies] = useState<CompanyOpt[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [companyId, setCompanyId] = useState<string>(searchParams.get("companyId") ?? "");

  const [printData, setPrintData] = useState<PrintCenterData | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>(
    searchParams.get("periodId") ?? ""
  );
  const [leftTab, setLeftTab] = useState<LeftTab>("processed");
  const [hasInitializedTab, setHasInitializedTab] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Opções contextuais do documento seleccionado
  const [reportVariant, setReportVariant] = useState<"detailed" | "summary">("detailed");
  const [unit, setUnit] = useState<"AOA" | "THOUSANDS">("AOA");
  const [framework, setFramework] = useState<"PGCA" | "PGCA_IFRS">("PGCA");
  const [filterMode, setFilterMode] = useState<"ALL" | "ACTIVE" | "MATERIAL">("ALL");
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [selectedJournalId, setSelectedJournalId] = useState<string>("");

  // Documento activo na pré-visualização
  const [activeDoc, setActiveDoc] = useState<ActiveDocument | null>(null);
  const [activeDocKey, setActiveDocKey] = useState<string>("");
  const [previewNonce, setPreviewNonce] = useState(0);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const activeBlobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, []);

  // Carregar lista de empresas
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const statusParam = includeArchived ? "ALL" : "ACTIVE";
        const json = await apiFetchJson<{ companies?: CompanyOpt[] }>(
          `/api/companies?status=${statusParam}`
        );
        if (!active) return;
        const list = json.companies ?? [];
        setCompanies(list);

        const storedId = getStoredCompanyId();
        setCompanyId((prev) => {
          if (prev && list.some((c) => c.id === prev)) return prev;
          if (storedId && list.some((c) => c.id === storedId)) return storedId;
          return list[0]?.id ?? "";
        });
      } catch (err) {
        if (active) {
          setMetaError(
            err instanceof Error ? err.message : "Erro ao carregar lista de empresas."
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [includeArchived]);

  // Sincronizar com selector global "Trocar empresa"
  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setCompanyId(nextId);
      setSelectedPeriodId("");
      setSelectedAccountId("");
      setSelectedJournalId("");
      setActiveDoc(null);
      setActiveDocKey("");
      setHasInitializedTab(false);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, []);

  // Carregar metadados e relatórios processados da empresa
  const loadPrintCenter = useCallback(async (cid: string) => {
    if (!cid) {
      setPrintData(null);
      return;
    }
    setLoadingMeta(true);
    setMetaError(null);
    try {
      const data = await apiFetchJson<PrintCenterData>(
        `/api/reports/print-center?companyId=${encodeURIComponent(cid)}`
      );
      setPrintData(data);

      const defaultYear =
        data.fiscalYears[0]?.year ?? new Date().getFullYear();
      setSelectedYear((prev) =>
        data.fiscalYears.some((y) => y.year === prev) ? prev : defaultYear
      );

      setSelectedPeriodId((prev) => {
        if (prev && data.periods.some((p) => p.id === prev)) return prev;
        // Preferir último período fechado ou mais recente com movimentos
        const firstClosed = data.periods.find((p) => p.status === "CLOSED");
        const firstWithEntries = data.periods.find((p) => p.postedEntriesCount > 0);
        return firstClosed?.id ?? firstWithEntries?.id ?? data.periods[0]?.id ?? "";
      });

      setSelectedAccountId((prev) => {
        if (prev && data.accounts.some((a) => a.id === prev)) return prev;
        return data.accounts[0]?.id ?? "";
      });

      setSelectedJournalId((prev) =>
        prev && data.journals.some((j) => j.id === prev) ? prev : ""
      );

      const totalProcessedCount =
        data.processed.monthlyCloses.length +
        data.processed.annualCloses.length +
        data.processed.payrollRuns.length +
        data.processed.industrialTaxFilings.length +
        data.processed.savedNotes.length +
        data.processed.withholdings.length +
        (data.processed.fixedAssets.count > 0 ? 1 : 0);

      setHasInitializedTab((wasInit) => {
        if (!wasInit) {
          setLeftTab(totalProcessedCount > 0 ? "processed" : "catalog");
        }
        return true;
      });
    } catch (err) {
      setMetaError(
        err instanceof Error
          ? err.message
          : "Erro ao carregar os relatórios da empresa."
      );
    } finally {
      setLoadingMeta(false);
    }
  }, []);

  useEffect(() => {
    if (companyId) {
      loadPrintCenter(companyId);
    }
  }, [companyId, loadPrintCenter]);

  const totalProcessed = useMemo(() => {
    if (!printData) return 0;
    return (
      printData.processed.monthlyCloses.length +
      printData.processed.annualCloses.length +
      printData.processed.payrollRuns.length +
      printData.processed.industrialTaxFilings.length +
      printData.processed.savedNotes.length +
      printData.processed.withholdings.length +
      (printData.processed.fixedAssets.count > 0 ? 1 : 0)
    );
  }, [printData]);

  const selectedPeriod = useMemo(
    () => printData?.periods.find((p) => p.id === selectedPeriodId) ?? null,
    [printData, selectedPeriodId]
  );

  // Construtores de URLs oficiais
  const buildStatementDoc = useCallback(
    (
      statement: CatalogStatementId,
      title: string,
      subtitle: string,
      category: string,
      override?: { periodId?: string; fiscalYear?: number; badge?: string }
    ): ActiveDocument => {
      const pid = override?.periodId !== undefined ? override.periodId : selectedPeriodId;
      const yr = override?.fiscalYear ?? selectedYear;
      const qs = new URLSearchParams();
      qs.set("companyId", companyId);
      if (pid) qs.set("periodId", pid);
      if (yr) qs.set("fiscalYear", String(yr));
      qs.set("statement", statement);
      if (
        statement === "balance_sheet" ||
        statement === "income_nature" ||
        statement === "income_function" ||
        statement === "cash_flow_indirect" ||
        statement === "cash_flow_direct" ||
        statement === "equity_changes" ||
        statement === "ifrs_compliance" ||
        statement === "full_package"
      ) {
        qs.set("unit", unit);
      }
      if (statement === "notes" || statement === "full_package") {
        qs.set("framework", framework);
        qs.set("filterMode", filterMode);
      }
      const base = `/api/reports/financial-statements?${qs.toString()}`;
      const optionsMode: ActiveDocument["optionsMode"] =
        statement === "notes"
          ? "notes"
          : statement === "full_package"
          ? "full_package"
          : statement === "comparative_tb"
          ? "none"
          : "statement";

      return {
        id: `stmt-${statement}-${pid || "all"}-${yr}`,
        title,
        subtitle,
        badge: override?.badge,
        category,
        pdfInlineUrl: `${base}&format=pdf&inline=1`,
        pdfDownloadUrl: `${base}&format=pdf`,
        docxUrl: `${base}&format=docx`,
        xlsxUrl: `${base}&format=xlsx`,
        csvUrl: statement === "full_package" ? undefined : `${base}&format=csv`,
        optionsMode,
      };
    },
    [companyId, selectedPeriodId, selectedYear, unit, framework, filterMode]
  );

  const buildMonthlyCloseDoc = useCallback(
    (
      periodId: string,
      periodName: string,
      badge?: string,
      variantOverride?: "detailed" | "summary"
    ): ActiveDocument => {
      const variant = variantOverride ?? reportVariant;
      const isSummary = variant === "summary";
      const base = `/api/close/monthly?companyId=${encodeURIComponent(
        companyId
      )}&periodId=${encodeURIComponent(periodId)}`;
      return {
        id: `monthly-${periodId}-${variant}`,
        title: `Relatório ${isSummary ? "Resumido" : "Detalhado"} de Fecho Mensal — ${periodName}`,
        subtitle: isSummary
          ? "KPIs, Checklist, DR, Balanço, DFC, Situação Fiscal e Assinaturas"
          : "Pacote completo com KPIs, DR, Balanço, DFC, IVA, Folha, Balancete, Lançamentos e Auditoria",
        badge: badge ? `${badge} · ${isSummary ? "Resumido" : "Detalhado"}` : isSummary ? "Resumido" : "Detalhado",
        category: "Fechos & Gestão",
        pdfInlineUrl: `${base}&format=pdf&variant=${variant}`,
        pdfDownloadUrl: `${base}&format=pdf&variant=${variant}&download=1`,
        docxUrl: `${base}&format=docx&variant=${variant}`,
        xlsxUrl: `${base}&format=xlsx`,
        optionsMode: "close_variant",
        metaRef: {
          kind: "monthly",
          periodId,
          periodName,
          statusBadge: badge,
        },
      };
    },
    [companyId, reportVariant]
  );

  const buildAnnualCloseDoc = useCallback(
    (
      fiscalYear: number,
      badge?: string,
      variantOverride?: "detailed" | "summary"
    ): ActiveDocument => {
      const variant = variantOverride ?? reportVariant;
      const isSummary = variant === "summary";
      const base = `/api/close/annual?companyId=${encodeURIComponent(
        companyId
      )}&fiscalYear=${fiscalYear}`;
      return {
        id: `annual-${fiscalYear}-${variant}`,
        title: `Relatório ${isSummary ? "Resumido" : "Detalhado"} de Fecho Anual — Exercício ${fiscalYear}`,
        subtitle: isSummary
          ? "KPIs, DR N vs N-1, Balanço, DFC, Evolução Mensal, Apuramento Fiscal, Checklist e Assinaturas"
          : "Dossiê completo com DR N vs N-1, Balanço, DFC, Balancete Anual, Contas Abertas e Auditoria",
        badge: badge ? `${badge} · ${isSummary ? "Resumido" : "Detalhado"}` : isSummary ? "Resumido" : "Detalhado",
        category: "Fechos & Gestão",
        pdfInlineUrl: `${base}&format=pdf&variant=${variant}`,
        pdfDownloadUrl: `${base}&format=pdf&variant=${variant}&download=1`,
        docxUrl: `${base}&format=docx&variant=${variant}`,
        xlsxUrl: `${base}&format=xlsx`,
        optionsMode: "close_variant",
        metaRef: {
          kind: "annual",
          fiscalYear,
          statusBadge: badge,
        },
      };
    },
    [companyId, reportVariant]
  );

  const buildPayrollDoc = useCallback(
    (
      runId: string,
      periodName: string,
      pdfMode: "MAPA_IRT_INSS" | "RECIBOS" | "MODELO_2",
      status: string
    ): ActiveDocument => {
      const labels: Record<typeof pdfMode, { title: string; sub: string }> = {
        MAPA_IRT_INSS: {
          title: `Folha Salarial — Mapa IRT & INSS (${periodName})`,
          sub: "Salários base, subsídios, descontos INSS (3%/8%) e IRT retido",
        },
        RECIBOS: {
          title: `Recibos de Vencimento — ${periodName}`,
          sub: "Recibos individuais prontos para impressão e entrega aos trabalhadores",
        },
        MODELO_2: {
          title: `Modelo 2 IRT — ${periodName}`,
          sub: "Resumo de retenções de IRT para submissão à AGT",
        },
      };
      const base = `/api/fiscal/payroll?runId=${encodeURIComponent(runId)}`;
      return {
        id: `payroll-${runId}-${pdfMode}`,
        title: labels[pdfMode].title,
        subtitle: labels[pdfMode].sub,
        badge: status === "POSTED" || status === "APPROVED" ? "Processada" : "Rascunho",
        category: "Folha Salarial",
        pdfInlineUrl: `${base}&pdfMode=${pdfMode}`,
        pdfDownloadUrl: `${base}&pdfMode=${pdfMode}&download=1`,
        xlsxUrl: `${base}&format=xlsx`,
        optionsMode: "none",
      };
    },
    []
  );

  const buildIndustrialTaxDoc = useCallback(
    (fiscalYear: number, badge?: string): ActiveDocument => {
      const base = `/api/fiscal/industrial-tax?companyId=${encodeURIComponent(
        companyId
      )}&fiscalYear=${fiscalYear}`;
      return {
        id: `indtax-${fiscalYear}`,
        title: `Imposto Industrial — Modelo 1 (${fiscalYear})`,
        subtitle: "Apuramento anual, acréscimos/deduções, prejuízos fiscais e crédito 6,5%",
        badge,
        category: "Mapas Fiscais (AGT)",
        pdfInlineUrl: `${base}&format=pdf`,
        pdfDownloadUrl: `${base}&format=pdf&download=1`,
        xlsxUrl: `${base}&format=xlsx`,
        optionsMode: "none",
      };
    },
    [companyId]
  );

  const buildWithholdingsDoc = useCallback(
    (periodId: string, periodName: string, badge?: string): ActiveDocument => {
      const qs = new URLSearchParams({ companyId });
      if (periodId) qs.set("periodId", periodId);
      const base = `/api/fiscal/withholdings?${qs.toString()}`;
      return {
        id: `wh-${periodId || "all"}`,
        title: `Mapa de Retenções na Fonte — ${periodName}`,
        subtitle: "Retenções II 6,5%, IP, IAC, Imposto de Selo e IVA cativo",
        badge,
        category: "Mapas Fiscais (AGT)",
        pdfInlineUrl: `${base}&format=pdf&inline=1`,
        pdfDownloadUrl: `${base}&format=pdf`,
        xlsxUrl: `${base}&format=xlsx`,
        optionsMode: "none",
      };
    },
    [companyId]
  );

  const buildFixedAssetsDoc = useCallback(
    (badge?: string): ActiveDocument => {
      const base = `/api/fiscal/fixed-assets?companyId=${encodeURIComponent(companyId)}`;
      return {
        id: "fixed-assets",
        title: "Mapa de Activos Fixos e Amortizações (DP 207/15)",
        subtitle: "Custos de aquisição, taxas fiscais máximas, amortizações acumuladas e valor líquido",
        badge,
        category: "Mapas Fiscais (AGT)",
        pdfInlineUrl: `${base}&format=pdf&inline=1`,
        pdfDownloadUrl: `${base}&format=pdf`,
        xlsxUrl: `${base}&format=xlsx`,
        optionsMode: "none",
      };
    },
    [companyId]
  );

  const buildVatDoc = useCallback(
    (periodId: string, periodName: string): ActiveDocument => {
      const base = `/api/fiscal/vat?companyId=${encodeURIComponent(
        companyId
      )}&periodId=${encodeURIComponent(periodId)}`;
      return {
        id: `vat-${periodId}`,
        title: `Declaração Periódica de IVA — Modelo 7 (${periodName})`,
        subtitle: "Mapa de apuramento (34.5.1 / 34.5.2 / 34.5.3 / cativo / pro-rata)",
        category: "Mapas Fiscais (AGT)",
        pdfInlineUrl: `${base}&format=pdf`,
        pdfDownloadUrl: `${base}&format=pdf&download=1`,
        xlsxUrl: `${base}&format=xlsx`,
        optionsMode: "none",
      };
    },
    [companyId]
  );

  const buildTrialBalanceDoc = useCallback(
    (mode: "analytical" | "razao"): ActiveDocument => {
      const qs = new URLSearchParams({ companyId, mode });
      if (selectedPeriodId) qs.set("periodId", selectedPeriodId);
      if (selectedYear) qs.set("fiscalYear", String(selectedYear));
      const base = `/api/reports/trial-balance?${qs.toString()}`;
      const periodLbl = selectedPeriod?.name ?? `Exercício ${selectedYear}`;
      return {
        id: `tb-${mode}-${selectedPeriodId || "all"}-${selectedYear}`,
        title:
          mode === "razao"
            ? `Balancete do Razão (2 dígitos) — ${periodLbl}`
            : `Balancete Analítico de Verificação — ${periodLbl}`,
        subtitle:
          mode === "razao"
            ? "Agregação PGCA nas contas principais de 2 dígitos"
            : "Saldos de abertura, movimentos e saldos finais por subconta",
        category: "Livros & Balancetes",
        pdfInlineUrl: `${base}&format=pdf`,
        pdfDownloadUrl: `${base}&format=pdf&download=1`,
        docxUrl: `${base}&format=docx`,
        xlsxUrl: `${base}&format=xlsx`,
        csvUrl: `${base}&format=csv`,
        optionsMode: "tb_variant",
      };
    },
    [companyId, selectedPeriodId, selectedPeriod, selectedYear]
  );

  const buildLedgerDoc = useCallback((): ActiveDocument | null => {
    const accId = selectedAccountId || printData?.accounts[0]?.id || "";
    if (!accId) return null;
    const acc = printData?.accounts.find((a) => a.id === accId);
    const qs = new URLSearchParams({ companyId, accountId: accId });
    if (selectedPeriodId) qs.set("periodId", selectedPeriodId);
    const base = `/api/reports/ledger?${qs.toString()}`;
    return {
      id: `ledger-${accId}-${selectedPeriodId || "all"}`,
      title: `Extracto de Razão — ${acc ? `${acc.code} ${acc.name}` : "Conta"}`,
      subtitle: selectedPeriod ? `Período: ${selectedPeriod.name}` : "Todos os períodos",
      category: "Livros & Balancetes",
      pdfInlineUrl: `${base}&format=pdf`,
      pdfDownloadUrl: `${base}&format=pdf&download=1`,
      docxUrl: `${base}&format=docx`,
      xlsxUrl: `${base}&format=xlsx`,
      csvUrl: `${base}&format=csv`,
      optionsMode: "ledger",
    };
  }, [companyId, selectedAccountId, selectedPeriodId, selectedPeriod, printData]);

  const buildJournalDoc = useCallback((): ActiveDocument => {
    const qs = new URLSearchParams({ companyId });
    if (selectedPeriodId) qs.set("periodId", selectedPeriodId);
    if (selectedJournalId) qs.set("journalId", selectedJournalId);
    const base = `/api/reports/journal?${qs.toString()}`;
    const j = printData?.journals.find((x) => x.id === selectedJournalId);
    return {
      id: `journal-${selectedPeriodId || "all"}-${selectedJournalId || "all"}`,
      title: `Diário Geral de Lançamentos${j ? ` — ${j.code} ${j.name}` : ""}`,
      subtitle: selectedPeriod ? `Período: ${selectedPeriod.name}` : "Todos os períodos",
      category: "Livros & Balancetes",
      pdfInlineUrl: `${base}&format=pdf`,
      pdfDownloadUrl: `${base}&format=pdf&download=1`,
      docxUrl: `${base}&format=docx`,
      xlsxUrl: `${base}&format=xlsx`,
      csvUrl: `${base}&format=csv`,
      optionsMode: "journal",
    };
  }, [companyId, selectedPeriodId, selectedPeriod, selectedJournalId, printData]);

  const buildExecutiveDoc = useCallback((): ActiveDocument => {
    const qs = new URLSearchParams({ companyId });
    if (selectedPeriodId) qs.set("periodId", selectedPeriodId);
    const base = `/api/reports/executive?${qs.toString()}`;
    return {
      id: `executive-${selectedPeriodId || "all"}`,
      title: `Relatório Executivo para Gestão — ${
        selectedPeriod?.name ?? `Exercício ${selectedYear}`
      }`,
      subtitle: "Indicadores estratégicos, tesouraria, resultados e recomendações ao cliente",
      category: "Fechos & Gestão",
      pdfInlineUrl: `${base}&format=pdf&inline=1`,
      pdfDownloadUrl: `${base}&format=pdf`,
      docxUrl: `${base}&format=docx`,
      optionsMode: "none",
    };
  }, [companyId, selectedPeriodId, selectedPeriod, selectedYear]);

  const openDocument = useCallback((doc: ActiveDocument, key: string) => {
    setActiveDoc(doc);
    setActiveDocKey(key);
  }, []);

  // Sincronizar filtro de notas ao alternar entre Detalhado e Resumido
  const handleVariantChange = useCallback((next: "detailed" | "summary") => {
    setReportVariant(next);
    setFilterMode(next === "summary" ? "MATERIAL" : "ALL");
  }, []);

  // Actualizar URLs se o utilizador mudar modo (Detalhado/Resumido), unidade, framework, filtro de notas, conta ou diário
  useEffect(() => {
    if (!activeDoc || !companyId) return;
    if (
      activeDoc.optionsMode === "statement" ||
      activeDoc.optionsMode === "notes" ||
      activeDoc.optionsMode === "full_package"
    ) {
      const m = activeDoc.id.match(/^stmt-([a-z_]+)-/);
      if (m) {
        const stmt = m[1] as CatalogStatementId;
        const rebuilt = buildStatementDoc(stmt, activeDoc.title, activeDoc.subtitle, activeDoc.category, {
          badge: activeDoc.badge,
        });
        if (rebuilt.pdfInlineUrl !== activeDoc.pdfInlineUrl) {
          setActiveDoc(rebuilt);
        }
      }
    } else if (activeDoc.optionsMode === "close_variant" && activeDoc.metaRef) {
      const rebuilt =
        activeDoc.metaRef.kind === "monthly" && activeDoc.metaRef.periodId
          ? buildMonthlyCloseDoc(
              activeDoc.metaRef.periodId,
              activeDoc.metaRef.periodName ?? "Período",
              activeDoc.metaRef.statusBadge,
              reportVariant
            )
          : activeDoc.metaRef.kind === "annual" && activeDoc.metaRef.fiscalYear
          ? buildAnnualCloseDoc(
              activeDoc.metaRef.fiscalYear,
              activeDoc.metaRef.statusBadge,
              reportVariant
            )
          : null;
      if (rebuilt && rebuilt.pdfInlineUrl !== activeDoc.pdfInlineUrl) {
        setActiveDoc(rebuilt);
      }
    } else if (activeDoc.optionsMode === "tb_variant") {
      const targetMode: "analytical" | "razao" =
        reportVariant === "summary" ? "razao" : "analytical";
      const rebuilt = buildTrialBalanceDoc(targetMode);
      if (rebuilt.pdfInlineUrl !== activeDoc.pdfInlineUrl) {
        setActiveDoc(rebuilt);
      }
    } else if (activeDoc.optionsMode === "ledger") {
      const rebuilt = buildLedgerDoc();
      if (rebuilt && rebuilt.pdfInlineUrl !== activeDoc.pdfInlineUrl) {
        setActiveDoc(rebuilt);
      }
    } else if (activeDoc.optionsMode === "journal") {
      const rebuilt = buildJournalDoc();
      if (rebuilt.pdfInlineUrl !== activeDoc.pdfInlineUrl) {
        setActiveDoc(rebuilt);
      }
    }
  }, [
    reportVariant,
    unit,
    framework,
    filterMode,
    selectedAccountId,
    selectedJournalId,
    activeDoc,
    companyId,
    buildStatementDoc,
    buildMonthlyCloseDoc,
    buildAnnualCloseDoc,
    buildTrialBalanceDoc,
    buildLedgerDoc,
    buildJournalDoc,
  ]);

  // Seleccionar primeiro documento útil automaticamente ao carregar empresa
  useEffect(() => {
    if (!printData || activeDoc || !companyId || !hasInitializedTab) return;
    if (printData.processed.monthlyCloses.length > 0) {
      const mc = printData.processed.monthlyCloses[0];
      openDocument(
        buildMonthlyCloseDoc(mc.periodId, mc.periodName, "Fechado"),
        `proc-mc-${mc.periodId}`
      );
      return;
    }
    if (printData.processed.annualCloses.length > 0) {
      const ac = printData.processed.annualCloses[0];
      openDocument(
        buildAnnualCloseDoc(ac.year, ac.isYearClosed ? "Ano Fechado" : "Com Movimentos"),
        `proc-ac-${ac.year}`
      );
      return;
    }
    if (printData.processed.payrollRuns.length > 0) {
      const pr = printData.processed.payrollRuns[0];
      openDocument(
        buildPayrollDoc(pr.id, pr.periodName, "MAPA_IRT_INSS", pr.status),
        `proc-pr-${pr.id}-mapa`
      );
      return;
    }
    openDocument(
      buildStatementDoc(
        "balance_sheet",
        `Balanço Patrimonial — ${selectedPeriod?.name ?? `Exercício ${selectedYear}`}`,
        "Demonstração da posição financeira segundo o PGCA (Decreto n.º 82/01)",
        "Demonstrações PGCA & IFRS"
      ),
      "cat-balance_sheet"
    );
  }, [
    printData,
    activeDoc,
    companyId,
    hasInitializedTab,
    selectedPeriod,
    selectedYear,
    openDocument,
    buildMonthlyCloseDoc,
    buildAnnualCloseDoc,
    buildPayrollDoc,
    buildStatementDoc,
  ]);

  // Carregar blob do PDF para pré-visualização inline segura e impressão directa
  useEffect(() => {
    if (!activeDoc?.pdfInlineUrl) {
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
      setPdfBlobUrl(null);
      setPdfError(null);
      return;
    }
    const controller = new AbortController();
    setPdfLoading(true);
    setPdfError(null);

    (async () => {
      try {
        const res = await fetch(activeDoc.pdfInlineUrl, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) {
          let message = `Não foi possível gerar o PDF (HTTP ${res.status}).`;
          const ct = res.headers.get("content-type") ?? "";
          if (ct.includes("application/json")) {
            const body = await res.json().catch(() => null);
            if (body?.error) message = String(body.error);
          }
          throw new Error(message);
        }
        const arrayBuffer = await res.arrayBuffer();
        if (controller.signal.aborted) return;
        const pdfBlob = new Blob([arrayBuffer], { type: "application/pdf" });
        const nextUrl = URL.createObjectURL(pdfBlob);
        if (activeBlobUrlRef.current) {
          URL.revokeObjectURL(activeBlobUrlRef.current);
        }
        activeBlobUrlRef.current = nextUrl;
        setPdfBlobUrl(nextUrl);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (activeBlobUrlRef.current) {
          URL.revokeObjectURL(activeBlobUrlRef.current);
          activeBlobUrlRef.current = null;
        }
        setPdfBlobUrl(null);
        setPdfError(
          err instanceof Error
            ? err.message
            : "Erro ao carregar pré-visualização do PDF."
        );
      } finally {
        if (!controller.signal.aborted) setPdfLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [activeDoc?.pdfInlineUrl, previewNonce]);

  const handlePrint = () => {
    if (!activeDoc) return;
    try {
      const win = iframeRef.current?.contentWindow;
      if (win && pdfBlobUrl) {
        win.focus();
        win.print();
        return;
      }
    } catch {
      // Fallback abaixo se o visualizador PDF do browser bloquear print() programático
    }
    window.open(activeDoc.pdfInlineUrl, "_blank", "noopener,noreferrer");
  };

  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = useCallback(
    (...fields: Array<string | number | null | undefined>) => {
      if (!q) return true;
      return fields.some((f) => String(f ?? "").toLowerCase().includes(q));
    },
    [q]
  );

  // Catálogo completo de relatórios
  const catalogGroups = useMemo(() => {
    const periodLbl = selectedPeriod?.name ?? `Exercício ${selectedYear}`;
    const groups: Array<{
      title: string;
      icon: React.ComponentType<{ className?: string }>;
      items: Array<{
        key: string;
        label: string;
        desc: string;
        disabled?: boolean;
        disabledReason?: string;
        onSelect: () => void;
      }>;
    }> = [
      {
        title: "Demonstrações PGCA & IFRS",
        icon: Layers,
        items: [
          {
            key: "cat-full_package",
            label: "Relatório & Contas Completo (Pacote Único)",
            desc: "Balanço, DR, DFC, DMCP e Notas num único documento oficial",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "full_package",
                  `Relatório & Contas Completo — ${periodLbl}`,
                  "Pacote oficial PGCA / IFRS pronto para assinatura e entrega",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-full_package"
              ),
          },
          {
            key: "cat-balance_sheet",
            label: "Balanço Patrimonial",
            desc: "Activos, Capital Próprio e Passivos (N vs N-1)",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "balance_sheet",
                  `Balanço Patrimonial — ${periodLbl}`,
                  "Posição financeira segundo o PGCA (Decreto n.º 82/01)",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-balance_sheet"
              ),
          },
          {
            key: "cat-income_nature",
            label: "Demonstração de Resultados (Natureza)",
            desc: "Proveitos e custos por natureza (Dec. 82/01)",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "income_nature",
                  `DR por Natureza — ${periodLbl}`,
                  "Demonstração de Resultados por Natureza (PGCA)",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-income_nature"
              ),
          },
          {
            key: "cat-income_function",
            label: "Demonstração de Resultados (Funções)",
            desc: "Margem bruta, distribuição e custos administrativos",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "income_function",
                  `DR por Funções — ${periodLbl}`,
                  "Demonstração de Resultados por Funções (PGCA)",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-income_function"
              ),
          },
          {
            key: "cat-cash_flow_indirect",
            label: "Fluxo de Caixa — Método Indirecto",
            desc: "DFC reconciliada com Disponibilidades (42–48)",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "cash_flow_indirect",
                  `Fluxo de Caixa (Indirecto) — ${periodLbl}`,
                  "Demonstração de Fluxos de Caixa reconciliada (PGCA)",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-cash_flow_indirect"
              ),
          },
          {
            key: "cat-cash_flow_direct",
            label: "Fluxo de Caixa — Método Directo",
            desc: "Recebimentos e pagamentos operacionais, investimento e financiamento",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "cash_flow_direct",
                  `Fluxo de Caixa (Directo) — ${periodLbl}`,
                  "Recebimentos e pagamentos efectivos do período",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-cash_flow_direct"
              ),
          },
          {
            key: "cat-equity_changes",
            label: "Alterações no Capital Próprio (DMCP)",
            desc: "Evolução do capital social, reservas e resultados",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "equity_changes",
                  `DMCP — ${periodLbl}`,
                  "Demonstração das Mutações do Capital Próprio",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-equity_changes"
              ),
          },
          {
            key: "cat-notes",
            label: "Notas às Contas (PGCA 1–49 / IFRS 50–52)",
            desc: "Inclui Nota 9 detalhada, movimentos e conciliações",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "notes",
                  `Notas às Contas — ${periodLbl}`,
                  "Notas oficiais do PGCA (Decreto n.º 82/01) e extensões IAS/IFRS",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-notes"
              ),
          },
          {
            key: "cat-comparative_tb",
            label: "Balancete Comparativo (N vs N-1)",
            desc: "Comparação de saldos entre exercícios",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "comparative_tb",
                  `Balancete Comparativo — ${periodLbl}`,
                  "Comparação de contas PGCA entre o período actual e o anterior",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-comparative_tb"
              ),
          },
          {
            key: "cat-ifrs_compliance",
            label: "Reconciliação PGCA → IAS/IFRS",
            desc: "Mapeamento de normas internacionais e análise IAS 29",
            onSelect: () =>
              openDocument(
                buildStatementDoc(
                  "ifrs_compliance",
                  `Conformidade IAS/IFRS — ${periodLbl}`,
                  "Reconciliação normativa PGCA / IFRS para Angola",
                  "Demonstrações PGCA & IFRS"
                ),
                "cat-ifrs_compliance"
              ),
          },
        ],
      },
      {
        title: "Livros & Balancetes",
        icon: BookOpen,
        items: [
          {
            key: "cat-tb-analytical",
            label: "Balancete Analítico (Detalhado)",
            desc: "Todas as subcontas com abertura, movimento e saldo final",
            onSelect: () => {
              setReportVariant("detailed");
              openDocument(buildTrialBalanceDoc("analytical"), "cat-tb-analytical");
            },
          },
          {
            key: "cat-tb-razao",
            label: "Balancete do Razão (Resumido · 2 dígitos)",
            desc: "Resumo nas contas principais PGCA",
            onSelect: () => {
              setReportVariant("summary");
              openDocument(buildTrialBalanceDoc("razao"), "cat-tb-razao");
            },
          },
          {
            key: "cat-ledger",
            label: "Extracto de Conta / Razão",
            desc: "Movimentos e saldo acumulado de uma conta específica",
            disabled: !printData?.accounts.length,
            disabledReason: "Sem contas activas",
            onSelect: () => {
              const doc = buildLedgerDoc();
              if (doc) openDocument(doc, "cat-ledger");
            },
          },
          {
            key: "cat-journal",
            label: "Diário Geral de Lançamentos",
            desc: "Registo cronológico filtrado por período e diário",
            onSelect: () => openDocument(buildJournalDoc(), "cat-journal"),
          },
        ],
      },
      {
        title: "Fechos & Gestão",
        icon: Briefcase,
        items: [
          {
            key: "cat-monthly-close",
            label: `Relatório de Fecho Mensal (${
              reportVariant === "summary" ? "Resumido" : "Detalhado"
            })`,
            desc: selectedPeriod
              ? `Período seleccionado: ${selectedPeriod.name}`
              : "Seleccione um período no topo",
            disabled: !selectedPeriodId,
            disabledReason: "Seleccione um período específico",
            onSelect: () => {
              if (!selectedPeriodId) return;
              openDocument(
                buildMonthlyCloseDoc(
                  selectedPeriodId,
                  selectedPeriod?.name ?? "Período",
                  selectedPeriod?.status === "CLOSED" ? "Fechado" : "Aberto"
                ),
                "cat-monthly-close"
              );
            },
          },
          {
            key: "cat-annual-close",
            label: `Relatório de Fecho Anual (${selectedYear} · ${
              reportVariant === "summary" ? "Resumido" : "Detalhado"
            })`,
            desc: "Consolidação anual, evolução mensal e assinaturas",
            onSelect: () =>
              openDocument(buildAnnualCloseDoc(selectedYear), "cat-annual-close"),
          },
          {
            key: "cat-executive",
            label: "Relatório Executivo para o Cliente",
            desc: "Resumo gerencial claro para direcção e sócios",
            onSelect: () => openDocument(buildExecutiveDoc(), "cat-executive"),
          },
        ],
      },
      {
        title: "Mapas Fiscais (AGT)",
        icon: Landmark,
        items: [
          {
            key: "cat-vat",
            label: "Declaração Periódica de IVA (Modelo 7)",
            desc: selectedPeriod
              ? `Apuramento IVA de ${selectedPeriod.name}`
              : "Seleccione um período específico",
            disabled: !selectedPeriodId,
            disabledReason: "Seleccione um período específico",
            onSelect: () => {
              if (!selectedPeriodId) return;
              openDocument(
                buildVatDoc(selectedPeriodId, selectedPeriod?.name ?? "Período"),
                "cat-vat"
              );
            },
          },
          {
            key: "cat-withholdings",
            label: "Mapa de Retenções na Fonte & IVA Cativo",
            desc: "II 6,5%, rendas, IAC, Imposto de Selo e cativações",
            onSelect: () =>
              openDocument(
                buildWithholdingsDoc(selectedPeriodId, periodLbl),
                "cat-withholdings"
              ),
          },
          {
            key: "cat-industrial",
            label: `Imposto Industrial — Modelo 1 (${selectedYear})`,
            desc: "Apuramento anual e prejuízos reportáveis (5 anos)",
            onSelect: () =>
              openDocument(buildIndustrialTaxDoc(selectedYear), "cat-industrial"),
          },
          {
            key: "cat-fixed-assets",
            label: "Mapa de Activos Fixos & Amortizações (DP 207/15)",
            desc: "Imobilizado, depreciações fiscais e valor líquido",
            onSelect: () => openDocument(buildFixedAssetsDoc(), "cat-fixed-assets"),
          },
        ],
      },
    ];

    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter((item) => matchesQuery(g.title, item.label, item.desc)),
      }))
      .filter((g) => g.items.length > 0);
  }, [
    selectedPeriod,
    selectedPeriodId,
    selectedYear,
    printData,
    matchesQuery,
    openDocument,
    buildStatementDoc,
    buildTrialBalanceDoc,
    buildLedgerDoc,
    buildJournalDoc,
    buildMonthlyCloseDoc,
    buildAnnualCloseDoc,
    buildExecutiveDoc,
    buildVatDoc,
    buildWithholdingsDoc,
    buildIndustrialTaxDoc,
    buildFixedAssetsDoc,
    reportVariant,
  ]);

  const filteredProcessed = useMemo(() => {
    if (!printData) return null;
    return {
      monthlyCloses: printData.processed.monthlyCloses.filter((m) =>
        matchesQuery("fecho mensal", "fechado", m.periodName, m.fiscalYear)
      ),
      annualCloses: printData.processed.annualCloses.filter((y) =>
        matchesQuery("fecho anual", "relatorio e contas", y.year)
      ),
      payrollRuns: printData.processed.payrollRuns.filter((r) =>
        matchesQuery("folha salarial", "irt", "inss", "recibos", "modelo 2", r.periodName, r.fiscalYear)
      ),
      industrialTaxFilings: printData.processed.industrialTaxFilings.filter((f) =>
        matchesQuery("imposto industrial", "modelo 1", f.fiscalYear, f.regime)
      ),
      savedNotes: printData.processed.savedNotes.filter((n) =>
        matchesQuery("notas as contas", "pgca", n.periodName, n.fiscalYear)
      ),
      withholdings: printData.processed.withholdings.filter((w) =>
        matchesQuery("retencoes", "iva cativo", w.periodName, w.fiscalYear)
      ),
      fixedAssets:
        printData.processed.fixedAssets.count > 0 &&
        matchesQuery("activos fixos", "amortizacoes", "dp 207/15", "imobilizado")
          ? printData.processed.fixedAssets
          : null,
    };
  }, [printData, matchesQuery]);

  const hasAnyFilteredProcessed = useMemo(() => {
    if (!filteredProcessed) return false;
    return (
      filteredProcessed.monthlyCloses.length > 0 ||
      filteredProcessed.annualCloses.length > 0 ||
      filteredProcessed.payrollRuns.length > 0 ||
      filteredProcessed.industrialTaxFilings.length > 0 ||
      filteredProcessed.savedNotes.length > 0 ||
      filteredProcessed.withholdings.length > 0 ||
      Boolean(filteredProcessed.fixedAssets)
    );
  }, [filteredProcessed]);

  return (
    <div className="space-y-4">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 flex items-center gap-2">
            <Printer className="h-5 w-5 text-blue-700" />
            Relatórios
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Visualize e imprima relatórios detalhados ou resumidos — actuais e já processados (PDF, Word editável e Excel).
          </p>
        </div>
        {printData && (
          <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
            <Building2 className="h-3.5 w-3.5 text-slate-500" />
            <span className="font-medium text-slate-800">{printData.company.name}</span>
            <span>· NIF {printData.company.nif}</span>
            {printData.company.status === "ARCHIVED" && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                Arquivada
              </span>
            )}
          </div>
        )}
      </div>

      {metaError && (
        <LoadErrorBanner
          message={metaError}
          onRetry={() => companyId && loadPrintCenter(companyId)}
        />
      )}

      {/* Barra única de filtros */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
          <div className="md:col-span-4">
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">Empresa</label>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeArchived}
                  onChange={(e) => setIncludeArchived(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Incluir arquivadas
              </label>
            </div>
            <select
              value={companyId}
              onChange={(e) => {
                const next = e.target.value;
                setCompanyId(next);
                setSelectedPeriodId("");
                setSelectedAccountId("");
                setSelectedJournalId("");
                setActiveDoc(null);
                setActiveDocKey("");
                setHasInitializedTab(false);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {companies.length === 0 && <option value="">Nenhuma empresa disponível</option>}
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.status === "ARCHIVED" ? " [Arquivada]" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Exercício</label>
            <select
              value={selectedYear}
              onChange={(e) => {
                const yr = Number(e.target.value);
                setSelectedYear(yr);
                if (printData) {
                  const firstInYear = printData.periods.find((p) => p.fiscalYear === yr);
                  if (firstInYear) setSelectedPeriodId(firstInYear.id);
                }
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {(printData?.fiscalYears.length
                ? printData.fiscalYears
                : [{ year: selectedYear }]
              ).map((y) => (
                <option key={y.year} value={y.year}>
                  {y.year}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Período (abertos e fechados)
            </label>
            <select
              value={selectedPeriodId}
              onChange={(e) => setSelectedPeriodId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="">Todo o exercício (acumulado)</option>
              {(printData?.periods ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.status === "CLOSED" ? " [FECHADO]" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Procurar relatório
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ex.: Balanço, Folha, Nota 9, IVA..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Seletor global de formato: Detalhado vs Resumido */}
        <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Nível do relatório:</span>
            <div
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5"
              role="group"
              aria-label="Nível do relatório"
            >
              <button
                type="button"
                onClick={() => handleVariantChange("detailed")}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                  reportVariant === "detailed"
                    ? "bg-white text-blue-700 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Detalhado
              </button>
              <button
                type="button"
                onClick={() => handleVariantChange("summary")}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                  reportVariant === "summary"
                    ? "bg-white text-blue-700 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Resumido
              </button>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            {reportVariant === "detailed"
              ? "Detalhado: inclui Balancete analítico, relação de lançamentos, auditoria e todas as Notas."
              : "Resumido: foca KPIs, Demonstrações principais, Fiscalidade, Assinaturas e Notas materiais."}
          </p>
        </div>
      </div>

      {/* Área principal: Lista à esquerda + Pré-visualização A4 à direita */}
      <div
        className={
          isExpanded
            ? "grid grid-cols-1 gap-4 items-start"
            : "grid grid-cols-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)] items-start"
        }
      >
        {/* Coluna Esquerda */}
        <aside
          className={
            isExpanded
              ? "hidden"
              : "rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
          }
        >
          <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50 p-1 gap-1">
            <button
              type="button"
              onClick={() => setLeftTab("processed")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                leftTab === "processed"
                  ? "bg-white text-blue-700 shadow-sm border border-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Já Processados</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  leftTab === "processed"
                    ? "bg-blue-50 text-blue-700"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                {totalProcessed}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setLeftTab("catalog")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                leftTab === "catalog"
                  ? "bg-white text-blue-700 shadow-sm border border-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Todos os Relatórios</span>
            </button>
          </div>

          <div className="max-h-[calc(100vh-260px)] overflow-y-auto p-3 space-y-4">
            {loadingMeta && (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                A carregar relatórios processados...
              </div>
            )}

            {!loadingMeta && leftTab === "processed" && (
              <>
                {!hasAnyFilteredProcessed ? (
                  <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
                    <FileText className="mx-auto h-6 w-6 text-slate-400 mb-2" />
                    <p className="text-sm font-medium text-slate-700">
                      Nenhum relatório processado encontrado
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Feche um período, processe uma folha salarial ou use o separador{" "}
                      <button
                        type="button"
                        onClick={() => setLeftTab("catalog")}
                        className="font-semibold text-blue-700 underline"
                      >
                        Todos os Relatórios
                      </button>{" "}
                      para pré-visualizar qualquer mapa em tempo real.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Fechos Mensais */}
                    {filteredProcessed && filteredProcessed.monthlyCloses.length > 0 && (
                      <section className="space-y-1.5">
                        <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                          <CalendarCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                          Fechos Mensais Processados ({filteredProcessed.monthlyCloses.length})
                        </h2>
                        {filteredProcessed.monthlyCloses.map((mc) => (
                          <div
                            key={`proc-mc-${mc.periodId}`}
                            className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-slate-900">
                                {mc.periodName}
                              </span>
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                                Fechado
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              {mc.postedEntriesCount} lançamento(s)
                              {mc.closedAt ? ` · Fechado em ${formatDateAO(mc.closedAt)}` : ""}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setReportVariant("detailed");
                                  openDocument(
                                    buildMonthlyCloseDoc(
                                      mc.periodId,
                                      mc.periodName,
                                      "Fechado",
                                      "detailed"
                                    ),
                                    `proc-mc-${mc.periodId}-detailed`
                                  );
                                }}
                                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                                  activeDocKey === `proc-mc-${mc.periodId}-detailed`
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                Detalhado
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReportVariant("summary");
                                  openDocument(
                                    buildMonthlyCloseDoc(
                                      mc.periodId,
                                      mc.periodName,
                                      "Fechado",
                                      "summary"
                                    ),
                                    `proc-mc-${mc.periodId}-summary`
                                  );
                                }}
                                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                                  activeDocKey === `proc-mc-${mc.periodId}-summary`
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                Resumido
                              </button>
                            </div>
                          </div>
                        ))}
                      </section>
                    )}

                    {/* Fechos Anuais & Relatório e Contas */}
                    {filteredProcessed && filteredProcessed.annualCloses.length > 0 && (
                      <section className="space-y-1.5">
                        <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                          <Layers className="h-3.5 w-3.5 text-blue-600" />
                          Fechos Anuais & Relatório e Contas ({filteredProcessed.annualCloses.length})
                        </h2>
                        {filteredProcessed.annualCloses.map((yr) => (
                          <div
                            key={yr.year}
                            className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-slate-900">
                                Exercício {yr.year}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                                  yr.isYearClosed
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : "bg-slate-100 text-slate-600 border-slate-200"
                                }`}
                              >
                                {yr.isYearClosed
                                  ? "Ano Fechado"
                                  : `${yr.closedPeriods}/${yr.totalPeriods} fechados`}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              {yr.postedEntriesCount} lançamento(s) publicados no exercício
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setReportVariant("detailed");
                                  openDocument(
                                    buildAnnualCloseDoc(
                                      yr.year,
                                      yr.isYearClosed ? "Ano Fechado" : "Consolidado",
                                      "detailed"
                                    ),
                                    `proc-ac-${yr.year}-detailed`
                                  );
                                }}
                                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                                  activeDocKey === `proc-ac-${yr.year}-detailed`
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                Anual Detalhado
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReportVariant("summary");
                                  openDocument(
                                    buildAnnualCloseDoc(
                                      yr.year,
                                      yr.isYearClosed ? "Ano Fechado" : "Consolidado",
                                      "summary"
                                    ),
                                    `proc-ac-${yr.year}-summary`
                                  );
                                }}
                                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                                  activeDocKey === `proc-ac-${yr.year}-summary`
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                Anual Resumido
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openDocument(
                                    buildStatementDoc(
                                      "full_package",
                                      `Relatório & Contas Completo — ${yr.year}`,
                                      "Balanço, DR, DFC, DMCP e Notas PGCA/IFRS num só ficheiro",
                                      "Demonstrações PGCA & IFRS",
                                      { periodId: "", fiscalYear: yr.year, badge: String(yr.year) }
                                    ),
                                    `proc-pkg-${yr.year}`
                                  )
                                }
                                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                                  activeDocKey === `proc-pkg-${yr.year}`
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                Relatório & Contas
                              </button>
                            </div>
                          </div>
                        ))}
                      </section>
                    )}

                    {/* Folhas Salariais Processadas */}
                    {filteredProcessed && filteredProcessed.payrollRuns.length > 0 && (
                      <section className="space-y-1.5">
                        <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                          <Users className="h-3.5 w-3.5 text-indigo-600" />
                          Folhas Salariais Processadas ({filteredProcessed.payrollRuns.length})
                        </h2>
                        {filteredProcessed.payrollRuns.map((pr) => (
                          <div
                            key={pr.id}
                            className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-slate-900">
                                {pr.periodName}
                              </span>
                              <span className="text-[11px] font-medium text-slate-600">
                                {pr.employeeCount} trab.
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Líquido: {formatKz(pr.totalNetMinor)} · IRT:{" "}
                              {formatKz(pr.totalIrtMinor)}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  openDocument(
                                    buildPayrollDoc(
                                      pr.id,
                                      pr.periodName,
                                      "MAPA_IRT_INSS",
                                      pr.status
                                    ),
                                    `proc-pr-${pr.id}-mapa`
                                  )
                                }
                                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                  activeDocKey === `proc-pr-${pr.id}-mapa`
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                Mapa IRT/INSS
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openDocument(
                                    buildPayrollDoc(pr.id, pr.periodName, "RECIBOS", pr.status),
                                    `proc-pr-${pr.id}-recibos`
                                  )
                                }
                                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                  activeDocKey === `proc-pr-${pr.id}-recibos`
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                Recibos
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openDocument(
                                    buildPayrollDoc(pr.id, pr.periodName, "MODELO_2", pr.status),
                                    `proc-pr-${pr.id}-mod2`
                                  )
                                }
                                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                  activeDocKey === `proc-pr-${pr.id}-mod2`
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                Modelo 2
                              </button>
                              <a
                                href={`/api/fiscal/payroll?runId=${encodeURIComponent(
                                  pr.id
                                )}&format=xlsx`}
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                <FileSpreadsheet className="h-3 w-3" />
                                Excel
                              </a>
                            </div>
                          </div>
                        ))}
                      </section>
                    )}

                    {/* Imposto Industrial */}
                    {filteredProcessed && filteredProcessed.industrialTaxFilings.length > 0 && (
                      <section className="space-y-1.5">
                        <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                          <Landmark className="h-3.5 w-3.5 text-amber-600" />
                          Imposto Industrial Gravados ({filteredProcessed.industrialTaxFilings.length})
                        </h2>
                        {filteredProcessed.industrialTaxFilings.map((f) => {
                          const key = `proc-ii-${f.fiscalYear}`;
                          const isActive = activeDocKey === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                openDocument(
                                  buildIndustrialTaxDoc(f.fiscalYear, f.status),
                                  key
                                )
                              }
                              className={`w-full text-left rounded-lg border px-3 py-2.5 transition ${
                                isActive
                                  ? "border-blue-600 bg-blue-50/70"
                                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-slate-900">
                                  Modelo 1 — {f.fiscalYear}
                                </span>
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 border border-amber-200">
                                  {f.regime}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Matéria colectável: {formatKz(f.taxableProfitMinor)}
                              </p>
                            </button>
                          );
                        })}
                      </section>
                    )}

                    {/* Notas às Contas Guardadas */}
                    {filteredProcessed && filteredProcessed.savedNotes.length > 0 && (
                      <section className="space-y-1.5">
                        <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                          <FileText className="h-3.5 w-3.5 text-sky-600" />
                          Notas às Contas Guardadas ({filteredProcessed.savedNotes.length})
                        </h2>
                        {filteredProcessed.savedNotes.map((n) => {
                          const key = `proc-notes-${n.periodId}`;
                          const isActive = activeDocKey === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                openDocument(
                                  buildStatementDoc(
                                    "notes",
                                    `Notas às Contas — ${n.periodName}`,
                                    `${n.totalNotes} nota(s) guardadas · ${n.editedNotes} editada(s) manualmente`,
                                    "Demonstrações PGCA & IFRS",
                                    {
                                      periodId: n.periodId,
                                      fiscalYear: n.fiscalYear,
                                      badge: `${n.editedNotes} edit.`,
                                    }
                                  ),
                                  key
                                )
                              }
                              className={`w-full text-left rounded-lg border px-3 py-2.5 transition ${
                                isActive
                                  ? "border-blue-600 bg-blue-50/70"
                                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-slate-900">
                                  Notas — {n.periodName}
                                </span>
                                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 border border-sky-200">
                                  {n.editedNotes} editada(s)
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {n.totalNotes} nota(s) · Actualizado em {formatDateAO(n.updatedAt)}
                              </p>
                            </button>
                          );
                        })}
                      </section>
                    )}

                    {/* Retenções na Fonte */}
                    {filteredProcessed && filteredProcessed.withholdings.length > 0 && (
                      <section className="space-y-1.5">
                        <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                          <Landmark className="h-3.5 w-3.5 text-rose-600" />
                          Retenções na Fonte ({filteredProcessed.withholdings.length})
                        </h2>
                        {filteredProcessed.withholdings.map((w) => {
                          const key = `proc-wh-${w.periodId}`;
                          const isActive = activeDocKey === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                openDocument(
                                  buildWithholdingsDoc(
                                    w.periodId,
                                    w.periodName,
                                    `${w.itemCount} reg.`
                                  ),
                                  key
                                )
                              }
                              className={`w-full text-left rounded-lg border px-3 py-2.5 transition ${
                                isActive
                                  ? "border-blue-600 bg-blue-50/70"
                                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-slate-900">
                                  Retenções — {w.periodName}
                                </span>
                                <span className="text-[11px] font-medium text-slate-600">
                                  {w.itemCount} reg.
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Retenção: {formatKz(w.totalWithholdingMinor)} · IVA Cativo:{" "}
                                {formatKz(w.totalVatCaptiveMinor)}
                              </p>
                            </button>
                          );
                        })}
                      </section>
                    )}

                    {/* Activos Fixos */}
                    {filteredProcessed?.fixedAssets && (
                      <section className="space-y-1.5">
                        <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                          <Building2 className="h-3.5 w-3.5 text-slate-600" />
                          Activos Fixos & Amortizações
                        </h2>
                        <button
                          type="button"
                          onClick={() =>
                            openDocument(
                              buildFixedAssetsDoc(
                                `${filteredProcessed.fixedAssets!.activeCount} activo(s)`
                              ),
                              "proc-fixed-assets"
                            )
                          }
                          className={`w-full text-left rounded-lg border px-3 py-2.5 transition ${
                            activeDocKey === "proc-fixed-assets"
                              ? "border-blue-600 bg-blue-50/70"
                              : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900">
                              Mapa DP 207/15
                            </span>
                            <span className="text-[11px] font-medium text-slate-600">
                              {filteredProcessed.fixedAssets.count} bem(ns)
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Custo: {formatKz(filteredProcessed.fixedAssets.totalCostMinor)} ·
                            Líquido: {formatKz(filteredProcessed.fixedAssets.totalNetBookValueMinor)}
                          </p>
                        </button>
                      </section>
                    )}
                  </>
                )}
              </>
            )}

            {!loadingMeta && leftTab === "catalog" && (
              <div className="space-y-4">
                {catalogGroups.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-500">
                    Nenhum relatório corresponde à pesquisa &quot;{searchQuery}&quot;.
                  </p>
                ) : (
                  catalogGroups.map((group) => {
                    const GroupIcon = group.icon;
                    return (
                      <section key={group.title} className="space-y-1.5">
                        <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                          <GroupIcon className="h-3.5 w-3.5 text-slate-500" />
                          {group.title}
                        </h2>
                        {group.items.map((item) => {
                          const isActive = activeDocKey === item.key;
                          return (
                            <button
                              key={item.key}
                              type="button"
                              disabled={item.disabled}
                              onClick={item.onSelect}
                              className={`w-full text-left rounded-lg border px-3 py-2 transition ${
                                item.disabled
                                  ? "border-slate-100 bg-slate-50 text-slate-400 cursor-not-allowed"
                                  : isActive
                                  ? "border-blue-600 bg-blue-50/70"
                                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                              }`}
                            >
                              <div className="text-sm font-medium text-slate-900">
                                {item.label}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {item.disabled && item.disabledReason
                                  ? item.disabledReason
                                  : item.desc}
                              </div>
                            </button>
                          );
                        })}
                      </section>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Coluna Direita: Toolbar + Pré-visualização A4 */}
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          {/* Barra superior do documento */}
          <div className="border-b border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900 truncate">
                    {activeDoc?.title ?? "Seleccione um relatório"}
                  </h2>
                  {activeDoc?.badge && (
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 border border-blue-200">
                      {activeDoc.badge}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  {activeDoc?.subtitle ??
                    "Escolha um relatório já processado ou do catálogo à esquerda para pré-visualizar e imprimir."}
                </p>
              </div>

              {activeDoc && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsExpanded((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition"
                    title={isExpanded ? "Mostrar lista de relatórios" : "Expandir pré-visualização"}
                  >
                    {isExpanded ? (
                      <>
                        <Minimize2 className="h-3.5 w-3.5" />
                        Mostrar lista
                      </>
                    ) : (
                      <>
                        <Maximize2 className="h-3.5 w-3.5" />
                        Expandir
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handlePrint}
                    disabled={!activeDoc}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 transition"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Imprimir
                  </button>
                  <a
                    href={activeDoc.pdfInlineUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition"
                    title="Abrir PDF em nova aba"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Abrir
                  </a>
                  <a
                    href={activeDoc.pdfDownloadUrl}
                    download
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition"
                  >
                    <Download className="h-3.5 w-3.5" />
                    PDF
                  </a>
                  {activeDoc.docxUrl && (
                    <a
                      href={activeDoc.docxUrl}
                      download
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100 transition"
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      Word (.docx)
                    </a>
                  )}
                  {activeDoc.xlsxUrl && (
                    <a
                      href={activeDoc.xlsxUrl}
                      download
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 transition"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      Excel
                    </a>
                  )}
                  {activeDoc.csvUrl && (
                    <a
                      href={activeDoc.csvUrl}
                      download
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition"
                    >
                      CSV
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewNonce((n) => n + 1)}
                    className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100 transition"
                    title="Actualizar pré-visualização"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${pdfLoading ? "animate-spin" : ""}`} />
                  </button>
                </div>
              )}
            </div>

            {/* Opções contextuais */}
            {activeDoc?.optionsMode && activeDoc.optionsMode !== "none" && (
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200/80 text-xs">
                {(activeDoc.optionsMode === "statement" ||
                  activeDoc.optionsMode === "full_package") && (
                  <label className="flex items-center gap-1.5 text-slate-600">
                    <span>Unidade:</span>
                    <select
                      value={unit}
                      onChange={(e) => setUnit(e.target.value as "AOA" | "THOUSANDS")}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                    >
                      <option value="AOA">Kwanzas (AOA)</option>
                      <option value="THOUSANDS">Milhares de AOA</option>
                    </select>
                  </label>
                )}

                {(activeDoc.optionsMode === "notes" ||
                  activeDoc.optionsMode === "full_package") && (
                  <>
                    <label className="flex items-center gap-1.5 text-slate-600">
                      <span>Normativo:</span>
                      <select
                        value={framework}
                        onChange={(e) => setFramework(e.target.value as "PGCA" | "PGCA_IFRS")}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                      >
                        <option value="PGCA">PGCA Oficial (1–49)</option>
                        <option value="PGCA_IFRS">PGCA + IAS/IFRS (1–52)</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-1.5 text-slate-600">
                      <span>Notas:</span>
                      <select
                        value={filterMode}
                        onChange={(e) =>
                          setFilterMode(e.target.value as "ALL" | "ACTIVE" | "MATERIAL")
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                      >
                        <option value="ALL">Todas</option>
                        <option value="ACTIVE">Apenas com movimento/saldo</option>
                        <option value="MATERIAL">Apenas materiais</option>
                      </select>
                    </label>
                  </>
                )}

                {activeDoc.optionsMode === "ledger" && (
                  <label className="flex items-center gap-1.5 text-slate-600">
                    <span>Conta:</span>
                    <select
                      value={selectedAccountId}
                      onChange={(e) => setSelectedAccountId(e.target.value)}
                      className="max-w-xs rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                    >
                      {(printData?.accounts ?? []).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {activeDoc.optionsMode === "journal" && (
                  <label className="flex items-center gap-1.5 text-slate-600">
                    <span>Diário:</span>
                    <select
                      value={selectedJournalId}
                      onChange={(e) => setSelectedJournalId(e.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                    >
                      <option value="">Todos os diários</option>
                      {(printData?.journals ?? []).map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.code} — {j.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Área de pré-visualização PDF */}
          <div
            className="relative w-full bg-slate-200/70"
            style={{
              height: isExpanded
                ? "calc(100vh - 155px)"
                : "max(780px, calc(100vh - 220px))",
            }}
          >
            {pdfLoading && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white/85 backdrop-blur-[1px] text-slate-600 gap-2">
                <Loader2 className="h-6 w-6 animate-spin text-blue-700" />
                <span className="text-sm font-medium">A gerar pré-visualização A4...</span>
              </div>
            )}

            {pdfError && !pdfLoading && (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                <AlertCircle className="h-8 w-8 text-rose-500 mb-2" />
                <p className="text-sm font-semibold text-slate-800">
                  Não foi possível pré-visualizar este relatório
                </p>
                <p className="text-xs text-slate-600 mt-1 max-w-md">{pdfError}</p>
                <button
                  type="button"
                  onClick={() => setPreviewNonce((n) => n + 1)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Tentar novamente
                </button>
              </div>
            )}

            {!activeDoc && !pdfLoading && !pdfError && (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-500">
                <Printer className="h-10 w-10 text-slate-300 mb-3" />
                <p className="text-sm font-medium text-slate-700">
                  Seleccione um relatório para pré-visualizar
                </p>
                <p className="text-xs mt-1 max-w-sm">
                  Todos os PDFs oficiais são renderizados directamente aqui para conferir antes de imprimir.
                </p>
              </div>
            )}

            {pdfBlobUrl && !pdfError && (
              <iframe
                ref={iframeRef}
                key={pdfBlobUrl}
                src={`${pdfBlobUrl}#toolbar=1&navpanes=0&view=FitH`}
                title={activeDoc?.title ?? "Pré-visualização PDF"}
                className="block w-full h-full border-0 bg-white"
              />
            )}
          </div>

          {activeDoc && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-600">
              <span>
                Se estiver no telemóvel ou o documento não carregar aqui, abra directamente o PDF oficial.
              </span>
              <div className="flex items-center gap-3">
                <a
                  href={activeDoc.pdfInlineUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  Abrir PDF em ecrã inteiro
                </a>
                <button
                  type="button"
                  onClick={handlePrint}
                  className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900 hover:underline"
                >
                  <Printer className="h-3 w-3" />
                  Imprimir
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default function ImpressaoPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20 text-sm text-slate-500 gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
          A carregar Relatórios...
        </div>
      }
    >
      <PrintCenterInner />
    </Suspense>
  );
}
