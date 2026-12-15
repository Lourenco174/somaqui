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
      value: data.counts.docsToProcess,
      href: "/documentos?status=TO_PROCESS",
      accent: data.counts.docsToProcess > 0,
    },
    {
      label: "Lançamentos por rever",
      value: data.counts.entriesAwaitingReview,
      href: "/lancamentos?status=SUBMITTED",
      accent: data.counts.entriesAwaitingReview > 0,
    },
    {
      label: "Tarefas abertas",
      value: data.counts.pendingTasks,
      href: "/tarefas?status=TODO",
      accent: data.counts.overdueTasks > 0,
    },
    {
      label: "Empresas activas",
      value: data.counts.activeCompanies,
      href: "/empresas",
      accent: false,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Cabeçalho calmo e directo — sem ruído */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-normal text-[#202124] tracking-[-0.015em]">
            Olá, {firstName}
          </h1>
          <p className="text-sm text-[#5F6368] mt-0.5">{ctx.workspace.name}</p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <Link
            href="/documentos"
            className="col-span-2 sm:col-span-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-xs font-medium text-white transition-colors"
          >
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            Enviar factura
          </Link>
          <Link
            href="/lancamentos"
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-4 py-2 text-xs font-medium text-[#3C4043] transition-colors"
          >
            <Plus className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
            Novo lançamento
          </Link>
          <Link
            href="/relatorios"
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-4 py-2 text-xs font-medium text-[#3C4043] transition-colors"
          >
            <BarChart3 className="h-3.5 w-3.5 text-[#5F6368]" aria-hidden="true" />
            Relatórios
          </Link>
        </div>
      </div>

      {/* Resumo minimalista em barra única (sem caixas pesadas) */}
      <section
        aria-label="Resumo do escritório"
        className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E8EAED] rounded-2xl border border-[#E8EAED] bg-[#F8F9FA]/60"
      >
        {summaryItems.map((item) => (
          <Link
            key={item.label}
            href={item.href}
            className="px-5 py-4 hover:bg-[#F1F3F4]/80 transition-colors first:rounded-tl-2xl last:rounded-br-2xl"
          >
            <p className="text-xs text-[#5F6368]">{item.label}</p>
            <p
              className={`text-[28px] font-normal tabular-nums mt-1 ${
                item.accent ? "text-[#1A73E8]" : "text-[#202124]"
              }`}
            >
              {item.value}
            </p>
          </Link>
        ))}
      </section>

      {/* Tabela única e directa: Empresas do escritório */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-medium text-[#202124]">Empresas</h2>
          <Link
            href="/empresas"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1A73E8] hover:underline"
          >
            Gerir todas
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="rounded-2xl border border-[#E8EAED] overflow-hidden">
          {data.companiesCloseStatus.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-3">
              <Building2 className="h-8 w-8 text-[#9AA0A6] mx-auto" aria-hidden="true" />
              <p className="text-sm text-[#202124]">Ainda não existem empresas criadas.</p>
              <Link
                href="/empresas"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-5 py-2 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Criar primeira empresa
              </Link>
            </div>
          ) : (
            <>
              {/* Cartões limpos para telemóvel */}
              <div className="md:hidden divide-y divide-[#F1F3F4]">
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
                            className="font-medium text-sm text-[#202124] hover:text-[#1A73E8] block truncate"
                          >
                            {c.companyName}
                          </Link>
                          <p className="text-xs text-[#5F6368] font-mono">
                            NIF {c.nif} · {c.currentPeriodName || "Sem período"}
                          </p>
                        </div>
                        <StatusBadge status={c.closeState} />
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-3 text-xs text-[#5F6368] tabular-nums">
                          <span>Docs: {c.pendingDocs}</span>
                          <span>Rever: {c.awaitingReview}</span>
                        </div>
                        <Link
                          href={quickHref}
                          className="min-h-[36px] inline-flex items-center rounded-full border border-[#DADCE0] bg-white hover:bg-[#E8F0FE] px-3.5 py-1.5 text-xs font-medium text-[#1967D2]"
                        >
                          {quickLabel}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Tabela desktop */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="border-b border-[#E8EAED] bg-[#F8F9FA] text-xs font-medium text-[#5F6368]">
                      <th className="px-5 py-3 font-medium">Empresa</th>
                      <th className="px-4 py-3 font-medium">Período</th>
                      <th className="px-4 py-3 text-center font-medium">Docs</th>
                      <th className="px-4 py-3 text-center font-medium">Rascunhos</th>
                      <th className="px-4 py-3 font-medium">Estado</th>
                      <th className="px-5 py-3 text-right font-medium">Acção rápida</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F4]">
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
                        <tr key={c.companyId} className="hover:bg-[#F8F9FA] transition-colors">
                          <td className="px-5 py-3.5">
                            <Link
                              href={`/empresas/${c.companyId}`}
                              className="font-medium text-[#202124] hover:text-[#1A73E8]"
                            >
                              {c.companyName}
                            </Link>
                            <div className="text-xs text-[#5F6368] font-mono">NIF {c.nif}</div>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-[#3C4043]">
                            {c.currentPeriodName || "—"}
                          </td>
                          <td className="px-4 py-3.5 text-center text-xs tabular-nums text-[#3C4043]">
                            {c.pendingDocs}
                          </td>
                          <td className="px-4 py-3.5 text-center text-xs tabular-nums text-[#3C4043]">
                            {c.awaitingReview}
                          </td>
                          <td className="px-4 py-3.5">
                            <StatusBadge status={c.closeState} />
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <Link
                              href={quickHref}
                              className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white hover:bg-[#E8F0FE] hover:border-[#1A73E8]/40 hover:text-[#1967D2] px-3 py-1 text-xs font-medium text-[#3C4043] transition-colors"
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

      {/* Actividade recente compacta */}
      {data.recentActivity.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-medium text-[#202124]">Actividade recente</h2>
            <Link
              href="/relatorios?tab=audit"
              className="text-xs font-medium text-[#1A73E8] hover:underline"
            >
              Ver histórico
            </Link>
          </div>
          <div className="rounded-2xl border border-[#E8EAED] divide-y divide-[#F1F3F4]">
            {data.recentActivity.slice(0, 5).map((log) => (
              <div
                key={log.id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="text-[#3C4043]">{log.summary}</span>
                <span className="text-[#5F6368] shrink-0">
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
