import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, BarChart3, Building2, FileUp, Plus } from "lucide-react";
import { getDb } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { formatDateTimeAO } from "@/lib/format";
import { getDashboardOverview } from "@/services/report-service";
import { StatusBadge } from "@/components/status-badge";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const resolution = await getSessionResolution();
  if (resolution.status !== "authenticated") {
    redirect(resolution.status === "anonymous" ? "/login" : "/login?reason=expired");
  }
  const { ctx } = resolution;
  const db = await getDb();
  const data = await getDashboardOverview(db, ctx);

  const firstName = ctx.user.name.trim().split(/\s+/)[0] || ctx.user.name;

  const summaryItems = [
    {
      label: "Documentos por tratar",
      sub: data.counts.docsToProcess > 0 ? "Acção pendente" : "Em dia",
      value: data.counts.docsToProcess,
      href: "/documentos?status=TO_PROCESS",
      accent: data.counts.docsToProcess > 0,
    },
    {
      label: "Lançamentos por rever",
      sub: data.counts.entriesAwaitingReview > 0 ? "Aguarda revisão" : "Sem pendências",
      value: data.counts.entriesAwaitingReview,
      href: "/lancamentos?status=SUBMITTED",
      accent: data.counts.entriesAwaitingReview > 0,
    },
    {
      label: "Tarefas abertas",
      sub: data.counts.overdueTasks > 0 ? `${data.counts.overdueTasks} em atraso` : "Dentro do prazo",
      value: data.counts.pendingTasks,
      href: "/tarefas?status=TODO",
      accent: data.counts.overdueTasks > 0,
    },
    {
      label: "Empresas activas",
      sub: `${data.counts.openPeriods} período(s) aberto(s)`,
      value: data.counts.activeCompanies,
      href: "/empresas",
      accent: false,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Cabeçalho de comando estilo SpaceX / Telemetria */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#DFE4EC] dark:border-[#1B2332]">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#525E70] dark:text-[#8B95A5]">
            Painel Operacional · {ctx.workspace.name}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-[#090D14] dark:text-white mt-1">
            Olá, {firstName}
          </h1>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <Link
            href="/documentos"
            className="col-span-2 sm:col-span-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-3.5 text-xs font-semibold text-white transition-colors"
          >
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            Enviar factura
          </Link>
          <Link
            href="/lancamentos"
            className="h-9 inline-flex items-center justify-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-3.5 text-xs font-medium text-[#090D14] dark:text-[#E2E8F0] transition-colors"
          >
            <Plus className="h-3.5 w-3.5 text-[#005288] dark:text-[#1D9BF0]" aria-hidden="true" />
            Novo lançamento
          </Link>
          <Link
            href="/relatorios"
            className="h-9 inline-flex items-center justify-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-3.5 text-xs font-medium text-[#090D14] dark:text-[#E2E8F0] transition-colors"
          >
            <BarChart3 className="h-3.5 w-3.5 text-[#525E70] dark:text-[#8B95A5]" aria-hidden="true" />
            Relatórios
          </Link>
        </div>
      </div>

      {/* Faixa de KPIs de telemetria (Layout 3 — cartões precisos de 1px) */}
      <section
        aria-label="Resumo do escritório"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
      >
        {summaryItems.map((item) => (
          <Link
            key={item.label}
            href={item.href}
            className="group rounded-lg border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] hover:border-[#005288]/50 dark:hover:border-[#1D9BF0]/50 px-4 py-4 transition-colors"
          >
            <p className="text-[11px] font-mono uppercase tracking-wider text-[#525E70] dark:text-[#8B95A5]">
              {item.label}
            </p>
            <p
              className={`text-3xl font-mono font-semibold tabular-nums mt-2 ${
                item.accent
                  ? "text-[#005288] dark:text-[#1D9BF0]"
                  : "text-[#090D14] dark:text-white"
              }`}
            >
              {item.value}
            </p>
            <p className="text-[11px] text-[#525E70] dark:text-[#8B95A5] mt-1.5 flex items-center justify-between">
              <span>{item.sub}</span>
              <ArrowRight
                className="h-3 w-3 opacity-0 group-hover:opacity-100 text-[#005288] dark:text-[#1D9BF0] transition-opacity"
                aria-hidden="true"
              />
            </p>
          </Link>
        ))}
      </section>

      {/* Tabela Full-Width: Empresas & Estado do Fecho Mensal */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-mono font-semibold uppercase tracking-widest text-[#525E70] dark:text-[#8B95A5]">
            Empresas &amp; Estado do Fecho
          </h2>
          <Link
            href="/empresas"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#005288] dark:text-[#38BDF8] hover:underline"
          >
            Gerir todas
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="rounded-lg border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] overflow-hidden">
          {data.companiesCloseStatus.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-3">
              <Building2 className="h-8 w-8 text-[#8B95A5] mx-auto" aria-hidden="true" />
              <p className="text-sm text-[#090D14] dark:text-white">
                Ainda não existem empresas criadas neste escritório.
              </p>
              <Link
                href="/empresas"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-4 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Criar primeira empresa
              </Link>
            </div>
          ) : (
            <>
              {/* Cartões limpos para telemóvel */}
              <div className="md:hidden divide-y divide-[#EEF1F6] dark:divide-[#161E2E]">
                {data.companiesCloseStatus.map((c) => {
                  const needsDocs = c.pendingDocs > 0;
                  const quickHref = needsDocs
                    ? `/documentos?companyId=${c.companyId}&status=TO_PROCESS`
                    : c.awaitingReview > 0
                    ? `/lancamentos?companyId=${c.companyId}`
                    : `/empresas/${c.companyId}`;
                  const quickLabel = needsDocs
                    ? "Tratar docs"
                    : c.awaitingReview > 0
                    ? "Rever lançamentos"
                    : "Abrir empresa";

                  return (
                    <div key={c.companyId} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={`/empresas/${c.companyId}`}
                            className="font-medium text-sm text-[#090D14] dark:text-white hover:text-[#005288] dark:hover:text-[#38BDF8] block truncate"
                          >
                            {c.companyName}
                          </Link>
                          <p className="text-xs text-[#525E70] dark:text-[#8B95A5] font-mono">
                            NIF {c.nif} · {c.currentPeriodName || "Sem período"}
                          </p>
                        </div>
                        <StatusBadge status={c.closeState} />
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-3 text-xs font-mono text-[#525E70] dark:text-[#8B95A5] tabular-nums">
                          <span>Docs: {c.pendingDocs}</span>
                          <span>Rever: {c.awaitingReview}</span>
                        </div>
                        <Link
                          href={quickHref}
                          className="min-h-[34px] inline-flex items-center rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#101521] hover:border-[#005288] dark:hover:border-[#1D9BF0] px-3 py-1 text-xs font-medium text-[#005288] dark:text-[#7DD3FC]"
                        >
                          {quickLabel}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Tabela desktop full-width estilo telemetria */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-[#DFE4EC] dark:border-[#1B2332] bg-[#F4F6F9] dark:bg-[#080B12] text-[11px] font-mono uppercase tracking-wider text-[#525E70] dark:text-[#8B95A5]">
                      <th className="px-5 py-3 font-medium">Empresa</th>
                      <th className="px-4 py-3 font-medium">NIF</th>
                      <th className="px-4 py-3 font-medium">Período Activo</th>
                      <th className="px-4 py-3 text-center font-medium">Docs</th>
                      <th className="px-4 py-3 text-center font-medium">Por Rever</th>
                      <th className="px-4 py-3 font-medium">Estado</th>
                      <th className="px-5 py-3 text-right font-medium">Acção rápida</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F6] dark:divide-[#161E2E]">
                    {data.companiesCloseStatus.map((c) => {
                      const needsDocs = c.pendingDocs > 0;
                      const quickHref = needsDocs
                        ? `/documentos?companyId=${c.companyId}&status=TO_PROCESS`
                        : c.awaitingReview > 0
                        ? `/lancamentos?companyId=${c.companyId}`
                        : `/empresas/${c.companyId}`;
                      const quickLabel = needsDocs
                        ? "Tratar docs"
                        : c.awaitingReview > 0
                        ? "Rever lançamentos"
                        : "Abrir";

                      return (
                        <tr
                          key={c.companyId}
                          className="hover:bg-[#F4F6F9] dark:hover:bg-[#111622] transition-colors"
                        >
                          <td className="px-5 py-3.5">
                            <Link
                              href={`/empresas/${c.companyId}`}
                              className="font-medium text-[#090D14] dark:text-white hover:text-[#005288] dark:hover:text-[#38BDF8]"
                            >
                              {c.companyName}
                            </Link>
                          </td>
                          <td className="px-4 py-3.5 text-xs font-mono text-[#525E70] dark:text-[#8B95A5] whitespace-nowrap">
                            {c.nif}
                          </td>
                          <td className="px-4 py-3.5 text-xs text-[#2C3645] dark:text-[#CBD5E1] whitespace-nowrap">
                            {c.currentPeriodName || "—"}
                          </td>
                          <td className="px-4 py-3.5 text-center text-xs font-mono tabular-nums text-[#2C3645] dark:text-[#CBD5E1]">
                            {c.pendingDocs}
                          </td>
                          <td className="px-4 py-3.5 text-center text-xs font-mono tabular-nums text-[#2C3645] dark:text-[#CBD5E1]">
                            {c.awaitingReview}
                          </td>
                          <td className="px-4 py-3.5">
                            <StatusBadge status={c.closeState} />
                          </td>
                          <td className="px-5 py-3.5 text-right whitespace-nowrap">
                            <Link
                              href={quickHref}
                              className="inline-flex items-center gap-1 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#E6F0F8] dark:hover:bg-[#1D9BF0]/15 hover:border-[#005288]/50 dark:hover:border-[#1D9BF0]/50 hover:text-[#005288] dark:hover:text-[#7DD3FC] px-3 py-1 text-xs font-medium text-[#2C3645] dark:text-[#CBD5E1] transition-colors"
                            >
                              {quickLabel}
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Registo de telemetria / actividade recente */}
      {data.recentActivity.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-mono font-semibold uppercase tracking-widest text-[#525E70] dark:text-[#8B95A5]">
              Trilho de Auditoria Recente
            </h2>
            <Link
              href="/relatorios?tab=audit"
              className="text-xs font-medium text-[#005288] dark:text-[#38BDF8] hover:underline"
            >
              Ver histórico completo
            </Link>
          </div>
          <div className="rounded-lg border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] divide-y divide-[#EEF1F6] dark:divide-[#161E2E]">
            {data.recentActivity.slice(0, 6).map((log) => (
              <div
                key={log.id}
                className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="text-[#2C3645] dark:text-[#E2E8F0]">{log.summary}</span>
                <span className="text-[#525E70] dark:text-[#8B95A5] font-mono shrink-0">
                  {log.actorName} · {formatDateTimeAO(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
