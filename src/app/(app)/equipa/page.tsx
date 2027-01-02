"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Building2, Copy, Gauge, KeyRound, Mail, Plus, Shield, ShieldCheck, Users } from "lucide-react";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { PasswordInput } from "@/components/password-input";
import { apiFetchJson } from "@/lib/client-api";
import { getDefaultYearPassword, MIN_PASSWORD_LENGTH } from "@/lib/default-password";
import { formatDateTimeAO } from "@/lib/format";

interface InvitationItem {
  id: string;
  email: string | null;
  name: string | null;
  role: string;
  allCompanies: boolean;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

interface MemberItem {
  memberId: string;
  userId: string;
  name: string;
  email: string;
  role: "ADMIN" | "ACCOUNTANT" | "TECHNICIAN";
  allCompanies: boolean;
  companyIds: string[] | null;
  isActive: boolean;
}

interface CompanyOpt {
  id: string;
  name: string;
}

const ROLE_LABELS = {
  ADMIN: "Administrador do escritório",
  ACCOUNTANT: "Contabilista / Supervisor",
  TECHNICIAN: "Técnico contabilístico",
};

export default function EquipaPage() {
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [companies, setCompanies] = useState<CompanyOpt[]>([]);
  const [myRole, setMyRole] = useState<string>("TECHNICIAN");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Convite seguro de utilização única
  const [invName, setInvName] = useState("");
  const [invEmail, setInvEmail] = useState("");
  const [invRole, setInvRole] = useState<"ADMIN" | "ACCOUNTANT" | "TECHNICIAN">("TECHNICIAN");
  const [invAllCompanies, setInvAllCompanies] = useState(true);
  const [invCompanyIds, setInvCompanyIds] = useState<string[]>([]);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);

  // Alterar palavra-passe própria
  const [curPass, setCurPass] = useState("");
  const [newPass, setNewPass] = useState("");

  // Novo utilizador (legado directo)
  const [uName, setUName] = useState("");
  const [uEmail, setUEmail] = useState("");
  const [uPass, setUPass] = useState("");
  const [uRole, setURole] = useState<"ADMIN" | "ACCOUNTANT" | "TECHNICIAN">("TECHNICIAN");
  const [uAllCompanies, setUAllCompanies] = useState(true);
  const [uCompanyIds, setUCompanyIds] = useState<string[]>([]);

  // Novo escritório
  const [wsName, setWsName] = useState("");

  // Definições de segurança e SAF-T do escritório
  const [producerNif, setProducerNif] = useState("");
  const [enforceSod, setEnforceSod] = useState(false);

