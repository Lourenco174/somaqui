"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarCheck2,
  CheckCircle2,
  Lock,
  Mail,
  Send,
} from "lucide-react";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";

export default function FechoMultiempresaPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const json = await apiFetchJson("/api/close/portfolio");
      setData(json);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar painel de fecho.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function toggleManualCheck(
    companyId: string,
    periodId: string,
    templateId: string,
    nextVal: boolean
  ) {
    setMsg(null);
    setBusyId(`${periodId}-${templateId}`);
    try {
      const res = await fetch("/api/close/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, periodId, templateId, isCompleted: nextVal }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro ao actualizar verificação." });
        return;
      }
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCloseGuarded(companyId: string, companyName: string, periodId: string, periodName: string) {
    if (
      !window.confirm(
        `Confirmar fecho do período "${periodName}" da empresa "${companyName}"?\n\nApós o fecho, lançamentos e edições ficam bloqueados até reabertura auditada.`
      )
    ) {
      return;
    }
    setMsg(null);
    setBusyId(periodId);
    try {
      const res = await fetch("/api/close/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CLOSE_PERIOD",
          companyId,
          periodId,
          confirmCompanyId: companyId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Fecho bloqueado." });
        return;
      }
      setMsg({ type: "ok", text: `Período "${periodName}" (${companyName}) fechado com sucesso.` });
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function handlePrepareReminder(companyId: string, periodId: string, recipientEmail: string) {
    setMsg(null);
    const res = await fetch("/api/close/reminders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, periodId, recipientEmail }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro ao preparar lembrete." });
      return;
    }
    setMsg({
      type: "ok",
      text: "Rascunho de lembrete preparado. Reveja o texto e confirme manualmente antes de marcar como enviado.",
    });
    await load();
  }

  async function handleConfirmReminder(reminderId: string) {
    if (!window.confirm("Confirmar que o lembrete ao cliente foi revisto e enviado?")) return;
    setMsg(null);
    const res = await fetch("/api/close/reminders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reminderId }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setMsg({ type: "err", text: json.error ?? "Erro ao confirmar envio." });
      return;
    }
    setMsg({ type: "ok", text: "Envio do lembrete confirmado e registado no histórico." });
    await load();
  }

  if (loading) return <div className="p-6 text-sm text-[#5A6578]">A carregar carteira de fecho...</div>;
  if (loadError) return <LoadErrorBanner message={loadError} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#17243A] flex items-center gap-2">
          <CalendarCheck2 className="h-6 w-6 text-[#16B89A]" />
          Fecho mensal multiempresa
        </h1>
        <p className="text-sm text-[#5A6578] mt-0.5">
          Estado por empresa, responsável, prazo, checklist configurável e bloqueadores reais. Nenhum
          período fecha enquanto existirem bloqueios obrigatórios.
        </p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl border border-[#E5E1D7] bg-white p-4">
          <div className="text-[#5A6578]">Empresas na carteira</div>
          <div className="text-2xl font-bold text-[#17243A] mt-1">{data.summary.total}</div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          <div className="text-amber-900">Com bloqueadores</div>
          <div className="text-2xl font-bold text-amber-950 mt-1">{data.summary.blocked}</div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <div className="text-emerald-900">Prontas para fecho</div>
          <div className="text-2xl font-bold text-emerald-950 mt-1">{data.summary.ready}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="text-slate-700">Período fechado</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{data.summary.closed}</div>
        </div>
      </div>

      {msg ? (
        <div
          role="alert"
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            msg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : "border-rose-200 bg-rose-50 text-rose-950"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {data.portfolio.length === 0 ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white p-8 text-center text-sm text-[#5A6578]">
          Nenhuma empresa activa com período configurado.{" "}
          <Link href="/empresas" className="text-[#0E8A73] font-semibold hover:underline">
            Criar empresa →
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {data.portfolio.map((item: any) => (
            <div
              key={`${item.companyId}-${item.period.id}`}
              className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/empresas/${item.companyId}`}
                      className="text-base font-semibold text-[#17243A] hover:text-[#0E8A73]"
                    >
                      {item.companyName}
                    </Link>
                    <StatusBadge status={item.closeState} />
                    <span className="font-mono text-xs text-[#5A6578]">NIF {item.nif}</span>
                  </div>
                  <p className="text-xs text-[#5A6578] mt-0.5">
                    Período: <strong>{item.period.name}</strong> ({formatDateAO(item.period.startDate)} –{" "}
                    {formatDateAO(item.period.endDate)}) · Responsável:{" "}
                    <strong>{item.responsibleName}</strong> · Prazo alvo: dia {item.closeDeadlineDay}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Link
                    href={`/relatorios?companyId=${item.companyId}&periodId=${item.period.id}`}
                    className="rounded-lg border border-[#E5E1D7] px-3 py-1.5 font-medium text-[#17243A] hover:bg-[#FAF8F2]"
                  >
                    Balancete / SAF-T
                  </Link>
                  <button
                    type="button"
                    onClick={() =>
                      handlePrepareReminder(item.companyId, item.period.id, item.contactEmail || "")
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-3 py-1.5 font-medium text-[#17243A] hover:bg-[#FAF8F2] cursor-pointer"
                  >
                    <Mail className="h-3.5 w-3.5 text-[#0E8A73]" /> Preparar lembrete
                  </button>
                  {item.period.status === "OPEN" ? (
                    <button
                      type="button"
                      disabled={!item.canClose || busyId === item.period.id}
                      onClick={() =>
                        handleCloseGuarded(
                          item.companyId,
                          item.companyName,
                          item.period.id,
                          item.period.name
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-3.5 py-1.5 font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      {item.canClose ? "Fechar período" : `Bloqueado (${item.blockersCount})`}
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Checklist */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {item.checks.map((ch: any) => (
                  <div
                    key={ch.templateId}
                    className={`rounded-lg border px-3 py-2 flex items-start justify-between gap-2 ${
                      ch.passed
                        ? "border-emerald-200 bg-emerald-50/50 text-emerald-950"
                        : ch.isBlocking
                        ? "border-amber-200 bg-amber-50/60 text-amber-950"
                        : "border-[#ECE8DF] bg-[#FAF8F2] text-[#4A576B]"
                    }`}
                  >
                    <div>
                      <div className="font-medium flex items-center gap-1.5">
                        {ch.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                        )}
                        <span>{ch.title}</span>
                      </div>
                      <div className="text-[11px] opacity-80 mt-0.5">
                        {ch.detail} {ch.isBlocking ? "· Obrigatório" : "· Opcional"}
                      </div>
                    </div>
                    {ch.checkKind === "MANUAL_CONFIRMATION" && item.period.status === "OPEN" ? (
                      <input
                        type="checkbox"
                        aria-label={ch.title}
                        checked={ch.passed}
                        disabled={busyId === `${item.period.id}-${ch.templateId}`}
                        onChange={(e) =>
                          toggleManualCheck(
                            item.companyId,
                            item.period.id,
                            ch.templateId,
                            e.target.checked
                          )
                        }
                        className="mt-1 accent-[#0E8A73] cursor-pointer"
                      />
                    ) : null}
                  </div>
                ))}
              </div>

              {/* Lembretes preparados / enviados */}
              {item.reminders?.length > 0 ? (
                <div className="border-t border-[#ECE8DF] pt-3 space-y-2 text-xs">
                  <div className="font-semibold text-[#17243A]">Lembretes de pendências ao cliente</div>
                  {item.reminders.map((rem: any) => (
                    <div
                      key={rem.id}
                      className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="space-y-0.5">
                        <div className="font-semibold text-[#17243A]">{rem.subject}</div>
                        <pre className="whitespace-pre-wrap font-sans text-[11px] text-[#4A576B] max-h-24 overflow-y-auto">
                          {rem.messageBody}
                        </pre>
                      </div>
                      <div className="shrink-0">
                        {rem.status === "DRAFT_PREPARED" ? (
                          <button
                            type="button"
                            onClick={() => handleConfirmReminder(rem.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#0E8A73] px-3 py-1.5 text-white font-semibold cursor-pointer"
                          >
                            <Send className="h-3.5 w-3.5" /> Confirmar envio humano
                          </button>
                        ) : (
                          <span className="text-emerald-800 font-semibold">
                            Confirmado em {formatDateTimeAO(rem.confirmedAt || rem.createdAt)}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
