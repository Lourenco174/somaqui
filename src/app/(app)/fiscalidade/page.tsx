"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  Building,
  Calculator,
  Download,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  Landmark,
  Package,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Settings2,
  Users,
  X,
} from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { pickDefaultPeriod } from "@/lib/periods";

const DISPOSAL_REASON_OPTIONS = [
  { value: "SALE", label: "Venda" },
  { value: "CASUALTY", label: "Sinistro" },
  { value: "OBSOLESCENCE", label: "Obsolescência" },
  { value: "DONATION", label: "Doação" },
  { value: "OTHER", label: "Outro" },
] as const;

const ASSET_CONFIG_FIELDS: Array<{ key: string; label: string; help: string }> = [
  { key: "tangibleAssetCode", label: "Activo corpóreo (fallback)", help: "Ex.: 11.5 (Equip. administrativo)" },
  { key: "tangibleAccumDeprCode", label: "Amort. acum. corpóreo (fallback)", help: "Ex.: 18.1.5" },
  { key: "tangibleDeprExpenseCode", label: "Gasto amort. corpóreo (fallback)", help: "Ex.: 73.1.5" },
  { key: "intangibleAssetCode", label: "Activo incorpóreo (fallback)", help: "Ex.: 12.3" },
  { key: "intangibleAccumDeprCode", label: "Amort. acum. incorpóreo (fallback)", help: "Ex.: 18.2.3" },
  { key: "intangibleDeprExpenseCode", label: "Gasto amort. incorpóreo (fallback)", help: "Ex.: 73.2.3" },
  { key: "bankAccountCode", label: "Bancos (recebimento venda)", help: "Ex.: 43.1.1" },
  { key: "cashAccountCode", label: "Caixa (recebimento venda)", help: "Ex.: 45.1.1" },
  { key: "clientsAccountCode", label: "Clientes / Vendas imobilizado", help: "Ex.: 37.2.1 ou 31.1.2.1" },
  { key: "disposalGainTangibleCode", label: "Mais-valia venda corpóreo", help: "Ex.: 68.3.1" },
  { key: "disposalGainIntangibleCode", label: "Mais-valia venda incorpóreo", help: "Ex.: 68.3.2" },
  { key: "disposalLossSaleTangibleCode", label: "Menos-valia venda corpóreo", help: "Ex.: 78.3.1" },
  { key: "disposalLossSaleIntangibleCode", label: "Menos-valia venda incorpóreo", help: "Ex.: 78.3.2" },
  { key: "disposalLossWriteOffCode", label: "Perdas em abates (sem venda)", help: "Ex.: 78.3.3" },
  { key: "disposalLossCasualtyCode", label: "Perdas por sinistros", help: "Ex.: 79.4" },
  { key: "disposalGainCasualtyCode", label: "Ganhos por sinistros", help: "Ex.: 69.4" },
];

function previewDisposalProRata(asset: any, disposalDate: string, hasExistingPeriodDepr: boolean) {
  if (!asset || !/^\d{4}-\d{2}-\d{2}$/.test(disposalDate) || hasExistingPeriodDepr) {
    return { proRataMinor: 0, elapsedDays: 0, daysInMonth: 0 };
  }
  const depreciableBase = Math.max(0, Number(asset.acquisitionCostMinor) - Number(asset.residualValueMinor ?? 0));
  const remaining = Math.max(0, depreciableBase - Number(asset.accumulatedDeprMinor ?? 0));
  if (remaining <= 0 || String(asset.startUseDate) > disposalDate) {
    return { proRataMinor: 0, elapsedDays: 0, daysInMonth: 0 };
  }
  const [y, m, disposalDay] = disposalDate.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const sameMonth = String(asset.startUseDate).slice(0, 7) === disposalDate.slice(0, 7);
  const startDay = sameMonth ? Number(String(asset.startUseDate).slice(8, 10)) : 1;
  const elapsedDays = Math.max(1, Math.min(daysInMonth, disposalDay - startDay + 1));
  const fullMonthly = Math.round(Math.round((depreciableBase * Number(asset.accountingRateBps)) / 10_000) / 12);
  const proRataMinor = Math.min(remaining, Math.round((fullMonthly * elapsedDays) / daysInMonth));
  return { proRataMinor, elapsedDays, daysInMonth };
}

type TabId = "iva" | "retencoes" | "folha" | "industrial" | "activos" | "efatura" | "tabelas";

interface Company {
  id: string;
  name: string;
  nif: string;
  province: string;
  regimeIva: string;
  regimeImpostoIndustrial: string;
  caePrincipal: string;
}

interface Period {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
}

const VALID_TABS: TabId[] = ["iva", "retencoes", "folha", "industrial", "activos", "efatura", "tabelas"];
const SELECTED_COMPANY_STORAGE_KEY = "somaqui:selectedCompanyId";

