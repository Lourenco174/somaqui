"use client";

import React, { useState } from "react";
import { KeyRound, Link2, Lock, Pencil, Sparkles, X } from "lucide-react";
import { PasswordInput } from "@/components/password-input";
import { ANGOLA_PROVINCES_21 } from "@/lib/angola-tax";
import { getDefaultYearPassword, MIN_PASSWORD_LENGTH } from "@/lib/default-password";

export interface AdminWorkspaceItem {
  id: string;
  name: string;
  slug: string;
  nif: string;
  producerNif?: string;
  commercialName: string;
  address: string;
  city: string;
  province: string;
  phone: string;
  contactEmail: string;
  notes: string;
  isDemo: boolean;
  createdAt: string;
}

export interface AdminLicenseItem {
  id: string;
  licenseKey: string;
  planType: "TRIAL_7D" | "MONTHLY" | "ANNUAL";
  planLabel: string;
  durationMonths?: number;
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
}

export interface AdminCompanyItem {
  id: string;
  name: string;
  commercialName?: string;
  nif: string;
  defaultCurrency?: string;
  address?: string;
  municipality?: string;
  city: string;
  province: string;
  postalCode?: string;
  commercialRegistry?: string;
  phone?: string;
  contactEmail?: string;
  activityDescription?: string;
  taxEntity?: string;
  softwareValidationNumber?: string;
  caePrincipal?: string;
  regimeIva?: string;
  regimeImpostoIndustrial?: string;
  accountantName?: string;
  ocpcaNumber?: string;
  status: string;
  notes?: string;
}

export interface AdminUserItem {
  memberId: string;
  userId: string;
  name: string;
  email: string;
  role: "ADMIN" | "ACCOUNTANT" | "TECHNICIAN" | string;
  isActive: boolean;
}

export interface PasswordResetResultPayload {
  mode: "RESET_LINK" | "SET_PASSWORD";
  userId: string;
  name: string;
  email: string;
  resetUrl?: string;
  temporaryPassword?: string;
  loginUrl?: string;
  expiresAt?: string;
}

const MONTH_PRESETS = [1, 2, 3, 4, 6, 12];

