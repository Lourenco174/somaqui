"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Download,
  Sparkles,
  Upload,
} from "lucide-react";
import { AccountCombobox } from "@/components/account-combobox";
import { FilePicker } from "@/components/file-picker";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { pickDefaultPeriod } from "@/lib/periods";

const BANK_MATCH_LABELS: Record<string, { label: string; cls: string }> = {
  MATCHED: { label: "Correspondido", cls: "bg-emerald-50 text-emerald-900 border-emerald-200" },
  LIKELY: { label: "Provável", cls: "bg-sky-50 text-sky-900 border-sky-200" },
  DISCREPANCY: { label: "Divergência", cls: "bg-rose-50 text-rose-900 border-rose-200" },
  UNMATCHED: { label: "Sem correspondência", cls: "bg-amber-50 text-amber-900 border-amber-200" },
  DRAFT_CREATED: { label: "Rascunho criado", cls: "bg-indigo-50 text-indigo-900 border-indigo-200" },
  IGNORED: { label: "Ignorado", cls: "bg-slate-100 text-slate-700 border-slate-200" },
};

const RISK_LABELS: Record<string, string> = {
  LOW: "Baixo",
  MEDIUM: "Médio",
  HIGH: "Alto",
};

type RecTab = "bank" | "suggestions" | "exceptions";

