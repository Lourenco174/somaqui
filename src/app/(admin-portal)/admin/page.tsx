"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Copy,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Shield,
  UserPlus,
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

export default function AdminPortalPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [latestActivationUrl, setLatestActivationUrl] = useState<string | null>(null);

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

  // Sub-formulários por cliente seleccionado (adicionar empresa ou convidar utilizador)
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
      setLatestActivationUrl(json.activationUrl ?? null);
      setMsg({
        type: "ok",
        text: `Cliente "${json.workspace.name}" criado com licença ${json.license.licenseKey} (${json.license.planLabel}). Envie o link de activação abaixo ao utilizador ${json.user.email}.`,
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
      text: `Utilizador ${json.email} convidado. Copie o link único de activação abaixo.`,
    });
    await load();
  }

  if (loading) return <div className="p-6 text-sm text-[#5A6578]">A carregar Portal Admin...</div>;
  if (forbidden) {
    return (
      <div className="rounded-xl border border-[#E5E1D7] bg-white p-8 text-center space-y-2">
        <Shield className="h-8 w-8 text-[#6D7A8E] mx-auto" />
        <h1 className="text-base font-semibold text-[#17243A]">
          Acesso reservado ao Administrador Geral do Somaqui
        </h1>
        <p className="text-xs text-[#5A6578]">
          Apenas a conta proprietária da plataforma pode criar licenças, gerir clientes e atribuir
          planos (7 dias, Mensal, Anual).
        </p>
      </div>
    );
  }
  if (loadError) return <LoadErrorBanner message={loadError} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
          Portal Admin — Licenças, Empresas e Utilizadores
        </h1>
        <p className="text-sm text-[#5A6578] mt-0.5">
          Crie escritórios e empresas com todos os dados fiscais/comerciais, atribua licenças de{" "}
          <strong>7 dias de teste</strong>, <strong>Mensal</strong> ou <strong>Anual</strong> e
          active utilizadores por e-mail com link único seguro.
        </p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
        {[
          { label: "Escritórios", val: data.kpis.totalWorkspaces },
          { label: "Teste 7 dias", val: data.kpis.trial7dCount },
          { label: "Mensais", val: data.kpis.monthlyCount },
          { label: "Anuais", val: data.kpis.annualCount },
          { label: "Expir./Susp.", val: data.kpis.expiredOrSuspendedCount },
          { label: "Empresas", val: data.kpis.totalCompanies },
          { label: "Utilizadores", val: data.kpis.totalUsers },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-[#E5E1D7] bg-white px-3.5 py-3">
            <div className="text-[#5A6578]">{k.label}</div>
            <div className="text-xl font-bold text-[#17243A] mt-0.5">{k.val}</div>
          </div>
        ))}
      </div>

      {msg ? (
        <div
          role="alert"
          className={`rounded-lg border px-4 py-3 text-sm ${
            msg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : "border-rose-200 bg-rose-50 text-rose-950"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {latestActivationUrl ? (
        <div className="rounded-xl border border-teal-300 bg-teal-50 p-4 space-y-2 text-xs">
          <div className="font-semibold text-teal-950 flex items-center gap-1.5">
            <KeyRound className="h-4 w-4 text-[#0E8A73]" />
            Link único de activação do utilizador (envie por e-mail ao cliente — válido por 72h):
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              readOnly
              value={latestActivationUrl}
              className="flex-1 rounded-lg border border-teal-300 bg-white px-3 py-2 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(latestActivationUrl)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#17243A] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" /> Copiar link
            </button>
          </div>
        </div>
      ) : null}

      {/* Formulário: Criar nova licença + escritório/empresa + utilizador por e-mail */}
      <form
        onSubmit={handleCreateClient}
        className="rounded-xl border border-[#16B89A]/60 bg-white p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#17243A] flex items-center gap-2">
            <Plus className="h-4 w-4 text-[#16B89A]" />
            Criar nova licença, dados da empresa e utilizador por e-mail
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">
              Nome do escritório / empresa *
            </label>
            <input
              required
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              placeholder="Ex.: Luanda Contabilidade & Gestão, Lda."
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Nome comercial</label>
            <input
              value={commercialName}
              onChange={(e) => setCommercialName(e.target.value)}
              placeholder="Opcional"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">NIF da empresa</label>
            <input
              value={nif}
              onChange={(e) => setNif(e.target.value)}
              placeholder="Ex.: 5401234567"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold mb-1">Endereço completo</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Rua, edifício, bairro..."
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Telefone</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Ex.: +244 923 000 000"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Cidade</label>
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Província</label>
            <select
              value={province}
              onChange={(e) => setProvince(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
            >
              {PROVINCES_AO.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">E-mail de contacto</label>
            <input
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="geral@empresa.ao"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Utilizador + Plano de Licença */}
        <div className="border-t border-[#ECE8DF] pt-4 grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Nome do utilizador admin *</label>
            <input
              required
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="Ex.: Carlos Manuel"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">E-mail do utilizador *</label>
            <input
              type="email"
              required
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              placeholder="carlos@empresa.ao"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Tipo de Licença *</label>
            <select
              value={planType}
              onChange={(e) => setPlanType(e.target.value as any)}
              className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm font-semibold"
            >
              <option value="TRIAL_7D">Teste Gratuito — 7 Dias</option>
              <option value="MONTHLY">Licença Mensal — 30 Dias</option>
              <option value="ANNUAL">Licença Anual — 365 Dias</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Valor da licença (Kz)</label>
            <input
              type="number"
              min={0}
              step="100"
              value={priceKz}
              onChange={(e) => setPriceKz(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Máx. empresas</label>
            <input
              type="number"
              min={1}
              value={maxCompanies}
              onChange={(e) => setMaxCompanies(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Máx. utilizadores</label>
            <input
              type="number"
              min={1}
              value={maxUsers}
              onChange={(e) => setMaxUsers(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold mb-1">Notas da licença</label>
            <input
              value={licenseNotes}
              onChange={(e) => setLicenseNotes(e.target.value)}
              placeholder="Ex.: Comprovativo bancário, condições comerciais..."
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={createInitialCompany}
                onChange={(e) => setCreateInitialCompany(e.target.checked)}
                className="accent-[#16B89A]"
              />
              <span>Criar empresa inicial automaticamente (se NIF preenchido)</span>
            </label>
            {createInitialCompany ? (
              <select
                value={companySectorRegime}
                onChange={(e) => setCompanySectorRegime(e.target.value as any)}
                className="rounded border border-[#D8D3C8] bg-white px-2.5 py-1 text-xs"
              >
                <option value="COMMERCIAL_PGC">Com PGC Angolano (796 contas)</option>
                <option value="OTHER_CUSTOM">Plano próprio / sector regulado</option>
              </select>
            ) : null}
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-[#17243A] hover:bg-[#233554] disabled:opacity-50 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <KeyRound className="h-4 w-4 text-[#16B89A]" />
            {submitting ? "A emitir licença..." : "Emitir licença e criar acesso"}
          </button>
        </div>
      </form>

      {/* Lista de clientes e gestão de licenças */}
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-[#17243A]">
          Clientes, Licenças e Empresas Geridas ({data.clients.length})
        </h2>
        {data.clients.map((c) => {
          const lic = c.license;
          const isOpen = expandedWs === c.workspace.id;
          return (
            <div
              key={c.workspace.id}
              className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-3"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-[#17243A]">
                      {c.workspace.name}
                    </span>
                    {c.workspace.nif ? (
                      <span className="font-mono text-xs text-[#5A6578]">
                        NIF {c.workspace.nif}
                      </span>
                    ) : null}
                    {lic ? (
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          lic.effectiveStatus === "ACTIVE"
                            ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                            : lic.effectiveStatus === "TRIAL"
                            ? "bg-sky-50 border-sky-200 text-sky-900"
                            : "bg-rose-50 border-rose-200 text-rose-900"
                        }`}
                      >
                        {lic.planLabel} ·{" "}
                        {lic.effectiveStatus === "SUSPENDED"
                          ? "Suspensa"
                          : lic.effectiveStatus === "EXPIRED"
                          ? "Expirada"
                          : `${lic.daysRemaining} dia(s) restante(s)`}
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs text-amber-900">
                        Sem licença atribuída
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#5A6578] flex flex-wrap gap-3">
                    {lic ? (
                      <>
                        <span>
                          Chave: <code className="font-mono">{lic.licenseKey}</code>
                        </span>
                        <span>Validade: {formatDateAO(lic.expiresAt)}</span>
                        <span>Valor: {formatKz(lic.priceMinor)}</span>
                      </>
                    ) : null}
                    <span>
                      {c.companyCount}/{lic?.maxCompanies ?? "∞"} empresa(s) · {c.userCount}/
                      {lic?.maxUsers ?? "∞"} utilizador(es)
                    </span>
                    {c.workspace.city ? (
                      <span>
                        {c.workspace.city}, {c.workspace.province}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      updateLicense(
                        c.workspace.id,
                        { planType: "TRIAL_7D", status: "TRIAL" },
                        `Licença de ${c.workspace.name} definida para Teste 7 dias.`
                      )
                    }
                    className="rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 px-2.5 py-1.5 font-medium text-sky-900 cursor-pointer"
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
                    className="rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1.5 font-medium text-emerald-900 cursor-pointer"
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
                    className="rounded-lg border border-[#17243A] bg-[#17243A] hover:bg-[#233554] px-2.5 py-1.5 font-medium text-white cursor-pointer"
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
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-2.5 py-1.5 hover:bg-[#FAF8F2] cursor-pointer"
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
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-emerald-900 cursor-pointer"
                    >
                      <PlayCircle className="h-3.5 w-3.5" /> Reactivar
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
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-rose-800 cursor-pointer"
                    >
                      <PauseCircle className="h-3.5 w-3.5" /> Suspender
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExpandedWs(isOpen ? null : c.workspace.id)}
                    className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-2.5 py-1.5 font-semibold text-[#17243A] cursor-pointer"
                  >
                    {isOpen ? "Fechar detalhe" : "Empresas & Utilizadores"}
                  </button>
                </div>
              </div>

              {isOpen ? (
                <div className="border-t border-[#ECE8DF] pt-4 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  {/* Empresas do cliente */}
                  <div className="space-y-3 rounded-lg bg-[#FAF8F2] p-3.5">
                    <div className="font-semibold text-[#17243A] flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-[#16B89A]" />
                      Empresas registadas ({c.companies.length})
                    </div>
                    {c.companies.length > 0 ? (
                      <ul className="divide-y divide-[#E5E1D7]">
                        {c.companies.map((co) => (
                          <li key={co.id} className="py-1.5 flex justify-between gap-2">
                            <span className="font-medium text-[#17243A]">{co.name}</span>
                            <span className="font-mono text-[#5A6578]">{co.nif}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[#5A6578]">Nenhuma empresa criada ainda.</p>
                    )}
                    <form
                      onSubmit={(e) => handleAddCompany(c.workspace.id, e)}
                      className="space-y-2 border-t border-[#E5E1D7] pt-2.5"
                    >
                      <div className="font-semibold text-[#17243A]">Adicionar empresa</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          required
                          value={addCompName}
                          onChange={(e) => setAddCompName(e.target.value)}
                          placeholder="Denominação social"
                          className="rounded border border-[#D8D3C8] bg-white px-2.5 py-1.5"
                        />
                        <input
                          required
                          value={addCompNif}
                          onChange={(e) => setAddCompNif(e.target.value)}
                          placeholder="NIF"
                          className="rounded border border-[#D8D3C8] bg-white px-2.5 py-1.5 font-mono"
                        />
                        <input
                          value={addCompAddr}
                          onChange={(e) => setAddCompAddr(e.target.value)}
                          placeholder="Endereço"
                          className="rounded border border-[#D8D3C8] bg-white px-2.5 py-1.5"
                        />
                        <input
                          value={addCompPhone}
                          onChange={(e) => setAddCompPhone(e.target.value)}
                          placeholder="Telefone"
                          className="rounded border border-[#D8D3C8] bg-white px-2.5 py-1.5"
                        />
                      </div>
                      <button
                        type="submit"
                        className="rounded bg-[#17243A] px-3 py-1.5 text-white font-semibold cursor-pointer"
                      >
                        Guardar empresa + PGC
                      </button>
                    </form>
                  </div>

                  {/* Utilizadores do cliente */}
                  <div className="space-y-3 rounded-lg bg-[#FAF8F2] p-3.5">
                    <div className="font-semibold text-[#17243A] flex items-center gap-1.5">
                      <UserPlus className="h-3.5 w-3.5 text-[#16B89A]" />
                      Utilizadores ({c.users.length})
                    </div>
                    <ul className="divide-y divide-[#E5E1D7]">
                      {c.users.map((u) => (
                        <li key={u.memberId} className="py-1.5 flex justify-between gap-2">
                          <span>
                            <strong>{u.name}</strong> ({u.email})
                          </span>
                          <span className="font-mono text-[#5A6578]">{u.role}</span>
                        </li>
                      ))}
                    </ul>
                    <form
                      onSubmit={(e) => handleInviteUser(c.workspace.id, e)}
                      className="space-y-2 border-t border-[#E5E1D7] pt-2.5"
                    >
                      <div className="font-semibold text-[#17243A]">
                        Criar/convidar utilizador por e-mail
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          required
                          value={invUserName}
                          onChange={(e) => setInvUserName(e.target.value)}
                          placeholder="Nome"
                          className="rounded border border-[#D8D3C8] bg-white px-2.5 py-1.5"
                        />
                        <input
                          required
                          type="email"
                          value={invUserEmail}
                          onChange={(e) => setInvUserEmail(e.target.value)}
                          placeholder="email@cliente.ao"
                          className="rounded border border-[#D8D3C8] bg-white px-2.5 py-1.5"
                        />
                        <select
                          value={invUserRole}
                          onChange={(e) => setInvUserRole(e.target.value as any)}
                          className="rounded border border-[#D8D3C8] bg-white px-2 py-1.5"
                        >
                          <option value="ADMIN">Admin</option>
                          <option value="ACCOUNTANT">Contabilista</option>
                          <option value="TECHNICIAN">Técnico</option>
                        </select>
                      </div>
                      <button
                        type="submit"
                        className="rounded bg-[#0E8A73] px-3 py-1.5 text-white font-semibold cursor-pointer"
                      >
                        Gerar link de acesso por e-mail
                      </button>
                    </form>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Histórico recente de licenças */}
      {data.recentEvents.length > 0 ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-2">
          <h3 className="text-sm font-semibold text-[#17243A] flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 text-[#16B89A]" />
            Histórico de licenças emitidas e renovações
          </h3>
          <ul className="divide-y divide-[#ECE8DF] text-xs">
            {data.recentEvents.slice(0, 15).map((ev) => (
              <li key={ev.id} className="py-2 flex flex-wrap justify-between gap-2">
                <span className="text-[#17243A]">{ev.summary}</span>
                <span className="text-[#5A6578]">{formatDateTimeAO(ev.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
