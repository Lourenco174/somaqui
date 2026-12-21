import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  CalendarCheck2,
  FileUp,
  Landmark,
  Plus,
} from "lucide-react";
import { getDb } from "@/db";
import type { AuthContext } from "@/lib/auth";
import { formatDateTimeAO } from "@/lib/format";
import { getDashboardOverview } from "@/services/report-service";
import { StatusBadge } from "@/components/status-badge";

export async function DashboardOverview({ ctx }: { ctx: AuthContext }) {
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
      sub:
        data.counts.overdueTasks > 0
          ? `${data.counts.overdueTasks} em atraso`
          : "Dentro do prazo",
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
      {/* Cabeçalho de comando */}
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
            Mapas &amp; Balancete
          </Link>
          <Link
            href="/fecho?tab=anual"
            className="h-9 inline-flex items-center justify-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-3.5 text-xs font-medium text-[#090D14] dark:text-[#E2E8F0] transition-colors"
          >
            <CalendarCheck2 className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
            Fecho Anual
          </Link>
        </div>
      </div>

      {/* Faixa de KPIs */}
      <section aria-label="Resumo do escritório" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {summaryItems.map((item) => (
          <Link
            key={item.label}
            href={item.href}
            className="group flex flex-col justify-between rounded-lg border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] hover:border-[#005288]/50 dark:hover:border-[#1D9BF0]/50 px-4 py-4 transition-colors"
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

      {/* Mapa Explícito das Áreas do Contabilista */}
      <section aria-label="Mapa explícito de áreas" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-mono font-semibold uppercase tracking-widest text-[#525E70] dark:text-[#8B95A5]">
            Onde encontrar cada função — Acesso directo em 1 clique
          </h2>
          <span className="text-[11px] text-[#5F6368] dark:text-[#8B95A5]">
            Dica: prima <kbd className="rounded border border-[#DADCE0] dark:border-[#1E2738] px-1.5 py-0.5 font-mono text-[10px]">Ctrl K</kbd> para pesquisar qualquer mapa ou empresa
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[
            {
              title: "1. Contabilidade Diária",
              subtitle: "Entrada de documentos, lançamentos e conciliação bancária",
              Icon: BookOpen,
              links: [
                { label: "Facturas & Cofre OCR", href: "/documentos" },
                { label: "Lançamentos & Grelha Rápida", href: "/lancamentos" },
                { label: "Extractos Bancários", href: "/reconciliacao" },
                { label: "Importar Excel / SAF-T", href: "/migracao" },
              ],
            },
            {
              title: "2. Impostos & Folha (AGT)",
              subtitle: "Apuramento mensal e anual das obrigações angolanas",
              Icon: Landmark,
              links: [
                { label: "DP IVA (Modelo 7)", href: "/fiscalidade?tab=iva" },
                { label: "Folha Salarial (IRT + INSS)", href: "/fiscalidade?tab=folha" },
                { label: "Retenções 6,5% / IP / IAC", href: "/fiscalidade?tab=retencoes" },
                { label: "Imposto Industrial (Mod. 1)", href: "/fiscalidade?tab=industrial" },
                { label: "Activos Fixos & Inventários", href: "/fiscalidade?tab=activos" },
              ],
            },
            {
              title: "3. Mapas, Relatórios & Fechos",
              subtitle: "Demonstrações financeiras, SAF-T e encerramento mensal ou anual",
              Icon: CalendarCheck2,
              links: [
                { label: "Balancete, Razão & Diário", href: "/relatorios?tab=trial-balance" },
                { label: "Balanço, DR & Fluxos (PGCA)", href: "/relatorios?tab=financial-statements" },
                { label: "Notas às Contas Automáticas", href: "/relatorios?tab=financial-statements&kind=notes" },
                { label: "Normas Internacionais (IAS/IFRS)", href: "/relatorios?tab=ifrs" },
                { label: "Piloto Automático Mensal", href: "/fecho?tab=mensal#autopilot" },
                { label: "Validar & Exportar SAF-T AO", href: "/relatorios?tab=saft" },
                { label: "Fecho Mensal", href: "/fecho?tab=mensal" },
                { label: "Fecho Anual (6/7→88→81)", href: "/fecho?tab=anual" },
              ],
            },
            {
              title: "4. Empresas & Gestão do Escritório",
              subtitle: "Cadastro fiscal, planos de contas, prazos e portal do cliente",
              Icon: Building2,
              links: [
                { label: "Empresas, Plano de Contas & Períodos", href: "/empresas" },
                { label: "Calendário Fiscal AGT", href: "/escritorio?tab=calendario" },
                { label: "Portal Cliente (WhatsApp)", href: "/escritorio?tab=portal" },
                { label: "Tarefas & Equipa", href: "/tarefas" },
                { label: "Assistente de Auditoria (IA)", href: "/copilot" },
              ],
            },
          ].map((area) => {
            const Icon = area.Icon;
            return (
              <div
                key={area.title}
                className="rounded-lg border border-[#DADCE0] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-4 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-[#E8F0FE] dark:bg-[#1D9BF0]/15 text-[#1A73E8] dark:text-[#7DD3FC] inline-flex items-center justify-center shrink-0">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#202124] dark:text-white">{area.title}</h3>
                    <p className="text-xs text-[#5F6368] dark:text-[#8B95A5]">{area.subtitle}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {area.links.map((lnk) => (
                    <Link
                      key={lnk.href}
                      href={lnk.href}
                      className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] dark:border-[#1E2738] bg-[#F8F9FA] dark:bg-[#101521] hover:bg-[#E8F0FE] dark:hover:bg-[#1D9BF0]/15 hover:border-[#1A73E8]/50 hover:text-[#1A73E8] dark:hover:text-[#7DD3FC] px-3 py-1 text-xs font-medium text-[#202124] dark:text-[#E2E8F0] transition-colors"
                    >
                      <span>{lnk.label}</span>
                      <ArrowRight className="h-3 w-3 opacity-60" aria-hidden="true" />
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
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
                            <div className="inline-flex items-center gap-1.5">
                              <Link
                                href={`/documentos?companyId=${c.companyId}`}
                                className="inline-flex items-center rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-2.5 py-1 text-[11px] font-medium text-[#525E70] dark:text-[#CBD5E1]"
                              >
                                Docs
                              </Link>
                              <Link
                                href={`/lancamentos?companyId=${c.companyId}`}
                                className="inline-flex items-center rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-2.5 py-1 text-[11px] font-medium text-[#525E70] dark:text-[#CBD5E1]"
                              >
                                Lançar
                              </Link>
                              <Link
                                href={`/relatorios?companyId=${c.companyId}`}
                                className="inline-flex items-center rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-2.5 py-1 text-[11px] font-medium text-[#525E70] dark:text-[#CBD5E1]"
                              >
                                Mapas
                              </Link>
                              <Link
                                href={`/fecho?tab=anual&companyId=${c.companyId}`}
                                className="inline-flex items-center rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-2.5 py-1 text-[11px] font-medium text-[#525E70] dark:text-[#CBD5E1]"
                              >
                                Fecho Anual
                              </Link>
                              <Link
                                href={quickHref}
                                className="inline-flex items-center gap-1 rounded-md border border-[#1A73E8]/30 bg-[#E8F0FE] dark:bg-[#1D9BF0]/15 hover:bg-[#D2E3FC] px-3 py-1 text-xs font-medium text-[#1A73E8] dark:text-[#7DD3FC] transition-colors"
                              >
                                {quickLabel}
                              </Link>
                            </div>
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

      {/* Actividade recente */}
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