/* -------------------------------------------------------------------------- */
/* 1. Modal: Editar Escritório Cliente + Licença (qualquer campo)             */
/* -------------------------------------------------------------------------- */
export function EditClientModal({
  workspace,
  license,
  onClose,
  onSaved,
}: {
  workspace: AdminWorkspaceItem;
  license: AdminLicenseItem | null;
  onClose: () => void;
  onSaved: (info: {
    workspaceName: string;
    phone: string;
    license: AdminLicenseItem;
    monthsUsed?: number;
  }) => void;
}) {
  const [name, setName] = useState(workspace.name);
  const [commercialName, setCommercialName] = useState(workspace.commercialName || "");
  const [nif, setNif] = useState(workspace.nif || "");
  const [producerNif, setProducerNif] = useState(workspace.producerNif || "");
  const [contactEmail, setContactEmail] = useState(workspace.contactEmail || "");
  const [phone, setPhone] = useState(workspace.phone || "");
  const [address, setAddress] = useState(workspace.address || "");
  const [city, setCity] = useState(workspace.city || "Luanda");
  const [province, setProvince] = useState(workspace.province || "Luanda");
  const [wsNotes, setWsNotes] = useState(workspace.notes || "");

  const [planType, setPlanType] = useState<"TRIAL_7D" | "MONTHLY" | "ANNUAL">(
    license?.planType ?? "TRIAL_7D"
  );
  const [applyNewDuration, setApplyNewDuration] = useState(false);
  const [months, setMonths] = useState<string>(
    String(license?.planType === "MONTHLY" ? license?.durationMonths || 1 : 1)
  );
  const [status, setStatus] = useState<"TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED">(
    (license?.status as "TRIAL" | "ACTIVE" | "EXPIRED" | "SUSPENDED") ?? "ACTIVE"
  );
  const [expiresAt, setExpiresAt] = useState(
    license?.expiresAt ? license.expiresAt.slice(0, 10) : ""
  );
  const [maxCompanies, setMaxCompanies] = useState(String(license?.maxCompanies ?? 25));
  const [maxUsers, setMaxUsers] = useState(String(license?.maxUsers ?? 10));
  const [priceKz, setPriceKz] = useState(
    String(Math.round((license?.priceMinor ?? 0) / 100))
  );
  const [ownerEmail, setOwnerEmail] = useState(license?.ownerEmail || workspace.contactEmail || "");
  const [licNotes, setLicNotes] = useState(license?.notes || "");

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const parsedMonths = Math.max(1, Math.min(36, Math.trunc(Number(months) || 1)));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      const priceMinor = Math.max(0, Math.round((Number(priceKz.replace(",", ".")) || 0) * 100));
      const planChanged = license?.planType !== planType;
      const shouldRecalcDuration = planChanged || applyNewDuration;

      const payload: Record<string, unknown> = {
        planType,
        status,
        maxCompanies: Math.max(1, Number(maxCompanies) || 25),
        maxUsers: Math.max(1, Number(maxUsers) || 10),
        priceMinor,
        ownerEmail: ownerEmail.trim(),
        notes: licNotes.trim(),
        workspaceInfo: {
          name: name.trim(),
          commercialName: commercialName.trim(),
          nif: nif.trim(),
          producerNif: producerNif.trim(),
          contactEmail: contactEmail.trim(),
          phone: phone.trim(),
          address: address.trim(),
          city: city.trim(),
          province: province.trim(),
          notes: wsNotes.trim(),
        },
      };

      if (shouldRecalcDuration) {
        if (planType === "MONTHLY") {
          payload.months = parsedMonths;
        }
        payload.resetFromNow = true;
      } else if (expiresAt && expiresAt !== (license?.expiresAt?.slice(0, 10) ?? "")) {
        payload.expiresAt = expiresAt;
      }

      const res = await fetch(`/api/admin/clients/${workspace.id}/license`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(json.error ?? "Não foi possível guardar as alterações do cliente.");
        return;
      }
      onSaved({
        workspaceName: name.trim(),
        phone: phone.trim(),
        license: json.license,
        monthsUsed: planType === "MONTHLY" ? parsedMonths : undefined,
      });
    } catch {
      setErr("Erro de ligação ao servidor.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#202124]/45 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Editar cliente e licença"
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-[28px] bg-white p-5 sm:p-6 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-medium text-[#202124] flex items-center gap-2">
              <Pencil className="h-4 w-4 text-[#1A73E8]" />
              Editar cliente e licença
            </h2>
            <p className="text-xs text-[#5F6368] mt-0.5">
              Actualize qualquer dado do escritório, contactos, plano, número de meses ou limites.
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {err ? (
          <div role="alert" className="rounded-2xl bg-[#FCE8E6] px-3.5 py-2.5 text-xs text-[#C5221F]">
            {err}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="rounded-2xl border border-[#E8EAED] bg-[#F8F9FA]/70 p-4 space-y-3">
            <div className="font-medium text-[#202124]">Dados do escritório / cliente</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Nome do escritório *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Nome comercial</label>
                <input
                  value={commercialName}
                  onChange={(e) => setCommercialName(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">NIF</label>
                <input
                  value={nif}
                  onChange={(e) => setNif(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Telefone / WhatsApp</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+244 923 000 000"
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">E-mail de contacto</label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">NIF Produtor SAF-T (opcional)</label>
                <input
                  value={producerNif}
                  onChange={(e) => setProducerNif(e.target.value)}
                  placeholder="Opcional (10 dígitos)"
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Endereço</label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Cidade / Município</label>
                <input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Província</label>
                <select
                  value={province}
                  onChange={(e) => setProvince(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                >
                  {ANGOLA_PROVINCES_21.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                  {!ANGOLA_PROVINCES_21.includes(province as any) && province ? (
                    <option value={province}>{province}</option>
                  ) : null}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Notas internas do cliente</label>
                <input
                  value={wsNotes}
                  onChange={(e) => setWsNotes(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E8EAED] bg-[#F8F9FA]/70 p-4 space-y-3">
            <div className="font-medium text-[#202124]">Licença, validade e limites</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Tipo de licença</label>
                <select
                  value={planType}
                  onChange={(e) => {
                    const next = e.target.value as "TRIAL_7D" | "MONTHLY" | "ANNUAL";
                    setPlanType(next);
                    if (next === "TRIAL_7D") setStatus("TRIAL");
                    else if (status === "TRIAL") setStatus("ACTIVE");
                  }}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                >
                  <option value="TRIAL_7D">Teste 7 Dias</option>
                  <option value="MONTHLY">Mensal (escolher meses)</option>
                  <option value="ANNUAL">Anual (12 meses)</option>
                </select>
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Estado</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as any)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                >
                  <option value="ACTIVE">Activa</option>
                  <option value="TRIAL">Teste</option>
                  <option value="SUSPENDED">Suspensa</option>
                  <option value="EXPIRED">Expirada</option>
                </select>
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Validade exacta</label>
                <input
                  type="date"
                  value={expiresAt}
                  disabled={applyNewDuration || planType !== license?.planType}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white disabled:bg-[#F1F3F4] px-3 py-2 text-sm"
                />
              </div>
            </div>

            {planType === "MONTHLY" ? (
              <div className="rounded-xl border border-[#C2E7FF] bg-[#E8F0FE]/50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-medium text-[#1967D2]">
                    Número de meses ({parsedMonths} {parsedMonths === 1 ? "mês" : "meses"} · {parsedMonths * 30} dias)
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#1967D2] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyNewDuration || planType !== license?.planType}
                      disabled={planType !== license?.planType}
                      onChange={(e) => setApplyNewDuration(e.target.checked)}
                      className="accent-[#1A73E8]"
                    />
                    <span>Recalcular validade a partir de hoje</span>
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {MONTH_PRESETS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setMonths(String(m));
                        setApplyNewDuration(true);
                      }}
                      className={`min-h-[34px] rounded-full px-3 text-xs font-medium cursor-pointer border transition-colors ${
                        parsedMonths === m
                          ? "bg-[#1A73E8] text-white border-[#1A73E8]"
                          : "bg-white text-[#3C4043] border-[#DADCE0] hover:bg-[#F1F3F4]"
                      }`}
                    >
                      {m} {m === 1 ? "mês" : "meses"}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={1}
                    max={36}
                    value={months}
                    onChange={(e) => {
                      setMonths(e.target.value);
                      setApplyNewDuration(true);
                    }}
                    aria-label="Número personalizado de meses"
                    className="w-20 min-h-[34px] rounded-full border border-[#DADCE0] bg-white px-3 text-xs font-mono text-center"
                  />
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Valor (Kz)</label>
                <input
                  type="number"
                  min={0}
                  step="100"
                  value={priceKz}
                  onChange={(e) => setPriceKz(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Máx. empresas</label>
                <input
                  type="number"
                  min={1}
                  value={maxCompanies}
                  onChange={(e) => setMaxCompanies(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Máx. utilizadores</label>
                <input
                  type="number"
                  min={1}
                  value={maxUsers}
                  onChange={(e) => setMaxUsers(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-left leading-snug text-[#5F6368] mb-1">E-mail titular</label>
                <input
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-left leading-snug text-[#5F6368] mb-1">Notas da licença</label>
                <input
                  value={licNotes}
                  onChange={(e) => setLicNotes(e.target.value)}
                  placeholder="Comprovativo, condições, observações..."
                  className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] inline-flex items-center justify-center rounded-full border border-[#DADCE0] px-4 py-2 text-xs font-medium text-[#3C4043] hover:bg-[#F1F3F4] leading-none whitespace-nowrap cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] inline-flex items-center justify-center rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 px-5 py-2 text-xs font-medium text-white leading-none whitespace-nowrap cursor-pointer"
            >
              {saving ? "A guardar..." : "Guardar alterações"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Modal: Editar Empresa de um Cliente (todos os dados fiscais/contacto)   */
/* -------------------------------------------------------------------------- */
export function EditCompanyModal({
  workspaceId,
  company,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  company: AdminCompanyItem;
  onClose: () => void;
  onSaved: (companyName: string) => void;
}) {
  const [name, setName] = useState(company.name);
  const [commercialName, setCommercialName] = useState(company.commercialName || "");
  const [nif, setNif] = useState(company.nif);
  const [contactEmail, setContactEmail] = useState(company.contactEmail || "");
  const [phone, setPhone] = useState(company.phone || "");
  const [address, setAddress] = useState(company.address || "");
  const [municipality, setMunicipality] = useState(company.municipality || "");
  const [city, setCity] = useState(company.city || "Luanda");
  const [province, setProvince] = useState(company.province || "Luanda");
  const [postalCode, setPostalCode] = useState(company.postalCode || "");
  const [commercialRegistry, setCommercialRegistry] = useState(company.commercialRegistry || "");
  const [activityDescription, setActivityDescription] = useState(company.activityDescription || "");
  const [caePrincipal, setCaePrincipal] = useState(company.caePrincipal || "");
  const [regimeIva, setRegimeIva] = useState(company.regimeIva || "GERAL");
  const [regimeImpostoIndustrial, setRegimeImpostoIndustrial] = useState(
    company.regimeImpostoIndustrial || "GERAL"
  );
  const [defaultCurrency, setDefaultCurrency] = useState(company.defaultCurrency || "AOA");
  const [accountantName, setAccountantName] = useState(company.accountantName || "");
  const [ocpcaNumber, setOcpcaNumber] = useState(company.ocpcaNumber || "");
  const [softwareValidationNumber, setSoftwareValidationNumber] = useState(
    company.softwareValidationNumber || "0"
  );
  const [status, setStatus] = useState(company.status || "ACTIVE");
  const [notes, setNotes] = useState(company.notes || "");

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/clients/${workspaceId}/companies/${company.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          commercialName: commercialName.trim(),
          nif: nif.trim(),
          contactEmail: contactEmail.trim(),
          phone: phone.trim(),
          address: address.trim(),
          municipality: municipality.trim(),
          city: city.trim(),
          province: province.trim(),
          postalCode: postalCode.trim(),
          commercialRegistry: commercialRegistry.trim(),
          activityDescription: activityDescription.trim(),
          caePrincipal: caePrincipal.trim(),
          regimeIva,
          regimeImpostoIndustrial,
          defaultCurrency: defaultCurrency.trim().toUpperCase() || "AOA",
          accountantName: accountantName.trim(),
          ocpcaNumber: ocpcaNumber.trim(),
          softwareValidationNumber: softwareValidationNumber.trim() || "0",
          status,
          notes: notes.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(json.error ?? "Não foi possível actualizar a empresa.");
        return;
      }
      onSaved(json.company?.name ?? name.trim());
    } catch {
      setErr("Erro de ligação ao servidor.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#202124]/45 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Editar empresa"
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-[28px] bg-white p-5 sm:p-6 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-medium text-[#202124] flex items-center gap-2">
              <Pencil className="h-4 w-4 text-[#1A73E8]" />
              Editar empresa
            </h2>
            <p className="text-xs text-[#5F6368] mt-0.5">
              Edite denominação, NIF, e-mail, telefone, morada, regimes fiscais, contabilista ou estado.
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {err ? (
          <div role="alert" className="rounded-2xl bg-[#FCE8E6] px-3.5 py-2.5 text-xs text-[#C5221F]">
            {err}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Denominação social *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Nome comercial</label>
              <input
                value={commercialName}
                onChange={(e) => setCommercialName(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">NIF *</label>
              <input
                required
                value={nif}
                onChange={(e) => setNif(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">E-mail</label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Telefone</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Estado</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              >
                <option value="ACTIVE">Activa</option>
                <option value="ARCHIVED">Arquivada</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Endereço fiscal</label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Cidade</label>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Município</label>
              <input
                value={municipality}
                onChange={(e) => setMunicipality(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Província</label>
              <select
                value={province}
                onChange={(e) => setProvince(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              >
                {ANGOLA_PROVINCES_21.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
                {!ANGOLA_PROVINCES_21.includes(province as any) && province ? (
                  <option value={province}>{province}</option>
                ) : null}
              </select>
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Código postal</label>
              <input
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Registo comercial / Conservatória</label>
              <input
                value={commercialRegistry}
                onChange={(e) => setCommercialRegistry(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">CAE Principal</label>
              <input
                value={caePrincipal}
                onChange={(e) => setCaePrincipal(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Regime de IVA</label>
              <select
                value={regimeIva}
                onChange={(e) => setRegimeIva(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              >
                <option value="GERAL">Regime Geral (14%)</option>
                <option value="SIMPLIFICADO">Regime Simplificado (7%)</option>
                <option value="EXCLUSAO">Regime de Exclusão</option>
                <option value="CAIXA">Regime de Caixa</option>
              </select>
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Imposto Industrial</label>
              <select
                value={regimeImpostoIndustrial}
                onChange={(e) => setRegimeImpostoIndustrial(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              >
                <option value="GERAL">Regime Geral (25%)</option>
                <option value="SIMPLIFICADO">Regime Simplificado</option>
                <option value="AGRICOLA_PESCAS">Agrícola / Pescas (10%)</option>
                <option value="BANCA_SEGUROS_TELECOM_PETROLEO">Banca / Seguros / Telecom (35%)</option>
              </select>
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Contabilista responsável</label>
              <input
                value={accountantName}
                onChange={(e) => setAccountantName(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">N.º OCPCA</label>
              <input
                value={ocpcaNumber}
                onChange={(e) => setOcpcaNumber(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Certificação AGT</label>
              <input
                value={softwareValidationNumber}
                onChange={(e) => setSoftwareValidationNumber(e.target.value)}
                placeholder="0 ou NNN/AGT/AAAA"
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Moeda</label>
              <input
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Descrição da actividade</label>
              <input
                value={activityDescription}
                onChange={(e) => setActivityDescription(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-left leading-snug text-[#5F6368] mb-1">Notas</label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] inline-flex items-center justify-center rounded-full border border-[#DADCE0] px-4 py-2 text-xs font-medium text-[#3C4043] hover:bg-[#F1F3F4] leading-none whitespace-nowrap cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] inline-flex items-center justify-center rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 px-5 py-2 text-xs font-medium text-white leading-none whitespace-nowrap cursor-pointer"
            >
              {saving ? "A guardar..." : "Guardar empresa"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Modal: Editar Utilizador do Cliente (Nome, E-mail, Perfil, Activo)      */
/* -------------------------------------------------------------------------- */
export function EditUserModal({
  workspaceId,
  user,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  user: AdminUserItem;
  onClose: () => void;
  onSaved: (summary: string) => void;
}) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [role, setRole] = useState<"ADMIN" | "ACCOUNTANT" | "TECHNICIAN">(
    (user.role as "ADMIN" | "ACCOUNTANT" | "TECHNICIAN") || "ACCOUNTANT"
  );
  const [isActive, setIsActive] = useState(user.isActive);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/clients/${workspaceId}/users/${user.userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          role,
          isActive,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(json.error ?? "Não foi possível actualizar o utilizador.");
        return;
      }
      onSaved(`Utilizador "${json.user?.name ?? name}" (${json.user?.email ?? email}) actualizado.`);
    } catch {
      setErr("Erro de ligação ao servidor.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#202124]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Editar utilizador"
        className="w-full max-w-md rounded-[28px] bg-white p-6 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-medium text-[#202124] flex items-center gap-2">
              <Pencil className="h-4 w-4 text-[#1A73E8]" />
              Editar utilizador
            </h2>
            <p className="text-xs text-[#5F6368] mt-0.5">
              Altere nome, e-mail de login, perfil ou active/suspenda a conta.
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {err ? (
          <div role="alert" className="rounded-2xl bg-[#FCE8E6] px-3.5 py-2.5 text-xs text-[#C5221F]">
            {err}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-left leading-snug text-[#5F6368] mb-1">Nome completo *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-left leading-snug text-[#5F6368] mb-1">E-mail de acesso *</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-left leading-snug text-[#5F6368] mb-1">Perfil</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as any)}
              className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
            >
              <option value="ADMIN">Admin</option>
              <option value="ACCOUNTANT">Contabilista</option>
              <option value="TECHNICIAN">Técnico</option>
            </select>
          </div>
          <label className="flex items-center gap-2 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="accent-[#1A73E8]"
            />
            <span className="text-xs text-[#202124]">
              Conta activa (desmarque para suspender o acesso imediatamente)
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] inline-flex items-center justify-center rounded-full border border-[#DADCE0] px-4 py-2 text-xs font-medium text-[#3C4043] hover:bg-[#F1F3F4] leading-none whitespace-nowrap cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] inline-flex items-center justify-center rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 px-5 py-2 text-xs font-medium text-white leading-none whitespace-nowrap cursor-pointer"
            >
              {saving ? "A guardar..." : "Guardar utilizador"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Modal: Repor Palavra-Passe do Utilizador (Link 24h ou Senha Directa)    */
/* -------------------------------------------------------------------------- */
export function ResetUserPasswordModal({
  workspaceId,
  workspaceName,
  workspacePhone,
  user,
  onClose,
  onCompleted,
}: {
  workspaceId: string;
  workspaceName: string;
  workspacePhone: string;
  user: AdminUserItem;
  onClose: () => void;
  onCompleted: (result: PasswordResetResultPayload, workspaceName: string, workspacePhone: string) => void;
}) {
  const [mode, setMode] = useState<"RESET_LINK" | "SET_PASSWORD">("SET_PASSWORD");
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const defaultYearPassword = getDefaultYearPassword();

  async function runReset(payload: {
    mode: "RESET_LINK" | "SET_PASSWORD";
    newPassword?: string;
    generateStrong?: boolean;
    useDefaultYear?: boolean;
  }) {
    setErr(null);
    setSaving(true);
    try {
      const res = await fetch(
        `/api/admin/clients/${workspaceId}/users/${user.userId}/reset-password`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(json.error ?? "Não foi possível repor a palavra-passe.");
        return;
      }
      onCompleted(json, workspaceName, workspacePhone);
    } catch {
      setErr("Erro de ligação ao servidor.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#202124]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Repor palavra-passe do utilizador"
        className="w-full max-w-md rounded-[28px] bg-white p-6 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-medium text-[#202124] flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#1A73E8]" />
              Repor palavra-passe
            </h2>
            <p className="text-xs text-[#5F6368] mt-0.5">
              {user.name} · <span className="font-mono">{user.email}</span>
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {err ? (
          <div role="alert" className="rounded-2xl bg-[#FCE8E6] px-3.5 py-2.5 text-xs text-[#C5221F]">
            {err}
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setErr(null);
              setMode("RESET_LINK");
            }}
            className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              mode === "RESET_LINK"
                ? "border-[#1A73E8] bg-[#E8F0FE] text-[#1967D2]"
                : "border-[#DADCE0] bg-white text-[#3C4043]"
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>Link único (24h)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setErr(null);
              setMode("SET_PASSWORD");
            }}
            className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              mode === "SET_PASSWORD"
                ? "border-[#1A73E8] bg-[#E8F0FE] text-[#1967D2]"
                : "border-[#DADCE0] bg-white text-[#3C4043]"
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            <span>Definir senha agora</span>
          </button>
        </div>

        {mode === "RESET_LINK" ? (
          <div className="space-y-3 text-xs">
            <p className="rounded-xl bg-[#F8F9FA] border border-[#E8EAED] p-3 text-[#3C4043]">
              Gera um link único válido por 24 horas para enviar ao cliente por WhatsApp ou e-mail.
              O próprio cliente escolhe a nova palavra-passe e as sessões antigas são encerradas.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] inline-flex items-center justify-center rounded-full border border-[#DADCE0] px-4 py-2 font-medium text-[#3C4043] hover:bg-[#F1F3F4] leading-none whitespace-nowrap cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => runReset({ mode: "RESET_LINK" })}
                className="min-h-[42px] inline-flex items-center justify-center rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 px-5 py-2 font-medium text-white leading-none whitespace-nowrap cursor-pointer"
              >
                {saving ? "A gerar..." : "Gerar link de reposição"}
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runReset({ mode: "SET_PASSWORD", newPassword });
            }}
            className="space-y-3 text-xs"
          >
            <button
              type="button"
              disabled={saving}
              onClick={() => runReset({ mode: "SET_PASSWORD", useDefaultYear: true })}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 font-medium text-white cursor-pointer disabled:opacity-50"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>Repor para senha padrão ({defaultYearPassword})</span>
            </button>

            <div>
              <label className="block text-left leading-snug text-[#5F6368] mb-1">
                Ou definir outra palavra-passe (mín. {MIN_PASSWORD_LENGTH} caracteres)
              </label>
              <PasswordInput
                value={newPassword}
                onChange={setNewPassword}
                minLength={MIN_PASSWORD_LENGTH}
                placeholder={`Ex.: ${defaultYearPassword} ou outra senha (mín. ${MIN_PASSWORD_LENGTH} caracteres)`}
              />
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => runReset({ mode: "SET_PASSWORD", generateStrong: true })}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full border border-[#C2E7FF] bg-[#E8F0FE] hover:bg-[#D2E3FC] px-4 py-2 font-medium text-[#1967D2] cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Gerar e aplicar senha forte automaticamente</span>
            </button>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] inline-flex items-center justify-center rounded-full border border-[#DADCE0] px-4 py-2 font-medium text-[#3C4043] hover:bg-[#F1F3F4] leading-none whitespace-nowrap cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || newPassword.trim().length < MIN_PASSWORD_LENGTH}
                className="min-h-[42px] inline-flex items-center justify-center rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 px-5 py-2 font-medium text-white leading-none whitespace-nowrap cursor-pointer"
              >
                {saving ? "A aplicar..." : "Aplicar nova senha"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
