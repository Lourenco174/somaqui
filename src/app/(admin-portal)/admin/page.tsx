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
  Pencil,
  PlayCircle,
  Plus,
  Send,
  Shield,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import {
  EditClientModal,
  EditCompanyModal,
  EditUserModal,
  ResetUserPasswordModal,
  type AdminCompanyItem,
  type AdminLicenseItem,
  type AdminUserItem,
  type AdminWorkspaceItem,
  type PasswordResetResultPayload,
} from "@/components/admin-edit-modals";
import { LoadErrorBanner } from "@/components/load-error-banner";
import {
  buildAdminActivationWhatsAppText,
  buildAdminLicenseUpdatedWhatsAppText,
  buildAdminPasswordResetWhatsAppText,
  buildWhatsAppHref,
  clampLicenseMonths,
  formatLicensePlanLabel,
} from "@/lib/admin-license-helpers";
import { getClientCanonicalOrigin } from "@/lib/app-url";
import { ANGOLA_PROVINCES_21 } from "@/lib/angola-tax";
import { apiFetchJson, ClientApiError } from "@/lib/client-api";
import { getDefaultYearPassword } from "@/lib/default-password";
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
    workspace: AdminWorkspaceItem;
    license: AdminLicenseItem | null;
    companies: AdminCompanyItem[];
    users: AdminUserItem[];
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

interface ShareBannerState {
  title: string;
  copyLabel: string;
  copyValue: string;
  whatsappMessage: string;
  whatsappPhone?: string;
}

const PLAN_OPTIONS: Array<{
  id: "TRIAL_7D" | "MONTHLY" | "ANNUAL";
  title: string;
  sub: string;
}> = [
  { id: "TRIAL_7D", title: "Teste 7 Dias", sub: "Gratuito" },
  { id: "MONTHLY", title: "Mensal", sub: "1, 2, 3... meses" },
  { id: "ANNUAL", title: "Anual", sub: "12 meses" },
];

const QUICK_MONTH_OPTIONS = [1, 2, 3, 4, 6, 12];

