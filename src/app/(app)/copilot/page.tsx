"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
  Wand2,
} from "lucide-react";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import { pickDefaultPeriod } from "@/lib/periods";

export default function CopilotPage() {
  const [companies, setCompanies] = useState<Array<{ id: string; name: string; nif: string }>>([]);
  const [companyId, setCompanyId] = useState("");
  const [periods, setPeriods] = useState<Array<{ id: string; name: string; startDate: string; endDate: string; status: string }>>([]);
  const [periodId, setPeriodId] = useState("");
  const [audit, setAudit] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [busyDrafts, setBusyDrafts] = useState(false);
  const [draftResult, setDraftResult] = useState<any>(null);

  const [question, setQuestion] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [qaHistory, setQaHistory] = useState<
    Array<{ question: string; answer: string; citations: Array<{ label: string; href: string }> }>
  >([]);

  useEffect(() => {
    let storedCompanyId = "";
    try {
      storedCompanyId = window.localStorage.getItem("somaqui:selectedCompanyId") ?? "";
    } catch {
      // ignora armazenamento privado
    }
    fetch("/api/companies", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const list = d.companies ?? [];
        setCompanies(list);
        if (list.length === 0) return;
        const preferred =
          (storedCompanyId && list.some((c: any) => c.id === storedCompanyId) && storedCompanyId) ||
          list[0].id;
        setCompanyId(preferred);
      })
      .catch(() => {});
  }, []);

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
    setAudit(null);
    setDraftResult(null);
    setQaHistory([]);
    try {
      window.localStorage.setItem("somaqui:selectedCompanyId", companyId);
    } catch {
      // ignora armazenamento privado
    }
    fetch(`/api/periods?companyId=${companyId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const list = d.periods ?? [];
        setPeriods(list);
        const def = pickDefaultPeriod(list) ?? list[0] ?? null;
        setPeriodId(def?.id ?? "");
      })
      .catch(() => {});
  }, [companyId]);

  async function loadAudit() {
    if (!companyId || !periodId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/copilot/audit?companyId=${companyId}&periodId=${periodId}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (res.ok) setAudit(json);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, periodId]);

  async function handleGenerateDrafts() {
    if (!companyId || !periodId) return;
    setBusyDrafts(true);
    try {
      const res = await fetch("/api/copilot/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate_drafts", companyId, periodId }),
      });
      const json = await res.json();
      if (res.ok) {
        setDraftResult(json);
        await loadAudit();
      }
    } finally {
      setBusyDrafts(false);
    }
  }

  async function handleAsk(promptText?: string) {
    const q = (promptText ?? question).trim();
    setQaError(null);
    if (!q || asking) return;
    const effectivePeriodId = periodId || periods[0]?.id || "";
    if (!companyId || !effectivePeriodId) {
      setQaError("Seleccione primeiro uma empresa com período contabilístico aberto.");
      return;
    }
    setQuestion("");
    setPendingQuestion(q);
    setAsking(true);
    try {
      const res = await fetch("/api/copilot/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ask", companyId, periodId: effectivePeriodId, question: q }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setQaError(json.error ?? "Não foi possível obter resposta do Copilot.");
        setQuestion(q);
        return;
      }
      setQaHistory((prev) => [json, ...prev]);
    } catch {
      setQaError("Erro de ligação ao consultar o Copilot. Tente novamente.");
      setQuestion(q);
    } finally {
      setPendingQuestion(null);
      setAsking(false);
    }
  }

  const quickQuestions = [
    "Quanto IVA estimado vou pagar este mês?",
    "Porque subiu o custo com pessoal?",
    "Qual o saldo actual de caixa e bancos?",
    "Quais os alertas pendentes para o fecho?",
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A] flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-[#16B89A]" aria-hidden="true" />
            Copilot de Auditoria &amp; Fecho Assistido
          </h1>
          <p className="text-sm text-[#5A6578] mt-1">
            Verificações automáticas contabilísticas e fiscais angolanas, geração de rascunhos de regularização
            em 1 clique e respostas consultivas com citações reais do razão.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Empresa"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="rounded-lg border border-[#DCD6C8] bg-white px-3 py-2 text-sm"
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
            className="rounded-lg border border-[#DCD6C8] bg-white px-3 py-2 text-sm"
          >
            {periods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={loadAudit}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD6C8] bg-white px-3 py-2 text-sm hover:bg-[#FAF8F2] cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Reanalisar
          </button>
        </div>
      </div>

      {audit ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Coluna Esquerda: Verificações e 1-Clique */}
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[#5A6578]">
                  Prontidão para Fecho ({audit.period.name})
                </div>
                <div className="flex items-baseline gap-3 mt-1">
                  <span className="text-3xl font-bold text-[#17243A]">{audit.readinessScore}/100</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      audit.readyToClose
                        ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        : "bg-amber-50 text-amber-900 border border-amber-200"
                    }`}
                  >
                    {audit.readyToClose ? "Sem alertas críticos" : `${audit.counts.high} alerta(s) crítico(s)`}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={busyDrafts}
                onClick={handleGenerateDrafts}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F967D] text-white px-4 py-2.5 text-xs font-semibold hover:bg-[#0D7E69] cursor-pointer disabled:opacity-50"
              >
                <Wand2 className="h-4 w-4" aria-hidden="true" />
                Gerar rascunhos de regularização e apuramento
              </button>
            </div>

            {draftResult ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-950 space-y-1.5">
                <div className="font-semibold">
                  Preparação de fecho concluída ({draftResult.createdCount} rascunho(s) criado(s)):
                </div>
                {draftResult.actions.map((a: any, i: number) => (
                  <div key={i}>
                    • <strong>{a.step}:</strong> {a.detail}
                  </div>
                ))}
                <div className="text-[11px] text-emerald-800 pt-1">{draftResult.governanceNote}</div>
              </div>
            ) : null}

            <div className="rounded-xl border border-[#E5E1D7] bg-white divide-y divide-[#ECE8DF]">
              <div className="px-5 py-3 text-sm font-semibold text-[#17243A]">
                Painel de Excepções Fiscais e Contabilísticas ({audit.findings.length})
              </div>
              {audit.findings.length === 0 ? (
                <div className="p-6 text-sm text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                  Nenhuma anomalia fiscal ou contabilística detectada para este período.
                </div>
              ) : (
                audit.findings.map((f: any) => (
                  <div key={f.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 max-w-xl">
                      <div className="flex items-center gap-2">
                        <AlertTriangle
                          className={`h-4 w-4 shrink-0 ${
                            f.severity === "HIGH"
                              ? "text-rose-600"
                              : f.severity === "MEDIUM"
                              ? "text-amber-600"
                              : "text-sky-600"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="text-xs font-semibold uppercase tracking-wide text-[#5A6578]">
                          {f.category}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-[#17243A]">{f.title}</div>
                      <p className="text-xs text-[#5A6578]">{f.detail}</p>
                    </div>
                    <Link
                      href={f.actionHref}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#17243A] px-3 py-1.5 text-xs font-medium text-[#17243A] hover:bg-[#FAF8F2] whitespace-nowrap"
                    >
                      {f.actionLabel}
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Coluna Direita: Perguntas em Linguagem Natural com Citações */}
          <div className="lg:col-span-5 rounded-xl border border-[#E5E1D7] bg-white p-5 flex flex-col gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[#17243A] flex items-center gap-1.5">
                <MessageSquare className="h-4 w-4 text-[#0F967D]" aria-hidden="true" />
                Perguntas sobre esta empresa (com citações)
              </h2>
              <p className="text-xs text-[#5A6578] mt-0.5">
                Responde exclusivamente a partir dos lançamentos e saldos reais da empresa seleccionada.
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {quickQuestions.map((qq) => (
                <button
                  key={qq}
                  type="button"
                  disabled={asking}
                  onClick={() => handleAsk(qq)}
                  className="rounded-full border border-[#DADCE0] bg-[#F8F9FA] hover:bg-[#E8F0FE] hover:border-[#1A73E8]/40 px-3 py-1.5 text-[11px] text-[#202124] cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {qq}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAsk();
              }}
              className="flex gap-2"
            >
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ex.: Quanto IVA vou pagar este mês?"
                className="flex-1 rounded-full border border-[#DADCE0] px-3.5 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="inline-flex items-center gap-1 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] text-white px-4 py-2 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {asking ? "A analisar..." : "Perguntar"}
              </button>
            </form>

            {qaError ? (
              <div role="alert" className="rounded-xl bg-[#FCE8E6] px-3 py-2 text-xs text-[#C5221F]">
                {qaError}
              </div>
            ) : null}

            <div className="space-y-3">
              {pendingQuestion ? (
                <div className="rounded-xl border border-[#D2E3FC] bg-[#F8FAFD] p-3.5 space-y-1.5 text-xs">
                  <div className="font-medium text-[#202124]">{pendingQuestion}</div>
                  <p className="text-[#1A73E8] animate-pulse">
                    A consultar lançamentos e saldos reais...
                  </p>
                </div>
              ) : null}
              {qaHistory.map((item, i) => (
                <div key={i} className="rounded-xl border border-[#ECE8DF] bg-[#FAF8F2] p-3.5 space-y-2 text-xs">
                  <div className="font-semibold text-[#17243A]">{item.question}</div>
                  <p className="text-[#2D3A4F] leading-relaxed">{item.answer}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {item.citations.map((c, idx) => (
                      <Link
                        key={idx}
                        href={c.href}
                        className="rounded-md bg-white border border-[#DCD6C8] px-2 py-0.5 text-[11px] font-medium text-[#0F967D] hover:underline"
                      >
                        Fonte: {c.label}
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
