"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  Lock,
  Plus,
  Unlock,
} from "lucide-react";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { apiFetchJson, ClientApiError } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";

interface CompanyDetailPayload {
  company: {
    id: string;
    name: string;
    nif: string;
    defaultCurrency: string;
    status: string;
    notes: string;
  };
  periods: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    status: string;
    closedAt: string | null;
    reopenReason: string | null;
  }[];
  accounts: {
    id: string;
    code: string;
    name: string;
    type: string;
    normalBalance: string;
    isActive: boolean;
    validationStatus: string;
    notes: string;
  }[];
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

type TabId = "resumo" | "periodos" | "contas" | "diarios" | "movimentos";

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  ASSET: "Activo",
  LIABILITY: "Passivo",
  EQUITY: "Capital Próprio",
  REVENUE: "Proveito / Receita",
  EXPENSE: "Custo / Despesa",
};

export default function CompanyDetailPage() {
  const params = useParams<{ id: string }>();
  const companyId = params.id;

  const [data, setData] = useState<CompanyDetailPayload | null>(null);
  const [role, setRole] = useState<string>("TECHNICIAN");
  const [tab, setTab] = useState<TabId>("resumo");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Forms
  const [editName, setEditName] = useState("");
  const [editNif, setEditNif] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const [pName, setPName] = useState("");
  const [pStart, setPStart] = useState("2026-12-01");
  const [pEnd, setPEnd] = useState("2026-12-31");
  const [reopenTarget, setReopenTarget] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState("");

  const [accCode, setAccCode] = useState("");
  const [accName, setAccName] = useState("");
  const [accType, setAccType] = useState("EXPENSE");
  const [accNormal, setAccNormal] = useState("DEBIT");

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
      setEditNif(payload.company.nif);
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
                        nif: editNif,
                        notes: editNotes,
                      }),
                    }),
                  "Dados da empresa actualizados."
                );
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold mb-1">Denominação</label>
                <input
                  disabled={!canManage}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm disabled:bg-[#FAF8F2]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">NIF (texto livre)</label>
                <input
                  disabled={!canManage}
                  value={editNif}
                  onChange={(e) => setEditNif(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono disabled:bg-[#FAF8F2]"
                />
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

          <div className="lg:col-span-6 rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-[#ECE8DF]">
              <h2 className="text-base font-semibold text-[#17243A]">
                Auditoria recente desta empresa
              </h2>
            </div>
            <ul className="divide-y divide-[#ECE8DF] max-h-[380px] overflow-y-auto">
              {data.audit.length === 0 ? (
                <li className="p-5 text-sm text-[#5A6578]">Sem eventos registados.</li>
              ) : (
                data.audit.map((a) => (
                  <li key={a.id} className="px-5 py-3 text-xs">
                    <p className="text-sm text-[#17243A]">{a.summary}</p>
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
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-medium text-white cursor-pointer"
              >
                <Plus className="h-4 w-4 text-[#16B89A]" /> Criar período
              </button>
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

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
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
                    <td className="px-5 py-3 text-right">
                      {canManage ? (
                        p.status === "OPEN" ? (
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
                              await runAction(
                                () => fetch(`/api/periods/${p.id}/close`, { method: "POST" }),
                                `Período "${p.name}" fechado com sucesso.`
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-3 py-1.5 text-xs font-medium hover:bg-[#FAF8F2] cursor-pointer"
                          >
                            <Lock className="h-3.5 w-3.5" /> Fechar
                          </button>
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
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
            <span>
              <strong>Por validar por contabilista em Angola:</strong> este plano de contas é
              totalmente configurável por empresa e não assume códigos oficiais do PGCA nem taxas ou
              regras fiscais da AGT sem revisão profissional.
            </span>
          </div>

          {canManage ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await runAction(
                  () =>
                    fetch("/api/accounts", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        companyId,
                        code: accCode,
                        name: accName,
                        type: accType,
                        normalBalance: accNormal,
                      }),
                    }),
                  "Conta adicionada ao plano de contas."
                );
                if (ok) {
                  setAccCode("");
                  setAccName("");
                }
              }}
              className="rounded-xl border border-[#E5E1D7] bg-white p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-semibold mb-1">Código</label>
                <input
                  required
                  value={accCode}
                  onChange={(e) => setAccCode(e.target.value)}
                  placeholder="Ex.: 5120"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold mb-1">Designação da conta</label>
                <input
                  required
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder="Ex.: Combustíveis e lubrificantes"
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Natureza</label>
                <select
                  value={accType}
                  onChange={(e) => {
                    const t = e.target.value;
                    setAccType(t);
                    setAccNormal(t === "ASSET" || t === "EXPENSE" ? "DEBIT" : "CREDIT");
                  }}
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
                >
                  {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#17243A] px-4 py-2 text-sm font-medium text-white cursor-pointer"
              >
                <Plus className="h-4 w-4 text-[#16B89A]" /> Adicionar
              </button>
            </form>
          ) : null}

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#FAF8F2] text-xs uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                <tr>
                  <th className="px-5 py-3">Código</th>
                  <th className="px-4 py-3">Conta</th>
                  <th className="px-4 py-3">Natureza</th>
                  <th className="px-4 py-3">Validação</th>
                  <th className="px-4 py-3">Estado</th>
                  {canManage ? <th className="px-5 py-3 text-right">Acções</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8DF]">
                {data.accounts.map((a) => (
                  <tr key={a.id} className={!a.isActive ? "opacity-60" : ""}>
                    <td className="px-5 py-2.5 font-mono font-semibold text-xs">{a.code}</td>
                    <td className="px-4 py-2.5 font-medium">{a.name}</td>
                    <td className="px-4 py-2.5 text-xs text-[#4A576B]">
                      {ACCOUNT_TYPE_LABELS[a.type] ?? a.type}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={a.validationStatus} />
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {a.isActive ? "Activa" : "Inactiva"}
                    </td>
                    {canManage ? (
                      <td className="px-5 py-2.5 text-right space-x-2 whitespace-nowrap">
                        {a.validationStatus === "PENDING_VALIDATION" ? (
                          <button
                            type="button"
                            onClick={() =>
                              runAction(
                                () =>
                                  fetch(`/api/accounts/${a.id}`, {
                                    method: "PATCH",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ validationStatus: "VALIDATED" }),
                                  }),
                                `Conta ${a.code} marcada como validada.`
                              )
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#0E8A73] hover:underline cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Validar
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              () =>
                                fetch(`/api/accounts/${a.id}`, {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ isActive: !a.isActive }),
                                }),
                              a.isActive ? "Conta desactivada." : "Conta reactivada."
                            )
                          }
                          className="text-xs text-[#5A6578] hover:text-[#17243A] cursor-pointer"
                        >
                          {a.isActive ? "Desactivar" : "Activar"}
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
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

      {/* TAB 5: MOVIMENTOS DA EMPRESA */}
      {tab === "movimentos" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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
              {data.documents.slice(0, 8).map((d) => (
                <li key={d.id} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-[#17243A]">
                      {d.docType} {d.docNumber}
                    </div>
                    <div className="text-[#5A6578]">
                      {formatDateAO(d.docDate)} · {d.description}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="font-semibold tabular-nums">{formatKz(d.amountMinor)}</div>
                    <StatusBadge status={d.status} />
                  </div>
                </li>
              ))}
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
              {data.entries.slice(0, 8).map((e) => (
                <li key={e.id} className="px-5 py-3 text-xs hover:bg-[#FAF8F2]/60">
                  <Link
                    href={`/lancamentos/${e.id}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-[#17243A]">
                        #{e.entryNumber} — {e.description}
                      </div>
                      <div className="text-[#5A6578]">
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
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
