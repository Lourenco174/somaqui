import React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  CheckSquare,
  Clock,
  FileText,
  History,
  Plus,
} from "lucide-react";
import { getDb } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { getDashboardOverview } from "@/services/report-service";
import { StatusBadge } from "@/components/status-badge";
import { QuickSearchBar } from "@/components/quick-search-bar";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const resolution = await getSessionResolution();
  if (resolution.status !== "authenticated") {
    redirect(resolution.status === "anonymous" ? "/login" : "/login?reason=expired");
  }
  const { ctx } = resolution;
  const db = await getDb();
  const data = await getDashboardOverview(db, ctx);

  const priorityCards = [
    {
      title: "Documentos por tratar",
      value: data.counts.docsToProcess,
      sub:
        data.counts.docsDuplicates > 0
          ? `${data.counts.docsDuplicates} possível(is) duplicado(s) para revisão`
          : "Caixa de entrada sem duplicados pendentes",
      href: "/documentos?status=TO_PROCESS",
      Icon: FileText,
      highlight: data.counts.docsToProcess > 0,
    },
    {
      title: "Tarefas pendentes",
      value: data.counts.pendingTasks,
      sub:
        data.counts.overdueTasks > 0
          ? `${data.counts.overdueTasks} com prazo ultrapassado`
          : "Prazos sob controlo",
      href: "/tarefas?status=TODO",
      Icon: CheckSquare,
      highlight: data.counts.overdueTasks > 0,
    },
    {
      title: "Lançamentos para revisão",
      value: data.counts.entriesAwaitingReview,
      sub: "Preparados e a aguardar aprovação",
      href: "/lancamentos?status=SUBMITTED",
      Icon: BookOpen,
      highlight: data.counts.entriesAwaitingReview > 0,
    },
    {
      title: "Períodos abertos",
      value: data.counts.openPeriods,
      sub: `Em ${data.counts.activeCompanies} empresa(s) activa(s)`,
      href: "/empresas",
      Icon: Building2,
      highlight: false,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Cabeçalho estilo Google Workspace */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-normal tracking-tight text-[#1F1F1F]">
            Visão geral do escritório
          </h1>
          <p className="text-sm text-[#444746] mt-0.5">
            Prioridades accionáveis de <strong className="font-semibold text-[#1F1F1F]">{ctx.workspace.name}</strong> — clique em qualquer cartão para abrir a fila filtrada.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/documentos"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#C4C7C5] bg-white px-4 py-2 text-sm font-medium text-[#1F1F1F] hover:bg-[#F0F4F9] transition-colors"
          >
            <Plus className="h-4 w-4 text-[#0B57D0]" aria-hidden="true" />
            Registar documento
          </Link>
          <Link
            href="/lancamentos"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Novo lançamento
          </Link>
        </div>
      </div>

      {/* Pesquisa rápida por empresa, documento ou estado */}
      <QuickSearchBar companies={data.companiesCloseStatus} />

      {/* Cartões KPI Material Design 3 */}
      <section aria-label="Prioridades de trabalho" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {priorityCards.map((card) => {
          const Icon = card.Icon;
          return (
            <Link
              key={card.title}
              href={card.href}
              className="group rounded-2xl border border-[#E0E3EB] bg-[#F8FAFD] hover:bg-[#EDF2FA] hover:border-[#0B57D0]/40 p-5 transition-colors flex flex-col justify-between"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[13px] font-medium text-[#444746]">{card.title}</span>
                <span
                  className={`rounded-full p-2 ${
                    card.highlight
                      ? "bg-[#C2E7FF] text-[#001D35]"
                      : "bg-white text-[#444746] border border-[#E0E3EB]"
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-4">
                <div className="text-[32px] font-normal tabular-nums text-[#1F1F1F] leading-none">
                  {card.value}
                </div>
                <div className="mt-2.5 flex items-center justify-between text-xs text-[#5F6368]">
                  <span>{card.sub}</span>
                  <ArrowRight
                    className="h-3.5 w-3.5 text-[#0B57D0] opacity-75 group-hover:translate-x-0.5 transition-transform shrink-0"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </Link>
          );
        })}
      </section>

      {/* Tabela limpa estilo Google Drive */}
      <section className="rounded-2xl border border-[#E0E3EB] bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E0E3EB] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-medium text-[#1F1F1F]">
              Fecho do período por empresa-cliente
            </h2>
            <p className="text-xs text-[#5F6368] mt-0.5">
              Acompanhe documentos pendentes, alertas de duplicados e lançamentos à espera de revisão.
            </p>
          </div>
          <Link
            href="/empresas"
            className="rounded-full px-3 py-1.5 text-xs font-medium text-[#0B57D0] hover:bg-[#E8F0FE] inline-flex items-center gap-1 transition-colors"
          >
            Gerir empresas <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {data.companiesCloseStatus.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-[#5F6368]">
              Ainda não existem empresas-clientes neste escritório.
            </p>
            <Link
              href="/empresas"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] px-5 py-2.5 text-sm font-medium text-white"
            >
              <Plus className="h-4 w-4" />
              Criar primeira empresa-cliente
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#F8FAFD] text-xs text-[#444746] border-b border-[#E0E3EB]">
                <tr>
                  <th className="px-5 py-3 font-medium">Empresa</th>
                  <th className="px-4 py-3 font-medium">Período actual</th>
                  <th className="px-4 py-3 font-medium text-right">Docs pendentes</th>
                  <th className="px-4 py-3 font-medium text-right">Para revisão</th>
                  <th className="px-4 py-3 font-medium text-right">Tarefas</th>
                  <th className="px-4 py-3 font-medium">Estado</th>
                  <th className="px-5 py-3 font-medium text-right">Acesso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF0F5]">
                {data.companiesCloseStatus.map((c) => (
                  <tr key={c.companyId} className="hover:bg-[#F8FAFD] transition-colors">
                    <td className="px-5 py-3.5">
                      <Link
                        href={`/empresas/${c.companyId}`}
                        className="font-medium text-[#1F1F1F] hover:text-[#0B57D0]"
                      >
                        {c.companyName}
                      </Link>
                      <div className="text-xs text-[#5F6368] font-mono">NIF {c.nif}</div>
                    </td>
                    <td className="px-4 py-3.5 text-[#444746]">{c.currentPeriodName}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      <Link
                        href={`/documentos?companyId=${c.companyId}`}
                        className="hover:underline font-medium text-[#1F1F1F]"
                      >
                        {c.pendingDocs}
                      </Link>
                      {c.duplicateAlerts > 0 ? (
                        <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs text-amber-800 font-medium">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          {c.duplicateAlerts} dup.
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      <Link
                        href={`/lancamentos?companyId=${c.companyId}&status=SUBMITTED`}
                        className="hover:underline font-medium text-[#1F1F1F]"
                      >
                        {c.awaitingReview}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      <Link
                        href={`/tarefas?companyId=${c.companyId}`}
                        className="hover:underline font-medium text-[#1F1F1F]"
                      >
                        {c.pendingTasks}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusBadge status={c.closeState} />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Link
                        href={`/empresas/${c.companyId}`}
                        className="rounded-full px-3 py-1 text-xs font-medium text-[#0B57D0] hover:bg-[#E8F0FE]"
                      >
                        Abrir →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Duas colunas: Lançamentos para revisão + Actividade recente */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-2xl border border-[#E0E3EB] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E0E3EB] flex items-center justify-between">
            <h2 className="text-base font-medium text-[#1F1F1F]">
              Lançamentos à espera de revisão
            </h2>
            <Link
              href="/lancamentos?status=SUBMITTED"
              className="rounded-full px-3 py-1 text-xs font-medium text-[#0B57D0] hover:bg-[#E8F0FE]"
            >
              Ver todos
            </Link>
          </div>
          {data.entriesToReview.length === 0 ? (
            <div className="p-6 text-sm text-[#5F6368]">
              Sem lançamentos pendentes de aprovação neste momento.
            </div>
          ) : (
            <ul className="divide-y divide-[#EDF0F5]">
              {data.entriesToReview.map((e) => (
                <li key={e.id} className="px-5 py-3.5 hover:bg-[#F8FAFD] transition-colors">
                  <Link
                    href={`/lancamentos/${e.id}`}
                    className="flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#1F1F1F] truncate">
                        #{e.entryNumber} — {e.description}
                      </div>
                      <div className="text-xs text-[#5F6368] mt-0.5">
                        {e.companyName} · {formatDateAO(e.entryDate)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-semibold tabular-nums text-[#1F1F1F]">
                        {formatKz(e.totalDebitMinor)}
                      </div>
                      <div className="mt-1">
                        <StatusBadge status={e.status} />
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-[#E0E3EB] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E0E3EB] flex items-center justify-between">
            <h2 className="text-base font-medium text-[#1F1F1F] flex items-center gap-2">
              <History className="h-4 w-4 text-[#0B57D0]" aria-hidden="true" />
              Actividade recente e auditoria
            </h2>
            <Link
              href="/relatorios?tab=audit"
              className="rounded-full px-3 py-1 text-xs font-medium text-[#0B57D0] hover:bg-[#E8F0FE]"
            >
              Ver registo completo
            </Link>
          </div>
          {data.recentActivity.length === 0 ? (
            <div className="p-6 text-sm text-[#5F6368]">Sem actividade registada.</div>
          ) : (
            <ul className="divide-y divide-[#EDF0F5]">
              {data.recentActivity.slice(0, 6).map((a) => (
                <li key={a.id} className="px-5 py-3 text-sm">
                  <p className="text-[#1F1F1F]">{a.summary}</p>
                  <p className="text-xs text-[#5F6368] mt-0.5 flex items-center gap-2">
                    <span className="font-medium text-[#444746]">{a.actorName}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatDateTimeAO(a.createdAt)}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