export default function AdminPortalPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [shareBanner, setShareBanner] = useState<ShareBannerState | null>(null);
  const [copiedField, setCopiedField] = useState<"value" | "message" | null>(null);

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
  const [monthlyMonths, setMonthlyMonths] = useState("1");
  const [maxCompanies, setMaxCompanies] = useState("25");
  const [maxUsers, setMaxUsers] = useState("1000");
  const [priceKz, setPriceKz] = useState("0");
  const [licenseNotes, setLicenseNotes] = useState("");
  const [createInitialCompany, setCreateInitialCompany] = useState(true);
  const [companySectorRegime, setCompanySectorRegime] = useState<"COMMERCIAL_PGC" | "OTHER_CUSTOM">(
    "COMMERCIAL_PGC"
  );
  const [submitting, setSubmitting] = useState(false);

  // Selecção de número de meses por cliente na lista
  const [clientMonthsMap, setClientMonthsMap] = useState<Record<string, number>>({});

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

  // Modais de edição completa e reposição de palavra-passe
  const [editingClient, setEditingClient] = useState<{
    workspace: AdminWorkspaceItem;
    license: AdminLicenseItem | null;
  } | null>(null);
  const [editingCompany, setEditingCompany] = useState<{
    workspaceId: string;
    company: AdminCompanyItem;
  } | null>(null);
  const [editingUser, setEditingUser] = useState<{
    workspaceId: string;
    user: AdminUserItem;
  } | null>(null);
  const [resettingUser, setResettingUser] = useState<{
    workspaceId: string;
    workspaceName: string;
    workspacePhone: string;
    user: AdminUserItem;
  } | null>(null);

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

  function copyText(text: string, field: "value" | "message") {
    if (!text || typeof navigator === "undefined") return;
    navigator.clipboard?.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  }

  function getClientLoginUrl(): string {
    return `${getClientCanonicalOrigin()}/login`;
  }

  const parsedCreateMonths = clampLicenseMonths(Number(monthlyMonths) || 1);

  async function handleCreateClient(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setShareBanner(null);
    setSubmitting(true);
    try {
      const priceMinor = Math.max(0, Math.round((Number(priceKz.replace(",", ".")) || 0) * 100));
      const chosenMonths = planType === "MONTHLY" ? parsedCreateMonths : 1;
      const submittedPhone = phone.trim();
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
          phone: submittedPhone,
          contactEmail: contactEmail || ownerEmail,
          ownerName,
          ownerEmail,
          planType,
          months: chosenMonths,
          maxCompanies: Number(maxCompanies) || 25,
          maxUsers: Number(maxUsers) || 1000,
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

      const createdPlanLabel =
        json.license?.planLabel ??
        formatLicensePlanLabel(planType, planType === "MONTHLY" ? chosenMonths : undefined);

      const defaultPwd = json.defaultPassword ?? getDefaultYearPassword();
      const loginUrl = getClientLoginUrl();
      const waMsg = buildAdminActivationWhatsAppText({
        recipientName: json.user?.name ?? ownerName,
        workspaceName: json.workspace?.name ?? workspaceName,
        email: json.user?.email ?? ownerEmail,
        planType: json.license?.planType ?? planType,
        durationMonths:
          (json.license?.planType ?? planType) === "MONTHLY"
            ? json.license?.durationMonths ?? chosenMonths
            : undefined,
        expiresAtLabel: json.license?.expiresAt
          ? formatDateAO(json.license.expiresAt)
          : undefined,
        defaultPassword: defaultPwd,
        loginUrl,
        activationUrl: json.activationUrl,
      });
      setShareBanner({
        title: `Acesso criado (${createdPlanLabel}) · Senha inicial: ${defaultPwd}`,
        copyLabel: "Copiar link de login",
        copyValue: loginUrl,
        whatsappMessage: waMsg,
        whatsappPhone: submittedPhone,
      });

      setWorkspaceName("");
      setCommercialName("");
      setNif("");
      setAddress("");
      setPhone("");
      setContactEmail("");
      setOwnerName("");
      setOwnerEmail("");
      setMonthlyMonths("1");
      setLicenseNotes("");
      setShowExtraDetails(false);
      setMsg({
        type: "ok",
        text: `Cliente "${json.workspace.name}" criado (${createdPlanLabel}) com senha inicial "${defaultPwd}" para ${json.user.email}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function updateLicense(
    client: AdminOverview["clients"][number],
    payload: Record<string, unknown>,
    okMsg: string,
    opts?: { showWhatsApp?: boolean; monthsUsed?: number }
  ) {
    setMsg(null);
    const res = await fetch(`/api/admin/clients/${client.workspace.id}/license`, {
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
    if (opts?.showWhatsApp && json.license) {
      const lic: AdminLicenseItem = json.license;
      const waMsg = buildAdminLicenseUpdatedWhatsAppText({
        workspaceName: client.workspace.name,
        planType: lic.planType,
        durationMonths:
          lic.planType === "MONTHLY" ? opts.monthsUsed ?? lic.durationMonths ?? 1 : undefined,
        expiresAtLabel: lic.expiresAt ? formatDateAO(lic.expiresAt) : undefined,
        loginUrl: getClientLoginUrl(),
      });
      setShareBanner({
        title: `Licença actualizada · ${lic.planLabel}`,
        copyLabel: "Copiar mensagem",
        copyValue: waMsg,
        whatsappMessage: waMsg,
        whatsappPhone: client.workspace.phone,
      });
    }
    await load();
  }

  async function handleDeleteWorkspace(c: AdminOverview["clients"][number]) {
    if (
      !window.confirm(
        `Eliminar permanentemente o escritório "${c.workspace.name}" (${c.companyCount} empresa(s), ${c.userCount} utilizador(es))? Esta acção não pode ser desfeita.`
      )
    ) {
      return;
    }
    setMsg(null);
    const res = await fetch(`/api/admin/clients/${c.workspace.id}`, {
      method: "DELETE",
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Não foi possível eliminar o escritório." });
      return;
    }
    setMsg({
      type: "ok",
      text: `Escritório "${json.deletedName ?? c.workspace.name}" eliminado com sucesso.`,
    });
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

  async function handleInviteUser(client: AdminOverview["clients"][number], e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setShareBanner(null);
    const res = await fetch(`/api/admin/clients/${client.workspace.id}/users`, {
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
    const invitedName = invUserName.trim();
    const defaultPwd = json.defaultPassword ?? getDefaultYearPassword();
    const loginUrl = getClientLoginUrl();
    setInvUserName("");
    setInvUserEmail("");
    const waMsg = buildAdminActivationWhatsAppText({
      recipientName: invitedName || json.name,
      workspaceName: client.workspace.name,
      email: json.email,
      planType: client.license?.planType,
      durationMonths: client.license?.durationMonths,
      expiresAtLabel: client.license?.expiresAt
        ? formatDateAO(client.license.expiresAt)
        : undefined,
      defaultPassword: defaultPwd,
      loginUrl,
      activationUrl: json.activationUrl,
    });
    setShareBanner({
      title: `Utilizador criado · ${json.email} · Senha inicial: ${defaultPwd}`,
      copyLabel: "Copiar link de login",
      copyValue: loginUrl,
      whatsappMessage: waMsg,
      whatsappPhone: client.workspace.phone,
    });
    setMsg({
      type: "ok",
      text: `Utilizador ${json.email} criado com senha inicial "${defaultPwd}" (pode alterar após entrar).`,
    });
    await load();
  }

  function handlePasswordResetCompleted(
    result: PasswordResetResultPayload,
    wsName: string,
    wsPhone: string
  ) {
    setResettingUser(null);
    const waMsg = buildAdminPasswordResetWhatsAppText({
      userName: result.name,
      workspaceName: wsName,
      email: result.email,
      mode: result.mode,
      resetUrl: result.resetUrl,
      temporaryPassword: result.temporaryPassword,
      loginUrl: result.loginUrl ?? getClientLoginUrl(),
    });
    if (result.mode === "SET_PASSWORD" && result.temporaryPassword) {
      setShareBanner({
        title: `Nova palavra-passe aplicada para ${result.email}`,
        copyLabel: "Copiar senha",
        copyValue: result.temporaryPassword,
        whatsappMessage: waMsg,
        whatsappPhone: wsPhone,
      });
      setMsg({
        type: "ok",
        text: `Palavra-passe de ${result.name} (${result.email}) redefinida com sucesso e sessões antigas encerradas.`,
      });
    } else if (result.resetUrl) {
      setShareBanner({
        title: `Link único de reposição de senha (24h) · ${result.email}`,
        copyLabel: "Copiar link",
        copyValue: result.resetUrl,
        whatsappMessage: waMsg,
        whatsappPhone: wsPhone,
      });
      setMsg({
        type: "ok",
        text: `Link único de reposição gerado para ${result.email}. Partilhe abaixo por WhatsApp ou e-mail.`,
      });
    }
    load();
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

  const whatsappShareHref = shareBanner
    ? buildWhatsAppHref(shareBanner.whatsappMessage, shareBanner.whatsappPhone)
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
            Cadastre e edite clientes, empresas, utilizadores, palavras-passe e licenças (7 dias, N meses ou Anual).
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
            className="flex flex-col justify-between rounded-xl sm:rounded-none border border-[#E8EAED] sm:border-0 bg-[#F8F9FA]/80 sm:bg-transparent px-3.5 py-2.5 sm:py-3"
          >
            <div className="text-[11px] text-[#5F6368] whitespace-nowrap truncate">{k.label}</div>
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

      {/* Banner de partilha 1-toque (Copiar + WhatsApp com tipo de licença explícito) */}
      {shareBanner ? (
        <div className="rounded-2xl border border-[#C2E7FF] bg-[#E8F0FE]/60 p-4 space-y-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="font-medium text-[#1967D2] flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 shrink-0" />
              <span>{shareBanner.title}</span>
            </div>
            <button
              type="button"
              aria-label="Fechar caixa de partilha"
              onClick={() => setShareBanner(null)}
              className="rounded-full p-1 text-[#5F6368] hover:bg-white/70 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {shareBanner.copyValue !== shareBanner.whatsappMessage ? (
            <input
              readOnly
              value={shareBanner.copyValue}
              className="w-full rounded-xl border border-[#DADCE0] bg-white px-3 py-2.5 font-mono text-xs text-[#202124]"
            />
          ) : null}

          <pre className="whitespace-pre-wrap break-words rounded-xl border border-[#DADCE0]/80 bg-white/90 p-3 font-sans text-xs text-[#202124]">
            {shareBanner.whatsappMessage}
          </pre>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => copyText(shareBanner.copyValue, "value")}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              {copiedField === "value" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              <span>{copiedField === "value" ? "Copiado!" : shareBanner.copyLabel}</span>
            </button>
            <button
              type="button"
              onClick={() => copyText(shareBanner.whatsappMessage, "message")}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-4 py-2 text-xs font-medium text-[#202124] cursor-pointer"
            >
              {copiedField === "message" ? <Check className="h-4 w-4 text-[#137333]" /> : <Copy className="h-4 w-4" />}
              <span>{copiedField === "message" ? "Mensagem copiada!" : "Copiar mensagem"}</span>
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

          <div className="rounded-xl border border-[#C2E7FF] bg-[#E8F0FE]/60 px-3.5 py-2.5 text-xs text-[#1967D2] flex items-center gap-2">
            <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Senha inicial predefinida: <strong className="font-mono">{getDefaultYearPassword()}</strong>{" "}
              (o cliente pode alterar livremente após iniciar sessão).
            </span>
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
          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#5F6368]">Tipo de licença *</label>
            <div className="grid grid-cols-3 gap-2">
              {PLAN_OPTIONS.map((opt) => {
                const active = planType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPlanType(opt.id)}
                    className={`min-h-[52px] flex flex-col items-center justify-center rounded-xl border px-2.5 py-2 text-center transition-colors cursor-pointer ${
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

            {/* Selector de número de meses quando o plano é Mensal */}
            {planType === "MONTHLY" ? (
              <div className="rounded-xl border border-[#C2E7FF] bg-[#E8F0FE]/50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                  <span className="font-medium text-[#1967D2]">
                    Duração da licença mensal:{" "}
                    {parsedCreateMonths === 1
                      ? "1 mês (30 dias)"
                      : `${parsedCreateMonths} meses (${parsedCreateMonths * 30} dias)`}
                  </span>
                  <span className="text-[11px] text-[#5F6368]">Escolha 1, 2, 3 ou mais meses</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {QUICK_MONTH_OPTIONS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMonthlyMonths(String(m))}
                      className={`min-h-[36px] rounded-full px-3 text-xs font-medium border transition-colors cursor-pointer ${
                        parsedCreateMonths === m
                          ? "bg-[#1A73E8] text-white border-[#1A73E8]"
                          : "bg-white text-[#3C4043] border-[#DADCE0] hover:bg-[#F1F3F4]"
                      }`}
                    >
                      {m} {m === 1 ? "mês" : "meses"}
                    </button>
                  ))}
                  <div className="inline-flex items-center gap-1.5 ml-auto">
                    <label htmlFor="create-custom-months" className="text-[11px] text-[#5F6368]">
                      Outro:
                    </label>
                    <input
                      id="create-custom-months"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={36}
                      value={monthlyMonths}
                      onChange={(e) => setMonthlyMonths(e.target.value)}
                      className="w-16 min-h-[36px] rounded-full border border-[#DADCE0] bg-white px-2.5 text-xs font-mono text-center text-[#202124]"
                    />
                  </div>
                </div>
              </div>
            ) : null}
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
                  <label className="block text-xs font-medium text-[#5F6368] mb-1">Telefone / WhatsApp</label>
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
                    {ANGOLA_PROVINCES_21.map((p) => (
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
          const selectedMonths = clientMonthsMap[c.workspace.id] ?? 1;
          const cardWhatsAppHref = lic
            ? buildWhatsAppHref(
                buildAdminLicenseUpdatedWhatsAppText({
                  workspaceName: c.workspace.name,
                  planType: lic.planType,
                  durationMonths: lic.durationMonths,
                  expiresAtLabel: formatDateAO(lic.expiresAt),
                  loginUrl: getClientLoginUrl(),
                }),
                c.workspace.phone
              )
            : "";

          return (
            <div
              key={c.workspace.id}
              className="rounded-2xl border border-[#E8EAED] bg-white p-4 space-y-3"
            >
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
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
                  <div className="text-xs text-[#5F6368] flex flex-wrap items-center leading-relaxed gap-x-3 gap-y-1">
                    {c.workspace.nif ? <span className="font-mono whitespace-nowrap">NIF {c.workspace.nif}</span> : null}
                    {c.workspace.contactEmail ? <span className="break-all">{c.workspace.contactEmail}</span> : null}
                    {c.workspace.phone ? <span className="whitespace-nowrap">{c.workspace.phone}</span> : null}
                    {lic ? (
                      <>
                        <span className="tabular-nums whitespace-nowrap">Até {formatDateAO(lic.expiresAt)}</span>
                        <span className="font-mono tabular-nums whitespace-nowrap">{formatKz(lic.priceMinor)}</span>
                      </>
                    ) : null}
                    <span className="tabular-nums whitespace-nowrap">
                      {c.companyCount}/{lic?.maxCompanies ?? "∞"} emp. · {c.userCount}/
                      {lic?.maxUsers ?? "∞"} users
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      updateLicense(
                        c,
                        { planType: "TRIAL_7D", status: "TRIAL" },
                        `Licença de ${c.workspace.name} definida para Teste 7 Dias.`,
                        { showWhatsApp: true }
                      )
                    }
                    className="min-h-[38px] inline-flex items-center justify-center rounded-full bg-[#E8F0FE] hover:bg-[#D2E3FC] px-3 py-1.5 font-medium text-[#1967D2] whitespace-nowrap leading-none cursor-pointer"
                  >
                    7 Dias
                  </button>

                  {/* Selector de meses + aplicar licença Mensal */}
                  <div className="inline-flex items-center rounded-full border border-[#137333]/25 bg-[#E6F4EA] overflow-hidden">
                    <select
                      aria-label={`Meses para ${c.workspace.name}`}
                      value={selectedMonths}
                      onChange={(e) =>
                        setClientMonthsMap((prev) => ({
                          ...prev,
                          [c.workspace.id]: clampLicenseMonths(Number(e.target.value) || 1),
                        }))
                      }
                      className="min-h-[36px] bg-transparent pl-2.5 pr-1 text-xs font-medium text-[#137333] focus:outline-none cursor-pointer"
                    >
                      {[1, 2, 3, 4, 5, 6, 9, 12, 18, 24].map((m) => (
                        <option key={m} value={m}>
                          {m} {m === 1 ? "mês" : "meses"}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        updateLicense(
                          c,
                          { planType: "MONTHLY", months: selectedMonths, status: "ACTIVE" },
                          `Licença Mensal (${selectedMonths} ${selectedMonths === 1 ? "mês" : "meses"}) aplicada a ${c.workspace.name}.`,
                          { showWhatsApp: true, monthsUsed: selectedMonths }
                        )
                      }
                      className="min-h-[36px] inline-flex items-center justify-center border-l border-[#137333]/20 hover:bg-[#CEEAD6] px-2.5 py-1.5 font-medium text-[#137333] whitespace-nowrap leading-none cursor-pointer"
                    >
                      Aplicar
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      updateLicense(
                        c,
                        { planType: "ANNUAL", status: "ACTIVE", resetFromNow: lic?.planType === "ANNUAL" },
                        `Licença Anual (12 meses) activada para ${c.workspace.name}.`,
                        { showWhatsApp: true }
                      )
                    }
                    className="min-h-[38px] inline-flex items-center justify-center rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-3 py-1.5 font-medium text-white whitespace-nowrap leading-none cursor-pointer"
                  >
                    Anual
                  </button>

                  {lic?.effectiveStatus === "SUSPENDED" ? (
                    <button
                      type="button"
                      onClick={() =>
                        updateLicense(
                          c,
                          { status: lic.planType === "TRIAL_7D" ? "TRIAL" : "ACTIVE" },
                          `Licença de ${c.workspace.name} reactivada.`
                        )
                      }
                      className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-full bg-[#E6F4EA] px-3 py-1.5 text-[#137333] whitespace-nowrap leading-none cursor-pointer"
                    >
                      <PlayCircle className="h-3.5 w-3.5" /> Activar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        updateLicense(
                          c,
                          { status: "SUSPENDED" },
                          `Licença de ${c.workspace.name} suspensa.`
                        )
                      }
                      className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-full bg-[#FCE8E6] px-3 py-1.5 text-[#C5221F] whitespace-nowrap leading-none cursor-pointer"
                    >
                      <PauseCircle className="h-3.5 w-3.5" /> Suspender
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setEditingClient({ workspace: c.workspace, license: c.license })
                    }
                    className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-3 py-1.5 font-medium text-[#202124] whitespace-nowrap leading-none cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[#1A73E8]" />
                    <span>Editar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteWorkspace(c)}
                    title="Eliminar escritório cliente / teste"
                    className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-full border border-rose-200 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 font-medium text-rose-800 whitespace-nowrap leading-none cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Eliminar</span>
                  </button>

                  {lic ? (
                    <a
                      href={cardWhatsAppHref}
                      target="_blank"
                      rel="noreferrer"
                      title="Enviar resumo da licença por WhatsApp"
                      className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-full border border-[#137333]/25 bg-[#E6F4EA]/70 hover:bg-[#CEEAD6] px-3 py-1.5 font-medium text-[#137333] whitespace-nowrap leading-none"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>WhatsApp</span>
                    </a>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setExpandedWs(isOpen ? null : c.workspace.id)}
                    className="min-h-[38px] inline-flex items-center justify-center rounded-full border border-[#DADCE0] bg-[#F8F9FA] hover:bg-[#F1F3F4] px-3 py-1.5 font-medium text-[#202124] whitespace-nowrap leading-none cursor-pointer"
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
                          <li
                            key={co.id}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-[#202124] break-words">
                                  {co.name}
                                </span>
                                {co.status === "ARCHIVED" ? (
                                  <span className="rounded-full bg-[#FEF7E0] px-2 py-0.5 text-[10px] text-[#B06000]">
                                    Arquivada
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-[#5F6368] flex flex-wrap gap-x-2">
                                <span className="font-mono">NIF {co.nif}</span>
                                {co.contactEmail ? <span className="break-all">{co.contactEmail}</span> : null}
                                {co.phone ? <span>{co.phone}</span> : null}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCompany({ workspaceId: c.workspace.id, company: co })
                              }
                              className="min-h-[32px] inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-2.5 py-1 text-[11px] font-medium text-[#1967D2] cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Editar</span>
                            </button>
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
                          type="email"
                          value={addCompEmail}
                          onChange={(e) => setAddCompEmail(e.target.value)}
                          placeholder="E-mail (opcional)"
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
                        />
                        <input
                          type="tel"
                          value={addCompPhone}
                          onChange={(e) => setAddCompPhone(e.target.value)}
                          placeholder="Telefone (opcional)"
                          className="min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
                        />
                        <input
                          value={addCompAddr}
                          onChange={(e) => setAddCompAddr(e.target.value)}
                          placeholder="Endereço (opcional)"
                          className="sm:col-span-2 min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2"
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
                        <li
                          key={u.memberId}
                          className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <strong className="font-medium text-[#202124]">{u.name}</strong>
                              <span className="rounded-full bg-white border border-[#E8EAED] px-2 py-0.5 font-mono text-[10px] text-[#5F6368]">
                                {u.role}
                              </span>
                              {!u.isActive ? (
                                <span className="rounded-full bg-[#FCE8E6] px-2 py-0.5 text-[10px] text-[#C5221F]">
                                  Suspenso
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-[#5F6368] break-all">{u.email}</div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingUser({ workspaceId: c.workspace.id, user: u })
                              }
                              className="min-h-[32px] inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-2.5 py-1 text-[11px] font-medium text-[#202124] cursor-pointer"
                            >
                              <Pencil className="h-3 w-3 text-[#1A73E8]" />
                              <span>Editar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setResettingUser({
                                  workspaceId: c.workspace.id,
                                  workspaceName: c.workspace.name,
                                  workspacePhone: c.workspace.phone,
                                  user: u,
                                })
                              }
                              className="min-h-[32px] inline-flex items-center gap-1 rounded-full border border-[#C2E7FF] bg-[#E8F0FE] hover:bg-[#D2E3FC] px-2.5 py-1 text-[11px] font-medium text-[#1967D2] cursor-pointer"
                            >
                              <KeyRound className="h-3 w-3" />
                              <span>Repor senha</span>
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <form
                      onSubmit={(e) => handleInviteUser(c, e)}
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
              <li key={ev.id} className="py-2 flex flex-wrap items-baseline justify-between gap-2">
                <span className="min-w-0 text-[#3C4043]">{ev.summary}</span>
                <span className="font-mono tabular-nums whitespace-nowrap shrink-0 text-right text-[#5F6368]">{formatDateTimeAO(ev.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Modais de Edição Completa e Reposição de Palavra-Passe */}
      {editingClient ? (
        <EditClientModal
          workspace={editingClient.workspace}
          license={editingClient.license}
          onClose={() => setEditingClient(null)}
          onSaved={({ workspaceName: wsName, phone: wsPhone, license: updatedLic, monthsUsed }) => {
            setEditingClient(null);
            setMsg({
              type: "ok",
              text: `Dados e licença de "${wsName}" actualizados (${updatedLic.planLabel}).`,
            });
            const waMsg = buildAdminLicenseUpdatedWhatsAppText({
              workspaceName: wsName,
              planType: updatedLic.planType,
              durationMonths:
                updatedLic.planType === "MONTHLY"
                  ? monthsUsed ?? updatedLic.durationMonths ?? 1
                  : undefined,
              expiresAtLabel: updatedLic.expiresAt
                ? formatDateAO(updatedLic.expiresAt)
                : undefined,
              loginUrl: getClientLoginUrl(),
            });
            setShareBanner({
              title: `Cliente actualizado · ${updatedLic.planLabel}`,
              copyLabel: "Copiar mensagem",
              copyValue: waMsg,
              whatsappMessage: waMsg,
              whatsappPhone: wsPhone,
            });
            load();
          }}
        />
      ) : null}

      {editingCompany ? (
        <EditCompanyModal
          workspaceId={editingCompany.workspaceId}
          company={editingCompany.company}
          onClose={() => setEditingCompany(null)}
          onSaved={(companyName) => {
            setEditingCompany(null);
            setMsg({
              type: "ok",
              text: `Dados da empresa "${companyName}" actualizados com sucesso.`,
            });
            load();
          }}
        />
      ) : null}

      {editingUser ? (
        <EditUserModal
          workspaceId={editingUser.workspaceId}
          user={editingUser.user}
          onClose={() => setEditingUser(null)}
          onSaved={(summary) => {
            setEditingUser(null);
            setMsg({ type: "ok", text: summary });
            load();
          }}
        />
      ) : null}

      {resettingUser ? (
        <ResetUserPasswordModal
          workspaceId={resettingUser.workspaceId}
          workspaceName={resettingUser.workspaceName}
          workspacePhone={resettingUser.workspacePhone}
          user={resettingUser.user}
          onClose={() => setResettingUser(null)}
          onCompleted={handlePasswordResetCompleted}
        />
      ) : null}
    </div>
  );
}
