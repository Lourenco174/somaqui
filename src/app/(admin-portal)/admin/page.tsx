"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Send,
  Shield,
  UserPlus,
  X,
} from "lucide-react";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { apiFetchJson, ClientApiError } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";

interface AdminOverview {
  kpis: {
    totalWorkspaces: number;
    trial7dCount: number;
    monthlyCount: number;
    annualCount: number;
    expiredOrSuspendedCount: number;
    totalCompanies: number;
    totalUsers: number;
  };
  clients: Array<{
    workspace: {
      id: string;
      name: string;
      slug: string;
      nif: string;
      commercialName: string;
      address: string;
      city: string;
      province: string;
      phone: string;
      contactEmail: string;
      notes: string;
      isDemo: boolean;
      createdAt: string;
    };
    license: {
      id: string;
      licenseKey: string;
      planType: "TRIAL_7D" | "MONTHLY" | "ANNUAL";
      planLabel: string;
      status: string;
      effectiveStatus: "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED";
      startsAt: string;
      expiresAt: string;
      daysRemaining: number;
      maxCompanies: number;
      maxUsers: number;
      priceMinor: number;
      ownerEmail: string;
      notes: string;
      isBlocked: boolean;
    } | null;
    companies: Array<{
      id: string;
      name: string;
      nif: string;
      city: string;
      province: string;
      status: string;
    }>;
    users: Array<{
      memberId: string;
      userId: string;
      name: string;
      email: string;
      role: string;
      isActive: boolean;
    }>;
    companyCount: number;
    userCount: number;
  }>;
  recentEvents: Array<{
    id: string;
    action: string;
    summary: string;
    createdAt: string;
  }>;
}

const PROVINCES_AO = [
  "Luanda",
  "Benguela",
  "Huambo",
  "Huíla",
  "Cabinda",
  "Cuanza Sul",
  "Cuanza Norte",
  "Cunene",
  "Bié",
  "Lunda Norte",
  "Lunda Sul",
  "Malanje",
  "Moxico",
  "Namibe",
  "Uíge",
  "Zaire",
  "Bengo",
  "Cuando Cubango",
];

const PLAN_OPTIONS: Array<{
  id: "TRIAL_7D" | "MONTHLY" | "ANNUAL";
  title: string;
  sub: string;
}> = [
  { id: "TRIAL_7D", title: "Teste 7 Dias", sub: "Gratuito" },
  { id: "MONTHLY", title: "Mensal", sub: "30 dias" },
  { id: "ANNUAL", title: "Anual", sub: "365 dias" },
];