export default function ReconciliacaoPage() {
  const [tab, setTab] = useState<RecTab>("bank");
  const [companies, setCompanies] = useState<any[]>([]);
  const [periods, setPeriods] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [journals, setJournals] = useState<any[]>([]);
  const [entries, setEntries] = useState<any[]>([]);

  const [companyId, setCompanyId] = useState("");
  const [periodId, setPeriodId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [contraAccountId, setContraAccountId] = useState("");
  const [rowContraMap, setRowContraMap] = useState<Record<string, string>>({});
  const [journalId, setJournalId] = useState("");

  const [statements, setStatements] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [exceptions, setExceptions] = useState<any>(null);

  const [selectedSuggestions, setSelectedSuggestions] = useState<string[]>([]);
  const [confirmedPreview, setConfirmedPreview] = useState(false);

  // Nova regra de sugestão a partir de lançamento publicado
  const [ruleEntryId, setRuleEntryId] = useState("");
  const [ruleName, setRuleName] = useState("");
  const [rulePattern, setRulePattern] = useState("");

  const [bankFile, setBankFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [cJson, pJson] = await Promise.all([
          apiFetchJson<{ companies?: any[] }>("/api/companies?status=ACTIVE"),
          apiFetchJson<{ periods?: any[] }>("/api/periods"),
        ]);
        const cs = cJson.companies ?? [];
        const ps = pJson.periods ?? [];
        setCompanies(cs);
        setPeriods(ps);
        if (cs[0]) {
          const urlCid =
            typeof window !== "undefined"
              ? new URLSearchParams(window.location.search).get("companyId") ?? ""
              : "";
          const chosen = (urlCid && cs.some((c: any) => c.id === urlCid) && urlCid) || cs[0].id;
          setCompanyId(chosen);
          const openP = pickDefaultPeriod(ps, chosen);
          if (openP) setPeriodId(openP.id);
        }
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Erro ao carregar empresas.");
      }
    })();
  }, []);

  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setCompanyId(nextId);
      const openP = pickDefaultPeriod(periods, nextId);
      setPeriodId(openP?.id ?? "");
      setBankAccountId("");
      setContraAccountId("");
      setJournalId("");
      setStatements([]);
      setRules([]);
      setSuggestions([]);
      setExceptions(null);
      setRowContraMap({});
      setSelectedSuggestions([]);
      setRuleEntryId("");
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, [periods]);

  const loadCompanyData = useCallback(async () => {
    if (!companyId) return;
    setLoadError(null);
    try {
      const [aJson, jJson, eJson, sJson, rJson, sugJson, excJson] = await Promise.all([
        apiFetchJson<{ accounts?: any[] }>(`/api/accounts?companyId=${companyId}`),
        apiFetchJson<{ journals?: any[] }>(`/api/journals?companyId=${companyId}`),
        apiFetchJson<{ entries?: any[] }>(`/api/entries?companyId=${companyId}`),
        apiFetchJson<{ statements?: any[] }>(`/api/reconciliation/bank?companyId=${companyId}`),
        apiFetchJson<{ rules?: any[] }>(`/api/automation/rules?companyId=${companyId}`),
        apiFetchJson<{ suggestions?: any[] }>(
          `/api/automation/suggestions?companyId=${companyId}&status=PENDING_REVIEW`
        ),
        apiFetchJson(`/api/reconciliation/exceptions?companyId=${companyId}`),
      ]);
      const accs = (aJson.accounts ?? []).filter(
        (a: any) => a.isActive && a.postingPolicy !== "AGGREGATION"
      );
      setAccounts(accs);
      setJournals(jJson.journals ?? []);
      setEntries((eJson.entries ?? []).filter((e) => e.status === "POSTED"));
      setStatements(sJson.statements ?? []);
      setRules(rJson.rules ?? []);
      setSuggestions(sugJson.suggestions ?? []);
      setExceptions(excJson);

      if (!bankAccountId || !accs.some((a: any) => a.id === bankAccountId)) {
        const b =
          accs.find((a: any) => a.code === "43.1.1") ??
          accs.find((a: any) => a.code.startsWith("43.")) ??
          accs.find((a: any) => a.classCode === "4");
        if (b) setBankAccountId(b.id);
      }
      if (!contraAccountId || !accs.some((a: any) => a.id === contraAccountId)) {
        const c =
          accs.find((a: any) => a.code === "75.2.19") ??
          accs.find((a: any) => a.code === "76.7") ??
          accs.find((a: any) => a.classCode === "7") ??
          accs[0];
        if (c) setContraAccountId(c.id);
      }
      if (!journalId && jJson.journals?.[0]) setJournalId(jJson.journals[0].id);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar reconciliação.");
    }
  }, [companyId, bankAccountId, contraAccountId, journalId]);

  useEffect(() => {
    loadCompanyData();
  }, [loadCompanyData]);

  async function handleBankUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!bankFile || !companyId || !periodId || !bankAccountId) return;
    setBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.set("companyId", companyId);
      fd.set("periodId", periodId);
      fd.set("bankAccountId", bankAccountId);
      fd.set("file", bankFile);
      const res = await fetch("/api/reconciliation/bank", { method: "POST", body: fd });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro ao reconciliar extracto." });
        return;
      }
      setBankFile(null);
      setMsg({
        type: "ok",
        text: `Extracto importado: ${json.statement.matchedCount} correspondido(s), ${json.statement.likelyCount} provável(eis), ${json.statement.discrepancyCount} divergência(s), ${json.statement.unmatchedCount} sem correspondência.`,
      });
      await loadCompanyData();
    } finally {
      setBusy(false);
    }
  }

  function downloadBankTemplate() {
    const csv =
      "data;descricao;referencia;valor;saldo\n2026-12-02;Transferência recebida Cliente;TRF-2026-001;450000,00;2950000,00\n2026-12-05;Pagamento energia ENDE;PAG-ENDE-12;-85000,00;2865000,00\n2026-12-06;Comissão bancária transferência;COM-BAI-01;-2500,00;2862500,00";
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "template-extracto-bancario-somaqui.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function resolveBankLine(lineId: string, action: "CONFIRM_MATCH" | "IGNORE" | "CREATE_DRAFT") {
    setMsg(null);
    const selectedContra = rowContraMap[lineId] || contraAccountId;
    const res = await fetch("/api/reconciliation/bank", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lineId,
        action,
        contraAccountId: action === "CREATE_DRAFT" ? selectedContra : undefined,
        journalId: action === "CREATE_DRAFT" ? journalId : undefined,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro ao resolver linha." });
      return;
    }
    setMsg({ type: "ok", text: "Linha bancária actualizada com registo em auditoria." });
    await loadCompanyData();
  }

  async function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/automation/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entryId: ruleEntryId,
        name: ruleName,
        counterpartyPattern: rulePattern,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro ao criar regra." });
      return;
    }
    setRuleName("");
    setRulePattern("");
    setMsg({ type: "ok", text: `Regra "${json.rule.name}" criada a partir de lançamento aprovado.` });
    await loadCompanyData();
  }

  async function handleGenerateSuggestions() {
    if (!companyId || !periodId) return;
    setMsg(null);
    const res = await fetch("/api/automation/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, periodId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro ao gerar sugestões." });
      return;
    }
    setMsg({
      type: "ok",
      text: `${json.generatedCount} sugestão(ões) explicável(eis) preparada(s) para revisão humana.`,
    });
    await loadCompanyData();
  }

  async function handleReviewBatch(decision: "APPROVE_DRAFT" | "APPROVE_POST" | "REJECT") {
    if (selectedSuggestions.length === 0) return;
    setMsg(null);
    const res = await fetch("/api/automation/suggestions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId,
        suggestionIds: selectedSuggestions,
        decision,
        confirmedPreview,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg({ type: "err", text: json.error ?? "Erro na revisão em lote." });
      return;
    }
    setSelectedSuggestions([]);
    setConfirmedPreview(false);
    setMsg({
      type: "ok",
      text: `Revisão concluída: ${json.acceptedCount} aprovada(s), ${json.rejectedCount} rejeitada(s).`,
    });
    await loadCompanyData();
  }

  const companyPeriods = periods.filter((p) => p.companyId === companyId);
  const bankAccounts = accounts.filter((a) => a.classCode === "4");
  const latestStatement = statements[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#17243A] flex items-center gap-2">
          <ArrowLeftRight className="h-6 w-6 text-[#16B89A]" />
          Reconciliação bancária, sugestões explicáveis e excepções
        </h1>
        <p className="text-sm text-[#5A6578] mt-0.5">
          Importe extractos CSV/XLSX, gere sugestões baseadas apenas em lançamentos já aprovados e
          reveja excepções em lote — sempre com confirmação humana explícita.
        </p>
      </div>

      {/* Filtros empresa / período */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <select
          aria-label="Empresa"
          value={companyId}
          onChange={(e) => {
            const cid = e.target.value;
            setCompanyId(cid);
            setBankAccountId("");
            const openP = pickDefaultPeriod(periods, cid);
            setPeriodId(openP?.id ?? "");
          }}
          className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
        >
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Período"
          value={periodId}
          onChange={(e) => setPeriodId(e.target.value)}
          className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
        >
          {companyPeriods.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.status === "CLOSED" ? "Fechado" : "Aberto"})
            </option>
          ))}
        </select>
      </div>

      {loadError ? <LoadErrorBanner message={loadError} onRetry={loadCompanyData} /> : null}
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

      {/* Abas */}
      <div className="flex gap-1 border-b border-[#E5E1D7] overflow-x-auto" role="tablist">
        {(
          [
            ["bank", "Extracto bancário (CSV/XLSX)"],
            ["suggestions", `Sugestões explicáveis (${suggestions.length})`],
            ["exceptions", `Revisão por excepções (${exceptions?.counts?.total ?? 0})`],
          ] as [RecTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap cursor-pointer ${
              tab === id
                ? "border-[#16B89A] text-[#17243A]"
                : "border-transparent text-[#5A6578] hover:text-[#17243A]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: EXTRACTO BANCÁRIO */}
      {tab === "bank" ? (
        <div className="space-y-4">
          <form
            onSubmit={handleBankUpload}
            className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#17243A]">
                Importar extracto bancário (.csv ou .xlsx)
              </span>
              <button
                type="button"
                onClick={downloadBankTemplate}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D7] px-2.5 py-1 text-xs font-medium text-[#17243A] hover:bg-[#FAF8F2] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Template Extracto CSV
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
              <div className="lg:col-span-4">
                <label className="block text-xs font-semibold mb-1">
                  Subconta bancária movimentável (Classe 4)
                </label>
                <select
                  value={bankAccountId}
                  onChange={(e) => setBankAccountId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs bg-white"
                >
                  {bankAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-5">
                <label className="block text-xs font-semibold mb-1">
                  Ficheiro do extracto (colunas: data, descricao, referencia, valor)
                </label>
                <FilePicker
                  accept=".csv,.xlsx,.txt"
                  required
                  file={bankFile}
                  onChange={setBankFile}
                  ariaLabel="Seleccionar extracto bancário"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !bankFile}
                className="lg:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-4 py-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" />
                {busy ? "A reconciliar..." : "Importar e reconciliar"}
              </button>
            </div>
          </form>

          {latestStatement ? (
            <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-[#ECE8DF] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <strong>{latestStatement.fileName}</strong> ·{" "}
                  <span className="text-emerald-800">{latestStatement.matchedCount} correspondidos</span> ·{" "}
                  <span className="text-sky-800">{latestStatement.likelyCount} prováveis</span> ·{" "}
                  <span className="text-rose-800">{latestStatement.discrepancyCount} divergências</span> ·{" "}
                  <span className="text-amber-800">{latestStatement.unmatchedCount} sem correspondência</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[#5A6578]">Contrapartida padrão p/ rascunho:</span>
                  <select
                    value={contraAccountId}
                    onChange={(e) => setContraAccountId(e.target.value)}
                    className="rounded border border-[#D8D3C8] px-2 py-1 text-xs bg-white max-w-[220px]"
                  >
                    {accounts.slice(0, 250).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF8F2] text-[11px] uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                    <tr>
                      <th className="px-4 py-2.5">Data</th>
                      <th className="px-3 py-2.5">Descrição / Explicação</th>
                      <th className="px-3 py-2.5 text-right">Montante</th>
                      <th className="px-3 py-2.5">Estado</th>
                      <th className="px-3 py-2.5">Contrapartida (linha)</th>
                      <th className="px-4 py-2.5 text-right">Acção controlada</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE8DF]">
                    {(latestStatement.lines ?? []).map((l: any) => {
                      const badge = BANK_MATCH_LABELS[l.matchStatus] ?? {
                        label: l.matchStatus,
                        cls: "bg-slate-100 text-slate-700 border-slate-200",
                      };
                      const needsContra =
                        l.matchStatus === "UNMATCHED" || l.matchStatus === "DISCREPANCY";
                      return (
                        <tr key={l.id}>
                          <td className="px-4 py-2.5 whitespace-nowrap">{formatDateAO(l.txDate)}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-[#17243A] flex flex-wrap items-center gap-1.5">
                              <span>{l.description}</span>
                              {l.bankProfile && l.bankProfile !== "GENERIC" ? (
                                <span className="rounded bg-[#17243A]/10 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-[#17243A]">
                                  {l.bankProfile}
                                </span>
                              ) : null}
                              {l.autoClassification && l.autoClassification !== "STANDARD" ? (
                                <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900">
                                  {l.autoClassification === "BANK_COMMISSION"
                                    ? "Comissão bancária (75.2.27)"
                                    : l.autoClassification === "STAMP_DUTY"
                                    ? "Imposto de Selo (75.3.1)"
                                    : l.autoClassification === "TAX_PAYMENT_AGT"
                                    ? "RUPE / AGT"
                                    : l.autoClassification === "PAYROLL_TRANSFER"
                                    ? "Salários (36.1.2)"
                                    : l.autoClassification}
                                </span>
                              ) : null}
                              {Array.isArray(l.matchedEntryIdsJson) && l.matchedEntryIdsJson.length > 1 ? (
                                <span className="rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] font-semibold text-sky-900">
                                  1-para-{l.matchedEntryIdsJson.length}
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-[#5A6578] mt-0.5">
                              {l.matchExplanation}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                            {formatKz(l.amountMinor, { signed: true })}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 min-w-[230px]">
                            {needsContra ? (
                              <AccountCombobox
                                accounts={accounts}
                                companyId={companyId}
                                ariaLabel={`Contrapartida para linha ${l.lineNumber}`}
                                value={rowContraMap[l.id] ?? contraAccountId}
                                onChange={(val) =>
                                  setRowContraMap((prev) => ({
                                    ...prev,
                                    [l.id]: val,
                                  }))
                                }
                              />
                            ) : (
                              <span className="text-[#8A94A6]">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                            {l.matchStatus === "LIKELY" || l.matchStatus === "DISCREPANCY" ? (
                              <button
                                type="button"
                                onClick={() => resolveBankLine(l.id, "CONFIRM_MATCH")}
                                className="text-[#0E8A73] font-semibold hover:underline cursor-pointer"
                              >
                                Confirmar
                              </button>
                            ) : null}
                            {needsContra ? (
                              <button
                                type="button"
                                onClick={() => resolveBankLine(l.id, "CREATE_DRAFT")}
                                className="text-[#17243A] font-semibold hover:underline cursor-pointer"
                              >
                                Criar rascunho
                              </button>
                            ) : null}
                            {l.matchStatus !== "MATCHED" &&
                            l.matchStatus !== "IGNORED" &&
                            l.matchStatus !== "DRAFT_CREATED" ? (
                              <button
                                type="button"
                                onClick={() => resolveBankLine(l.id, "IGNORE")}
                                className="text-[#5A6578] hover:underline cursor-pointer"
                              >
                                Ignorar
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-8 text-center text-xs text-[#5A6578]">
              Ainda não existem extractos bancários importados para esta empresa.
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 2: SUGESTÕES EXPLICÁVEIS */}
      {tab === "suggestions" ? (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateRule}
            className="rounded-xl border border-[#E5E1D7] bg-white p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-semibold mb-1">
                Lançamento aprovado (POSTED) de origem
              </label>
              <select
                required
                value={ruleEntryId}
                onChange={(e) => setRuleEntryId(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs bg-white"
              >
                <option value="">Seleccione um lançamento publicado...</option>
                {entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    #{e.entryNumber} — {e.description}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Nome da regra</label>
              <input
                required
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="Ex.: Factura Energia ENDE"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Padrão (fornecedor / texto)</label>
              <input
                required
                value={rulePattern}
                onChange={(e) => setRulePattern(e.target.value)}
                placeholder="Ex.: ENDE"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-[#17243A] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Guardar regra reutilizável
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#5A6578]">
              Regras activas nesta empresa: <strong>{rules.length}</strong>
            </span>
            <button
              type="button"
              onClick={handleGenerateSuggestions}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5" /> Gerar sugestões para documentos por tratar
            </button>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-3">
            {suggestions.length === 0 ? (
              <p className="text-xs text-[#5A6578]">
                Sem sugestões pendentes de revisão. Crie regras a partir de lançamentos publicados e
                clique em «Gerar sugestões».
              </p>
            ) : (
              <>
                <div className="space-y-2">
                  {suggestions.map((s) => (
                    <label
                      key={s.id}
                      className="block rounded-lg border border-[#ECE8DF] bg-[#FAF8F2]/60 p-3 text-xs cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            checked={selectedSuggestions.includes(s.id)}
                            onChange={(e) =>
                              setSelectedSuggestions((prev) =>
                                e.target.checked
                                  ? [...prev, s.id]
                                  : prev.filter((x) => x !== s.id)
                              )
                            }
                            className="mt-1 accent-[#0E8A73]"
                          />
                          <div>
                            <div className="font-semibold text-[#17243A]">
                              {s.suggestedDescription}
                            </div>
                            <div className="text-[#4A576B] mt-0.5">{s.explanation}</div>
                            {(s.warningsJson ?? []).length > 0 ? (
                              <div className="text-amber-900 mt-1 flex items-center gap-1">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                {(s.warningsJson as string[]).join(" · ")}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono rounded bg-white border border-[#E5E1D7] px-2 py-0.5">
                          Conf. {s.confidenceScore}% · Risco {RISK_LABELS[s.riskLevel] ?? s.riskLevel}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>

                <div className="border-t border-[#ECE8DF] pt-3 space-y-2 text-xs">
                  <label className="inline-flex items-center gap-2 font-medium text-[#17243A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmedPreview}
                      onChange={(e) => setConfirmedPreview(e.target.checked)}
                      className="accent-[#17243A]"
                    />
                    <span>
                      Confirmo que revi linha a linha as sugestões seleccionadas ({selectedSuggestions.length}).
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!confirmedPreview || selectedSuggestions.length === 0}
                      onClick={() => handleReviewBatch("APPROVE_DRAFT")}
                      className="rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-3.5 py-2 font-semibold text-white cursor-pointer transition-colors"
                    >
                      Aprovar como Rascunho (DRAFT)
                    </button>
                    <button
                      type="button"
                      disabled={!confirmedPreview || selectedSuggestions.length === 0}
                      onClick={() => handleReviewBatch("APPROVE_POST")}
                      className="rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-3.5 py-2 font-semibold text-white cursor-pointer transition-colors"
                    >
                      Aprovar e Publicar (POSTED)
                    </button>
                    <button
                      type="button"
                      disabled={selectedSuggestions.length === 0}
                      onClick={() => handleReviewBatch("REJECT")}
                      className="rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:bg-slate-200 disabled:text-slate-600 disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed px-3.5 py-2 font-semibold text-rose-800 cursor-pointer transition-colors"
                    >
                      Rejeitar seleccionadas
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 3: EXCEPÇÕES EM LOTE */}
      {tab === "exceptions" && exceptions ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-2">
            <h3 className="font-semibold text-sm text-[#17243A]">
              Lançamentos sem documento associado ({exceptions.counts.entriesWithoutDocument})
            </h3>
            {exceptions.entriesWithoutDocument.length === 0 ? (
              <p className="text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5" /> Todos os lançamentos têm documento de origem.
              </p>
            ) : (
              <ul className="divide-y divide-[#ECE8DF]">
                {exceptions.entriesWithoutDocument.slice(0, 15).map((e: any) => (
                  <li key={e.id} className="py-1.5 flex justify-between gap-2">
                    <span>
                      <strong>#{e.entryNumber}</strong> — {e.description}
                    </span>
                    <span className="font-mono">{formatKz(e.totalDebitMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-2">
            <h3 className="font-semibold text-sm text-[#17243A]">
              Possíveis duplicados por rever ({exceptions.counts.unreviewedDuplicates})
            </h3>
            {exceptions.unreviewedDuplicates.length === 0 ? (
              <p className="text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5" /> Nenhum duplicado pendente de revisão.
              </p>
            ) : (
              <ul className="divide-y divide-[#ECE8DF]">
                {exceptions.unreviewedDuplicates.map((d: any) => (
                  <li key={d.id} className="py-1.5">
                    <strong>
                      {d.docType} {d.docNumber}
                    </strong>{" "}
                    — {d.duplicateReason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