  // Métricas internas de produtividade (apenas administração do escritório)
  const [telemetry, setTelemetry] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [mJson, cJson, meJson, iJson, sJson] = await Promise.all([
        apiFetchJson<{ members?: MemberItem[] }>("/api/workspace/members"),
        apiFetchJson<{ companies?: CompanyOpt[] }>("/api/companies?status=ACTIVE"),
        apiFetchJson<{ role?: string }>("/api/auth/me"),
        apiFetchJson<{ invitations?: InvitationItem[] }>("/api/workspace/invitations").catch(() => ({
          invitations: [],
        })),
        apiFetchJson<{ settings?: { producerNif?: string; enforceSegregationOfDuties?: boolean } }>(
          "/api/workspace/settings"
        ).catch(() => ({ settings: undefined })),
      ]);
      setMembers(mJson.members ?? []);
      setInvitations(iJson.invitations ?? []);
      setCompanies(cJson.companies ?? []);
      if (meJson.role) setMyRole(meJson.role);
      if (meJson.role === "ADMIN") {
        apiFetchJson("/api/telemetry?days=30")
          .then((t) => setTelemetry(t))
          .catch(() => {});
      }
      if (sJson.settings) {
        setProducerNif(sJson.settings.producerNif ?? "");
        setEnforceSod(Boolean(sJson.settings.enforceSegregationOfDuties));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar equipa.");
    } finally {
      setLoading(false);
    }
  }, []);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/workspace/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        producerNif,
        enforceSegregationOfDuties: enforceSod,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: data.error ?? "Erro ao guardar definições do escritório." });
      return;
    }
    setMsg({ type: "ok", text: "Definições de segurança e SAF-T do escritório actualizadas." });
    await load();
  }

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setLatestInviteUrl(null);
    const res = await fetch("/api/workspace/invitations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: invName,
        email: invEmail,
        role: invRole,
        allCompanies: invRole === "ADMIN" ? true : invAllCompanies,
        companyIds: invAllCompanies ? undefined : invCompanyIds,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error ?? "Erro ao criar convite único." });
      return;
    }
    setInvName("");
    setInvEmail("");
    setInvCompanyIds([]);
    setLatestInviteUrl(data.invitation?.inviteUrl ?? null);
    setMsg({
      type: "ok",
      text: "Convite de utilização única criado. Partilhe o link apenas com o colaborador autorizado.",
    });
    await load();
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: curPass, newPassword: newPass }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error ?? "Não foi possível actualizar a palavra-passe." });
      return;
    }
    setCurPass("");
    setNewPass("");
    setMsg({
      type: "ok",
      text: "Palavra-passe actualizada com sucesso. Todas as outras sessões activas foram revogadas.",
    });
  }

  async function handleAddUser(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/workspace/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: uName,
        email: uEmail,
        password: uPass.trim() || undefined,
        role: uRole,
        allCompanies: uRole === "ADMIN" ? true : uAllCompanies,
        companyIds: uAllCompanies ? undefined : uCompanyIds,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error ?? "Erro ao adicionar utilizador." });
      return;
    }
    setUName("");
    setUEmail("");
    setUPass("");
    setUCompanyIds([]);
    setMsg({ type: "ok", text: "Utilizador adicionado com permissões verificadas no servidor." });
    await load();
  }

  async function handleUpdateRole(memberId: string, role: string) {
    setMsg(null);
    const res = await fetch(`/api/workspace/members/${memberId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error ?? "Não foi possível actualizar o perfil." });
      return;
    }
    setMsg({ type: "ok", text: "Perfil actualizado e registado na auditoria." });
    await load();
  }

  async function handleCreateWorkspace(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: wsName }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error ?? "Erro ao criar escritório." });
      return;
    }
    window.location.href = "/";
  }

  if (loading) return <div className="p-6 text-sm text-[#5A6578]">A carregar equipa...</div>;
  if (loadError) return <LoadErrorBanner message={loadError} onRetry={load} />;
  if (myRole !== "ADMIN") {
    return (
      <div className="rounded-xl border border-[#E5E1D7] bg-white p-8 text-center space-y-2">
        <Shield className="h-7 w-7 text-[#6D7A8E] mx-auto" />
        <p className="text-sm font-semibold text-[#17243A]">Acesso reservado a Administradores</p>
        <p className="text-xs text-[#5A6578]">
          Apenas o administrador do escritório pode gerir utilizadores, permissões e escritórios.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
          Equipa, permissões e escritórios
        </h1>
        <p className="text-sm text-[#5A6578] mt-0.5">
          Controlo de acesso por perfil e empresa-cliente, verificado no servidor em cada pedido.
        </p>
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

      {/* Convites de utilização única (recomendado) + Palavra-passe */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleCreateInvite}
          className="lg:col-span-7 rounded-xl border border-[#16B89A]/50 bg-white p-5 space-y-4"
        >
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Mail className="h-4 w-4 text-[#16B89A]" /> Convidar utilizador (link de utilização
            única)
          </h2>
          <p className="text-xs text-[#5A6578]">
            Forma recomendada em produção: o colaborador define a sua própria palavra-passe forte
            (12+ caracteres) sem partilha de credenciais em texto simples.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Nome completo</label>
              <input
                required
                value={invName}
                onChange={(e) => setInvName(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">E-mail</label>
              <input
                type="email"
                required
                value={invEmail}
                onChange={(e) => setInvEmail(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">Perfil</label>
              <select
                value={invRole}
                onChange={(e) => setInvRole(e.target.value as any)}
                className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
              >
                <option value="ADMIN">Administrador do escritório</option>
                <option value="ACCOUNTANT">Contabilista / Supervisor</option>
                <option value="TECHNICIAN">Técnico contabilístico</option>
              </select>
            </div>
          </div>

          {invRole !== "ADMIN" ? (
            <div className="space-y-2 border-t border-[#ECE8DF] pt-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={invAllCompanies}
                  onChange={(e) => setInvAllCompanies(e.target.checked)}
                  className="accent-[#16B89A]"
                />
                <span>Acesso a todas as empresas-clientes deste escritório</span>
              </label>
              {!invAllCompanies ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-4">
                  {companies.map((c) => (
                    <label key={c.id} className="inline-flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={invCompanyIds.includes(c.id)}
                        onChange={(e) =>
                          setInvCompanyIds((prev) =>
                            e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)
                          )
                        }
                        className="accent-[#16B89A]"
                      />
                      <span>{c.name}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-sm font-semibold text-white cursor-pointer transition-colors"
          >
            <Mail className="h-4 w-4" /> Gerar link de convite único
          </button>

          {latestInviteUrl ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2 text-xs">
              <div className="font-semibold text-emerald-950">
                Link único gerado (visível apenas agora — não guardado em texto simples):
              </div>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={latestInviteUrl}
                  className="flex-1 rounded border border-emerald-300 bg-white px-2.5 py-1.5 font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(latestInviteUrl)}
                  className="inline-flex items-center gap-1 rounded bg-[#17243A] px-3 py-1.5 text-white font-semibold cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" /> Copiar
                </button>
              </div>
            </div>
          ) : null}

          {invitations.length > 0 ? (
            <div className="border-t border-[#ECE8DF] pt-3 space-y-1.5">
              <div className="text-xs font-semibold text-[#17243A]">Convites recentes</div>
              <ul className="divide-y divide-[#ECE8DF] text-xs">
                {invitations.slice(0, 5).map((inv) => (
                  <li key={inv.id} className="py-1.5 flex items-center justify-between gap-2">
                    <span>
                      <strong>{inv.name}</strong> ({inv.email}) · {inv.role}
                    </span>
                    <span className="text-[11px] text-[#5A6578]">
                      {inv.usedAt
                        ? `Aceite em ${formatDateTimeAO(inv.usedAt)}`
                        : `Expira ${formatDateTimeAO(inv.expiresAt)}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </form>

        {/* Alterar palavra-passe própria */}
        <form
          onSubmit={handleChangePassword}
          className="lg:col-span-5 rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3 self-start"
        >
          <h2 className="text-base font-semibold flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#16B89A]" /> Alterar a minha palavra-passe
          </h2>
          <p className="text-xs text-[#5A6578]">
            Escolha a palavra-passe que preferir (mínimo {MIN_PASSWORD_LENGTH} caracteres). Revoga
            automaticamente outras sessões activas.
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1">Palavra-passe actual</label>
            <PasswordInput
              required
              autoComplete="current-password"
              value={curPass}
              onChange={setCurPass}
              placeholder="••••••••"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Nova palavra-passe</label>
            <PasswordInput
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              value={newPass}
              onChange={setNewPass}
              placeholder={`Mín. ${MIN_PASSWORD_LENGTH} caracteres`}
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            Actualizar palavra-passe
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Definições de segurança e SAF-T do escritório */}
        <form
          onSubmit={handleSaveSettings}
          className="lg:col-span-12 rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4"
        >
          <h2 className="text-base font-semibold flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#16B89A]" /> Definições de controlo interno e SAF-T (AO) do escritório
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <label className="flex items-start gap-2.5 rounded-lg border border-[#ECE8DF] bg-[#FAF8F2] p-3.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={enforceSod}
                onChange={(e) => setEnforceSod(e.target.checked)}
                className="mt-0.5 accent-[#17243A]"
              />
              <span>
                <strong className="text-[#17243A] block">
                  Segregação de funções na aprovação de lançamentos
                </strong>
                Quando activa, o servidor impede que o utilizador que criou ou submeteu um
                lançamento seja o mesmo a aprová-lo/publicá-lo.
              </span>
            </label>
            <div>
              <label className="block text-xs font-semibold mb-1">
                NIF da entidade produtora do software (ProductCompanyTaxID no SAF-T AO)
              </label>
              <input
                value={producerNif}
                onChange={(e) => setProducerNif(e.target.value)}
                placeholder="Ex.: 5401000033 (10 dígitos iniciados por 5)"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            Guardar definições do escritório
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Adicionar membro */}
        <form
          onSubmit={handleAddUser}
          className="lg:col-span-7 rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4"
        >
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Users className="h-4 w-4 text-[#16B89A]" /> Adicionar utilizador ao escritório
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Nome completo</label>
              <input
                required
                value={uName}
                onChange={(e) => setUName(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">E-mail</label>
              <input
                type="email"
                required
                value={uEmail}
                onChange={(e) => setUEmail(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                Palavra-passe inicial (opcional)
              </label>
              <PasswordInput
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={uPass}
                onChange={setUPass}
                placeholder={`Deixe vazio para usar ${getDefaultYearPassword()}`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Perfil de permissões</label>
              <select
                value={uRole}
                onChange={(e) => setURole(e.target.value as any)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              >
                <option value="ADMIN">Administrador do escritório</option>
                <option value="ACCOUNTANT">Contabilista / Supervisor</option>
                <option value="TECHNICIAN">Técnico contabilístico</option>
              </select>
            </div>
          </div>

          {uRole !== "ADMIN" ? (
            <div className="space-y-2 border-t border-[#ECE8DF] pt-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={uAllCompanies}
                  onChange={(e) => setUAllCompanies(e.target.checked)}
                  className="accent-[#16B89A]"
                />
                <span>Acesso a todas as empresas-clientes deste escritório</span>
              </label>
              {!uAllCompanies ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-4">
                  {companies.map((c) => (
                    <label key={c.id} className="inline-flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={uCompanyIds.includes(c.id)}
                        onChange={(e) =>
                          setUCompanyIds((prev) =>
                            e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)
                          )
                        }
                        className="accent-[#16B89A]"
                      />
                      <span>{c.name}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-semibold text-white cursor-pointer"
          >
            <Plus className="h-4 w-4 text-[#16B89A]" /> Criar utilizador
          </button>
        </form>

        {/* Criar novo escritório isolado */}
        <form
          onSubmit={handleCreateWorkspace}
          className="lg:col-span-5 rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4 self-start"
        >
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#16B89A]" /> Novo escritório separado
          </h2>
          <p className="text-xs text-[#5A6578] leading-relaxed">
            Cada escritório tem base de empresas, utilizadores, lançamentos e auditoria 100%
            separados.
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1">Nome do novo escritório</label>
            <input
              required
              value={wsName}
              onChange={(e) => setWsName(e.target.value)}
              placeholder="Ex.: Benguela Contas & Gestão"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg border border-[#17243A] text-[#17243A] hover:bg-[#17243A] hover:text-white px-4 py-2 text-xs font-semibold transition-colors cursor-pointer"
          >
            Criar e mudar para o escritório
          </button>
        </form>
      </div>

      {/* Lista de membros */}
      <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-[#FAF8F2] text-xs uppercase text-[#5A6578] border-b border-[#ECE8DF]">
            <tr>
              <th className="px-5 py-3">Utilizador</th>
              <th className="px-4 py-3">E-mail</th>
              <th className="px-4 py-3">Empresas autorizadas</th>
              <th className="px-5 py-3">Perfil</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ECE8DF]">
            {members.map((m) => (
              <tr key={m.memberId}>
                <td className="px-5 py-3 font-semibold">{m.name}</td>
                <td className="px-4 py-3 font-mono text-xs text-[#4A576B]">{m.email}</td>
                <td className="px-4 py-3 text-xs text-[#5A6578]">
                  {m.allCompanies
                    ? "Todas as empresas do escritório"
                    : `${m.companyIds?.length ?? 0} empresa(s) específica(s)`}
                </td>
                <td className="px-5 py-3">
                  <select
                    aria-label={`Perfil de ${m.name}`}
                    value={m.role}
                    onChange={(e) => handleUpdateRole(m.memberId, e.target.value)}
                    className="min-w-[230px] rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-2.5 py-1.5 text-xs font-medium"
                  >
                    {Object.entries(ROLE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Métricas internas de produtividade (apenas Administração do escritório) */}
      {myRole === "ADMIN" ? (
        <section
          id="metricas"
          className="rounded-xl border border-[#E5E1D7] dark:border-[#2A3447] bg-white dark:bg-[#111827] p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-base font-semibold text-[#17243A] dark:text-[#F1F5F9]">
            <Gauge className="h-5 w-5 text-[#16B89A]" aria-hidden="true" />
            Métricas de utilização do escritório (últimos 30 dias)
          </div>
          {!telemetry ? (
            <p className="text-xs text-[#5A6578] dark:text-[#94A3B8]">A carregar…</p>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">Eventos / Empresas</div>
                  <div className="text-lg font-bold text-[#17243A] dark:text-[#F1F5F9] tabular-nums">
                    {telemetry.sample.totalEvents} / {telemetry.sample.companiesObserved}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">Docs em lote (média ms)</div>
                  <div className="text-lg font-bold text-[#17243A] dark:text-[#F1F5F9] tabular-nums">
                    {telemetry.metrics.batchDocumentsProcessed} (
                    {telemetry.metrics.batchImportAvgMs ?? "—"} ms)
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">Aceitação de sugestões</div>
                  <div className="text-lg font-bold text-[#17243A] dark:text-[#F1F5F9] tabular-nums">
                    {telemetry.metrics.suggestionAcceptanceRatePct !== null
                      ? `${telemetry.metrics.suggestionAcceptanceRatePct}%`
                      : "Sem amostra"}
                  </div>
                </div>
                <div className="rounded-lg bg-[#FAF8F2] dark:bg-[#0F172A] p-3">
                  <div className="text-[#5A6578] dark:text-[#94A3B8]">Duplicados / SAF-T</div>
                  <div className="text-lg font-bold text-[#17243A] dark:text-[#F1F5F9] tabular-nums">
                    {telemetry.metrics.duplicatesCaught} / {telemetry.metrics.saftExportsCount}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-[#5A6578] dark:text-[#94A3B8]">
                {telemetry.methodologyNote}
              </p>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