export default function AdminPortalPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [latestActivationUrl, setLatestActivationUrl] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Controlo mobile-first do formulário
  const [showCreateForm, setShowCreateForm] = useState(true);
  const [showExtraDetails, setShowExtraDetails] = useState(false);

  // Novo cliente / licença
  const [workspaceName, setWorkspaceName] = useState("");
  const [commercialName, setCommercialName] = useState("");
  const [nif, setNif] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("Luanda");
  const [province, setProvince] = useState("Luanda");
  const [phone, setPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [planType, setPlanType] = useState<"TRIAL_7D" | "MONTHLY" | "ANNUAL">("TRIAL_7D");
  const [maxCompanies, setMaxCompanies] = useState("25");
  const [maxUsers, setMaxUsers] = useState("10");
  const [priceKz, setPriceKz] = useState("0");
  const [licenseNotes, setLicenseNotes] = useState("");
  const [createInitialCompany, setCreateInitialCompany] = useState(true);
  const [companySectorRegime, setCompanySectorRegime] = useState<"COMMERCIAL_PGC" | "OTHER_CUSTOM">(
    "COMMERCIAL_PGC"
  );
  const [submitting, setSubmitting] = useState(false);

  // Sub-formulários por cliente seleccionado
  const [expandedWs, setExpandedWs] = useState<string | null>(null);
  const [addCompName, setAddCompName] = useState("");
  const [addCompNif, setAddCompNif] = useState("");
  const [addCompAddr, setAddCompAddr] = useState("");
  const [addCompPhone, setAddCompPhone] = useState("");
  const [addCompEmail, setAddCompEmail] = useState("");

  const [invUserName, setInvUserName] = useState("");
  const [invUserEmail, setInvUserEmail] = useState("");
  const [invUserRole, setInvUserRole] = useState<"ADMIN" | "ACCOUNTANT" | "TECHNICIAN">("ACCOUNTANT");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setForbidden(false);
    try {
      const overview = await apiFetchJson<AdminOverview>("/api/admin/clients");
      setData(overview);
    } catch (err) {
      if (err instanceof ClientApiError && err.status === 403) {
        setForbidden(true);
      } else {
        setLoadError(err instanceof Error ? err.message : "Erro ao carregar Portal Admin.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function copyActivationUrl() {
    if (!latestActivationUrl || typeof navigator === "undefined") return;
    navigator.clipboard?.writeText(latestActivationUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  async function handleCreateClient(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setLatestActivationUrl(null);
    setSubmitting(true);
    try {
      const priceMinor = Math.max(0, Math.round((Number(priceKz.replace(",", ".")) || 0) * 100));
      const res = await fetch("/api/admin/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceName,
          commercialName,
          nif,
          address,
          city,
          province,
          phone,
          contactEmail: contactEmail || ownerEmail,
          ownerName,
          ownerEmail,
          planType,
          maxCompanies: Number(maxCompanies) || 25,
          maxUsers: Number(maxUsers) || 10,
          priceMinor,
          licenseNotes,
          createInitialCompany,
          companySectorRegime,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro ao criar licença e cliente." });
        return;
      }
      setWorkspaceName("");
      setCommercialName("");
      setNif("");
      setAddress("");
      setPhone("");
      setContactEmail("");
      setOwnerName("");
      setOwnerEmail("");
      setLicenseNotes("");
      setShowExtraDetails(false);
      setLatestActivationUrl(json.activationUrl ?? null);
      setMsg({
        type: "ok",
        text: `Cliente "${json.workspace.name}" criado (${json.license.planLabel}). Envie o link de activação abaixo para ${json.user.email}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function updateLicense(
    workspaceId: string,
    payload: Record<string, unknown>,
    okMsg: string
  ) {
    setMsg(null);
    const res = await fetch(`/api/admin/clients/${workspaceId}/license`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro ao actualizar licença." });
      return;
    }
    setMsg({ type: "ok", text: okMsg });
    await load();
  }

  async function handleAddCompany(workspaceId: string, e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch(`/api/admin/clients/${workspaceId}/companies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: addCompName,
        nif: addCompNif,
        address: addCompAddr,
        phone: addCompPhone,
        contactEmail: addCompEmail,
        sectorRegime: "COMMERCIAL_PGC",
        seedStarterChart: true,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro ao registar empresa no cliente." });
      return;
    }
    setAddCompName("");
    setAddCompNif("");
    setAddCompAddr("");
    setAddCompPhone("");
    setAddCompEmail("");
    setMsg({
      type: "ok",
      text: `Empresa "${json.company.name}" criada com PGC Angolano completo (796 contas).`,
    });
    await load();
  }

  async function handleInviteUser(workspaceId: string, e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setLatestActivationUrl(null);
    const res = await fetch(`/api/admin/clients/${workspaceId}/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: invUserName,
        email: invUserEmail,
        role: invUserRole,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro ao convidar utilizador." });
      return;
    }
    setInvUserName("");
    setInvUserEmail("");
    setLatestActivationUrl(json.activationUrl ?? null);
    setMsg({
      type: "ok",
      text: `Utilizador ${json.email} convidado. Envie o link de activação abaixo.`,
    });
    await load();
  }

  if (loading) return <div className="p-6 text-sm text-[#5F6368]">A carregar Portal Admin...</div>;
  if (forbidden) {
    return (
      <div className="rounded-2xl border border-[#E8EAED] bg-white p-8 text-center space-y-2">
        <Shield className="h-8 w-8 text-[#5F6368] mx-auto" />
        <h1 className="text-base font-medium text-[#202124]">
          Acesso reservado ao Administrador Geral do Somaqui
        </h1>
        <p className="text-xs text-[#5F6368]">
          Apenas a conta proprietária pode criar licenças, gerir clientes e atribuir planos.
        </p>
      </div>
    );
  }
  if (loadError) return <LoadErrorBanner message={loadError} onRetry={load} />;
  if (!data) return null;

  const whatsappShareHref = latestActivationUrl
    ? `https://wa.me/?text=${encodeURIComponent(
        `Olá! O seu acesso ao Somaqui está pronto. Clique neste link único (válido 72h) para definir a sua palavra-passe e entrar:\n${latestActivationUrl}`
      )}`
    : "";

  return (
    <div className="space-y-6">
      {/* Cabeçalho mobile-first com botão directo "+ Novo cliente" */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-normal tracking-[-0.015em] text-[#202124]">
            Licenças e Clientes
          </h1>
          <p className="text-xs text-[#5F6368] mt-0.5">
            Cadastre clientes rapidamente e envie o link de acesso por e-mail ou WhatsApp.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-5 py-2 text-xs font-medium text-white cursor-pointer transition-colors"
        >
          {showCreateForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          <span>{showCreateForm ? "Fechar cadastro" : "Novo cliente"}</span>
        </button>
      </div>

      {/* KPIs adaptáveis a telemóvel e desktop */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 sm:gap-0 sm:divide-x divide-[#E8EAED] sm:rounded-2xl sm:border sm:border-[#E8EAED] sm:bg-[#F8F9FA]/70 text-xs">
        {[
          { label: "Escritórios", val: data.kpis.totalWorkspaces },
          { label: "Teste 7d", val: data.kpis.trial7dCount },
          { label: "Mensais", val: data.kpis.monthlyCount },
          { label: "Anuais", val: data.kpis.annualCount },
          { label: "Suspensos", val: data.kpis.expiredOrSuspendedCount },
          { label: "Empresas", val: data.kpis.totalCompanies },
          { label: "Utilizadores", val: data.kpis.totalUsers },
        ].map((k) => (
          <div
            key={k.label}
            className="rounded-xl sm:rounded-none border border-[#E8EAED] sm:border-0 bg-[#F8F9FA]/80 sm:bg-transparent px-3.5 py-2.5 sm:py-3"
          >
            <div className="text-[11px] text-[#5F6368]">{k.label}</div>
            <div className="text-xl font-normal tabular-nums text-[#202124] mt-0.5">{k.val}</div>
          </div>
        ))}
      </div>

      {msg ? (
        <div
          role="alert"
          className={`rounded-2xl px-4 py-3 text-xs sm:text-sm ${
            msg.type === "ok"
              ? "bg-[#E6F4EA] text-[#137333]"
              : "bg-[#FCE8E6] text-[#C5221F]"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {/* Banner de partilha 1-toque (Copiar + WhatsApp) no telemóvel */}
      {latestActivationUrl ? (
        <div className="rounded-2xl border border-[#C2E7FF] bg-[#E8F0FE]/60 p-4 space-y-3 text-xs">
          <div className="font-medium text-[#1967D2] flex items-center gap-1.5">
            <KeyRound className="h-4 w-4 shrink-0" />
            <span>Link único de activação (válido por 72h)</span>
          </div>
          <input
            readOnly
            value={latestActivationUrl}
            className="w-full rounded-xl border border-[#DADCE0] bg-white px-3 py-2.5 font-mono text-xs text-[#202124]"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={copyActivationUrl}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              {copiedLink ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              <span>{copiedLink ? "Link copiado!" : "Copiar link"}</span>
            </button>
            <a
              href={whatsappShareHref}
              target="_blank"
              rel="noreferrer"
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full border border-[#137333]/30 bg-[#E6F4EA] hover:bg-[#CEEAD6] px-4 py-2 text-xs font-medium text-[#137333]"
            >
              <Send className="h-4 w-4" />
              <span>Enviar por WhatsApp</span>
            </a>
          </div>
        </div>
      ) : null}

      {/* Cadastro Rápido de Cliente (otimizado para 1 mão no telemóvel!) */}
      {showCreateForm ? (
        <form
          onSubmit={handleCreateClient}
          className="rounded-2xl border border-[#E8EAED] bg-[#F8F9FA]/60 p-4 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-medium text-[#202124]">
              Cadastrar novo cliente
            </h2>
            <span className="text-[11px] text-[#5F6368]">Campos * obrigatórios</span>
          </div>

          {/* 4 campos essenciais + 3 botões de plano grandes para toque */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-[#5F6368] mb-1">
                Nome do escritório / empresa *
              </label>
              <input
                required
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder="Ex.: Luanda Gestão, Lda."
                className="w-full min-h-[44px] rounded-xl border border-[#DADCE0] bg-white px-3.5 py-2.5 text-sm text-[#202124]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5F6368] mb-1">
                NIF (opcional — cria empresa com PGC)
              </label>
              <input
                inputMode="numeric"
                value={nif}
                onChange={(e) => setNif(e.target.value)}
                placeholder="Ex.: 5401234567"
                className="w-full min-h-[44px] rounded-xl border border-[#DADCE0] bg-white px-3.5 py-2.5 text-sm font-mono text-[#202124]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5F6368] mb-1">
                Nome do responsável *
              </label>
              <input
                required
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="Ex.: Carlos Manuel"
                className="w-full min-h-[44px] rounded-xl border border-[#DADCE0] bg-white px-3.5 py-2.5 text-sm text-[#202124]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5F6368] mb-1">
                E-mail de acesso *
              </label>
              <input
                type="email"
                required
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                placeholder="carlos@empresa.ao"
                className="w-full min-h-[44px] rounded-xl border border-[#DADCE0] bg-white px-3.5 py-2.5 text-sm text-[#202124]"
              />
            </div>
          </div>

          {/* Escolha de plano em 1 toque */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#5F6368]">Tipo de licença *</label>
            <div className="grid grid-cols-3 gap-2">
              {PLAN_OPTIONS.map((opt) => {
                const active = planType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPlanType(opt.id)}
                    className={`min-h-[52px] rounded-xl border px-2.5 py-2 text-center transition-colors cursor-pointer ${
                      active
                        ? "border-[#1A73E8] bg-[#E8F0FE] text-[#1967D2]"
                        : "border-[#DADCE0] bg-white text-[#3C4043] hover:bg-[#F1F3F4]"
                    }`}
                  >
                    <div className="text-xs sm:text-sm font-medium leading-tight">{opt.title}</div>
                    <div className="text-[11px] opacity-80 mt-0.5">{opt.sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Detalhes opcionais recolhíveis (para manter o ecrã mobile super limpo!) */}
          <div className="border-t border-[#E8EAED] pt-3">
            <button
              type="button"
              onClick={() => setShowExtraDetails((v) => !v)}
              aria-expanded={showExtraDetails}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1A73E8] hover:underline cursor-pointer py-1"
            >
              <ChevronDown
                className={`h-4 w-4 transition-transform ${showExtraDetails ? "rotate-180" : ""}`}
              />
              <span>
                {showExtraDetails
                  ? "Ocultar detalhes adicionais"
                  : "Mais detalhes (telefone, endereço, preço, limites)"}
              </span>
            </button>

            {showExtraDetails ? (
              <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">Telefone</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+244 923 000 000"
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">Nome comercial</label>
                  <input
                    value={commercialName}
                    onChange={(e) => setCommercialName(e.target.value)}
                    placeholder="Opcional"
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">E-mail de contacto</label>
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="geral@empresa.ao"
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">Endereço completo</label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Rua, edifício, bairro..."
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">Província</label>
                  <select
                    value={province}
                    onChange={(e) => setProvince(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                  >
                    {PROVINCES_AO.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">Cidade</label>
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">Valor da licença (Kz)</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="100"
                    value={priceKz}
                    onChange={(e) => setPriceKz(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-[#5F6368] mb-1">Máx. empresas</label>
                    <input
                      type="number"
                      min={1}
                      value={maxCompanies}
                      onChange={(e) => setMaxCompanies(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5F6368] mb-1">Máx. users</label>
                    <input
                      type="number"
                      min={1}
                      value={maxUsers}
                      onChange={(e) => setMaxUsers(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">Notas da licença</label>
                  <input
                    value={licenseNotes}
                    onChange={(e) => setLicenseNotes(e.target.value)}
                    placeholder="Comprovativo, condições comerciais..."
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div className="flex flex-col justify-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createInitialCompany}
                      onChange={(e) => setCreateInitialCompany(e.target.checked)}
                      className="accent-[#1A73E8]"
                    />
                    <span>Criar empresa inicial (se NIF preenchido)</span>
                  </label>
                  {createInitialCompany ? (
                    <select
                      value={companySectorRegime}
                      onChange={(e) => setCompanySectorRegime(e.target.value as any)}
                      className="rounded-lg border border-[#DADCE0] bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="COMMERCIAL_PGC">PGC Angolano (796 contas)</option>
                      <option value="OTHER_CUSTOM">Plano próprio / regulado</option>
                    </select>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 px-6 py-2.5 text-sm font-medium text-white cursor-pointer transition-colors"
            >
              <KeyRound className="h-4 w-4" />
              <span>{submitting ? "A criar cliente..." : "Criar cliente e gerar acesso"}</span>
            </button>
          </div>
        </form>
      ) : null}

      {/* Lista de clientes — cartões limpos e fáceis de tocar no telemóvel */}
      <div className="space-y-3">
        <h2 className="text-base font-medium text-[#202124]">
          Clientes geridos ({data.clients.length})
        </h2>
        {data.clients.map((c) => {
          const lic = c.license;
          const isOpen = expandedWs === c.workspace.id;
          return (
            <div
              key={c.workspace.id}
              className="rounded-2xl border border-[#E8EAED] bg-white p-4 space-y-3"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-medium text-[#202124] break-words">
                      {c.workspace.name}
                    </span>
                    {lic ? (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          lic.effectiveStatus === "ACTIVE"
                            ? "bg-[#E6F4EA] text-[#137333]"
                            : lic.effectiveStatus === "TRIAL"
                            ? "bg-[#E8F0FE] text-[#1967D2]"
                            : "bg-[#FCE8E6] text-[#C5221F]"
                        }`}
                      >
                        {lic.planLabel} ·{" "}
                        {lic.effectiveStatus === "SUSPENDED"
                          ? "Suspensa"
                          : lic.effectiveStatus === "EXPIRED"
                          ? "Expirada"
                          : `${lic.daysRemaining}d`}
                      </span>
                    ) : (
                      <span className="rounded-full bg-[#FEF7E0] px-2.5 py-0.5 text-[11px] text-[#B06000]">
                        Sem licença
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#5F6368] flex flex-wrap gap-x-3 gap-y-1">
                    {c.workspace.nif ? <span className="font-mono">NIF {c.workspace.nif}</span> : null}
                    {lic ? (
                      <>
                        <span>Até {formatDateAO(lic.expiresAt)}</span>
                        <span>{formatKz(lic.priceMinor)}</span>
                      </>
                    ) : null}
                    <span>
                      {c.companyCount}/{lic?.maxCompanies ?? "∞"} emp. · {c.userCount}/
                      {lic?.maxUsers ?? "∞"} users
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      updateLicense(
                        c.workspace.id,
                        { planType: "TRIAL_7D", status: "TRIAL" },
                        `Licença de ${c.workspace.name} definida para Teste 7 dias.`
                      )
                    }
                    className="min-h-[38px] rounded-full bg-[#E8F0FE] hover:bg-[#D2E3FC] px-3 py-1.5 font-medium text-[#1967D2] cursor-pointer"
                  >
                    7 Dias
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateLicense(
                        c.workspace.id,
                        { planType: "MONTHLY", status: "ACTIVE" },
                        `Licença Mensal activada para ${c.workspace.name}.`
                      )
                    }
                    className="min-h-[38px] rounded-full bg-[#E6F4EA] hover:bg-[#CEEAD6] px-3 py-1.5 font-medium text-[#137333] cursor-pointer"
                  >
                    Mensal
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateLicense(
                        c.workspace.id,
                        { planType: "ANNUAL", status: "ACTIVE" },
                        `Licença Anual activada para ${c.workspace.name}.`
                      )
                    }
                    className="min-h-[38px] rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-3 py-1.5 font-medium text-white cursor-pointer"
                  >
                    Anual
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateLicense(
                        c.workspace.id,
                        { extendDays: 30 },
                        `Licença de ${c.workspace.name} renovada por +30 dias.`
                      )
                    }
                    className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-3 py-1.5 text-[#3C4043] cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" /> +30d
                  </button>
                  {lic?.effectiveStatus === "SUSPENDED" ? (
                    <button
                      type="button"
                      onClick={() =>
                        updateLicense(
                          c.workspace.id,
                          { status: lic.planType === "TRIAL_7D" ? "TRIAL" : "ACTIVE" },
                          `Licença de ${c.workspace.name} reactivada.`
                        )
                      }
                      className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-full bg-[#E6F4EA] px-3 py-1.5 text-[#137333] cursor-pointer"
                    >
                      <PlayCircle className="h-3.5 w-3.5" /> Activar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        updateLicense(
                          c.workspace.id,
                          { status: "SUSPENDED" },
                          `Licença de ${c.workspace.name} suspensa.`
                        )
                      }
                      className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-full bg-[#FCE8E6] px-3 py-1.5 text-[#C5221F] cursor-pointer"
                    >
                      <PauseCircle className="h-3.5 w-3.5" /> Suspender
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExpandedWs(isOpen ? null : c.workspace.id)}
                    className="min-h-[38px] col-span-3 sm:col-span-1 rounded-full border border-[#DADCE0] bg-[#F8F9FA] hover:bg-[#F1F3F4] px-3 py-1.5 font-medium text-[#202124] cursor-pointer"
                  >
                    {isOpen ? "Fechar" : "Empresas & Users"}
                  </button>
                </div>
              </div>

              {isOpen ? (
                <div className="border-t border-[#E8EAED] pt-4 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  {/* Empresas do cliente */}
                  <div className="space-y-3 rounded-2xl bg-[#F8F9FA] p-4">
                    <div className="font-medium text-[#202124] flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-[#1A73E8]" />
                      Empresas ({c.companies.length})
                    </div>
                    {c.companies.length > 0 ? (
                      <ul className="divide-y divide-[#E8EAED]">
                        {c.companies.map((co) => (
                          <li key={co.id} className="py-2 flex justify-between gap-2">
                            <span className="font-medium text-[#202124]">{co.name}</span>
                            <span className="font-mono text-[#5F6368]">{co.nif}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[#5F6368]">Nenhuma empresa criada ainda.</p>
                    )}
                    <form
                      onSubmit={(e) => handleAddCompany(c.workspace.id, e)}
                      className="space-y-2.5 border-t border-[#E8EAED] pt-3"
                    >
                      <div className="font-medium text-[#202124]">Adicionar empresa</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          required
                          value={addCompName}
                          onChange={(e) => setAddCompName(e.target.value)}
                          placeholder="Nome da empresa *"
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
                        />
                        <input
                          required
                          inputMode="numeric"
                          value={addCompNif}
                          onChange={(e) => setAddCompNif(e.target.value)}
                          placeholder="NIF *"
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 font-mono"
                        />
                        <input
                          value={addCompAddr}
                          onChange={(e) => setAddCompAddr(e.target.value)}
                          placeholder="Endereço (opcional)"
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
                        />
                        <input
                          type="tel"
                          value={addCompPhone}
                          onChange={(e) => setAddCompPhone(e.target.value)}
                          placeholder="Telefone (opcional)"
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
                        />
                      </div>
                      <button
                        type="submit"
                        className="w-full sm:w-auto min-h-[42px] rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-white font-medium cursor-pointer"
                      >
                        Guardar empresa + PGC
                      </button>
                    </form>
                  </div>

                  {/* Utilizadores do cliente */}
                  <div className="space-y-3 rounded-2xl bg-[#F8F9FA] p-4">
                    <div className="font-medium text-[#202124] flex items-center gap-1.5">
                      <UserPlus className="h-3.5 w-3.5 text-[#1A73E8]" />
                      Utilizadores ({c.users.length})
                    </div>
                    <ul className="divide-y divide-[#E8EAED]">
                      {c.users.map((u) => (
                        <li key={u.memberId} className="py-2 flex flex-wrap justify-between gap-2">
                          <span className="min-w-0 break-all">
                            <strong className="font-medium text-[#202124]">{u.name}</strong>{" "}
                            <span className="text-[#5F6368]">({u.email})</span>
                          </span>
                          <span className="font-mono text-[#5F6368]">{u.role}</span>
                        </li>
                      ))}
                    </ul>
                    <form
                      onSubmit={(e) => handleInviteUser(c.workspace.id, e)}
                      className="space-y-2.5 border-t border-[#E8EAED] pt-3"
                    >
                      <div className="font-medium text-[#202124]">Convidar utilizador</div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          required
                          value={invUserName}
                          onChange={(e) => setInvUserName(e.target.value)}
                          placeholder="Nome *"
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
                        />
                        <input
                          required
                          type="email"
                          value={invUserEmail}
                          onChange={(e) => setInvUserEmail(e.target.value)}
                          placeholder="email@cliente.ao *"
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
                        />
                        <select
                          value={invUserRole}
                          onChange={(e) => setInvUserRole(e.target.value as any)}
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
                        >
                          <option value="ADMIN">Admin</option>
                          <option value="ACCOUNTANT">Contabilista</option>
                          <option value="TECHNICIAN">Técnico</option>
                        </select>
                      </div>
                      <button
                        type="submit"
                        className="w-full sm:w-auto min-h-[42px] rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-white font-medium cursor-pointer"
                      >
                        Gerar link de acesso
                      </button>
                    </form>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Histórico recente */}
      {data.recentEvents.length > 0 ? (
        <div className="rounded-2xl border border-[#E8EAED] bg-white p-4 space-y-2">
          <h3 className="text-sm font-medium text-[#202124] flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 text-[#137333]" />
            Histórico recente
          </h3>
          <ul className="divide-y divide-[#F1F3F4] text-xs">
            {data.recentEvents.slice(0, 10).map((ev) => (
              <li key={ev.id} className="py-2 flex flex-wrap justify-between gap-2">
                <span className="text-[#3C4043]">{ev.summary}</span>
                <span className="text-[#5F6368]">{formatDateTimeAO(ev.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
