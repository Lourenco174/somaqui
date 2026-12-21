"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileBarChart2,
  Link2,
  MessageCircle,
  Rocket,
  TrendingUp,
} from "lucide-react";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import { formatKz } from "@/lib/money";
import { pickDefaultPeriod } from "@/lib/periods";

type TabId = "calendario" | "rentabilidade" | "executivo" | "portal" | "onboarding";

function EscritorioInner() {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") as TabId | null;
  const [tab, setTab] = useState<TabId>(
    initialTab && ["calendario", "rentabilidade", "executivo", "portal", "onboarding"].includes(initialTab)
      ? initialTab
      : "calendario"
  );

  useEffect(() => {
    const urlTab = searchParams.get("tab") as TabId | null;
    if (urlTab && ["calendario", "rentabilidade", "executivo", "portal", "onboarding"].includes(urlTab)) {
      setTab(urlTab);
    }
  }, [searchParams]);
  const [companies, setCompanies] = useState<any[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [periods, setPeriods] = useState<any[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [fiscalYear, setFiscalYear] = useState(new Date().getFullYear());

  const [calData, setCalData] = useState<any>(null);
  const [execData, setExecData] = useState<any>(null);
  const [portalLinks, setPortalLinks] = useState<any[]>([]);
  const [newPortalUrl, setNewPortalUrl] = useState<{ portalPath: string; whatsappShareUrl: string } | null>(null);
  const [waPhone, setWaPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Onboarding 5 minutos
  const [onbForm, setOnbForm] = useState({
    name: "",
    nif: "",
    province: "Luanda",
    regimeIva: "GERAL",
    regimeImpostoIndustrial: "GERAL",
    whatsappPhone: "",
  });
  const [onbResult, setOnbResult] = useState<any>(null);

  useEffect(() => {
    const urlCid =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("companyId") ?? ""
        : "";
    fetch("/api/companies", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const list = d.companies ?? [];
        setCompanies(list);
        if (list.length > 0) {
          const chosen = (urlCid && list.some((c: any) => c.id === urlCid) && urlCid) || list[0].id;
          setCompanyId(chosen);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setCompanyId(nextId);
      setCalData(null);
      setExecData(null);
      setPortalLinks([]);
      setNewPortalUrl(null);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, []);

  useEffect(() => {
    if (!companyId) return;
    fetch(`/api/periods?companyId=${companyId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const list = d.periods ?? [];
        setPeriods(list);
        setPeriodId(pickDefaultPeriod(list)?.id ?? "");
      })
      .catch(() => {});
  }, [companyId]);

  async function loadTab() {
    setErr(null);
    if (tab === "calendario" || tab === "rentabilidade") {
      const qs = new URLSearchParams({ fiscalYear: String(fiscalYear) });
      if (companyId && tab === "calendario") qs.set("companyId", companyId);
      const r = await fetch(`/api/fiscal/calendar?${qs.toString()}`, { cache: "no-store" });
      if (r.ok) setCalData(await r.json());
    } else if (tab === "executivo" && companyId) {
      const qs = new URLSearchParams({ companyId });
      if (periodId) qs.set("periodId", periodId);
      const r = await fetch(`/api/reports/executive?${qs}`, { cache: "no-store" });
      if (r.ok) setExecData(await r.json());
    } else if (tab === "portal" && companyId) {
      const r = await fetch(`/api/portal/links?companyId=${companyId}`, { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        setPortalLinks(j.links ?? []);
      }
    }
  }

  useEffect(() => {
    loadTab();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, companyId, periodId, fiscalYear]);

  async function handleGenerateCalendar() {
    if (!companyId) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/fiscal/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, fiscalYear }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Erro ao gerar calendário.");
      if (j.calendar) {
        setCalData(j.calendar);
      }
      setMsg(
        j.insertedCount > 0
          ? `Calendário fiscal ${fiscalYear} gerado (${j.insertedCount} novas obrigações conforme regime da empresa).`
          : `Calendário fiscal ${fiscalYear} já actualizado (${j.calendar?.obligations?.length ?? j.totalTemplates} obrigações).`
      );
      await loadTab();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateObligation(obligationId: string, patch: Record<string, unknown>) {
    const res = await fetch("/api/fiscal/calendar", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ obligationId, ...patch }),
    });
    if (res.ok) await loadTab();
  }

  async function handleCreatePortalLink(e: React.FormEvent) {
    e.preventDefault();
    if (!companyId) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/portal/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, whatsappPhone: waPhone }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Erro ao emitir link do portal.");
      setNewPortalUrl({ portalPath: j.portalPath, whatsappShareUrl: j.whatsappShareUrl });
      setMsg("Link seguro do Portal do Empresário criado! Partilhe directamente por WhatsApp.");
      await loadTab();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRunOnboarding5Min(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      // Passo 1: Criar empresa com PGCA + subcontas fiscais 2026
      const cRes = await fetch("/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: onbForm.name,
          nif: onbForm.nif,
          province: onbForm.province,
          regimeIva: onbForm.regimeIva,
          regimeImpostoIndustrial: onbForm.regimeImpostoIndustrial,
          provisionFiscalSubaccounts: true,
        }),
      });
      const cJson = await cRes.json();
      if (!cRes.ok) throw new Error(cJson.error || "Erro ao criar empresa.");
      const newCompanyId = cJson.company.id;

      // Passo 2: Gerar calendário fiscal anual
      const calRes = await fetch("/api/fiscal/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: newCompanyId, fiscalYear }),
      });
      const calJson = await calRes.json();

      // Passo 3: Emitir link do Portal do Cliente + WhatsApp
      const pRes = await fetch("/api/portal/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: newCompanyId, whatsappPhone: onbForm.whatsappPhone }),
      });
      const pJson = await pRes.json();

      setOnbResult({
        company: cJson.company,
        obligationsCreated: calJson.insertedCount ?? 0,
        portalPath: pJson.portalPath,
        whatsappShareUrl: pJson.whatsappShareUrl,
      });
      setMsg(`Empresa "${cJson.company.name}" pronta a operar em menos de 1 minuto!`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
            Gestão do Escritório, Portal Cliente &amp; Consultoria
          </h1>
          <p className="text-sm text-[#5A6578] mt-1">
            Calendário Fiscal Angolano Vivo, Rentabilidade por Cliente, Relatório Executivo em 1 Clique,
            Portal do Empresário (WhatsApp) e Onboarding em 5 Minutos.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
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
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-[#E5E1D7] pb-2">
        {(
          [
            ["calendario", "Calendário Fiscal Vivo", Calendar],
            ["rentabilidade", "Rentabilidade & SLA", TrendingUp],
            ["executivo", "Relatório Executivo 1-Clique", FileBarChart2],
            ["portal", "Portal Cliente & WhatsApp", Link2],
            ["onboarding", "Onboarding 5 Minutos", Rocket],
          ] as Array<[TabId, string, React.ElementType]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              setMsg(null);
              setErr(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer ${
              tab === id
                ? "bg-[#17243A] text-white"
                : "bg-white border border-[#E5E1D7] text-[#4A576B] hover:bg-[#FAF8F2]"
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {msg ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950">
          {msg}
        </div>
      ) : null}
      {err ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-950">
          {err}
        </div>
      ) : null}

      {/* TAB 1: CALENDÁRIO FISCAL VIVO */}
      {tab === "calendario" ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#5A6578]">
              Gera automaticamente todas as obrigações mensais e anuais (DP IVA, IRT, INSS, Retenções,
              Inventários 15 Fev, Mod. 2 Fev, IS/IP Mar, SAF-T 10 Abr, Mod. 1 Maio, Provisório 2% Jul/Ago).
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={fiscalYear}
                onChange={(e) => setFiscalYear(Number(e.target.value))}
                className="w-24 rounded-lg border border-[#DCD6C8] px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={busy || !companyId}
                onClick={handleGenerateCalendar}
                className="rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 text-white px-3.5 py-2 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors"
              >
                Gerar Calendário {fiscalYear} p/ Empresa
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#FAF8F2] border-b border-[#E5E1D7] text-[#5A6578]">
                <tr>
                  <th className="px-3 py-2 text-left whitespace-nowrap">Prazo AGT</th>
                  <th className="px-3 py-2 text-left">Empresa</th>
                  <th className="px-3 py-2 text-left">Obrigação</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">Tempo</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">Estado</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">Acções</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8DF]">
                {(calData?.obligations ?? []).slice(0, 60).map((ob: any) => (
                  <tr key={ob.id}>
                    <td className="px-3 py-2 font-mono whitespace-nowrap">
                      <span className={ob.isOverdue ? "text-rose-700 font-bold" : ""}>
                        {ob.effectiveDueDate}
                      </span>
                      {ob.extendedDueDate ? (
                        <div className="text-[10px] text-sky-700 whitespace-nowrap">Prorrog. AGT</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 font-medium">{ob.companyName}</td>
                    <td className="px-3 py-2">
                      <div>{ob.title}</div>
                      <div className="text-[11px] text-[#5A6578]">{ob.legalBasis}</div>
                    </td>
                    <td className="px-3 py-2 text-center font-mono tabular-nums whitespace-nowrap">{ob.timeSpentMinutes} min</td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          ob.status === "SUBMITTED"
                            ? "bg-emerald-50 text-emerald-800"
                            : ob.isOverdue
                            ? "bg-rose-50 text-rose-800"
                            : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {ob.status === "SUBMITTED" ? "Submetida" : ob.isOverdue ? "Em atraso" : "Pendente"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleUpdateObligation(ob.id, { addMinutes: 30 })}
                        className="rounded border border-[#DCD6C8] px-2 py-1 hover:bg-[#FAF8F2] cursor-pointer"
                      >
                        <Clock className="inline h-3 w-3 mr-0.5" aria-hidden="true" />
                        +30m
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const newDate = window.prompt(
                            "Nova data de prazo por prorrogação oficial AGT (AAAA-MM-DD):",
                            ob.extendedDueDate || ob.dueDate
                          );
                          if (newDate && /^\d{4}-\d{2}-\d{2}$/.test(newDate.trim())) {
                            handleUpdateObligation(ob.id, {
                              extendedDueDate: newDate.trim(),
                              extensionNote: "Prorrogação oficial AGT",
                            });
                          }
                        }}
                        className="rounded border border-sky-300 text-sky-900 px-2 py-1 hover:bg-sky-50 cursor-pointer"
                      >
                        Prorrogar AGT
                      </button>
                      {ob.status !== "SUBMITTED" ? (
                        <button
                          type="button"
                          onClick={() => handleUpdateObligation(ob.id, { status: "SUBMITTED" })}
                          className="rounded bg-[#17243A] text-white px-2 py-1 cursor-pointer"
                        >
                          Concluir
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* TAB 2: RENTABILIDADE */}
      {tab === "rentabilidade" ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#FAF8F2] border-b border-[#E5E1D7] text-[#5A6578]">
              <tr>
                <th className="px-3 py-2.5 text-left">Empresa-Cliente</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Avença Mensal</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">Obrigações Concluídas</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Horas Gastas</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Rentabilidade (Kz/hora)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECE8DF]">
              {(calData?.profitability ?? []).map((p: any) => (
                <tr key={p.companyId}>
                  <td className="px-3 py-2.5 font-medium">
                    {p.companyName} <span className="font-mono text-[#5A6578]">({p.nif})</span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    <span>{formatKz(p.monthlyRetainerMinor)}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        const raw = window.prompt(
                          `Definir avença mensal (Kz) para ${p.companyName}:`,
                          String(Math.round(p.monthlyRetainerMinor / 100))
                        );
                        if (raw === null) return;
                        const minor = Math.round((Number(raw.replace(",", ".")) || 0) * 100);
                        const res = await fetch(`/api/companies/${p.companyId}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ monthlyRetainerMinor: minor }),
                        });
                        if (res.ok) {
                          setMsg(`Avença mensal de ${p.companyName} actualizada para ${formatKz(minor)}.`);
                          await loadTab();
                        }
                      }}
                      className="ml-2 text-[11px] text-[#0F967D] hover:underline font-sans cursor-pointer"
                    >
                      Editar
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    {p.completedObligations} / {p.totalObligations}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">{p.totalHours} h</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap font-semibold text-[#0F967D]">
                    {p.effectiveHourlyRateMinor !== null ? formatKz(p.effectiveHourlyRateMinor) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* TAB 3: RELATÓRIO EXECUTIVO 1-CLIQUE */}
      {tab === "executivo" && execData ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#17243A]">
                  Relatório Executivo Consultivo — {execData.company.name} ({execData.periodLabel})
                </h2>
                <p className="text-xs text-[#5A6578]">
                  Com marca do escritório ({execData.officeName}), indicadores de gestão e 3 recomendações práticas.
                </p>
              </div>
              <a
                href={`/api/reports/executive?companyId=${companyId}${periodId ? `&periodId=${periodId}` : ""}&format=pdf`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] text-white px-4 py-2 text-xs font-medium"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Descarregar Relatório Executivo PDF
              </a>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-[#FAF8F2] p-3">
                <div className="text-[#5A6578]">EBITDA</div>
                <div className="text-base font-bold mt-0.5">{formatKz(execData.kpis.ebitdaMinor)}</div>
              </div>
              <div className="rounded-lg bg-[#FAF8F2] p-3">
                <div className="text-[#5A6578]">Margem Líquida</div>
                <div className="text-base font-bold mt-0.5">{execData.kpis.margemLiquidaPct}%</div>
              </div>
              <div className="rounded-lg bg-[#FAF8F2] p-3">
                <div className="text-[#5A6578]">Liquidez Corrente</div>
                <div className="text-base font-bold mt-0.5">
                  {execData.kpis.liquidezCorrente !== null ? execData.kpis.liquidezCorrente.toFixed(2) : "N/A"}
                </div>
              </div>
              <div className="rounded-lg bg-[#FAF8F2] p-3">
                <div className="text-[#5A6578]">PMR / PMP</div>
                <div className="text-base font-bold mt-0.5">
                  {execData.kpis.pmrDays ?? "—"}d / {execData.kpis.pmpDays}d
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#5A6578]">
                3 Recomendações Práticas Geradas
              </div>
              {execData.recommendations.map((rec: string, i: number) => (
                <div key={i} className="rounded-lg border border-[#ECE8DF] bg-[#FAF8F2] p-3 text-xs">
                  <strong>{i + 1}.</strong> {rec}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 4: PORTAL DO CLIENTE & WHATSAPP */}
      {tab === "portal" ? (
        <div className="space-y-4">
          <form onSubmit={handleCreatePortalLink} className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold">Emitir Link Seguro do Portal do Empresário + WhatsApp</h2>
            <p className="text-xs text-[#5A6578]">
              O cliente vê saldo de caixa, contas a receber/pagar, previsão de IVA/IRT/INSS e envia fotos de facturas sem precisar de formação ERP.
            </p>
            <div className="flex flex-wrap gap-2 text-xs">
              <input
                value={waPhone}
                onChange={(e) => setWaPhone(e.target.value)}
                placeholder="WhatsApp do empresário (ex.: +244923000000)"
                className="rounded-lg border border-[#DCD6C8] px-3 py-2 w-72"
              />
              <button
                type="submit"
                disabled={busy || !companyId}
                className="rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 text-white px-4 py-2 font-medium cursor-pointer whitespace-nowrap transition-colors"
              >
                Gerar link seguro do Portal
              </button>
            </div>
            {newPortalUrl ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs space-y-2">
                <div className="font-semibold text-emerald-950">Link pronto (guarde agora):</div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={newPortalUrl.portalPath}
                    target="_blank"
                    className="inline-flex items-center gap-1 rounded-lg bg-white border border-emerald-300 px-3 py-1.5 font-medium text-emerald-900"
                  >
                    Abrir Portal do Cliente
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  <a
                    href={newPortalUrl.whatsappShareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#25D366] text-white px-3 py-1.5 font-medium"
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Enviar por WhatsApp
                  </a>
                </div>
              </div>
            ) : null}
          </form>

          {portalLinks.length > 0 ? (
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-2 text-xs">
              <div className="font-semibold">Links activos emitidos para esta empresa ({portalLinks.length})</div>
              {portalLinks.map((l) => (
                <div key={l.id} className="flex items-center justify-between border-b border-[#ECE8DF] py-1.5">
                  <span>
                    {l.label} {l.whatsappPhone ? `· ${l.whatsappPhone}` : ""}
                  </span>
                  <span className="text-[#5A6578]">
                    Expira em {String(l.expiresAt).slice(0, 10)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 5: ONBOARDING EM 5 MINUTOS */}
      {tab === "onboarding" ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[#17243A]">
              Assistente de Onboarding em 5 Minutos (Nova Empresa-Cliente)
            </h2>
            <p className="text-xs text-[#5A6578]">
              Num só clique cria a empresa com PGCA completo + subcontas fiscais 2026, gera o Calendário Fiscal Vivo anual e emite o Portal do Cliente pronto para WhatsApp.
            </p>
          </div>
          <form onSubmit={handleRunOnboarding5Min} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <input
              required
              placeholder="Denominação social"
              value={onbForm.name}
              onChange={(e) => setOnbForm({ ...onbForm, name: e.target.value })}
              className="rounded-lg border border-[#DCD6C8] px-3 py-2"
            />
            <input
              required
              placeholder="NIF Angolano (10 dígitos ou BI)"
              value={onbForm.nif}
              onChange={(e) => setOnbForm({ ...onbForm, nif: e.target.value })}
              className="rounded-lg border border-[#DCD6C8] px-3 py-2 font-mono"
            />
            <input
              placeholder="Província (ex.: Luanda ou Cabinda)"
              value={onbForm.province}
              onChange={(e) => setOnbForm({ ...onbForm, province: e.target.value })}
              className="rounded-lg border border-[#DCD6C8] px-3 py-2"
            />
            <select
              value={onbForm.regimeIva}
              onChange={(e) => setOnbForm({ ...onbForm, regimeIva: e.target.value })}
              className="rounded-lg border border-[#DCD6C8] px-3 py-2"
            >
              <option value="GERAL">IVA Regime Geral</option>
              <option value="SIMPLIFICADO">IVA Regime Simplificado</option>
              <option value="EXCLUSAO">IVA Regime de Exclusão</option>
            </select>
            <select
              value={onbForm.regimeImpostoIndustrial}
              onChange={(e) => setOnbForm({ ...onbForm, regimeImpostoIndustrial: e.target.value })}
              className="rounded-lg border border-[#DCD6C8] px-3 py-2"
            >
              <option value="GERAL">Imposto Industrial Geral (25%)</option>
              <option value="SIMPLIFICADO">Imposto Industrial Simplificado</option>
              <option value="AGRICOLA_PESCAS">Agrícola / Pescas (10%)</option>
            </select>
            <input
              placeholder="WhatsApp empresário (+244...)"
              value={onbForm.whatsappPhone}
              onChange={(e) => setOnbForm({ ...onbForm, whatsappPhone: e.target.value })}
              className="rounded-lg border border-[#DCD6C8] px-3 py-2"
            />
            <div className="sm:col-span-2 lg:col-span-3">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 text-white px-4 py-2 font-semibold cursor-pointer transition-colors"
              >
                <Rocket className="h-4 w-4" aria-hidden="true" />
                Activar Empresa Completa + Calendário + Portal Cliente
              </button>
            </div>
          </form>

          {onbResult ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs space-y-2">
              <div className="font-semibold text-emerald-950 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                Onboarding concluído para {onbResult.company.name}!
              </div>
              <div>
                • PGCA + subcontas fiscais 2026 provisionados · {onbResult.obligationsCreated} obrigações fiscais criadas no calendário.
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  href="/migracao"
                  className="rounded-lg bg-[#17243A] text-white px-3 py-1.5 font-medium"
                >
                  Passo seguinte: Importar Saldos / SAF-T Primavera ou Contas Cloud
                </Link>
                {onbResult.portalPath ? (
                  <Link
                    href={onbResult.portalPath}
                    target="_blank"
                    className="rounded-lg bg-white border border-emerald-300 px-3 py-1.5 font-medium text-emerald-900"
                  >
                    Abrir Portal do Empresário
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default function EscritorioPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar Escritório &amp; Prazos...</div>}>
      <EscritorioInner />
    </Suspense>
  );
}
