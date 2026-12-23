"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  Archive,
  ArrowLeft,
  Lock,
  Plus,
  Printer,
  Trash2,
  Unlock,
} from "lucide-react";
import { CloseReportModal, type CloseReportTarget } from "@/components/close-report-modal";
import {
  CompanyChartTab,
  type ChartAccountItem,
  type ChartMetaPayload,
  type ImportBatchItem,
} from "@/components/company-chart-tab";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { ANGOLA_PROVINCES_21 } from "@/lib/angola-tax";
import { apiFetchJson, ClientApiError } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";

interface CounterpartyItem {
  id: string;
  kind: "CUSTOMER" | "SUPPLIER" | "BOTH";
  code: string;
  name: string;
  nif: string;
  accountCode: string | null;
  accountName: string | null;
  taxResidency: string;
  countryCode: string;
  city: string;
  province: string;
  withholdingRegime: string;
  vatWithholdingRegime: string;
  isActive: boolean;
}

interface CompanyDetailPayload {
  company: {
    id: string;
    name: string;
    commercialName?: string;
    nif: string;
    defaultCurrency: string;
    sectorRegime?: string;
    address?: string;
    municipality?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    commercialRegistry?: string;
    phone?: string;
    contactEmail?: string;
    taxEntity?: string;
    softwareValidationNumber?: string;
    caePrincipal?: string;
    regimeIva?: string;
    regimeImpostoIndustrial?: string;
    aipexZone?: string;
    grandeContribuinte?: boolean;
    fornecedorEstado?: boolean;
    entidadeCativadoraIva?: boolean;
    ivaCativoRateBps?: number;
    accountantName?: string;
    ocpcaNumber?: string;
    nifStatus?: string;
    status: string;
    notes: string;
  };
  chartMeta?: ChartMetaPayload | null;
  importBatches?: ImportBatchItem[];
  counterparties?: CounterpartyItem[];
  periods: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    status: string;
    closedAt: string | null;
    reopenReason: string | null;
  }[];
  accounts: ChartAccountItem[];
  journals: { id: string; code: string; name: string; isActive: boolean }[];
  templates: { id: string; name: string; description: string; journalId: string }[];
  documents: {
    id: string;
    docType: string;
    docNumber: string;
    docDate: string;
    description: string;
    amountMinor: number;
    status: string;
    duplicateReason: string | null;
  }[];
  tasks: {
    id: string;
    title: string;
    dueDate: string | null;
    status: string;
    assignedToName: string | null;
  }[];
  entries: {
    id: string;
    entryNumber: number;
    entryDate: string;
    description: string;
    totalDebitMinor: number;
    status: string;
    periodName: string;
  }[];
  audit: {
    id: string;
    actorName: string;
    action: string;
    summary: string;
    createdAt: string;
  }[];
}

type TabId = "resumo" | "periodos" | "contas" | "terceiros" | "diarios" | "movimentos";
const VALID_COMPANY_TABS: TabId[] = ["resumo", "periodos", "contas", "terceiros", "diarios", "movimentos"];

