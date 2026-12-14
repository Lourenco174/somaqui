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
      {/* Cabeçalho e pesquisa rápida */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
            Visão geral do escritório
          </h1>
          <p className="text-sm text-[#5A6578] mt-0.5">
            Prioridades accionáveis de <strong className="text-[#17243A]">{ctx.workspace.name}</strong> — clique em qualquer indicador para abrir a fila filtrada.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/documentos"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm font-medium text-[#17243A] hover:bg-[#FAF8F2]"
          >
            <Plus className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
            Registar documento
          </Link>
          <Link
            href="/lancamentos"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-3.5 py-2 text-sm font-medium text-white"
          >
            <Plus className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
            Novo lançamento
          </Link>
        </div>
      </div>

      {/* Pesquisa rápida por empresa, documento ou estado */}
      <QuickSearchBar companies={data.companiesCloseStatus} />

      {/* Cartões de prioridade accionável */}
      <section aria-label="Prioridades de trabalho" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {priorityCards.map((card) => {
          const Icon = card.Icon;
          return (
            <Link
              key={card.title}
              href={card.href}
              className="group rounded-xl border border-[#E5E1D7] bg-white p-5 hover:border-[#16B89A] transition-colors flex flex-col justify-between"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-medium text-[#4A576B]">{card.title}</span>
                <span
                  className={`rounded-lg p-2 ${
                    card.highlight
                      ? "bg-[#E9F8F5] text-[#0E8A73]"
                      : "bg-[#FAF8F2] text-[#5A6578]"
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-3">
                <div className="text-3xl font-semibold tabular-nums text-[#17243A]">
                  {card.value}
                </div>
                <div className="mt-1 flex items-center justify-between text-xs text-[#5A6578]">
                  <span>{card.sub}</span>
                  <ArrowRight
                    className="h-3.5 w-3.5 text-[#16B89A] opacity-70 group-hover:translate-x-0.5 transition-transform shrink-0"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </Link>
          );
        })}
      </section>

      {/* Empresas e estado de fecho */}
      <section className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ECE8DF] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#17243A]">
              Fecho do período por empresa-cliente
            </h2>
            <p className="text-xs text-[#5A6578]">
              Acompanhe documentos pendentes, alertas de duplicados e lançamentos à espera de revisão.
            </p>
          </div>
          <Link
            href="/empresas"
            className="text-xs font-semibold text-[#0E8A73] hover:underline inline-flex items-center gap-1"
          >
            Gerir empresas <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {data.companiesCloseStatus.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-[#5A6578]">
              Ainda não existem empresas-clientes neste escritório.
            </p>
            <Link
              href="/empresas"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] px-4 py-2 text-sm font-medium text-white"
            >
              <Plus className="h-4 w-4 text-[#16B89A]" />
              Criar primeira empresa-cliente
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#FAF8F2] text-xs uppercase tracking-wider text-[#5A6578] border-b border-[#ECE8DF]">
                <tr>
                  <th className="px-5 py-3 font-semibold">Empresa</th>
                  <th className="px-4 py-3 font-semibold">Período actual</th>
                  <th className="px-4 py-3 font-semibold text-right">Docs pendentes</th>
                  <th className="px-4 py-3 font-semibold text-right">Para revisão</th>
                  <th className="px-4 py-3 font-semibold text-right">Tarefas</th>
                  <th className="px-4 py-3 font-semibold">Estado</th>
                  <th className="px-5 py-3 font-semibold text-right">Acesso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8DF]">
                {data.companiesCloseStatus.map((c) => (
                  <tr key={c.companyId} className="hover:bg-[#FAF8F2]/60">
                    <td className="px-5 py-3.5">
                      <Link
                        href={`/empresas/${c.companyId}`}
                        className="font-semibold text-[#17243A] hover:text-[#0E8A73]"
                      >
                        {c.companyName}
                      </Link>
                      <div className="text-xs text-[#5A6578]">NIF {c.nif}</div>
                    </td>
                    <td className="px-4 py-3.5 text-[#4A576B]">{c.currentPeriodName}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      <Link
                        href={`/documentos?companyId=${c.companyId}`}
                        className="hover:underline font-medium"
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
                        className="hover:underline font-medium"
                      >
                        {c.awaitingReview}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      <Link
                        href={`/tarefas?companyId=${c.companyId}`}
                        className="hover:underline font-medium"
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
                        className="text-xs font-semibold text-[#17243A] hover:text-[#0E8A73]"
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

      {/* Duas colunas: Lançamentos para revisão + Tarefas & Actividade recente */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECE8DF] flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#17243A]">
              Lançamentos à espera de revisão
            </h2>
            <Link
              href="/lancamentos?status=SUBMITTED"
              className="text-xs font-semibold text-[#0E8A73] hover:underline"
            >
              Ver todos
            </Link>
          </div>
          {data.entriesToReview.length === 0 ? (
            <div className="p-6 text-sm text-[#5A6578]">
              Sem lançamentos pendentes de aprovação neste momento.
            </div>
          ) : (
            <ul className="divide-y divide-[#ECE8DF]">
              {data.entriesToReview.map((e) => (
                <li key={e.id} className="px-5 py-3.5 hover:bg-[#FAF8F2]/60">
                  <Link
                    href={`/lancamentos/${e.id}`}
                    className="flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#17243A] truncate">
                        #{e.entryNumber} — {e.description}
                      </div>
                      <div className="text-xs text-[#5A6578] mt-0.5">
                        {e.companyName} · {formatDateAO(e.entryDate)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-semibold tabular-nums text-[#17243A]">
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

        <section className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECE8DF] flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#17243A] flex items-center gap-1.5">
              <History className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              Actividade recente e auditoria
            </h2>
            <Link
              href="/relatorios?tab=audit"
              className="text-xs font-semibold text-[#0E8A73] hover:underline"
            >
              Ver registo completo
            </Link>
          </div>
          {data.recentActivity.length === 0 ? (
            <div className="p-6 text-sm text-[#5A6578]">Sem actividade registada.</div>
          ) : (
            <ul className="divide-y divide-[#ECE8DF]">
              {data.recentActivity.slice(0, 6).map((a) => (
                <li key={a.id} className="px-5 py-3 text-sm">
                  <p className="text-[#17243A]">{a.summary}</p>
                  <p className="text-xs text-[#5A6578] mt-0.5 flex items-center gap-2">
                    <span className="font-medium">{a.actorName}</span>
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