function FiscalidadeInner() {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<TabId>(() => {
    const t = searchParams.get("tab") as TabId | null;
    return t && VALID_TABS.includes(t) ? t : "iva";
  });
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [periods, setPeriods] = useState<Period[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [fiscalYear, setFiscalYear] = useState(new Date().getFullYear());
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitLockRef = useRef(false);

  // Tab states
  const [vatData, setVatData] = useState<any>(null);
  const [proRataPct, setProRataPct] = useState(100);
  const [agtCsv, setAgtCsv] = useState("");

  const [withholdingsData, setWithholdingsData] = useState<any>(null);
  const [whForm, setWhForm] = useState({
    taxType: "II_6_5",
    regime: "RESIDENT",
    counterpartyName: "",
    counterpartyNif: "",
    documentNumber: "",
    documentDate: new Date().toISOString().slice(0, 10),
    grossKz: "",
    vatRateBps: "1400",
    vatCaptiveRateBps: "0",
    cdtCountryCode: "",
  });

  const [payrollData, setPayrollData] = useState<any>(null);
  const [empForm, setEmpForm] = useState({
    code: "",
    fullName: "",
    nif: "",
    inssNumber: "",
    roleTitle: "",
    roleType: "EMPLOYEE" as "EMPLOYEE" | "BOARD_MEMBER",
    baseSalaryKz: "",
    foodKz: "",
    transportKz: "",
    familyKz: "",
    irtExemptReason: "NONE",
  });

  const [iiData, setIiData] = useState<any>(null);
  const [iiAdj, setIiAdj] = useState({
    finesKz: "0",
    representationKz: "0",
    improperDocKz: "0",
    undocumentedKz: "0",
    provisionalPaidKz: "0",
    withholdingsCreditKz: "0",
  });
  const [lossForm, setLossForm] = useState({ originYear: String(new Date().getFullYear() - 1), lossKz: "" });

  const [assetsData, setAssetsData] = useState<any>(null);
  const [assetForm, setAssetForm] = useState({
    assetCode: "",
    description: "",
    categoryCode: "G-06",
    acquisitionDate: new Date().toISOString().slice(0, 10),
    costKz: "",
    accountingRatePct: "",
  });
  const [disposeTarget, setDisposeTarget] = useState<any>(null);
  const [disposeForm, setDisposeForm] = useState({
    disposalDate: new Date().toISOString().slice(0, 10),
    reason: "OBSOLESCENCE" as "SALE" | "CASUALTY" | "OBSOLESCENCE" | "DONATION" | "OTHER",
    reasonDetail: "",
    proceedsKz: "0",
    proceedsAccountKind: "BANK" as "BANK" | "CASH" | "CLIENTS",
    confirmed: false,
  });
  const [reverseTarget, setReverseTarget] = useState<any>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [disposePreview, setDisposePreview] = useState<any>(null);
  const [disposePreviewLoading, setDisposePreviewLoading] = useState(false);
  const [previewRefreshNonce, setPreviewRefreshNonce] = useState(0);
  const [userRole, setUserRole] = useState<string>("");
  const [reopenReason, setReopenReason] = useState("");
  const [reopenDraft, setReopenDraft] = useState<any>(null);
  const [recloseAfterPublish, setRecloseAfterPublish] = useState(true);
  const [reopenActionError, setReopenActionError] = useState<string | null>(null);
  const [openPeriodReviewWarning, setOpenPeriodReviewWarning] = useState<string | null>(null);
  const [lastDeprEntryId, setLastDeprEntryId] = useState<string | null>(null);
  const previewReqIdRef = useRef(0);
  const depreciationBarRef = useRef<HTMLDivElement | null>(null);
  const [showAssetConfig, setShowAssetConfig] = useState(false);
  const [assetConfigDraft, setAssetConfigDraft] = useState<Record<string, string>>({});

  const [efaturaData, setEfaturaData] = useState<any>(null);
  const [seriesForm, setSeriesForm] = useState({ seriesCode: "FT2026", docType: "FT", agtSeriesRef: "" });
  const [invForm, setInvForm] = useState({
    productCode: "",
    description: "",
    category: "M",
    unitOfMeasure: "UN",
    quantity: "1",
    unitCostKz: "",
  });

  const [rulesList, setRulesList] = useState<any[]>([]);
  const [fxRates, setFxRates] = useState<any[]>([]);
  const [fxForm, setFxForm] = useState({
    rateDate: new Date().toISOString().slice(0, 10),
    currencyCode: "USD",
    rateToAoa: "",
    source: "BNA",
  });

  useEffect(() => {
    const urlTab = searchParams.get("tab") as TabId | null;
    if (urlTab && VALID_TABS.includes(urlTab)) {
      setTab(urlTab);
    }
  }, [searchParams]);

  useEffect(() => {
    const urlCompanyId = searchParams.get("companyId") ?? "";
    let storedCompanyId = "";
    try {
      storedCompanyId = window.localStorage.getItem(SELECTED_COMPANY_STORAGE_KEY) ?? "";
    } catch {
      // ignora restrições de armazenamento privado
    }

    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.role) setUserRole(String(d.role));
      })
      .catch(() => {});

    fetch("/api/companies", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const list: Company[] = d.companies ?? [];
        setCompanies(list);
        if (list.length === 0) return;
        const preferred =
          (urlCompanyId && list.some((c) => c.id === urlCompanyId) && urlCompanyId) ||
          (storedCompanyId && list.some((c) => c.id === storedCompanyId) && storedCompanyId) ||
          list[0].id;
        setCompanyId(preferred);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!companyId) return;
    try {
      window.localStorage.setItem(SELECTED_COMPANY_STORAGE_KEY, companyId);
    } catch {
      // ignora restrições de armazenamento privado
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("companyId", companyId);
      url.searchParams.set("tab", tab);
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    } catch {
      // ignora erro de history API
    }
  }, [companyId, tab]);

  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (nextId) setCompanyId(nextId);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, []);

  useEffect(() => {
    if (!companyId) return;
    setPeriods([]);
    setPeriodId("");
    setVatData(null);
    setWithholdingsData(null);
    setPayrollData(null);
    setIiData(null);
    setAssetsData(null);
    setEfaturaData(null);
    fetch(`/api/periods?companyId=${companyId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const list: Period[] = d.periods ?? [];
        setPeriods(list);
        const def = pickDefaultPeriod(list) ?? list[0] ?? null;
        setPeriodId(def?.id ?? "");
      })
      .catch(() => {});
  }, [companyId]);

  async function loadCurrentTab() {
    if (!companyId && tab !== "tabelas") return;
    setError(null);
    try {
      if (tab === "iva" && periodId) {
        const r = await fetch(`/api/fiscal/vat?companyId=${companyId}&periodId=${periodId}&proRataPct=${proRataPct}`, { cache: "no-store" });
        const d = await r.json();
        if (r.ok) setVatData(d);
      } else if (tab === "retencoes") {
        const r = await fetch(`/api/fiscal/withholdings?companyId=${companyId}${periodId ? `&periodId=${periodId}` : ""}`, { cache: "no-store" });
        const d = await r.json();
        if (r.ok) setWithholdingsData(d);
      } else if (tab === "folha") {
        const r = await fetch(`/api/fiscal/payroll?companyId=${companyId}${periodId ? `&periodId=${periodId}` : ""}`, { cache: "no-store" });
        const d = await r.json();
        if (r.ok) setPayrollData(d);
      } else if (tab === "industrial") {
        const r = await fetch(`/api/fiscal/industrial-tax?companyId=${companyId}&fiscalYear=${fiscalYear}`, { cache: "no-store" });
        const d = await r.json();
        if (r.ok) {
          setIiData(d);
          const toKzInput = (minor?: number | null) => {
            const val = Number(minor ?? 0);
            if (!Number.isFinite(val) || val <= 0) return "0";
            return (val / 100).toFixed(2).replace(/\.00$/, "");
          };
          const savedAdj = d.filing?.adjustmentsJson ?? {};
          const suggestedMinor = Number(d.suggestedWithholdingsCreditMinor ?? 0);
          const savedWithholdingMinor = Number(d.filing?.withholdingsCreditMinor ?? 0);
          const prefillWithholdingMinor =
            savedWithholdingMinor > 0 ? savedWithholdingMinor : suggestedMinor;
          setIiAdj({
            finesKz: toKzInput(savedAdj.finesAndPenaltiesMinor),
            representationKz: toKzInput(savedAdj.representationExpensesMinor),
            improperDocKz: toKzInput(savedAdj.improperlyDocumentedExpensesMinor),
            undocumentedKz: toKzInput(savedAdj.undocumentedExpensesMinor),
            provisionalPaidKz: toKzInput(d.filing?.provisionalPaidMinor),
            withholdingsCreditKz: toKzInput(prefillWithholdingMinor),
          });
        }
      } else if (tab === "activos") {
        const r = await fetch(`/api/fiscal/fixed-assets?companyId=${companyId}`, { cache: "no-store" });
        const d = await r.json();
        if (r.ok) {
          setAssetsData(d);
          setAssetConfigDraft({ ...(d.accountConfig ?? {}) });
        }
      } else if (tab === "efatura") {
        const r = await fetch(`/api/fiscal/einvoice-inventory?companyId=${companyId}&fiscalYear=${fiscalYear}`, { cache: "no-store" });
        const d = await r.json();
        if (r.ok) setEfaturaData(d);
      } else if (tab === "tabelas") {
        const [rr, rx] = await Promise.all([
          fetch("/api/fiscal/rules", { cache: "no-store" }).then((r) => r.json()),
          fetch("/api/exchange-rates", { cache: "no-store" }).then((r) => r.json()),
        ]);
        setRulesList(rr.rules ?? []);
        setFxRates(rx.rates ?? []);
      }
    } catch {
      setError("Não foi possível carregar os dados fiscais.");
    }
  }

  useEffect(() => {
    loadCurrentTab();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, companyId, periodId, fiscalYear]);

  const toMinor = (kz: string) => Math.round((Number(kz.replace(",", ".")) || 0) * 100);
  const selectedCompany = companies.find((c) => c.id === companyId);

  async function handleGenerateVatDraft() {
    if (!companyId || !periodId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/fiscal/vat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_settlement_draft",
          companyId,
          periodId,
          proRataTaxablePct: proRataPct,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao gerar apuramento IVA.");
      setMessage(`Rascunho de apuramento DP IVA criado (${data.entry?.entryNumber}). Reveja e aprove em Lançamentos.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleReconcileAgt() {
    if (!companyId || !periodId || !agtCsv.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const lines = agtCsv
        .trim()
        .split(/\r?\n/)
        .map((l) => l.split(/[;,]/).map((s) => s.trim()))
        .filter((cols) => cols.length >= 5 && !cols[0].toLowerCase().includes("nif"));
      const agtLines = lines.map((c) => ({
        nif: c[0],
        supplierOrCustomerName: c[1],
        docNumber: c[2],
        docDate: c[3],
        baseMinor: toMinor(c[4]),
        vatMinor: toMinor(c[5] ?? "0"),
        totalMinor: toMinor(c[6] ?? c[4]),
      }));
      const res = await fetch("/api/fiscal/vat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reconcile_agt_prefill",
          companyId,
          periodId,
          sourceFilename: "dp-iva-agt-prefill.csv",
          agtLines,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao reconciliar DP AGT.");
      setMessage(
        `Reconciliação DP AGT concluída: ${data.importRecord.matchedLines} conciliada(s), ${data.importRecord.divergentLines} divergência(s).`
      );
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddWithholding(e: React.FormEvent) {
    e.preventDefault();
    if (!companyId || !periodId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/fiscal/withholdings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          periodId,
          taxType: whForm.taxType,
          regime: whForm.regime,
          counterpartyName: whForm.counterpartyName,
          counterpartyNif: whForm.counterpartyNif,
          documentNumber: whForm.documentNumber,
          documentDate: whForm.documentDate,
          grossMinor: toMinor(whForm.grossKz),
          vatRateBps: Number(whForm.vatRateBps),
          vatCaptiveRateBps: Number(whForm.vatCaptiveRateBps),
          cdtCountryCode: whForm.cdtCountryCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao registar retenção.");
      setMessage(
        `Retenção registada (${formatKz(data.item.withholdingMinor)}).${data.alerts?.length ? " " + data.alerts.join(" ") : ""}`
      );
      setWhForm((f) => ({ ...f, counterpartyName: "", counterpartyNif: "", documentNumber: "", grossKz: "" }));
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddEmployee(e: React.FormEvent) {
    e.preventDefault();
    if (!companyId || submitLockRef.current) return;
    const trimmedCode = empForm.code.trim();
    if (
      trimmedCode &&
      (payrollData?.employees ?? []).some(
        (emp: any) => String(emp.code ?? "").trim().toLowerCase() === trimmedCode.toLowerCase()
      )
    ) {
      setError(`Já existe um colaborador com o código "${trimmedCode}" nesta empresa.`);
      return;
    }
    submitLockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/fiscal/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_employee",
          companyId,
          code: trimmedCode,
          fullName: empForm.fullName.trim(),
          nif: empForm.nif.trim(),
          inssNumber: empForm.inssNumber.trim(),
          roleTitle: empForm.roleTitle.trim(),
          roleType: empForm.roleType,
          baseSalaryMinor: toMinor(empForm.baseSalaryKz),
          foodAllowanceMinor: toMinor(empForm.foodKz),
          transportAllowanceMinor: toMinor(empForm.transportKz),
          familyAllowanceMinor: toMinor(empForm.familyKz),
          irtExemptReason: empForm.irtExemptReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao cadastrar colaborador.");
      setMessage(`Colaborador ${data.employee.fullName} adicionado.`);
      setPayrollData((prev: any) => ({
        employees: [...(prev?.employees ?? []), data.employee],
        runs: prev?.runs ?? [],
      }));
      setEmpForm({
        code: "",
        fullName: "",
        nif: "",
        inssNumber: "",
        roleTitle: "",
        roleType: "EMPLOYEE",
        baseSalaryKz: "",
        foodKz: "",
        transportKz: "",
        familyKz: "",
        irtExemptReason: "NONE",
      });
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  }

  async function handleProcessPayroll() {
    if (!companyId || !periodId || submitLockRef.current) return;
    submitLockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/fiscal/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "process_payroll", companyId, periodId, createAccountingDraft: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao processar folha.");
      setMessage(
        `Folha salarial processada (IRT ${formatKz(data.run.totalIrtMinor)}, INSS ${formatKz(data.run.totalInssEmployeeMinor + data.run.totalInssEmployerMinor)}, Líquido ${formatKz(data.run.totalNetMinor)}) com rascunho contabilístico gerado.`
      );
      if (data.run) {
        setPayrollData((prev: any) => ({
          employees: prev?.employees ?? [],
          runs: [
            { ...data.run, items: data.items ?? [] },
            ...(prev?.runs ?? []).filter((r: any) => r.id !== data.run.id),
          ],
        }));
      }
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  }

  async function handleCalcIndustrialTax(createDraft: boolean) {
    if (!companyId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/fiscal/industrial-tax", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          fiscalYear,
          createDraftEntryInPeriodId: createDraft ? periodId : null,
          adjustments: {
            finesAndPenaltiesMinor: toMinor(iiAdj.finesKz),
            representationExpensesMinor: toMinor(iiAdj.representationKz),
            improperlyDocumentedExpensesMinor: toMinor(iiAdj.improperDocKz),
            undocumentedExpensesMinor: toMinor(iiAdj.undocumentedKz),
            provisionalPaidMinor: toMinor(iiAdj.provisionalPaidKz),
            withholdingsCreditMinor: toMinor(iiAdj.withholdingsCreditKz),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro no cálculo de Imposto Industrial.");
      setMessage(
        `Modelo 1 (${fiscalYear}) actualizado: colecta ${formatKz(data.filing.collectedTaxMinor)}, tributações autónomas ${formatKz(data.filing.autonomousTaxMinor)}. ${data.filingDeadlineHint}`
      );
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddLoss(e: React.FormEvent) {
    e.preventDefault();
    if (!companyId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/fiscal/industrial-tax", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_loss",
          companyId,
          originYear: Number(lossForm.originYear),
          originalLossMinor: toMinor(lossForm.lossKz),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao registar prejuízo fiscal.");
      setMessage(`Prejuízo fiscal de ${data.loss.originYear} registado (reportável até ${data.loss.expiresYear}).`);
      setLossForm((f) => ({ ...f, lossKz: "" }));
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!companyId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/fiscal/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          assetCode: assetForm.assetCode,
          description: assetForm.description,
          categoryCode: assetForm.categoryCode,
          acquisitionDate: assetForm.acquisitionDate,
          startUseDate: assetForm.acquisitionDate,
          acquisitionCostMinor: toMinor(assetForm.costKz),
          accountingRateBps: assetForm.accountingRatePct
            ? Math.round(Number(assetForm.accountingRatePct) * 100)
            : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao registar activo fixo.");
      setMessage(`Activo ${data.asset.assetCode} registado.${data.fiscalWarning ? " " + data.fiscalWarning : ""}`);
      setAssetForm((f) => ({ ...f, assetCode: "", description: "", costKz: "", accountingRatePct: "" }));
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRunDepreciation() {
    if (!companyId || !periodId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    setLastDeprEntryId(null);
    try {
      const res = await fetch("/api/fiscal/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_depreciation", companyId, periodId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao amortizar bens.");
      const selPeriod = periods.find((p) => p.id === periodId);
      setLastDeprEntryId(data.journalEntryId ?? null);
      setMessage(
        `Amortização mensal executada para ${selPeriod?.name ?? "o período"} (${data.processedAssets} bens, total ${formatKz(data.totalDepreciationMinor)}, excesso não dedutível ${formatKz(data.totalExcessNonDeductibleMinor)}). Publique o lançamento gerado antes de abater bens.`
      );
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function refreshPeriods() {
    if (!companyId) return;
    try {
      const r = await fetch(`/api/periods?companyId=${companyId}`, { cache: "no-store" });
      const d = await r.json();
      if (r.ok && Array.isArray(d.periods)) {
        setPeriods(d.periods);
      }
    } catch {
      // ignora erro temporário
    }
  }

  async function handleReopenAndCreateDeprDraft(m: any) {
    if (!disposeTarget || !m?.periodId) return;
    const cleanReason = reopenReason.trim();
    if (cleanReason.length < 10) {
      setReopenActionError("O motivo da reabertura é obrigatório e deve ter pelo menos 10 caracteres.");
      return;
    }
    setBusy(true);
    setReopenActionError(null);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/fiscal/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reopen_period_for_depreciation",
          assetId: disposeTarget.id,
          periodId: m.periodId,
          reason: cleanReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setReopenActionError(data.error || "Não foi possível reabrir o período.");
        return;
      }
      setReopenDraft(data);
      setRecloseAfterPublish(true);
      await Promise.all([refreshPeriods(), loadCurrentTab()]);
      setPreviewRefreshNonce((n) => n + 1);
    } catch (e: any) {
      setReopenActionError(e.message || "Erro ao reabrir o período.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishReopenedDepr() {
    if (!disposeTarget || !reopenDraft?.draftEntry?.id || !reopenDraft?.period?.id) return;
    setBusy(true);
    setReopenActionError(null);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/fiscal/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish_reopened_depreciation",
          entryId: reopenDraft.draftEntry.id,
          periodId: reopenDraft.period.id,
          reclosePeriod: recloseAfterPublish,
          assetId: disposeTarget.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setReopenActionError(data.error || "Não foi possível publicar a amortização de correcção.");
        return;
      }
      const pName = data.period?.name || reopenDraft.period.name;
      const entryNum = data.postedEntry?.entryNumber ?? reopenDraft.draftEntry.entryNumber;
      if (data.periodClosed) {
        setOpenPeriodReviewWarning(null);
        setMessage(
          `Amortização de correcção (#${entryNum}) publicada e período "${pName}" fechado novamente. Pode confirmar o abate.`
        );
      } else {
        setOpenPeriodReviewWarning(
          data.periodWarning ||
            `Atenção: o período "${pName}" permanece aberto e deve ser revisto e fechado.`
        );
        setMessage(
          `Amortização de correcção (#${entryNum}) publicada. Reveja o aviso sobre o período aberto "${pName}".`
        );
      }
      setReopenDraft(null);
      setReopenReason("");
      await Promise.all([refreshPeriods(), loadCurrentTab()]);
      setPreviewRefreshNonce((n) => n + 1);
    } catch (e: any) {
      setReopenActionError(e.message || "Erro ao publicar amortização.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!disposeTarget || !/^\d{4}-\d{2}-\d{2}$/.test(disposeForm.disposalDate)) {
      previewReqIdRef.current += 1;
      setDisposePreview(null);
      setDisposePreviewLoading(false);
      return;
    }
    const reqId = ++previewReqIdRef.current;
    const controller = new AbortController();
    setDisposePreviewLoading(true);
    const timer = setTimeout(async () => {
      try {
        const proceedsMinor = Math.max(0, toMinor(disposeForm.proceedsKz));
        const res = await fetch("/api/fiscal/fixed-assets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            action: "preview_disposal",
            assetId: disposeTarget.id,
            disposalDate: disposeForm.disposalDate,
            reason: disposeForm.reason,
            reasonDetail: disposeForm.reasonDetail,
            disposalProceedsMinor: proceedsMinor,
            proceedsAccountKind: proceedsMinor > 0 ? disposeForm.proceedsAccountKind : undefined,
          }),
        });
        const data = await res.json();
        if (reqId === previewReqIdRef.current) {
          setDisposePreview(
            res.ok
              ? data
              : {
                  canDispose: false,
                  blockers: [data.error || "Não foi possível calcular a pré-visualização."],
                  missingMonths: Array.isArray(data.missingMonths) ? data.missingMonths : [],
                  warnings: [],
                }
          );
        }
      } catch (err: any) {
        if (err?.name !== "AbortError" && reqId === previewReqIdRef.current) {
          setDisposePreview(null);
        }
      } finally {
        if (reqId === previewReqIdRef.current) {
          setDisposePreviewLoading(false);
        }
      }
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disposeTarget, disposeForm.disposalDate, disposeForm.reason, disposeForm.reasonDetail, disposeForm.proceedsKz, disposeForm.proceedsAccountKind, previewRefreshNonce]);

  function openDisposeModal(asset: any) {
    setError(null);
    setMessage(null);
    setReopenReason("");
    setReopenDraft(null);
    setReopenActionError(null);
    setRecloseAfterPublish(true);
    previewReqIdRef.current += 1;
    setDisposePreview(null);
    setDisposePreviewLoading(false);
    const activePeriod = periods.find((p) => p.id === periodId);
    const defaultDate =
      activePeriod && activePeriod.status === "OPEN"
        ? activePeriod.endDate
        : new Date().toISOString().slice(0, 10);
    setDisposeTarget(asset);
    setDisposeForm({
      disposalDate: defaultDate >= asset.startUseDate ? defaultDate : asset.startUseDate,
      reason: "OBSOLESCENCE",
      reasonDetail: "",
      proceedsKz: "0",
      proceedsAccountKind: "BANK",
      confirmed: false,
    });
  }

  async function handleConfirmDispose(e: React.FormEvent) {
    e.preventDefault();
    if (!disposeTarget) return;
    if (!disposeForm.confirmed) {
      setError("Marque a confirmação explícita antes de abater o bem.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const proceedsMinor = Math.max(0, toMinor(disposeForm.proceedsKz));
      const res = await fetch("/api/fiscal/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "dispose",
          assetId: disposeTarget.id,
          disposalDate: disposeForm.disposalDate,
          reason: disposeForm.reason,
          reasonDetail: disposeForm.reasonDetail,
          disposalProceedsMinor: proceedsMinor,
          proceedsAccountKind: proceedsMinor > 0 ? disposeForm.proceedsAccountKind : undefined,
          confirm: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao abater activo fixo.");
      const kindLabel = data.gainLossMinor >= 0 ? "mais-valia" : "menos-valia";
      setMessage(
        `Activo ${data.asset.assetCode} abatido com sucesso. Lançamento #${data.journalEntry?.entryNumber ?? "—"} publicado (VNC ${formatKz(data.netBookValueMinor)}, ${kindLabel} ${formatKz(Math.abs(data.gainLossMinor))}${data.proRataDepreciationMinor > 0 ? `, amort. proporcional ${formatKz(data.proRataDepreciationMinor)}` : ""}).`
      );
      setDisposeTarget(null);
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmReverseDisposal(e: React.FormEvent) {
    e.preventDefault();
    if (!reverseTarget) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/fiscal/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reverse_disposal",
          assetId: reverseTarget.id,
          reason: reverseReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao reverter abate.");
      setMessage(
        `Abate do activo ${data.asset.assetCode} revertido com lançamento de estorno. O histórico foi preservado.`
      );
      setReverseTarget(null);
      setReverseReason("");
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAssetAccountConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!companyId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/fiscal/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_account_config",
          companyId,
          config: assetConfigDraft,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao guardar configuração de contas PGCA.");
      setMessage("Configuração de contas PGCA para activos fixos e abates guardada com sucesso.");
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddSeries(e: React.FormEvent) {
    e.preventDefault();
    if (!companyId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/fiscal/einvoice-inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_series", companyId, ...seriesForm }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao criar série.");
      setMessage(`Série ${data.series.seriesCode} (${data.series.docType}) configurada.`);
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddInventory(e: React.FormEvent) {
    e.preventDefault();
    if (!companyId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/fiscal/einvoice-inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert_inventory",
          companyId,
          fiscalYear,
          productCode: invForm.productCode,
          description: invForm.description,
          category: invForm.category,
          unitOfMeasure: invForm.unitOfMeasure,
          quantity: Number(invForm.quantity),
          unitCostMinor: toMinor(invForm.unitCostKz),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao guardar item de inventário.");
      setMessage(`Artigo ${data.item.productCode} guardado no inventário ${fiscalYear}.`);
      setInvForm((f) => ({ ...f, productCode: "", description: "", unitCostKz: "" }));
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveFx(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/exchange-rates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rateDate: fxForm.rateDate,
          currencyCode: fxForm.currencyCode,
          rateToAoa: Number(fxForm.rateToAoa.replace(",", ".")),
          source: fxForm.source,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao registar taxa BNA.");
      setMessage(`Taxa ${data.rate.currencyCode}/AOA registada para ${data.rate.rateDate}.`);
      setFxForm((f) => ({ ...f, rateToAoa: "" }));
      await loadCurrentTab();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ id: TabId; label: string; Icon: React.ElementType }> = [
    { id: "iva", label: "DP IVA & AGT", Icon: Receipt },
    { id: "retencoes", label: "Retenções (6,5% / IP / IAC)", Icon: Calculator },
    { id: "folha", label: "Folha Salarial (IRT 2026 + INSS)", Icon: Users },
    { id: "industrial", label: "Imposto Industrial (Mod. 1)", Icon: Landmark },
    { id: "activos", label: "Activos Fixos (DP 207/15)", Icon: Building },
    { id: "efatura", label: "E-Fatura & Inventários", Icon: Package },
    { id: "tabelas", label: "Tabelas Fiscais & Câmbios BNA", Icon: FileCheck2 },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
            Fiscalidade Angolana (2026–2027)
          </h1>
          <p className="text-sm text-[#5A6578] mt-1">
            Apuramentos com regras versionadas por data de vigência: DP IVA Modelo 7, Retenções 6,5%,
            Folha IRT (Lei n.º 14/25) + INSS, Imposto Industrial, Activos Fixos (DP 207/15), E-Fatura e Inventários.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Empresa"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="min-w-[260px] rounded-lg border border-[#DCD6C8] bg-white px-3 py-2 text-sm text-[#17243A]"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.nif})
              </option>
            ))}
          </select>
          <select
            aria-label="Período"
            value={periodId}
            onChange={(e) => setPeriodId(e.target.value)}
            className="min-w-[210px] rounded-lg border border-[#DCD6C8] bg-white px-3 py-2 text-sm text-[#17243A]"
          >
            {periods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.status === "CLOSED" ? "Fechado" : "Aberto"})
              </option>
            ))}
          </select>
          <input
            type="number"
            aria-label="Exercício"
            value={fiscalYear}
            onChange={(e) => setFiscalYear(Number(e.target.value))}
            className="w-24 rounded-lg border border-[#DCD6C8] bg-white px-3 py-2 text-sm text-[#17243A]"
          />
          <button
            type="button"
            onClick={loadCurrentTab}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD6C8] bg-white px-3 py-2 text-sm hover:bg-[#FAF8F2] cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Actualizar
          </button>
        </div>
      </div>

      {selectedCompany ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#5A6578] bg-white border border-[#E5E1D7] rounded-xl px-4 py-2.5">
          <span>
            <strong>Regime IVA:</strong> {selectedCompany.regimeIva || "GERAL"}
          </span>
          <span>·</span>
          <span>
            <strong>Imposto Industrial:</strong> {selectedCompany.regimeImpostoIndustrial || "GERAL"}
          </span>
          <span>·</span>
          <span>
            <strong>Província:</strong> {selectedCompany.province || "Não definida"}
            {selectedCompany.province?.toLowerCase() === "cabinda" ? " (Regime Especial 1% IVA)" : ""}
          </span>
          <span>·</span>
          <Link href={`/empresas/${selectedCompany.id}`} className="text-[#0F967D] hover:underline font-medium">
            Editar cadastro fiscal
          </Link>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5 border-b border-[#E5E1D7] pb-2">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              setMessage(null);
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
              tab === id
                ? "bg-[#17243A] text-white"
                : "bg-white border border-[#E5E1D7] text-[#4A576B] hover:bg-[#FAF8F2]"
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {message ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
          {message}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-950">
          {error}
        </div>
      ) : null}
      {openPeriodReviewWarning ? (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
            <span>{openPeriodReviewWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setOpenPeriodReviewWarning(null)}
            className="text-xs font-medium text-amber-900 underline cursor-pointer shrink-0"
          >
            Ocultar
          </button>
        </div>
      ) : null}

      {/* TAB 1: DP IVA & RECONCILIAÇÃO AGT */}
      {tab === "iva" && vatData ? (
        <div className="space-y-4">
          {vatData.thresholdAlerts?.map((a: any, i: number) => (
            <div
              key={i}
              className={`rounded-xl border px-4 py-3 text-sm flex items-start gap-2 ${
                a.severity === "CRITICAL"
                  ? "border-rose-300 bg-rose-50 text-rose-950"
                  : "border-amber-300 bg-amber-50 text-amber-950"
              }`}
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{a.message}</span>
            </div>
          ))}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-4">
              <div className="text-xs text-[#5A6578]">IVA Liquidado (34.5.3)</div>
              <div className="text-lg font-semibold mt-1">{formatKz(vatData.modelo7.ivaLiquidado3453Minor)}</div>
            </div>
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-4">
              <div className="text-xs text-[#5A6578]">IVA Dedutível após Pró-rata (34.5.2)</div>
              <div className="text-lg font-semibold mt-1">{formatKz(vatData.modelo7.ivaDedutivelAposProRataMinor)}</div>
              <div className="text-[11px] text-[#5A6578]">
                Pró-rata efectivo: {(vatData.proRata.effectiveProRataBps / 100).toFixed(2)}%
                {vatData.proRata.applied98PercentRule ? " (regra ≥98% = 100%)" : ""}
              </div>
            </div>
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-4">
              <div className="text-xs text-[#5A6578]">IVA Cativo a Entregar (34.5.6.2)</div>
              <div className="text-lg font-semibold mt-1">{formatKz(vatData.modelo7.ivaCativoPagar34562Minor)}</div>
            </div>
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-4">
              <div className="text-xs text-[#5A6578]">
                {vatData.modelo7.ivaAPagar34561Minor > 0 ? "IVA a Pagar (34.5.6.1)" : "IVA a Recuperar (34.5.7.1)"}
              </div>
              <div className="text-lg font-semibold mt-1 text-[#0F967D]">
                {formatKz(
                  vatData.modelo7.ivaAPagar34561Minor > 0
                    ? vatData.modelo7.ivaAPagar34561Minor
                    : vatData.modelo7.ivaARecuperar34571Minor
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">Apuramento Mensal DP IVA (Modelo 7)</h2>
                <p className="text-xs text-[#5A6578]">
                  {vatData.ruleVersion} · {vatData.legalReference}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-[#5A6578]">
                  Pró-rata (%):
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={proRataPct}
                    onChange={(e) => setProRataPct(Number(e.target.value))}
                    className="ml-1.5 w-16 rounded border border-[#DCD6C8] px-2 py-1 text-xs"
                  />
                </label>
                <a
                  href={`/api/fiscal/vat?companyId=${companyId}&periodId=${periodId}&proRataPct=${proRataPct}&format=pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-1.5 text-xs font-medium text-[#202124] whitespace-nowrap transition-colors"
                >
                  <Printer className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
                  PDF (Mod. 7)
                </a>
                <a
                  href={`/api/fiscal/vat?companyId=${companyId}&periodId=${periodId}&proRataPct=${proRataPct}&format=xlsx`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-1.5 text-xs font-medium text-[#202124] whitespace-nowrap transition-colors"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
                  Excel (.xlsx)
                </a>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGenerateVatDraft}
                  className="rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 text-white px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors"
                >
                  Gerar rascunho de apuramento IVA
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <h3 className="text-sm font-semibold">Reconciliação contra DP IVA pré-preenchida pela AGT</h3>
            <p className="text-xs text-[#5A6578]">
              Cole linhas CSV do Portal do Contribuinte (<code>NIF;Fornecedor;NumeroFactura;Data;Base;IVA;Total</code>) para cruzar factura a factura com os documentos contabilísticos.
            </p>
            <textarea
              rows={4}
              value={agtCsv}
              onChange={(e) => setAgtCsv(e.target.value)}
              placeholder="5401122334;Fornecedor Exemplo Lda;FT 2026/001;2026-12-05;100000;14000;114000"
              className="w-full rounded-lg border border-[#DCD6C8] p-2.5 text-xs font-mono"
            />
            <button
              type="button"
              disabled={busy || !agtCsv.trim()}
              onClick={handleReconcileAgt}
              className="rounded-lg border border-[#17243A] bg-white text-[#17243A] hover:bg-[#FAF8F2] disabled:bg-slate-200 disabled:text-slate-600 disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors"
            >
              Cruzar DP AGT vs Contabilidade
            </button>
          </div>
        </div>
      ) : null}

      {/* TAB 2: RETENÇÕES NA FONTE */}
      {tab === "retencoes" ? (
        <div className="space-y-4">
          <form onSubmit={handleAddWithholding} className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Registar Retenção na Fonte / Auto-Faturação / IP / IAC / Selo</h2>
              {companyId ? (
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/fiscal/withholdings?companyId=${companyId}${periodId ? `&periodId=${periodId}` : ""}&format=pdf`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#F8F9FA] whitespace-nowrap"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
                    Mapa &amp; Comprovativos PDF
                  </a>
                  <a
                    href={`/api/fiscal/withholdings?companyId=${companyId}${periodId ? `&periodId=${periodId}` : ""}&format=xlsx`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#F8F9FA] whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
                    Excel (.xlsx)
                  </a>
                </div>
              ) : null}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end text-xs">
              <div className="space-y-1">
                <label htmlFor="wh-tax-type" className="block font-medium text-slate-700">
                  Tipo de imposto / retenção
                </label>
                <select
                  id="wh-tax-type"
                  value={whForm.taxType}
                  onChange={(e) => setWhForm({ ...whForm, taxType: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                >
                  <option value="II_6_5">Imposto Industrial 6,5% (Serviços)</option>
                  <option value="AUTO_FATURACAO">Auto-Faturação (2% Bens / 6,5% Serv.)</option>
                  <option value="IP_RENDA">Imposto Predial Rendas (15%)</option>
                  <option value="IAC">IAC (15% Secção A / 10% Secção B)</option>
                  <option value="IMPOSTO_SELO">Imposto de Selo (1%)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-regime" className="block font-medium text-slate-700">
                  Regime / Enquadramento
                </label>
                <select
                  id="wh-regime"
                  value={whForm.regime}
                  onChange={(e) => setWhForm({ ...whForm, regime: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                >
                  <option value="RESIDENT">Residente / Provisório</option>
                  <option value="NON_RESIDENT">Não Residente / Liberatório</option>
                  <option value="GOODS">Auto-Fat.: Bens (2%)</option>
                  <option value="SERVICES">Auto-Fat.: Serviços (6,5%)</option>
                  <option value="SECTION_A">IAC Secção A (15%)</option>
                  <option value="SECTION_B">IAC Secção B (10%)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-name" className="block font-medium text-slate-700">
                  Nome do beneficiário
                </label>
                <input
                  id="wh-name"
                  required
                  placeholder="Nome do beneficiário"
                  value={whForm.counterpartyName}
                  onChange={(e) => setWhForm({ ...whForm, counterpartyName: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-nif" className="block font-medium text-slate-700">
                  NIF do beneficiário
                </label>
                <input
                  id="wh-nif"
                  required
                  placeholder="NIF do beneficiário"
                  value={whForm.counterpartyNif}
                  onChange={(e) => setWhForm({ ...whForm, counterpartyNif: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2 font-mono"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-doc-num" className="block font-medium text-slate-700">
                  N.º do documento
                </label>
                <input
                  id="wh-doc-num"
                  placeholder="N.º Documento (ex.: FT 2026/12)"
                  value={whForm.documentNumber}
                  onChange={(e) => setWhForm({ ...whForm, documentNumber: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-doc-date" className="block font-medium text-slate-700">
                  Data do documento
                </label>
                <input
                  id="wh-doc-date"
                  type="date"
                  value={whForm.documentDate}
                  onChange={(e) => setWhForm({ ...whForm, documentDate: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-gross" className="block font-medium text-slate-700">
                  Valor base (Kz)
                </label>
                <input
                  id="wh-gross"
                  required
                  placeholder="Valor Base (Kz)"
                  value={whForm.grossKz}
                  onChange={(e) => setWhForm({ ...whForm, grossKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-vat-captive" className="block font-medium text-slate-700">
                  IVA Cativo
                </label>
                <select
                  id="wh-vat-captive"
                  value={whForm.vatCaptiveRateBps}
                  onChange={(e) => setWhForm({ ...whForm, vatCaptiveRateBps: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                >
                  <option value="0">Sem IVA Cativo</option>
                  <option value="5000">IVA Cativo 50%</option>
                  <option value="10000">IVA Cativo 100%</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] text-white px-4 py-2 text-xs font-medium hover:bg-[#223454] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Calcular e registar retenção
            </button>
          </form>

          {withholdingsData?.items?.length > 0 ? (
            <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#FAF8F2] text-[#5A6578] border-b border-[#E5E1D7]">
                  <tr>
                    <th className="px-3 py-2 text-left">Data</th>
                    <th className="px-3 py-2 text-left">Beneficiário</th>
                    <th className="px-3 py-2 text-left">Imposto</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Base</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Retenção</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">IVA Cativo</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Líquido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE8DF]">
                  {withholdingsData.items.map((w: any) => (
                    <tr key={w.id}>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{w.documentDate}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium">{w.counterpartyName}</div>
                        <div className="text-[11px] text-[#5A6578]">{w.counterpartyNif}</div>
                      </td>
                      <td className="px-3 py-2">
                        {w.taxType} ({(w.withholdingRateBps / 100).toFixed(1)}%)
                        {w.selfBillingDeadline ? (
                          <div className="text-[11px] text-amber-800">Prazo 5d: {w.selfBillingDeadline}</div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatKz(w.grossMinor)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap font-semibold">{formatKz(w.withholdingMinor)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatKz(w.vatCaptiveMinor)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatKz(w.netPayableMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 3: FOLHA SALARIAL IRT 2026 + INSS */}
      {tab === "folha" ? (
        <div className="space-y-4">
          <form onSubmit={handleAddEmployee} className="rounded-2xl border border-[#E8EAED] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-medium text-[#202124]">
                  Colaboradores &amp; Folha Salarial (IRT OGE 2026 Lei n.º 14/25 + INSS 3%/8%)
                </h2>
                <p className="text-xs text-[#5F6368] mt-0.5">
                  {(payrollData?.employees?.length ?? 0)} colaborador(es) activo(s) cadastrado(s) nesta empresa.
                </p>
              </div>
              <button
                type="button"
                disabled={busy || !periodId || (payrollData?.employees?.length ?? 0) === 0}
                onClick={handleProcessPayroll}
                className="rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed text-white px-4 py-2 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors"
              >
                {busy
                  ? "A processar folha..."
                  : `Processar Folha (${payrollData?.employees?.length ?? 0}) + Gerar Lançamento`}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end text-xs">
              <div className="space-y-1">
                <label htmlFor="emp-code" className="block font-medium text-slate-700">
                  Código do colaborador
                </label>
                <input
                  id="emp-code"
                  required
                  placeholder="Código (ex.: COL-01)"
                  value={empForm.code}
                  onChange={(e) => setEmpForm({ ...empForm, code: e.target.value })}
                  className="w-full rounded-lg border border-[#DADCE0] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="emp-name" className="block font-medium text-slate-700">
                  Nome completo
                </label>
                <input
                  id="emp-name"
                  required
                  placeholder="Nome completo"
                  value={empForm.fullName}
                  onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })}
                  className="w-full rounded-lg border border-[#DADCE0] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="emp-nif" className="block font-medium text-slate-700">
                  NIF / BI
                </label>
                <input
                  id="emp-nif"
                  placeholder="NIF / BI"
                  value={empForm.nif}
                  onChange={(e) => setEmpForm({ ...empForm, nif: e.target.value })}
                  className="w-full rounded-lg border border-[#DADCE0] px-2.5 py-2 font-mono"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="emp-base" className="block font-medium text-slate-700">
                  Salário base (Kz)
                </label>
                <input
                  id="emp-base"
                  required
                  placeholder="Salário Base (Kz)"
                  value={empForm.baseSalaryKz}
                  onChange={(e) => setEmpForm({ ...empForm, baseSalaryKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DADCE0] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="emp-food" className="block font-medium text-slate-700">
                  Subsídio de alimentação (Kz)
                </label>
                <input
                  id="emp-food"
                  placeholder="Sub. Alimentação (Kz)"
                  value={empForm.foodKz}
                  onChange={(e) => setEmpForm({ ...empForm, foodKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DADCE0] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="emp-transport" className="block font-medium text-slate-700">
                  Subsídio de transporte (Kz)
                </label>
                <input
                  id="emp-transport"
                  placeholder="Sub. Transporte (Kz)"
                  value={empForm.transportKz}
                  onChange={(e) => setEmpForm({ ...empForm, transportKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DADCE0] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="emp-family" className="block font-medium text-slate-700">
                  Abono de família (Kz)
                </label>
                <input
                  id="emp-family"
                  placeholder="Abono Família (Kz)"
                  value={empForm.familyKz}
                  onChange={(e) => setEmpForm({ ...empForm, familyKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DADCE0] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="emp-role-type" className="block font-medium text-slate-700">
                  Categoria PGCA
                </label>
                <select
                  id="emp-role-type"
                  aria-label="Categoria PGCA do colaborador"
                  value={empForm.roleType}
                  onChange={(e) =>
                    setEmpForm({
                      ...empForm,
                      roleType: e.target.value === "BOARD_MEMBER" ? "BOARD_MEMBER" : "EMPLOYEE",
                    })
                  }
                  className="w-full rounded-lg border border-[#DADCE0] bg-white px-2.5 py-2"
                >
                  <option value="EMPLOYEE">Empregado (72.2 / 36.1.2)</option>
                  <option value="BOARD_MEMBER">Órgão Social (72.1 / 36.1.1)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="emp-irt" className="block font-medium text-slate-700">
                  Enquadramento IRT
                </label>
                <select
                  id="emp-irt"
                  value={empForm.irtExemptReason}
                  onChange={(e) => setEmpForm({ ...empForm, irtExemptReason: e.target.value })}
                  className="w-full rounded-lg border border-[#DADCE0] bg-white px-2.5 py-2"
                >
                  <option value="NONE">Regime normal IRT</option>
                  <option value="OVER_60">Isento IRT (&gt; 60 anos)</option>
                  <option value="VETERAN">Isento IRT (Antigo Combatente)</option>
                  <option value="DISABILITY_50">Isento IRT (Invalidez ≥ 50%)</option>
                </select>
              </div>
            </div>
            <div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 text-white px-4 py-2 text-xs font-medium cursor-pointer transition-colors"
              >
                {busy ? "A adicionar..." : "+ Adicionar colaborador"}
              </button>
            </div>
          </form>

          {/* Tabela de Colaboradores Cadastrados */}
          <div className="rounded-2xl border border-[#E8EAED] bg-white overflow-hidden">
            <div className="px-4 py-3 bg-[#F8F9FA] border-b border-[#E8EAED] flex items-center justify-between text-xs">
              <span className="font-medium text-[#202124]">
                Colaboradores Cadastrados ({payrollData?.employees?.length ?? 0})
              </span>
              {!periodId ? (
                <span className="text-amber-700">Seleccione um período aberto para processar a folha.</span>
              ) : null}
            </div>
            {(payrollData?.employees?.length ?? 0) === 0 ? (
              <div className="p-6 text-center text-xs text-[#5F6368]">
                Ainda não existem colaboradores cadastrados nesta empresa. Adicione acima para calcular IRT e INSS.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8F9FA] text-[#5F6368] border-b border-[#E8EAED]">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Código</th>
                      <th className="px-3 py-2 text-left font-medium">Colaborador</th>
                      <th className="px-3 py-2 text-left font-medium">Categoria</th>
                      <th className="px-3 py-2 text-left font-medium">NIF / BI</th>
                      <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Salário Base</th>
                      <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Sub. Alim.</th>
                      <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Sub. Transp.</th>
                      <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Abono Fam.</th>
                      <th className="px-3 py-2 text-left font-medium">IRT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F4]">
                    {payrollData.employees.map((emp: any) => (
                      <tr key={emp.id} className="hover:bg-[#F8F9FA]">
                        <td className="px-3 py-2.5 font-mono text-[#5F6368] whitespace-nowrap">{emp.code}</td>
                        <td className="px-3 py-2.5 font-medium text-[#202124]">{emp.fullName}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              emp.roleType === "BOARD_MEMBER"
                                ? "bg-[#E8F0FE] text-[#1967D2]"
                                : "bg-[#F1F3F4] text-[#3C4043]"
                            }`}
                          >
                            {emp.roleType === "BOARD_MEMBER" ? "Órgão Social" : "Empregado"}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[#5F6368] whitespace-nowrap">{emp.nif || "—"}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(emp.baseSalaryMinor)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(emp.foodAllowanceMinor ?? 0)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(emp.transportAllowanceMinor ?? 0)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatKz(emp.familyAllowanceMinor ?? 0)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="rounded-full bg-[#F1F3F4] px-2 py-0.5 text-[11px] text-[#3C4043]">
                            {emp.irtExemptReason === "NONE" || !emp.irtExemptReason
                              ? "Normal"
                              : emp.irtExemptReason === "OVER_60"
                              ? "Isento >60a"
                              : emp.irtExemptReason === "VETERAN"
                              ? "Ant. Comb."
                              : "Invalidez ≥50%"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Processamentos de Folha Salarial e Recibos Calculados */}
          {payrollData?.runs?.length > 0 ? (
            <div className="space-y-4">
              {payrollData.runs.map((run: any) => (
                <div key={run.id} className="rounded-2xl border border-[#E8EAED] bg-white overflow-hidden">
                  <div className="px-4 py-3.5 bg-[#F8F9FA] border-b border-[#E8EAED] flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs space-y-1">
                      <div className="font-medium text-[#202124]">
                        Folha Processada · {run.employeeCount} colaborador(es) · Regras {run.ruleVersion}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[#5F6368]">
                        <span className="whitespace-nowrap">
                          Bruto: <strong className="text-[#202124]">{formatKz(run.totalGrossMinor)}</strong>
                        </span>
                        <span className="whitespace-nowrap">
                          IRT: <strong className="text-[#202124]">{formatKz(run.totalIrtMinor)}</strong>
                        </span>
                        <span className="whitespace-nowrap">
                          INSS 3% + 8%:{" "}
                          <strong className="text-[#202124]">
                            {formatKz(run.totalInssEmployeeMinor + run.totalInssEmployerMinor)}
                          </strong>
                        </span>
                        <span className="whitespace-nowrap">
                          Líquido: <strong className="text-[#1A73E8]">{formatKz(run.totalNetMinor)}</strong>
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {run.journalEntryId ? (
                        <Link
                          href={`/lancamentos/${run.journalEntryId}`}
                          className="rounded-full bg-[#E8F0FE] text-[#1967D2] px-3 py-1.5 font-medium whitespace-nowrap"
                        >
                          Ver lançamento
                        </Link>
                      ) : null}
                      <a
                        href={`/api/fiscal/payroll?runId=${run.id}&pdfMode=MAPA_IRT_INSS`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-3 py-1.5 hover:bg-[#F1F3F4] whitespace-nowrap"
                      >
                        <Printer className="h-3 w-3 text-[#1A73E8]" aria-hidden="true" />
                        Mapa IRT/INSS PDF
                      </a>
                      <a
                        href={`/api/fiscal/payroll?runId=${run.id}&pdfMode=RECIBOS`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-3 py-1.5 hover:bg-[#F1F3F4] whitespace-nowrap"
                      >
                        <Printer className="h-3 w-3 text-[#1A73E8]" aria-hidden="true" />
                        Recibos PDF
                      </a>
                      <a
                        href={`/api/fiscal/payroll?runId=${run.id}&pdfMode=MODELO_2`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-3 py-1.5 hover:bg-[#F1F3F4] whitespace-nowrap"
                      >
                        <Printer className="h-3 w-3 text-[#1A73E8]" aria-hidden="true" />
                        Modelo 2 PDF
                      </a>
                      <a
                        href={`/api/fiscal/payroll?runId=${run.id}&format=xlsx`}
                        className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-3 py-1.5 hover:bg-[#F1F3F4] whitespace-nowrap"
                      >
                        <FileSpreadsheet className="h-3 w-3 text-[#188038]" aria-hidden="true" />
                        Excel (.xlsx)
                      </a>
                    </div>
                  </div>

                  {Array.isArray(run.items) && run.items.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-white text-[#5F6368] border-b border-[#E8EAED]">
                          <tr>
                            <th className="px-3 py-2 text-left font-medium">Colaborador</th>
                            <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Bruto</th>
                            <th className="px-3 py-2 text-right font-medium whitespace-nowrap">INSS Trab. (3%)</th>
                            <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Matéria IRT</th>
                            <th className="px-3 py-2 text-right font-medium whitespace-nowrap">IRT</th>
                            <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Líquido</th>
                            <th className="px-3 py-2 text-right font-medium whitespace-nowrap">INSS Emp. (8%)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F3F4]">
                          {run.items.map((it: any) => (
                            <tr key={it.id} className="hover:bg-[#F8F9FA]">
                              <td className="px-3 py-2">
                                <div className="font-medium text-[#202124]">{it.employeeName}</div>
                                {it.employeeNif ? (
                                  <div className="text-[11px] font-mono text-[#5F6368]">{it.employeeNif}</div>
                                ) : null}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                {formatKz(it.grossMinor)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                {formatKz(it.inssEmployeeMinor)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                {formatKz(it.irtTaxableMinor)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                                {formatKz(it.irtMinor)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums font-medium text-[#1A73E8] whitespace-nowrap">
                                {formatKz(it.netSalaryMinor)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-[#5F6368] whitespace-nowrap">
                                {formatKz(it.inssEmployerMinor)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-[#F8F9FA] border-t border-[#E8EAED] font-medium text-[#202124]">
                          <tr>
                            <td className="px-3 py-2">Totais da Folha</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                              {formatKz(run.totalGrossMinor)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                              {formatKz(run.totalInssEmployeeMinor)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">—</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                              {formatKz(run.totalIrtMinor)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-[#1A73E8] whitespace-nowrap">
                              {formatKz(run.totalNetMinor)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                              {formatKz(run.totalInssEmployerMinor)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4: IMPOSTO INDUSTRIAL */}
      {tab === "industrial" ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Apuramento de Imposto Industrial — Exercício {fiscalYear}</h2>
              {companyId ? (
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/fiscal/industrial-tax?companyId=${companyId}&fiscalYear=${fiscalYear}&format=pdf`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#F8F9FA] whitespace-nowrap"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
                    Modelo 1 PDF
                  </a>
                  <a
                    href={`/api/fiscal/industrial-tax?companyId=${companyId}&fiscalYear=${fiscalYear}&format=xlsx`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#F8F9FA] whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
                    Excel (.xlsx)
                  </a>
                </div>
              ) : null}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Multas e coimas não dedutíveis (Kz)</span>
                <input
                  value={iiAdj.finesKz}
                  onChange={(e) => setIiAdj({ ...iiAdj, finesKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Despesas de representação (Kz)</span>
                <input
                  value={iiAdj.representationKz}
                  onChange={(e) => setIiAdj({ ...iiAdj, representationKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Desp. ind. doc. · Autón. 2% (Kz)</span>
                <input
                  value={iiAdj.improperDocKz}
                  onChange={(e) => setIiAdj({ ...iiAdj, improperDocKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Desp. não doc. · Autón. 4% (Kz)</span>
                <input
                  value={iiAdj.undocumentedKz}
                  onChange={(e) => setIiAdj({ ...iiAdj, undocumentedKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Pagamento Provisório 2% (Kz)</span>
                <input
                  value={iiAdj.provisionalPaidKz}
                  onChange={(e) => setIiAdj({ ...iiAdj, provisionalPaidKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Crédito Retenções 6,5% suportadas (Kz)</span>
                <input
                  value={iiAdj.withholdingsCreditKz}
                  onChange={(e) => setIiAdj({ ...iiAdj, withholdingsCreditKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </label>
            </div>
            {(iiData?.suggestedWithholdingsCreditMinor ?? 0) > 0 ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
                <span>
                  Pré-preenchido com o saldo devedor acumulado da conta{" "}
                  <strong className="font-mono">
                    {(iiData?.withholdingCreditAccounts ?? [])
                      .map((a: any) => a.code)
                      .join(" + ") || "34.1.1"}
                  </strong>
                  : <strong>{formatKz(iiData.suggestedWithholdingsCreditMinor)}</strong> (editável).
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setIiAdj({
                      ...iiAdj,
                      withholdingsCreditKz: (iiData.suggestedWithholdingsCreditMinor / 100)
                        .toFixed(2)
                        .replace(/\.00$/, ""),
                    })
                  }
                  className="font-semibold underline hover:text-emerald-800 cursor-pointer whitespace-nowrap"
                >
                  Repor saldo 34.1.1
                </button>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCalcIndustrialTax(false)}
                className="rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 text-white px-4 py-2 text-xs font-medium cursor-pointer transition-colors"
              >
                Calcular Modelo 1 / Simplificado
              </button>
              <button
                type="button"
                disabled={busy || !periodId}
                onClick={() => handleCalcIndustrialTax(true)}
                className="rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed text-white px-4 py-2 text-xs font-medium cursor-pointer transition-colors"
              >
                Calcular + Gerar Rascunho 87.1
              </button>
            </div>
            {iiData?.filing ? (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 text-xs">
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Lucro Tributável</div>
                  <div className="font-semibold text-sm mt-0.5">{formatKz(iiData.filing.taxableProfitMinor)}</div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Colecta ({(iiData.filing.taxRateBps / 100).toFixed(1)}%)</div>
                  <div className="font-semibold text-sm mt-0.5">{formatKz(iiData.filing.collectedTaxMinor)}</div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">Tributações Autónomas</div>
                  <div className="font-semibold text-sm mt-0.5">{formatKz(iiData.filing.autonomousTaxMinor)}</div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] p-3">
                  <div className="text-[#5A6578]">A Pagar / (A Recuperar)</div>
                  <div className="font-semibold text-sm mt-0.5">{formatKz(iiData.filing.payableOrRefundableMinor)}</div>
                </div>
              </div>
            ) : null}
          </div>

          <form onSubmit={handleAddLoss} className="rounded-xl border border-[#E5E1D7] bg-white p-5 flex flex-wrap items-end gap-3 text-xs">
            <label className="space-y-1">
              <span>Ano de origem do prejuízo fiscal</span>
              <input
                type="number"
                value={lossForm.originYear}
                onChange={(e) => setLossForm({ ...lossForm, originYear: e.target.value })}
                className="block rounded-lg border border-[#DCD6C8] px-2.5 py-2 w-28"
              />
            </label>
            <label className="space-y-1">
              <span>Valor do prejuízo reportável (5 anos, Kz)</span>
              <input
                required
                value={lossForm.lossKz}
                onChange={(e) => setLossForm({ ...lossForm, lossKz: e.target.value })}
                className="block rounded-lg border border-[#DCD6C8] px-2.5 py-2 w-48"
              />
            </label>
            <button type="submit" className="rounded-lg border border-[#17243A] px-3 py-2 font-medium cursor-pointer">
              Registar prejuízo fiscal
            </button>
          </form>
        </div>
      ) : null}

      {/* TAB 5: ACTIVOS FIXOS */}
      {tab === "activos" ? (
        <div className="space-y-4">
          {assetsData?.summary ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-[#E5E1D7] bg-white p-3.5">
                <div className="text-[#5A6578]">Bens em Exploração</div>
                <div className="text-lg font-semibold text-[#17243A] mt-0.5 tabular-nums">
                  {assetsData.summary.activeCount + assetsData.summary.fullyDepreciatedCount}
                </div>
              </div>
              <div className="rounded-xl border border-[#E5E1D7] bg-white p-3.5">
                <div className="text-[#5A6578]">Custo Activo</div>
                <div className="text-lg font-semibold text-[#17243A] mt-0.5 font-mono tabular-nums">
                  {formatKz(assetsData.summary.activeCostMinor)}
                </div>
              </div>
              <div className="rounded-xl border border-[#E5E1D7] bg-white p-3.5">
                <div className="text-[#5A6578]">Valor Líquido Activo</div>
                <div className="text-lg font-semibold text-[#0F967D] mt-0.5 font-mono tabular-nums">
                  {formatKz(assetsData.summary.activeNetBookValueMinor)}
                </div>
              </div>
              <div className="rounded-xl border border-[#E5E1D7] bg-white p-3.5">
                <div className="text-[#5A6578]">Bens Abatidos</div>
                <div className="text-lg font-semibold text-rose-700 mt-0.5 tabular-nums">
                  {assetsData.summary.disposedCount}
                </div>
              </div>
            </div>
          ) : null}

          <form onSubmit={handleAddAsset} className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <div ref={depreciationBarRef} className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Activos Fixos / Imobilizado (Decreto Presidencial n.º 207/15)</h2>
                {periodId ? (
                  <p className="text-[11px] text-[#5A6578] mt-0.5">
                    Período seleccionado para amortização:{" "}
                    <strong className="text-[#17243A]">
                      {periods.find((p) => p.id === periodId)?.name ?? "—"}
                    </strong>
                    {lastDeprEntryId ? (
                      <>
                        {" · "}
                        <Link
                          href={`/lancamentos/${lastDeprEntryId}`}
                          className="font-semibold text-[#0F967D] hover:underline"
                        >
                          Abrir e publicar rascunho de amortização →
                        </Link>
                      </>
                    ) : null}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || !periodId}
                  onClick={handleRunDepreciation}
                  className="rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed text-white px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors"
                >
                  Amortizar Mês + Rascunho 73/18
                </button>
                <button
                  type="button"
                  onClick={() => setShowAssetConfig((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#F8F9FA] whitespace-nowrap cursor-pointer"
                >
                  <Settings2 className="h-3.5 w-3.5 text-[#5A6578]" aria-hidden="true" />
                  Contas PGCA
                </button>
                {companyId ? (
                  <>
                    <a
                      href={`/api/fiscal/fixed-assets?companyId=${companyId}&format=pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#F8F9FA] whitespace-nowrap"
                    >
                      <Printer className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
                      Mapa PDF
                    </a>
                    <a
                      href={`/api/fiscal/fixed-assets?companyId=${companyId}&format=xlsx`}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#DADCE0] bg-white px-3 py-1.5 text-xs font-medium text-[#202124] hover:bg-[#F8F9FA] whitespace-nowrap"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
                      Excel (.xlsx)
                    </a>
                  </>
                ) : null}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end text-xs">
              <div className="space-y-1">
                <label htmlFor="asset-code" className="block font-medium text-slate-700">
                  Código do bem
                </label>
                <input
                  id="asset-code"
                  required
                  placeholder="Código (IMOB-01)"
                  value={assetForm.assetCode}
                  onChange={(e) => setAssetForm({ ...assetForm, assetCode: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="asset-desc" className="block font-medium text-slate-700">
                  Descrição do bem
                </label>
                <input
                  id="asset-desc"
                  required
                  placeholder="Descrição do bem"
                  value={assetForm.description}
                  onChange={(e) => setAssetForm({ ...assetForm, description: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="asset-cat" className="block font-medium text-slate-700">
                  Categoria fiscal (DP 207/15)
                </label>
                <select
                  id="asset-cat"
                  value={assetForm.categoryCode}
                  onChange={(e) => setAssetForm({ ...assetForm, categoryCode: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                >
                  {(assetsData?.catalog?.categories ?? []).map((c: any) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.label} (máx. {(c.maxRateBps / 100).toFixed(2)}%)
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="asset-date" className="block font-medium text-slate-700">
                  Data de aquisição
                </label>
                <input
                  id="asset-date"
                  type="date"
                  value={assetForm.acquisitionDate}
                  onChange={(e) => setAssetForm({ ...assetForm, acquisitionDate: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="asset-cost" className="block font-medium text-slate-700">
                  Custo de aquisição (Kz)
                </label>
                <input
                  id="asset-cost"
                  required
                  placeholder="Custo Aquisição (Kz)"
                  value={assetForm.costKz}
                  onChange={(e) => setAssetForm({ ...assetForm, costKz: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="asset-rate" className="block font-medium text-slate-700">
                  Taxa cont. % (opcional)
                </label>
                <input
                  id="asset-rate"
                  placeholder="Taxa cont. % (opcional)"
                  value={assetForm.accountingRatePct}
                  onChange={(e) => setAssetForm({ ...assetForm, accountingRatePct: e.target.value })}
                  className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                />
              </div>
            </div>
            <button type="submit" className="rounded-lg bg-[#17243A] text-white px-4 py-2 text-xs font-medium cursor-pointer">
              Registar activo fixo
            </button>
          </form>

          {showAssetConfig && assetsData?.effectiveAccountConfig ? (
            <form
              onSubmit={handleSaveAssetAccountConfig}
              className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[#17243A]">
                    Configuração de Contas PGCA (Activos Fixos e Abates)
                  </h3>
                  <p className="text-[11px] text-[#5A6578]">
                    Contas do plano desta empresa usadas nos lançamentos automáticos de amortização e abate. Deixe em branco para usar o padrão PGCA (Decreto n.º 82/01).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAssetConfig(false)}
                  className="rounded-lg p-1 text-[#5A6578] hover:bg-[#FAF8F2] cursor-pointer"
                  aria-label="Fechar configuração"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                {ASSET_CONFIG_FIELDS.map((field) => {
                  const eff = assetsData.effectiveAccountConfig?.[field.key];
                  return (
                    <div key={field.key} className="space-y-1">
                      <label htmlFor={`cfg-${field.key}`} className="block font-medium text-slate-700">
                        {field.label}
                      </label>
                      <select
                        id={`cfg-${field.key}`}
                        value={assetConfigDraft[field.key] ?? ""}
                        onChange={(e) =>
                          setAssetConfigDraft((prev) => ({
                            ...prev,
                            [field.key]: e.target.value,
                          }))
                        }
                        className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2 py-1.5"
                      >
                        <option value="">
                          Padrão ({eff?.code ?? "—"}
                          {eff?.name ? ` — ${eff.name}` : ""})
                        </option>
                        {(assetsData.postableAccounts ?? []).map((acc: any) => (
                          <option key={acc.id} value={acc.code}>
                            {acc.code} — {acc.name}
                          </option>
                        ))}
                      </select>
                      <div className="text-[10px] text-[#5A6578]">{field.help}</div>
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAssetConfigDraft({})}
                  className="rounded-lg border border-[#DCD6C8] px-3 py-1.5 text-xs font-medium text-[#4A576B] hover:bg-[#FAF8F2] cursor-pointer"
                >
                  Repor padrões PGCA
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-[#17243A] text-white px-4 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  Guardar configuração PGCA
                </button>
              </div>
            </form>
          ) : null}

          {assetsData?.assets?.length > 0 ? (
            <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#FAF8F2] border-b border-[#E5E1D7] text-[#5A6578]">
                  <tr>
                    <th className="px-3 py-2 text-left">Código</th>
                    <th className="px-3 py-2 text-left">Bem</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Custo</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Taxa / Limite</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Amort. Acumulada</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Valor Líquido</th>
                    <th className="px-3 py-2 text-center whitespace-nowrap">Estado</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Acções</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE8DF]">
                  {assetsData.assets.map((a: any) => (
                    <tr key={a.id} className={a.status === "DISPOSED" ? "bg-rose-50/30" : ""}>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{a.assetCode}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-[#17243A]">{a.description}</div>
                        <div className="text-[11px] text-[#5A6578]">
                          {a.categoryCode} · Aquisição {formatDateAO(a.acquisitionDate)}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatKz(a.acquisitionCostMinor)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {(a.accountingRateBps / 100).toFixed(2)}% / {(a.fiscalMaxRateBps / 100).toFixed(2)}%
                        {a.exceedsFiscalLimit ? (
                          <span className="ml-1 text-amber-700 font-semibold">(Excede)</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatKz(a.accumulatedDeprMinor)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                        {formatKz(a.status === "DISPOSED" ? 0 : a.netBookValueMinor)}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <StatusBadge
                            status={a.status}
                            overrideLabel={a.status === "ACTIVE" ? "Activo" : undefined}
                          />
                          {a.status === "DISPOSED" ? (
                            <div className="text-[10px] text-[#5A6578] leading-tight text-center max-w-[160px]">
                              <div>{a.disposalDate ? formatDateAO(a.disposalDate) : ""}</div>
                              <div>{a.disposalReasonLabel}</div>
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {a.status !== "DISPOSED" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openDisposeModal(a)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                          >
                            <Archive className="h-3 w-3" aria-hidden="true" />
                            Abater
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {a.disposalJournalEntryId ? (
                              <Link
                                href={`/lancamentos/${a.disposalJournalEntryId}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#DCD6C8] bg-white px-2 py-1 text-[11px] font-medium text-[#17243A] hover:bg-[#FAF8F2]"
                                title="Ver lançamento contabilístico do abate"
                              >
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                Lanç.
                              </Link>
                            ) : null}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setReverseTarget(a);
                                setReverseReason("");
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-50 cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              Reverter abate
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {assetsData?.disposalEvents?.length > 0 ? (
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5A6578]">
                Histórico de Abates e Estornos (Auditoria)
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#FAF8F2] border-b border-[#E5E1D7] text-[#5A6578]">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left">Tipo</th>
                      <th className="px-2.5 py-1.5 text-left">Data</th>
                      <th className="px-2.5 py-1.5 text-left">Bem</th>
                      <th className="px-2.5 py-1.5 text-left">Motivo</th>
                      <th className="px-2.5 py-1.5 text-right">VNC</th>
                      <th className="px-2.5 py-1.5 text-right">Venda</th>
                      <th className="px-2.5 py-1.5 text-right">Mais/Menos-Valia</th>
                      <th className="px-2.5 py-1.5 text-left">Utilizador</th>
                      <th className="px-2.5 py-1.5 text-right">Lançamento</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE8DF]">
                    {assetsData.disposalEvents.map((ev: any) => (
                      <tr key={ev.id}>
                        <td className="px-2.5 py-1.5">
                          <StatusBadge
                            status={ev.eventType === "DISPOSED" ? "DISPOSED" : "REVERSED"}
                            overrideLabel={ev.eventType === "DISPOSED" ? "Abate" : "Estorno"}
                          />
                        </td>
                        <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">{formatDateAO(ev.eventDate)}</td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                          <span className="font-mono font-medium">{ev.assetCode}</span>
                        </td>
                        <td className="px-2.5 py-1.5">{ev.reasonLabel}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{formatKz(ev.netBookValueMinor)}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{formatKz(ev.proceedsMinor)}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{formatKz(ev.gainLossMinor)}</td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">{ev.actorName || "—"}</td>
                        <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                          {ev.journalEntryId ? (
                            <Link
                              href={`/lancamentos/${ev.journalEntryId}`}
                              className="text-[#0F967D] hover:underline font-medium"
                            >
                              Abrir
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* MODAL: ABATE DE ACTIVO FIXO */}
          {disposeTarget ? (
            (() => {
              const targetPeriod = periods.find(
                (p) => disposeForm.disposalDate >= p.startDate && disposeForm.disposalDate <= p.endDate
              );
              const isPeriodClosed = targetPeriod?.status === "CLOSED";
              const hasExistingDepr = Boolean(
                targetPeriod &&
                  (assetsData?.depreciations ?? []).some(
                    (d: any) =>
                      d.assetId === disposeTarget.id &&
                      d.periodId === targetPeriod.id &&
                      !d.isReversed
                  )
              );
              const proRata = previewDisposalProRata(disposeTarget, disposeForm.disposalDate, hasExistingDepr);
              const proceedsMinor = Math.max(0, toMinor(disposeForm.proceedsKz));
              const serverPreview = disposePreview && !disposePreview.error ? disposePreview : null;
              const projectedCatchUp = serverPreview ? Number(serverPreview.catchUpDepreciationMinor ?? 0) : 0;
              const projectedProRata = serverPreview ? Number(serverPreview.proRataDepreciationMinor ?? 0) : proRata.proRataMinor;
              const projectedAccum = serverPreview
                ? Number(serverPreview.totalAccumulatedDeprMinor ?? Number(disposeTarget.accumulatedDeprMinor ?? 0) + projectedCatchUp + projectedProRata)
                : Number(disposeTarget.accumulatedDeprMinor ?? 0) + proRata.proRataMinor;
              const projectedNbv = serverPreview
                ? Number(serverPreview.netBookValueMinor ?? Math.max(0, Number(disposeTarget.acquisitionCostMinor) - projectedAccum))
                : Math.max(0, Number(disposeTarget.acquisitionCostMinor) - projectedAccum);
              const projectedGainLoss = serverPreview
                ? Number(serverPreview.gainLossMinor ?? proceedsMinor - projectedNbv)
                : proceedsMinor - projectedNbv;
              const previewWarnings: string[] = Array.isArray(serverPreview?.warnings) ? serverPreview.warnings : [];
              const previewBlockers: string[] = Array.isArray(serverPreview?.blockers) ? serverPreview.blockers : [];
              const missingMonths: any[] = Array.isArray(serverPreview?.missingMonths) ? serverPreview.missingMonths : [];
              const monthsBreakdown: any[] = Array.isArray(serverPreview?.monthsBreakdown) ? serverPreview.monthsBreakdown : [];
              const canReopenPeriods = Boolean(
                serverPreview?.canReopenPeriod ?? (userRole === "ADMIN" || userRole === "ACCOUNTANT")
              );
              const canSubmitDispose = serverPreview
                ? Boolean(serverPreview.canDispose) &&
                  previewBlockers.length === 0 &&
                  missingMonths.length === 0 &&
                  !reopenDraft
                : false;
              const effCfg = assetsData?.effectiveAccountConfig ?? {};
              const resultAccountCode =
                serverPreview?.accountsUsed?.resultAccountCode ??
                (projectedGainLoss > 0
                  ? disposeForm.reason === "CASUALTY"
                    ? effCfg.disposalGainCasualtyCode?.code ?? "69.4"
                    : effCfg.disposalGainTangibleCode?.code ?? "68.3.1"
                  : disposeForm.reason === "CASUALTY"
                  ? effCfg.disposalLossCasualtyCode?.code ?? "79.4"
                  : proceedsMinor > 0 || disposeForm.reason === "SALE"
                  ? effCfg.disposalLossSaleTangibleCode?.code ?? "78.3.1"
                  : effCfg.disposalLossWriteOffCode?.code ?? "78.3.3");
              const proceedsAccountCode =
                serverPreview?.accountsUsed?.proceedsAccountCode ??
                (disposeForm.proceedsAccountKind === "CASH"
                  ? effCfg.cashAccountCode?.code ?? "45.1.1"
                  : disposeForm.proceedsAccountKind === "CLIENTS"
                  ? effCfg.clientsAccountCode?.code ?? "37.2.1"
                  : effCfg.bankAccountCode?.code ?? "43.1.1");

              return (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
                  <form
                    onSubmit={handleConfirmDispose}
                    className="w-full max-w-lg rounded-2xl border border-[#E5E1D7] bg-white p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-semibold text-[#17243A]">
                          Abater activo fixo — {disposeTarget.assetCode}
                        </h3>
                        <p className="text-xs text-[#5A6578] mt-0.5">
                          {disposeTarget.description} · Custo {formatKz(disposeTarget.acquisitionCostMinor)} · Amort. acum. actual {formatKz(disposeTarget.accumulatedDeprMinor)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          previewReqIdRef.current += 1;
                          setDisposePreview(null);
                          setDisposePreviewLoading(false);
                          setDisposeTarget(null);
                        }}
                        className="rounded-lg p-1 text-[#5A6578] hover:bg-[#FAF8F2] cursor-pointer"
                        aria-label="Fechar modal"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="space-y-1">
                        <label htmlFor="dispose-date" className="block font-medium text-slate-700">
                          Data do abate *
                        </label>
                        <input
                          id="dispose-date"
                          type="date"
                          required
                          value={disposeForm.disposalDate}
                          onChange={(e) => setDisposeForm({ ...disposeForm, disposalDate: e.target.value })}
                          className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                        />
                        {targetPeriod ? (
                          <div className={`text-[11px] ${isPeriodClosed ? "text-rose-700 font-semibold" : "text-emerald-700"}`}>
                            Período: {targetPeriod.name} ({isPeriodClosed ? "FECHADO — abate bloqueado" : "Aberto"})
                          </div>
                        ) : (
                          <div className="text-[11px] text-rose-700">
                            Sem período contabilístico criado para esta data.
                          </div>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="dispose-reason" className="block font-medium text-slate-700">
                          Motivo *
                        </label>
                        <select
                          id="dispose-reason"
                          value={disposeForm.reason}
                          onChange={(e) =>
                            setDisposeForm({
                              ...disposeForm,
                              reason: e.target.value as any,
                            })
                          }
                          className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                        >
                          {DISPOSAL_REASON_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1 sm:col-span-2">
                        <label htmlFor="dispose-detail" className="block font-medium text-slate-700">
                          {disposeForm.reason === "OTHER"
                            ? "Descrição do motivo *"
                            : "Observações / detalhe (opcional)"}
                        </label>
                        <input
                          id="dispose-detail"
                          required={disposeForm.reason === "OTHER"}
                          placeholder={
                            disposeForm.reason === "OTHER"
                              ? "Descreva obrigatoriamente o motivo do abate..."
                              : "Ex.: guia de entrega, n.º do auto de sinistro, comprador..."
                          }
                          value={disposeForm.reasonDetail}
                          onChange={(e) => setDisposeForm({ ...disposeForm, reasonDetail: e.target.value })}
                          className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="dispose-proceeds" className="block font-medium text-slate-700">
                          Valor de venda (Kz)
                        </label>
                        <input
                          id="dispose-proceeds"
                          placeholder="0.00"
                          value={disposeForm.proceedsKz}
                          onChange={(e) => setDisposeForm({ ...disposeForm, proceedsKz: e.target.value })}
                          className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2 font-mono"
                        />
                      </div>

                      {proceedsMinor > 0 ? (
                        <div className="space-y-1">
                          <label htmlFor="dispose-acc-kind" className="block font-medium text-slate-700">
                            Conta de recebimento
                          </label>
                          <select
                            id="dispose-acc-kind"
                            value={disposeForm.proceedsAccountKind}
                            onChange={(e) =>
                              setDisposeForm({
                                ...disposeForm,
                                proceedsAccountKind: e.target.value as any,
                              })
                            }
                            className="w-full rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-2"
                          >
                            <option value="BANK">Bancos ({effCfg.bankAccountCode?.code ?? "43.1.1"})</option>
                            <option value="CASH">Caixa ({effCfg.cashAccountCode?.code ?? "45.1.1"})</option>
                            <option value="CLIENTS">Clientes / Vendas Imob. ({effCfg.clientsAccountCode?.code ?? "37.2.1"})</option>
                          </select>
                        </div>
                      ) : null}
                    </div>

                    {reopenDraft ? (
                      <div className="rounded-xl border border-sky-300 bg-sky-50 p-3.5 text-xs text-sky-950 space-y-2.5">
                        <div className="font-semibold">
                          Rascunho de amortização criado — {reopenDraft.period?.name} (Lançamento #{reopenDraft.draftEntry?.entryNumber})
                        </div>
                        <p className="text-[11px] text-sky-900">
                          {reopenDraft.draftEntry?.description} · Data {formatDateAO(reopenDraft.draftEntry?.entryDate)} · Total{" "}
                          <strong className="font-mono">{formatKz(reopenDraft.draftEntry?.totalDebitMinor ?? 0)}</strong>
                        </p>
                        <div className="rounded-lg border border-sky-200 bg-white divide-y divide-sky-100">
                          {(reopenDraft.draftEntry?.lines ?? []).map((ln: any, idx: number) => (
                            <div key={idx} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
                              <span>
                                <strong className="font-mono">{ln.accountCode}</strong> — {ln.accountName}
                              </span>
                              <span className="font-mono tabular-nums whitespace-nowrap">
                                {ln.debitMinor > 0 ? `D ${formatKz(ln.debitMinor)}` : `C ${formatKz(ln.creditMinor)}`}
                              </span>
                            </div>
                          ))}
                        </div>
                        <label className="flex items-start gap-2 text-[11px] text-sky-950 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={recloseAfterPublish}
                            onChange={(e) => setRecloseAfterPublish(e.target.checked)}
                            className="mt-0.5"
                          />
                          <span>
                            Voltar a fechar o período <strong>{reopenDraft.period?.name}</strong> automaticamente após publicar a amortização.
                          </span>
                        </label>
                        {reopenActionError ? (
                          <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900">
                            {reopenActionError}
                          </div>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handlePublishReopenedDepr}
                            className="rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                          >
                            Publicar amortização de {reopenDraft.period?.name}
                          </button>
                          <Link
                            href={`/lancamentos/${reopenDraft.draftEntry?.id}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-sky-900 hover:bg-sky-100"
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            Abrir lançamento
                          </Link>
                        </div>
                      </div>
                    ) : previewBlockers.length > 0 ? (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-2">
                        <div className="font-semibold">Abate bloqueado:</div>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {previewBlockers.map((b, i) => (
                            <li key={i}>{b}</li>
                          ))}
                        </ul>
                        {reopenActionError ? (
                          <div className="rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-[11px] text-rose-900">
                            {reopenActionError}
                          </div>
                        ) : null}
                        {missingMonths.length > 0 ? (
                          <div className="space-y-2 pt-1">
                            {missingMonths.map((m: any) =>
                              m.kind === "MISSING" && m.periodStatus === "CLOSED" && m.periodId ? (
                                canReopenPeriods ? (
                                  <div
                                    key={`${m.yearMonth}-reopen`}
                                    className="rounded-lg border border-rose-300 bg-white p-2.5 space-y-2"
                                  >
                                    <label
                                      htmlFor={`reopen-reason-${m.yearMonth}`}
                                      className="block text-[11px] font-medium text-rose-950"
                                    >
                                      Motivo da reabertura de {m.label} (obrigatório, mín. 10 caracteres) *
                                    </label>
                                    <textarea
                                      id={`reopen-reason-${m.yearMonth}`}
                                      rows={2}
                                      value={reopenReason}
                                      onChange={(e) => {
                                        setReopenReason(e.target.value);
                                        if (reopenActionError) setReopenActionError(null);
                                      }}
                                      placeholder="Ex.: Regularização de amortização em falta do bem antes do abate definitivo."
                                      className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-1.5 text-xs text-[#17243A]"
                                    />
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[10px] text-[#5A6578]">
                                        {reopenReason.trim().length < 10
                                          ? `Faltam ${10 - reopenReason.trim().length} caractere(s).`
                                          : "Motivo válido para auditoria."}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={busy || reopenReason.trim().length < 10}
                                        onClick={() => handleReopenAndCreateDeprDraft(m)}
                                        className="rounded-lg bg-amber-700 hover:bg-amber-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed text-white px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                                      >
                                        Reabrir {m.label} e lançar a amortização
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div
                                    key={`${m.yearMonth}-readonly`}
                                    className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-950"
                                  >
                                    Não tem permissão para reabrir períodos fechados. Solicite ao{" "}
                                    <strong>Contabilista Certificado</strong> ou ao{" "}
                                    <strong>Administrador do escritório</strong>.
                                  </div>
                                )
                              ) : m.kind === "DRAFT" && m.journalEntryId ? (
                                <Link
                                  key={`${m.yearMonth}-draft`}
                                  href={`/lancamentos/${m.journalEntryId}`}
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-50 mr-2"
                                >
                                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                  Publicar amortização de {m.label}
                                  {m.entryNumber ? ` (#${m.entryNumber})` : ""}
                                </Link>
                              ) : m.periodId ? (
                                <button
                                  key={`${m.yearMonth}-go`}
                                  type="button"
                                  onClick={() => {
                                    previewReqIdRef.current += 1;
                                    setPeriodId(m.periodId);
                                    setFiscalYear(Number(String(m.yearMonth).slice(0, 4)));
                                    setDisposeTarget(null);
                                    setDisposePreview(null);
                                    setDisposePreviewLoading(false);
                                    setMessage(
                                      `Período ${m.periodName || m.label} seleccionado. Execute a amortização mensal e publique o lançamento antes de abater ${disposeTarget.assetCode}.`
                                    );
                                    setTimeout(() => {
                                      depreciationBarRef.current?.scrollIntoView({
                                        behavior: "smooth",
                                        block: "center",
                                      });
                                    }, 60);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer mr-2"
                                >
                                  Ir para amortização de {m.label}
                                </button>
                              ) : (
                                <Link
                                  key={`${m.yearMonth}-create`}
                                  href={`/empresas/${companyId}`}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-rose-900 hover:bg-rose-100 mr-2"
                                >
                                  Criar período {m.label}
                                </Link>
                              )
                            )}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {previewWarnings.length > 0 ? (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                        <div className="font-semibold">Avisos:</div>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {previewWarnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <div className="rounded-xl border border-[#E5E1D7] bg-[#FAF8F2] p-3.5 text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#17243A]">
                          Pré-visualização do lançamento automático
                        </span>
                        {disposePreviewLoading ? (
                          <span className="text-[11px] text-[#5A6578]">A calcular…</span>
                        ) : null}
                      </div>

                      {monthsBreakdown.length > 0 ? (
                        <div className="rounded-lg border border-[#E5E1D7] bg-white overflow-hidden">
                          <div className="px-2.5 py-1.5 bg-[#F5F2EB] text-[10px] font-semibold uppercase tracking-wide text-[#5A6578]">
                            Meses incluídos no cálculo
                          </div>
                          <div className="divide-y divide-[#ECE8DF] max-h-40 overflow-y-auto">
                            {monthsBreakdown.map((mb: any) => (
                              <div
                                key={`${mb.yearMonth}-${mb.status}`}
                                className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                              >
                                <span className="text-[#17243A]">{mb.label}</span>
                                <span className="flex items-center gap-2">
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                      mb.status === "POSTED"
                                        ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                        : mb.status === "DISPOSAL_PRO_RATA"
                                        ? "bg-sky-50 text-sky-800 border border-sky-200"
                                        : mb.status === "DRAFT"
                                        ? "bg-amber-50 text-amber-800 border border-amber-200"
                                        : "bg-rose-50 text-rose-800 border border-rose-200"
                                    }`}
                                  >
                                    {mb.status === "POSTED"
                                      ? "Publicada"
                                      : mb.status === "DISPOSAL_PRO_RATA"
                                      ? `Mês do abate (${mb.elapsedDays ?? proRata.elapsedDays}/${mb.daysInMonth ?? proRata.daysInMonth} dias)`
                                      : mb.status === "DRAFT"
                                      ? `Rascunho${mb.entryNumber ? ` #${mb.entryNumber}` : ""}`
                                      : "Em falta"}
                                  </span>
                                  <span className="font-mono tabular-nums text-[#17243A] min-w-[82px] text-right">
                                    {mb.status === "MISSING"
                                      ? formatKz(mb.expectedAmountMinor ?? 0)
                                      : formatKz(mb.amountMinor ?? 0)}
                                  </span>
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      <div className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-[#5A6578]">Amort. acumulada publicada (meses anteriores)</span>
                        <span className="font-mono tabular-nums">
                          {formatKz(
                            serverPreview
                              ? Number(serverPreview.existingAccumulatedDeprMinor ?? 0)
                              : Number(disposeTarget.accumulatedDeprMinor ?? 0)
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#5A6578]">
                          Amort. proporcional no mês ({hasExistingDepr ? "já registada" : `${serverPreview?.proRataElapsedDays ?? proRata.elapsedDays}/${serverPreview?.proRataDaysInMonth ?? proRata.daysInMonth} dias`})
                        </span>
                        <span className="font-mono tabular-nums">{formatKz(projectedProRata)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#5A6578]">Amort. acumulada total no abate</span>
                        <span className="font-mono tabular-nums">{formatKz(projectedAccum)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#5A6578]">Valor líquido contabilístico (VNC)</span>
                        <span className="font-mono tabular-nums">{formatKz(projectedNbv)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#5A6578]">Valor de venda</span>
                        <span className="font-mono tabular-nums">
                          {formatKz(proceedsMinor)}
                          {proceedsMinor > 0 ? ` (D ${proceedsAccountCode})` : ""}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-[#E5E1D7] pt-1.5 font-semibold">
                        <span>{projectedGainLoss >= 0 ? "Mais-valia" : "Menos-valia / perda"}</span>
                        <span className={`font-mono tabular-nums ${projectedGainLoss >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                          {formatKz(projectedGainLoss)} ({projectedGainLoss >= 0 ? "C" : "D"} {resultAccountCode})
                        </span>
                      </div>
                      </div>
                    </div>

                    <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={disposeForm.confirmed}
                        onChange={(e) => setDisposeForm({ ...disposeForm, confirmed: e.target.checked })}
                        className="mt-0.5"
                      />
                      <span>
                        Confirmo o abate definitivo de <strong>{disposeTarget.assetCode}</strong> em{" "}
                        <strong>{formatDateAO(disposeForm.disposalDate)}</strong> e a publicação imediata dos lançamentos contabilísticos correspondentes no PGCA.
                      </span>
                    </label>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          previewReqIdRef.current += 1;
                          setDisposePreview(null);
                          setDisposePreviewLoading(false);
                          setDisposeTarget(null);
                        }}
                        className="rounded-lg border border-[#DCD6C8] px-3.5 py-2 text-xs font-medium text-[#4A576B] hover:bg-[#FAF8F2] cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={
                          busy ||
                          disposePreviewLoading ||
                          !serverPreview ||
                          !disposeForm.confirmed ||
                          !canSubmitDispose
                        }
                        className="rounded-lg bg-rose-700 hover:bg-rose-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed text-white px-4 py-2 text-xs font-semibold cursor-pointer transition-colors"
                      >
                        Confirmar abate e lançar
                      </button>
                    </div>
                  </form>
                </div>
              );
            })()
          ) : null}

          {/* MODAL: REVERTER ABATE */}
          {reverseTarget ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <form
                onSubmit={handleConfirmReverseDisposal}
                className="w-full max-w-md rounded-2xl border border-[#E5E1D7] bg-white p-5 shadow-xl space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-[#17243A]">
                      Reverter abate — {reverseTarget.assetCode}
                    </h3>
                    <p className="text-xs text-[#5A6578] mt-0.5">
                      O histórico original permanece intacto e será criado um novo lançamento de estorno publicado.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReverseTarget(null)}
                    className="rounded-lg p-1 text-[#5A6578] hover:bg-[#FAF8F2] cursor-pointer"
                    aria-label="Fechar modal"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-1 text-xs">
                  <label htmlFor="reverse-reason" className="block font-medium text-slate-700">
                    Motivo da reversão (obrigatório, mín. 5 caracteres) *
                  </label>
                  <textarea
                    id="reverse-reason"
                    required
                    minLength={5}
                    rows={3}
                    placeholder="Ex.: bem abatido por engano administrativo, rectificação confirmada pela direcção."
                    value={reverseReason}
                    onChange={(e) => setReverseReason(e.target.value)}
                    className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-2"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReverseTarget(null)}
                    className="rounded-lg border border-[#DCD6C8] px-3.5 py-2 text-xs font-medium text-[#4A576B] hover:bg-[#FAF8F2] cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={busy || reverseReason.trim().length < 5}
                    className="rounded-lg bg-amber-700 hover:bg-amber-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed text-white px-4 py-2 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Confirmar reversão e estornar
                  </button>
                </div>
              </form>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 6: FATURAÇÃO ELETRÓNICA & INVENTÁRIOS */}
      {tab === "efatura" && efaturaData ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold">Prontidão Faturação Eletrónica (DE n.º 683/25 · 1 Jan 2027)</h2>
            <p className="text-xs text-[#5A6578]">{efaturaData.einvoice.certificationNotice}</p>
            <div className="text-xs bg-[#FAF8F2] rounded-lg p-3">
              Faltam <strong>{efaturaData.einvoice.daysUntil2027Mandate} dias</strong> para o prazo geral de 1 de Janeiro de 2027 · Limite por lote: <strong>30 faturas</strong> (JSON + JWS).
            </div>
            <form onSubmit={handleAddSeries} className="flex flex-wrap gap-2 text-xs">
              <input
                required
                placeholder="Série (ex.: FT2026)"
                value={seriesForm.seriesCode}
                onChange={(e) => setSeriesForm({ ...seriesForm, seriesCode: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2 w-32"
              />
              <select
                value={seriesForm.docType}
                onChange={(e) => setSeriesForm({ ...seriesForm, docType: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2"
              >
                <option value="FT">FT</option>
                <option value="FR">FR</option>
                <option value="NC">NC</option>
                <option value="ND">ND</option>
              </select>
              <input
                placeholder="Ref. Série AGT (opcional)"
                value={seriesForm.agtSeriesRef}
                onChange={(e) => setSeriesForm({ ...seriesForm, agtSeriesRef: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2 flex-1"
              />
              <button type="submit" className="rounded-lg bg-[#17243A] text-white px-3 py-2 cursor-pointer">
                Adicionar série
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Ficheiro de Inventários (Circular 05/2026 · 15 Fev)</h2>
              <div className="flex flex-wrap gap-1.5 text-xs">
                <a
                  href={`/api/fiscal/einvoice-inventory?companyId=${companyId}&module=inventory&fiscalYear=${fiscalYear}&format=pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-[#DADCE0] bg-white px-2.5 py-1 text-[#202124] hover:bg-[#F8F9FA]"
                >
                  <Printer className="h-3 w-3 text-[#1A73E8]" aria-hidden="true" />
                  Mapa PDF
                </a>
                <a
                  href={`/api/fiscal/einvoice-inventory?companyId=${companyId}&module=inventory&fiscalYear=${fiscalYear}&format=xlsx`}
                  className="inline-flex items-center gap-1 rounded border border-[#DADCE0] bg-white px-2.5 py-1 text-[#202124] hover:bg-[#F8F9FA]"
                >
                  <FileSpreadsheet className="h-3 w-3 text-[#188038]" aria-hidden="true" />
                  Excel (.xlsx)
                </a>
                <a
                  href={`/api/fiscal/einvoice-inventory?companyId=${companyId}&module=inventory&fiscalYear=${fiscalYear}&format=xml`}
                  className="rounded border border-[#DCD6C8] px-2.5 py-1 hover:bg-[#FAF8F2]"
                >
                  XML
                </a>
                <a
                  href={`/api/fiscal/einvoice-inventory?companyId=${companyId}&module=inventory&fiscalYear=${fiscalYear}&format=csv`}
                  className="rounded border border-[#DCD6C8] px-2.5 py-1 hover:bg-[#FAF8F2]"
                >
                  CSV
                </a>
                <a
                  href={`/api/fiscal/einvoice-inventory?companyId=${companyId}&module=inventory&fiscalYear=${fiscalYear}&format=no_inventory_pdf`}
                  className="rounded bg-[#17243A] text-white px-2.5 py-1"
                >
                  Declaração Inexistência PDF
                </a>
              </div>
            </div>
            <form onSubmit={handleAddInventory} className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <input
                required
                placeholder="Código artigo"
                value={invForm.productCode}
                onChange={(e) => setInvForm({ ...invForm, productCode: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2"
              />
              <input
                required
                placeholder="Descrição"
                value={invForm.description}
                onChange={(e) => setInvForm({ ...invForm, description: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2"
              />
              <input
                required
                placeholder="Qtd"
                value={invForm.quantity}
                onChange={(e) => setInvForm({ ...invForm, quantity: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2"
              />
              <input
                required
                placeholder="Custo Unit. (Kz)"
                value={invForm.unitCostKz}
                onChange={(e) => setInvForm({ ...invForm, unitCostKz: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2"
              />
              <button type="submit" className="rounded-lg bg-[#0F967D] text-white px-3 py-2 cursor-pointer">
                Guardar artigo
              </button>
            </form>
            <div className="text-xs text-[#5A6578]">
              Artigos em {fiscalYear}: <strong>{efaturaData.inventory?.itemCount ?? 0}</strong> · Total:{" "}
              <strong>{formatKz(efaturaData.inventory?.totalValueMinor ?? 0)}</strong>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 7: TABELAS FISCAIS VERSIONADAS & CÂMBIOS BNA */}
      {tab === "tabelas" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold">Tabelas Fiscais Versionadas em Vigor (Base de Dados)</h2>
            <div className="space-y-2 text-xs">
              {rulesList.map((r) => (
                <div key={r.id} className="rounded-lg border border-[#ECE8DF] p-3">
                  <div className="flex items-center justify-between font-semibold text-[#17243A]">
                    <span>{r.versionLabel}</span>
                    <span className="font-mono text-[11px] text-[#0F967D]">{r.code}</span>
                  </div>
                  <div className="text-[#5A6578] mt-0.5">
                    {r.legalReference} · Vigência desde {r.effectiveFrom}
                    {r.effectiveTo ? ` até ${r.effectiveTo}` : " (em vigor)"}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold">Taxas de Câmbio BNA (Multi-Moeda AOA / USD / EUR)</h2>
            <form onSubmit={handleSaveFx} className="flex flex-wrap gap-2 text-xs">
              <input
                type="date"
                value={fxForm.rateDate}
                onChange={(e) => setFxForm({ ...fxForm, rateDate: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2"
              />
              <select
                value={fxForm.currencyCode}
                onChange={(e) => setFxForm({ ...fxForm, currencyCode: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2"
              >
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="ZAR">ZAR</option>
                <option value="GBP">GBP</option>
              </select>
              <input
                required
                placeholder="Taxa em Kz (ex.: 912.50)"
                value={fxForm.rateToAoa}
                onChange={(e) => setFxForm({ ...fxForm, rateToAoa: e.target.value })}
                className="rounded-lg border border-[#DCD6C8] px-2.5 py-2 w-40"
              />
              <button type="submit" className="rounded-lg bg-[#17243A] text-white px-3 py-2 cursor-pointer">
                Gravar taxa BNA
              </button>
            </form>
            <div className="space-y-1.5 text-xs">
              {fxRates.map((fx) => (
                <div key={fx.id} className="flex items-center justify-between border-b border-[#ECE8DF] py-1.5">
                  <span>
                    <strong>{fx.currencyCode}/AOA</strong> · {fx.rateDate} ({fx.source})
                  </span>
                  <span className="font-mono font-semibold">{(fx.rateToAoaMicro / 1_000_000).toFixed(4)} Kz</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function FiscalidadePage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar Fiscalidade AO...</div>}>
      <FiscalidadeInner />
    </Suspense>
  );
}