function CompanyDetailInner() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const companyId = params.id;

  const [data, setData] = useState<CompanyDetailPayload | null>(null);
  const [role, setRole] = useState<string>("TECHNICIAN");
  const [tab, setTab] = useState<TabId>(() => {
    const t = searchParams.get("tab") as TabId | null;
    return t && VALID_COMPANY_TABS.includes(t) ? t : "resumo";
  });

  useEffect(() => {
    const t = searchParams.get("tab") as TabId | null;
    if (t && VALID_COMPANY_TABS.includes(t)) {
      setTab(t);
    }
  }, [searchParams]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Forms — dados fiscais completos da empresa
  const [editName, setEditName] = useState("");
  const [editCommercialName, setEditCommercialName] = useState("");
  const [editNif, setEditNif] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editMunicipality, setEditMunicipality] = useState("");
  const [editProvince, setEditProvince] = useState("");
  const [editPostalCode, setEditPostalCode] = useState("");
  const [editRegistry, setEditRegistry] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editTaxEntity, setEditTaxEntity] = useState("Sede");
  const [editSoftwareValNum, setEditSoftwareValNum] = useState("0");
  const [editCae, setEditCae] = useState("");
  const [editRegimeIva, setEditRegimeIva] = useState("GERAL");
  const [editRegimeII, setEditRegimeII] = useState("GERAL");
  const [editAipexZone, setEditAipexZone] = useState("NONE");
  const [editGrandeContribuinte, setEditGrandeContribuinte] = useState(false);
  const [editFornecedorEstado, setEditFornecedorEstado] = useState(false);
  const [editCativadora, setEditCativadora] = useState(false);
  const [editIvaCativoBps, setEditIvaCativoBps] = useState(0);
  const [editAccountantName, setEditAccountantName] = useState("");
  const [editOcpcaNumber, setEditOcpcaNumber] = useState("");
  const [editNifStatus, setEditNifStatus] = useState("UNVERIFIED");
  const [nifCheckInfo, setNifCheckInfo] = useState<string | null>(null);
  const [editNotes, setEditNotes] = useState("");

  // Form — terceiros (Clientes / Fornecedores)
  const [cpKind, setCpKind] = useState<"CUSTOMER" | "SUPPLIER" | "BOTH">("CUSTOMER");
  const [cpCode, setCpCode] = useState("");
  const [cpName, setCpName] = useState("");
  const [cpNif, setCpNif] = useState("");
  const [cpAccountId, setCpAccountId] = useState("");
  const [cpResidency, setCpResidency] = useState<"RESIDENT" | "PERMANENT_ESTABLISHMENT" | "NON_RESIDENT">("RESIDENT");
  const [cpCountry, setCpCountry] = useState("AO");
  const [cpAddress, setCpAddress] = useState("");
  const [cpCity, setCpCity] = useState("");
  const [cpProvince, setCpProvince] = useState("");
  const [cpWithholding, setCpWithholding] = useState<"STANDARD" | "EXEMPT" | "NON_RESIDENT_6_5" | "SELF_BILLING">("STANDARD");
  const [cpVatWithholding, setCpVatWithholding] = useState<"NONE" | "CAPTIVE_50" | "CAPTIVE_100">("NONE");

  const [pName, setPName] = useState("");
  const [pStart, setPStart] = useState("2026-12-01");
  const [pEnd, setPEnd] = useState("2026-12-31");
  const [reopenTarget, setReopenTarget] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [reportModal, setReportModal] = useState<CloseReportTarget | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<{ id: string; name: string; blockers: string[] } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const [jCode, setJCode] = useState("");
  const [jName, setJName] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [payload, me] = await Promise.all([
        apiFetchJson<CompanyDetailPayload>(`/api/companies/${companyId}`),
        apiFetchJson<{ role?: string }>("/api/auth/me"),
      ]);
      if (me.role) setRole(me.role);
      setData(payload);
      setEditName(payload.company.name);
      setEditCommercialName(payload.company.commercialName ?? "");
      setEditNif(payload.company.nif);
      setEditAddress(payload.company.address ?? "");
      setEditMunicipality(payload.company.municipality || payload.company.city || "");
      setEditProvince(payload.company.province ?? "");
      setEditPostalCode(payload.company.postalCode ?? "");
      setEditRegistry(payload.company.commercialRegistry ?? "");
      setEditPhone(payload.company.phone ?? "");
      setEditEmail(payload.company.contactEmail ?? "");
      setEditTaxEntity(payload.company.taxEntity || "Sede");
      setEditSoftwareValNum(payload.company.softwareValidationNumber || "0");
      setEditCae(payload.company.caePrincipal ?? "");
      setEditRegimeIva(payload.company.regimeIva || "GERAL");
      setEditRegimeII(payload.company.regimeImpostoIndustrial || "GERAL");
      setEditAipexZone(payload.company.aipexZone || "NONE");
      setEditGrandeContribuinte(Boolean(payload.company.grandeContribuinte));
      setEditFornecedorEstado(Boolean(payload.company.fornecedorEstado));
      setEditCativadora(Boolean(payload.company.entidadeCativadoraIva));
      setEditIvaCativoBps(Number(payload.company.ivaCativoRateBps ?? 0));
      setEditAccountantName(payload.company.accountantName ?? "");
      setEditOcpcaNumber(payload.company.ocpcaNumber ?? "");
      setEditNifStatus(payload.company.nifStatus || "UNVERIFIED");
      setEditNotes(payload.company.notes);
    } catch (err) {
      setData(null);
      if (!(err instanceof ClientApiError && (err.status === 404 || err.status === 403))) {
        setLoadError(err instanceof Error ? err.message : "Erro ao carregar empresa.");
      }
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    load();
  }, [load]);

  const canManage = role === "ADMIN" || role === "ACCOUNTANT";

  async function runAction(fn: () => Promise<Response>, okText: string) {
    setMsg(null);
    const res = await fn();
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Operação recusada pelo servidor." });
      return false;
    }
    setMsg({ type: "ok", text: okText });
    await load();
    return true;
  }

  if (loading) return <div className="p-6 text-sm text-[#5A6578]">A carregar empresa...</div>;
  if (loadError) return <LoadErrorBanner message={loadError} onRetry={load} />;
  if (!data) {
    return (
      <div className="rounded-xl border border-[#E5E1D7] bg-white p-8 text-center space-y-3">
        <p className="text-sm font-medium text-[#17243A]">
          Empresa não encontrada ou sem permissão de acesso.
        </p>
        <Link href="/empresas" className="text-sm font-semibold text-[#0E8A73] hover:underline">
          Voltar para Empresas
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <Link
            href="/empresas"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#5A6578] hover:text-[#17243A] mb-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Empresas
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold text-[#17243A]">{data.company.name}</h1>
            <StatusBadge status={data.company.status} />
          </div>
          <p className="text-xs text-[#5A6578] mt-0.5">
            NIF <span className="font-mono">{data.company.nif}</span> · Moeda padrão{" "}
            {data.company.defaultCurrency}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/lancamentos?companyId=${companyId}`}
            className="rounded-lg bg-[#17243A] hover:bg-[#233554] px-3.5 py-2 text-xs font-semibold text-white"
          >
            Lançamentos
          </Link>
          <Link
            href={`/relatorios?companyId=${companyId}`}
            className="rounded-lg border border-[#E5E1D7] bg-white hover:bg-[#FAF8F2] px-3.5 py-2 text-xs font-semibold text-[#17243A]"
          >
            Relatórios & Balancete
          </Link>
        </div>
      </div>

      {msg ? (
        <div
          role="alert"
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            msg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {/* Abas */}
      <div className="flex gap-1 border-b border-[#E5E1D7] overflow-x-auto" role="tablist">
        {(
          [
            ["resumo", "Resumo e Actividade"],
            ["periodos", `Períodos (${data.periods.length})`],
            ["contas", `Plano de Contas (${data.accounts.length})`],
            ["terceiros", `Terceiros (${data.counterparties?.length ?? 0})`],
            ["diarios", `Diários (${data.journals.length})`],
            ["movimentos", `Docs, Tarefas e Lançamentos`],
          ] as [TabId, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap cursor-pointer transition-colors ${
              tab === id
                ? "border-[#16B89A] text-[#17243A]"
                : "border-transparent text-[#5A6578] hover:text-[#17243A]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: RESUMO */}
      {tab === "resumo" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#17243A]">Dados da empresa</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await runAction(
                  () =>
                    fetch(`/api/companies/${companyId}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        name: editName,
                        commercialName: editCommercialName,
                        nif: editNif,
                        address: editAddress,
                        municipality: editMunicipality,
                        city: editMunicipality,
                        province: editProvince,
                        postalCode: editPostalCode,
                        commercialRegistry: editRegistry,
                        phone: editPhone,
                        contactEmail: editEmail,
                        taxEntity: editTaxEntity,
                        softwareValidationNumber: editSoftwareValNum,
                        caePrincipal: editCae,
                        regimeIva: editRegimeIva,
                        regimeImpostoIndustrial: editRegimeII,
                        aipexZone: editAipexZone,
                        grandeContribuinte: editGrandeContribuinte,
                        fornecedorEstado: editFornecedorEstado,
                        entidadeCativadoraIva: editCativadora,
                        ivaCativoRateBps: editCativadora ? editIvaCativoBps : 0,
                        accountantName: editAccountantName,
                        ocpcaNumber: editOcpcaNumber,
                        nifStatus: editNifStatus,
                        notes: editNotes,
                      }),
                    }),
                  "Dados fiscais da empresa actualizados."
                );
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Denominação social</label>
                  <input
                    disabled={!canManage}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Nome comercial</label>
                  <input
                    disabled={!canManage}
                    value={editCommercialName}
                    onChange={(e) => setEditCommercialName(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">NIF Angolano (10d ou BI 14c)</label>
                  <div className="flex gap-1.5">
                    <input
                      disabled={!canManage}
                      value={editNif}
                      onChange={(e) => setEditNif(e.target.value)}
                      className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono disabled:bg-[#FAF8F2]"
                    />
                    <button
                      type="button"
                      disabled={!canManage}
                      onClick={async () => {
                        setNifCheckInfo("A validar NIF...");
                        const res = await fetch("/api/companies/validate-nif", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ nif: editNif, companyId }),
                        });
                        const j = await res.json();
                        if (!res.ok) {
                          setNifCheckInfo(j.error || "NIF inválido.");
                        } else {
                          setEditNifStatus(j.nifStatus);
                          setNifCheckInfo(`${j.entityKind} · Estado: ${j.nifStatus}. ${j.note}`);
                        }
                      }}
                      className="rounded-lg border border-[#17243A] px-2.5 py-1.5 text-xs font-medium whitespace-nowrap hover:bg-[#FAF8F2] cursor-pointer"
                    >
                      Validar NIF
                    </button>
                  </div>
                  {nifCheckInfo ? <p className="text-[11px] text-[#5A6578] mt-1">{nifCheckInfo}</p> : null}
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Conservatória / Registo Comercial</label>
                  <input
                    disabled={!canManage}
                    value={editRegistry}
                    onChange={(e) => setEditRegistry(e.target.value)}
                    placeholder="Ex.: Luanda 12345 (CompanyID SAF-T)"
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Endereço fiscal</label>
                <input
                  disabled={!canManage}
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  placeholder="Rua, n.º, bairro"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Município / Cidade</label>
                  <input
                    disabled={!canManage}
                    value={editMunicipality}
                    onChange={(e) => setEditMunicipality(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Província</label>
                  <select
                    disabled={!canManage}
                    value={editProvince}
                    onChange={(e) => setEditProvince(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  >
                    <option value="">Seleccione...</option>
                    {ANGOLA_PROVINCES_21.map((prov) => (
                      <option key={prov} value={prov}>
                        {prov}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Código postal</label>
                  <input
                    disabled={!canManage}
                    value={editPostalCode}
                    onChange={(e) => setEditPostalCode(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Telefone</label>
                  <input
                    disabled={!canManage}
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">E-mail de contacto</label>
                  <input
                    type="email"
                    disabled={!canManage}
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">N.º Validação AGT</label>
                  <input
                    disabled={!canManage}
                    value={editSoftwareValNum}
                    onChange={(e) => setEditSoftwareValNum(e.target.value)}
                    placeholder="0 ou NNN/AGT/AAAA"
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">CAE Principal</label>
                  <input
                    disabled={!canManage}
                    value={editCae}
                    onChange={(e) => setEditCae(e.target.value)}
                    placeholder="Ex.: 69200"
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Regime de IVA</label>
                  <select
                    disabled={!canManage}
                    value={editRegimeIva}
                    onChange={(e) => setEditRegimeIva(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  >
                    <option value="GERAL">Regime Geral (≥ 350M Kz)</option>
                    <option value="SIMPLIFICADO">Regime Simplificado (25M–350M Kz)</option>
                    <option value="EXCLUSAO">Regime de Exclusão (&lt; 25M Kz)</option>
                    <option value="CAIXA">Regime de Caixa</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Regime Imposto Industrial</label>
                  <select
                    disabled={!canManage}
                    value={editRegimeII}
                    onChange={(e) => setEditRegimeII(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  >
                    <option value="GERAL">Geral (25%)</option>
                    <option value="SIMPLIFICADO">Simplificado</option>
                    <option value="AGRICOLA_PESCAS">Agrícola / Pescas (10%)</option>
                    <option value="BANCA_SEGUROS_TELECOM_PETROLEO">Banca / Seguros / Telecom / Petróleo (35%)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Zona AIPEX / CRIP</label>
                  <select
                    disabled={!canManage}
                    value={editAipexZone}
                    onChange={(e) => setEditAipexZone(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  >
                    <option value="NONE">Sem benefício AIPEX</option>
                    <option value="ZONA_A">Zona A (-20% II)</option>
                    <option value="ZONA_B">Zona B (-40% II)</option>
                    <option value="ZONA_C">Zona C (-80% II)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Contabilista (Nome / OCPCA)</label>
                  <input
                    disabled={!canManage}
                    value={editAccountantName}
                    onChange={(e) => setEditAccountantName(e.target.value)}
                    placeholder="Nome do contabilista"
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">N.º OCPCA</label>
                  <input
                    disabled={!canManage}
                    value={editOcpcaNumber}
                    onChange={(e) => setEditOcpcaNumber(e.target.value)}
                    placeholder="Ex.: OCPCA-1234"
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono disabled:bg-[#FAF8F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Estado do NIF na AGT</label>
                  <select
                    disabled={!canManage}
                    value={editNifStatus}
                    onChange={(e) => setEditNifStatus(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                  >
                    <option value="UNVERIFIED">Por confirmar</option>
                    <option value="ACTIVE">Activo</option>
                    <option value="SUSPENDED">Suspenso (alerta)</option>
                    <option value="CEASED">Cessado (alerta)</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-[#17243A] pt-1">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={editGrandeContribuinte}
                    onChange={(e) => setEditGrandeContribuinte(e.target.checked)}
                  />
                  Grande Contribuinte
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={editFornecedorEstado}
                    onChange={(e) => setEditFornecedorEstado(e.target.checked)}
                  />
                  Fornecedor do Estado
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={editCativadora}
                    onChange={(e) => setEditCativadora(e.target.checked)}
                  />
                  Entidade Cativadora de IVA
                </label>
                {editCativadora ? (
                  <select
                    disabled={!canManage}
                    value={editIvaCativoBps}
                    onChange={(e) => setEditIvaCativoBps(Number(e.target.value))}
                    className="rounded border border-[#D8D3C8] bg-white px-2 py-1 text-xs"
                  >
                    <option value={5000}>Cativação 50%</option>
                    <option value={10000}>Cativação 100%</option>
                  </select>
                ) : null}
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Observações internas</label>
                <textarea
                  rows={3}
                  disabled={!canManage}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                />
              </div>
              {canManage ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <button
                    type="submit"
                    className="rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Guardar alterações
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextStatus = data.company.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE";
                      if (
                        nextStatus === "ARCHIVED" &&
                        !window.confirm(
                          `Arquivar a empresa "${data.company.name}"? Os registos históricos são preservados.`
                        )
                      ) {
                        return;
                      }
                      await runAction(
                        () =>
                          fetch(`/api/companies/${companyId}`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ status: nextStatus }),
                          }),
                        nextStatus === "ARCHIVED" ? "Empresa arquivada." : "Empresa reactivada."
                      );
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E1D7] px-3 py-2 text-xs font-medium text-[#4A576B] hover:bg-[#FAF8F2] cursor-pointer"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    {data.company.status === "ACTIVE" ? "Arquivar empresa" : "Reactivar empresa"}
                  </button>
                </div>
              ) : null}
            </form>
          </div>

          <div className="lg:col-span-6 rounded-xl border border-[#E5E1D7] bg-white">
            <div className="px-5 py-4 border-b border-[#ECE8DF]">
              <h2 className="text-base font-semibold text-[#17243A]">
                Auditoria recente desta empresa
              </h2>
            </div>
            <ul className="divide-y divide-[#ECE8DF]">
              {data.audit.length === 0 ? (
                <li className="p-5 text-sm text-[#5A6578]">Sem eventos registados.</li>
              ) : (
                data.audit.slice(0, 15).map((a) => (
                  <li key={a.id} className="px-5 py-3 text-xs break-words">
                    <p className="text-sm text-[#17243A] leading-snug">{a.summary}</p>
                    <p className="text-[#5A6578] mt-0.5">
                      {a.actorName} · {formatDateTimeAO(a.createdAt)}
                    </p>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      ) : null}

      {/* TAB 2: PERÍODOS */}
      {tab === "periodos" ? (
        <div className="space-y-4">
          {canManage ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await runAction(
                  () =>
                    fetch("/api/periods", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        companyId,
                        name: pName,
                        startDate: pStart,
                        endDate: pEnd,
                      }),
                    }),
                  "Período contabilístico criado."
                );
                if (ok) setPName("");
              }}
              className="rounded-xl border border-[#E5E1D7] bg-white p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-semibold mb-1">Nome do período</label>
                <input
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="Ex.: Dezembro 2026"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Início</label>
                <input
                  type="date"
                  required
                  value={pStart}
                  onChange={(e) => setPStart(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Fim</label>
                <input
                  type="date"
                  required
                  value={pEnd}
                  onChange={(e) => setPEnd(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-medium text-white cursor-pointer"
                >
                  <Plus className="h-4 w-4 text-[#16B89A]" /> Criar período
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const yearNum = Number((pStart || "").slice(0, 4)) || new Date().getFullYear();
                    await runAction(
                      () =>
                        fetch("/api/close/annual", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "CREATE_YEAR_PERIODS",
                            companyId,
                            fiscalYear: yearNum,
                            mode: "FULL_YEAR",
                          }),
                        }),
                      `Períodos mensais de ${yearNum} gerados com sucesso.`
                    );
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#1A73E8] bg-[#E8F0FE] hover:bg-[#D2E3FC] px-3.5 py-2 text-xs font-semibold text-[#1967D2] cursor-pointer whitespace-nowrap"
                >
                  Gerar os 12 meses de {(pStart || "").slice(0, 4) || new Date().getFullYear()}
                </button>
              </div>
            </form>
          ) : null}

          {reopenTarget ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await runAction(
                  () =>
                    fetch(`/api/periods/${reopenTarget}/reopen`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ reason: reopenReason }),
                    }),
                  "Período reaberto com registo em auditoria."
                );
                if (ok) {
                  setReopenTarget(null);
                  setReopenReason("");
                }
              }}
              className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3"
            >
              <div className="text-sm font-semibold text-amber-950">
                Confirmar reabertura de período fechado (acção registada em auditoria)
              </div>
              <input
                required
                minLength={8}
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="Motivo obrigatório da reabertura (mín. 8 caracteres)..."
                className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="rounded-lg bg-[#17243A] px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  Confirmar reabertura
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReopenTarget(null);
                    setReopenReason("");
                  }}
                  className="rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </form>
          ) : null}

          {overrideTarget ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await runAction(
                  () =>
                    fetch(`/api/periods/${overrideTarget.id}/close`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        overrideBlockers: true,
                        overrideReason,
                      }),
                    }),
                  `Período "${overrideTarget.name}" fechado com autorização excepcional auditada.`
                );
                if (ok) {
                  setReportModal({
                    kind: "MONTHLY",
                    companyId,
                    companyName: data.company.name,
                    periodId: overrideTarget.id,
                    periodName: overrideTarget.name,
                    justClosed: true,
                    overrideUsed: true,
                  });
                  setOverrideTarget(null);
                  setOverrideReason("");
                }
              }}
              className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-3"
            >
              <div className="text-sm font-semibold text-rose-950">
                Fecho bloqueado por pendências obrigatórias em «{overrideTarget.name}»
              </div>
              <ul className="list-disc pl-5 text-xs text-rose-900 space-y-0.5">
                {overrideTarget.blockers.map((b, idx) => (
                  <li key={idx}>{b}</li>
                ))}
              </ul>
              {role === "ADMIN" ? (
                <>
                  <p className="text-xs text-rose-900">
                    Como Administrador, pode autorizar fecho excepcional mediante motivo obrigatório
                    registado em auditoria imutável:
                  </p>
                  <input
                    required
                    minLength={8}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Motivo obrigatório do fecho excepcional (mín. 8 caracteres)..."
                    className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="rounded-lg bg-rose-700 hover:bg-rose-800 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      Confirmar fecho excepcional (Admin)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOverrideTarget(null);
                        setOverrideReason("");
                      }}
                      className="rounded-lg border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setOverrideTarget(null)}
                  className="rounded-lg border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  Fechar aviso
                </button>
              )}
            </form>
          ) : null}

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#FAF8F2] text-xs uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                <tr>
                  <th className="px-5 py-3">Período</th>
                  <th className="px-4 py-3">Intervalo</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Fecho / Reabertura</th>
                  <th className="px-5 py-3 text-right">Acção</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8DF]">
                {data.periods.map((p) => (
                  <tr key={p.id}>
                    <td className="px-5 py-3 font-semibold">{p.name}</td>
                    <td className="px-4 py-3 text-xs text-[#4A576B]">
                      {formatDateAO(p.startDate)} — {formatDateAO(p.endDate)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-[#5A6578]">
                      {p.status === "CLOSED" && p.closedAt
                        ? `Fechado em ${formatDateTimeAO(p.closedAt)}`
                        : p.reopenReason
                        ? `Reaberto: ${p.reopenReason}`
                        : "Pronto para movimentos"}
                    </td>
                    <td className="px-5 py-3 text-right space-x-2 whitespace-nowrap">
                      {p.status === "CLOSED" ? (
                        <button
                          type="button"
                          onClick={() =>
                            setReportModal({
                              kind: "MONTHLY",
                              companyId,
                              companyName: data.company.name,
                              periodId: p.id,
                              periodName: p.name,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-[#C2E7FF] bg-[#F8FAFD] hover:bg-[#E8F0FE] px-3 py-1.5 text-xs font-medium text-[#1A73E8] cursor-pointer"
                        >
                          <Printer className="h-3.5 w-3.5" aria-hidden="true" /> Relatório PDF
                        </button>
                      ) : null}
                      {canManage ? (
                        p.status === "OPEN" ? (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                if (
                                  !window.confirm(
                                    `Fechar o período "${p.name}"? Nenhum lançamento poderá ser criado ou alterado neste período sem reabertura auditada.`
                                  )
                                ) {
                                  return;
                                }
                                setMsg(null);
                                const res = await fetch(`/api/periods/${p.id}/close`, {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({}),
                                });
                                const json = await res.json().catch(() => ({}));
                                if (!res.ok) {
                                  if (res.status === 409 && Array.isArray(json.details?.blockers)) {
                                    setOverrideTarget({
                                      id: p.id,
                                      name: p.name,
                                      blockers: json.details.blockers.map(
                                        (b: { title: string; detail: string }) =>
                                          `${b.title}: ${b.detail}`
                                      ),
                                    });
                                  }
                                  setMsg({
                                    type: "err",
                                    text: json.error ?? "Fecho bloqueado pelo servidor.",
                                  });
                                  return;
                                }
                                setOverrideTarget(null);
                                setMsg({
                                  type: "ok",
                                  text: `Período "${p.name}" fechado com sucesso.`,
                                });
                                setReportModal({
                                  kind: "MONTHLY",
                                  companyId,
                                  companyName: data.company.name,
                                  periodId: p.id,
                                  periodName: p.name,
                                  justClosed: true,
                                });
                                await load();
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-3 py-1.5 text-xs font-medium hover:bg-[#FAF8F2] cursor-pointer"
                            >
                              <Lock className="h-3.5 w-3.5" /> Fechar
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (
                                  !window.confirm(
                                    `Eliminar o período "${p.name}"? Apenas períodos abertos sem movimentos podem ser eliminados.`
                                  )
                                ) {
                                  return;
                                }
                                await runAction(
                                  () => fetch(`/api/periods/${p.id}`, { method: "DELETE" }),
                                  `Período vazio "${p.name}" eliminado.`
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Eliminar
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setReopenTarget(p.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-950 cursor-pointer"
                          >
                            <Unlock className="h-3.5 w-3.5" /> Reabrir
                          </button>
                        )
                      ) : (
                        <span className="text-xs text-[#8A94A6]">Só supervisor</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* TAB 3: PLANO DE CONTAS */}
      {tab === "contas" ? (
        <CompanyChartTab
          companyId={companyId}
          accounts={data.accounts}
          chartMeta={data.chartMeta}
          importBatches={data.importBatches}
          canManage={canManage}
          runAction={runAction}
          onRefresh={load}
          setMsg={setMsg}
        />
      ) : null}

      {/* TAB 3.5: TERCEIROS (CLIENTES & FORNECEDORES — MASTERFILES SAF-T AO) */}
      {tab === "terceiros" ? (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await runAction(
                () =>
                  fetch("/api/counterparties", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      companyId,
                      kind: cpKind,
                      code: cpCode,
                      name: cpName,
                      nif: cpNif,
                      accountId: cpAccountId || null,
                      taxResidency: cpResidency,
                      countryCode: cpCountry,
                      address: cpAddress,
                      city: cpCity,
                      province: cpProvince,
                      withholdingRegime: cpWithholding,
                      vatWithholdingRegime: cpVatWithholding,
                      selfBilling: cpWithholding === "SELF_BILLING",
                    }),
                  }),
                `Terceiro "${cpName}" registado e pronto para o SAF-T (AO).`
              );
              if (ok) {
                setCpCode("");
                setCpName("");
                setCpNif("");
                setCpAccountId("");
                setCpAddress("");
                setCpCity("");
                setCpProvince("");
              }
            }}
            className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-[#17243A]">
              Registar Cliente ou Fornecedor (ligado a 31.x / 32.x e exportado no SAF-T AO)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Tipo</label>
                <select
                  value={cpKind}
                  onChange={(e) => setCpKind(e.target.value as any)}
                  className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-xs"
                >
                  <option value="CUSTOMER">Cliente (31.x)</option>
                  <option value="SUPPLIER">Fornecedor (32.x)</option>
                  <option value="BOTH">Cliente e Fornecedor</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Código</label>
                <input
                  required
                  value={cpCode}
                  onChange={(e) => setCpCode(e.target.value)}
                  placeholder="Ex.: CLI-001 ou FOR-001"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1">Denominação / Nome</label>
                <input
                  required
                  value={cpName}
                  onChange={(e) => setCpName(e.target.value)}
                  placeholder="Ex.: ENDE — Empresa Nacional de Distribuição de Electricidade"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">NIF</label>
                <input
                  required
                  value={cpNif}
                  onChange={(e) => setCpNif(e.target.value)}
                  placeholder="5401000033 ou BI 14c"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Subconta PGCA (31.x / 32.x)</label>
                <select
                  value={cpAccountId}
                  onChange={(e) => setCpAccountId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-xs"
                >
                  <option value="">Automática (31.1.2.1 / 32.1.2.1)</option>
                  {data.accounts
                    .filter(
                      (a) =>
                        a.isActive &&
                        a.postingPolicy !== "AGGREGATION" &&
                        (a.code.startsWith("31") || a.code.startsWith("32"))
                    )
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Residência fiscal</label>
                <select
                  value={cpResidency}
                  onChange={(e) => {
                    const next = e.target.value as any;
                    setCpResidency(next);
                    if (next !== "NON_RESIDENT") setCpCountry("AO");
                  }}
                  className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-xs"
                >
                  <option value="RESIDENT">Residente em Angola</option>
                  <option value="PERMANENT_ESTABLISHMENT">Estabelecimento estável em Angola</option>
                  <option value="NON_RESIDENT">Não residente</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">País (ISO-2)</label>
                <input
                  value={cpCountry}
                  maxLength={2}
                  onChange={(e) => setCpCountry(e.target.value.toUpperCase())}
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Retenção na fonte (II)</label>
                <select
                  value={cpWithholding}
                  onChange={(e) => setCpWithholding(e.target.value as any)}
                  className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-xs"
                >
                  <option value="STANDARD">Regime geral (6,5% serviços)</option>
                  <option value="EXEMPT">Isento / Excluído de retenção</option>
                  <option value="NON_RESIDENT_6_5">Não residente (6,5% liberatório)</option>
                  <option value="SELF_BILLING">Auto-facturação (2% / 6,5%)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Enquadramento IVA cativo</label>
                <select
                  value={cpVatWithholding}
                  onChange={(e) => setCpVatWithholding(e.target.value as any)}
                  className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-xs"
                >
                  <option value="NONE">Sem IVA cativo</option>
                  <option value="CAPTIVE_50">Cativa 50% do IVA</option>
                  <option value="CAPTIVE_100">Cativa 100% do IVA (Estado/Grandes)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Endereço / Município</label>
                <input
                  value={cpAddress}
                  onChange={(e) => setCpAddress(e.target.value)}
                  placeholder="Endereço fiscal"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs"
                />
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-xs font-semibold mb-1">Cidade</label>
                  <input
                    value={cpCity}
                    onChange={(e) => setCpCity(e.target.value)}
                    placeholder="Ex.: Luanda"
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#17243A] hover:bg-[#233554] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer shrink-0"
                >
                  <Plus className="h-3.5 w-3.5 text-[#16B89A]" /> Adicionar
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#FAF8F2] text-[11px] uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                <tr>
                  <th className="px-4 py-3">Código</th>
                  <th className="px-3 py-3">Terceiro</th>
                  <th className="px-3 py-3">Tipo</th>
                  <th className="px-3 py-3">NIF</th>
                  <th className="px-3 py-3">Subconta</th>
                  <th className="px-3 py-3">Residência / Retenção / IVA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8DF]">
                {(data.counterparties ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-[#5A6578]">
                      Nenhum cliente ou fornecedor registado ainda.
                    </td>
                  </tr>
                ) : (
                  (data.counterparties ?? []).map((cp) => (
                    <tr key={cp.id}>
                      <td className="px-4 py-2.5 font-mono font-semibold">{cp.code}</td>
                      <td className="px-3 py-2.5 font-medium text-[#17243A]">{cp.name}</td>
                      <td className="px-3 py-2.5">
                        {cp.kind === "CUSTOMER"
                          ? "Cliente"
                          : cp.kind === "SUPPLIER"
                          ? "Fornecedor"
                          : "Cliente / Fornecedor"}
                      </td>
                      <td className="px-3 py-2.5 font-mono">{cp.nif}</td>
                      <td className="px-3 py-2.5 font-mono">
                        {cp.accountCode ? `${cp.accountCode} — ${cp.accountName}` : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-[#5A6578]">
                        {cp.taxResidency === "NON_RESIDENT"
                          ? `Não residente (${cp.countryCode})`
                          : cp.taxResidency === "PERMANENT_ESTABLISHMENT"
                          ? "Estab. estável"
                          : "Residente (AO)"}{" "}
                        ·{" "}
                        {cp.vatWithholdingRegime === "CAPTIVE_100"
                          ? "IVA cativo 100%"
                          : cp.vatWithholdingRegime === "CAPTIVE_50"
                          ? "IVA cativo 50%"
                          : "Sem cativação IVA"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* TAB 4: DIÁRIOS */}
      {tab === "diarios" ? (
        <div className="space-y-4">
          {canManage ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await runAction(
                  () =>
                    fetch("/api/journals", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ companyId, code: jCode, name: jName }),
                    }),
                  "Diário criado com sucesso."
                );
                if (ok) {
                  setJCode("");
                  setJName("");
                }
              }}
              className="rounded-xl border border-[#E5E1D7] bg-white p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-semibold mb-1">Código</label>
                <input
                  required
                  value={jCode}
                  onChange={(e) => setJCode(e.target.value)}
                  placeholder="Ex.: BANCOS"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono uppercase"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1">Nome do diário</label>
                <input
                  required
                  value={jName}
                  onChange={(e) => setJName(e.target.value)}
                  placeholder="Ex.: Diário de Bancos AOA"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg bg-[#17243A] px-4 py-2 text-sm font-medium text-white cursor-pointer"
              >
                Adicionar diário
              </button>
            </form>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#17243A]">Diários activos</h3>
              <ul className="divide-y divide-[#ECE8DF]">
                {data.journals.map((j) => (
                  <li key={j.id} className="py-2.5 flex items-center justify-between text-sm">
                    <span className="font-medium">{j.name}</span>
                    <span className="font-mono text-xs rounded bg-[#FAF8F2] border border-[#E5E1D7] px-2 py-0.5">
                      {j.code}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#17243A]">
                Modelos de lançamento reutilizáveis
              </h3>
              {data.templates.length === 0 ? (
                <p className="text-xs text-[#5A6578]">
                  Nenhum modelo criado ainda. Pode criar modelos no ecrã de Lançamentos.
                </p>
              ) : (
                <ul className="divide-y divide-[#ECE8DF]">
                  {data.templates.map((t) => (
                    <li key={t.id} className="py-2.5">
                      <div className="text-sm font-medium text-[#17243A]">{t.name}</div>
                      {t.description ? (
                        <div className="text-xs text-[#5A6578]">{t.description}</div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 5: MOVIMENTOS DA EMPRESA (DOCUMENTOS, TAREFAS E LANÇAMENTOS) */}
      {tab === "movimentos" ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECE8DF] flex justify-between items-center">
              <h3 className="text-sm font-semibold">Documentos ({data.documents.length})</h3>
              <Link
                href={`/documentos?companyId=${companyId}`}
                className="text-xs font-semibold text-[#0E8A73] hover:underline"
              >
                Abrir caixa →
              </Link>
            </div>
            <ul className="divide-y divide-[#ECE8DF]">
              {data.documents.length === 0 ? (
                <li className="px-5 py-4 text-xs text-[#5A6578]">Sem documentos registados.</li>
              ) : (
                data.documents.slice(0, 8).map((d) => (
                  <li key={d.id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#17243A] truncate">
                        {d.docType} {d.docNumber}
                      </div>
                      <div className="text-[#5A6578] truncate">
                        {formatDateAO(d.docDate)} · {d.description}
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <div className="font-semibold tabular-nums">{formatKz(d.amountMinor)}</div>
                      <StatusBadge status={d.status} />
                    </div>
                  </li>
                ))
              )}
            </ul>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECE8DF] flex justify-between items-center">
              <h3 className="text-sm font-semibold">Tarefas ({data.tasks.length})</h3>
              <Link
                href={`/tarefas?companyId=${companyId}`}
                className="text-xs font-semibold text-[#0E8A73] hover:underline"
              >
                Abrir tarefas →
              </Link>
            </div>
            <ul className="divide-y divide-[#ECE8DF]">
              {data.tasks.length === 0 ? (
                <li className="px-5 py-4 text-xs text-[#5A6578]">Sem tarefas registadas.</li>
              ) : (
                data.tasks.slice(0, 8).map((t) => (
                  <li key={t.id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#17243A] truncate">{t.title}</div>
                      <div className="text-[#5A6578] truncate">
                        {t.dueDate ? `Prazo ${formatDateAO(t.dueDate)}` : "Sem prazo"}
                        {t.assignedToName ? ` · ${t.assignedToName}` : ""}
                      </div>
                    </div>
                    <div className="shrink-0">
                      <StatusBadge status={t.status} />
                    </div>
                  </li>
                ))
              )}
            </ul>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECE8DF] flex justify-between items-center">
              <h3 className="text-sm font-semibold">Lançamentos ({data.entries.length})</h3>
              <Link
                href={`/lancamentos?companyId=${companyId}`}
                className="text-xs font-semibold text-[#0E8A73] hover:underline"
              >
                Ver todos →
              </Link>
            </div>
            <ul className="divide-y divide-[#ECE8DF]">
              {data.entries.length === 0 ? (
                <li className="px-5 py-4 text-xs text-[#5A6578]">Sem lançamentos registados.</li>
              ) : (
                data.entries.slice(0, 8).map((e) => (
                  <li key={e.id} className="px-5 py-3 text-xs hover:bg-[#FAF8F2]/60">
                    <Link
                      href={`/lancamentos/${e.id}`}
                      className="flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#17243A] truncate">
                          #{e.entryNumber} — {e.description}
                        </div>
                        <div className="text-[#5A6578] truncate">
                          {formatDateAO(e.entryDate)} · {e.periodName}
                        </div>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <div className="font-semibold tabular-nums">
                          {formatKz(e.totalDebitMinor)}
                        </div>
                        <StatusBadge status={e.status} />
                      </div>
                    </Link>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      ) : null}
      <CloseReportModal target={reportModal} onClose={() => setReportModal(null)} />
    </div>
  );
}

export default function CompanyDetailPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar empresa...</div>}>
      <CompanyDetailInner />
    </Suspense>
  );
}
