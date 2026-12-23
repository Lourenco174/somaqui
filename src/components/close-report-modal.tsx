"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Printer,
  RefreshCw,
  X,
} from "lucide-react";
import { apiFetchJson } from "@/lib/client-api";
import { formatKz } from "@/lib/money";

export interface CloseReportTarget {
  kind: "MONTHLY" | "ANNUAL";
  companyId: string;
  companyName: string;
  periodId?: string;
  periodName?: string;
  fiscalYear?: number;
  justClosed?: boolean;
  overrideUsed?: boolean;
}

interface CloseReportModalProps {
  target: CloseReportTarget | null;
  onClose: () => void;
}

function buildUrls(target: CloseReportTarget) {
  if (target.kind === "MONTHLY") {
    const base = `/api/close/monthly?companyId=${encodeURIComponent(target.companyId)}&periodId=${encodeURIComponent(target.periodId ?? "")}`;
    return {
      jsonUrl: base,
      pdfInlineUrl: `${base}&format=pdf`,
      pdfDownloadUrl: `${base}&format=pdf&download=1`,
      docxUrl: `${base}&format=docx`,
      xlsxUrl: `${base}&format=xlsx`,
    };
  }
  const yr = target.fiscalYear ?? new Date().getFullYear();
  const base = `/api/close/annual?companyId=${encodeURIComponent(target.companyId)}&fiscalYear=${yr}`;
  return {
    jsonUrl: `${base}&detailed=1`,
    pdfInlineUrl: `${base}&format=pdf`,
    pdfDownloadUrl: `${base}&format=pdf&download=1`,
    docxUrl: `${base}&format=docx`,
    xlsxUrl: `${base}&format=xlsx`,
  };
}

export function CloseReportModal({ target, onClose }: CloseReportModalProps) {
  const [payload, setPayload] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!target) return;
    setLoading(true);
    setError(null);
    try {
      const { jsonUrl } = buildUrls(target);
      const data = await apiFetchJson(jsonUrl);
      setPayload(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível carregar o resumo do relatório de fecho."
      );
    } finally {
      setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    if (!target) {
      setPayload(null);
      setError(null);
      return;
    }
    loadData();
  }, [target, loadData]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const urls = buildUrls(target);
  const label =
    target.kind === "MONTHLY"
      ? target.periodName ?? "Período Mensal"
      : `Exercício ${target.fiscalYear ?? new Date().getFullYear()}`;

  const isMonthly = target.kind === "MONTHLY";
  const overview = isMonthly ? payload : payload?.overview;
  const details = isMonthly ? null : payload?.details;

  const revenueMinor = isMonthly
    ? overview?.incomeStatement?.summary?.volumeNegociosMinor ?? 0
    : overview?.summary?.revenueMinor ?? 0;
  const costsPlusTaxMinor = isMonthly
    ? (overview?.summary?.expenseMinor ?? 0) + (overview?.summary?.taxMinor ?? 0)
    : (overview?.summary?.expenseMinor ?? 0) + (overview?.summary?.taxMinor ?? 0);
  const netResultMinor = overview?.summary?.netResultMinor ?? 0;
  const totalAssetsMinor = isMonthly
    ? overview?.summary?.totalActivoMinor ?? 0
    : details?.balanceSheet?.summary?.totalActivoMinor ?? 0;
  const checksList: Array<{ passed: boolean }> = overview?.checks ?? [];
  const checksPassed = checksList.filter((c) => c.passed).length;
  const tbBalanced = isMonthly
    ? Boolean(overview?.summary?.trialBalanceBalanced)
    : Boolean(overview?.summary?.isTrialBalanceBalanced);
  const overrideDetected = Boolean(target.overrideUsed || (isMonthly ? overview?.overrideInfo : details?.overrideInfo));

  const sectionsList = isMonthly
    ? [
        "Resumo Executivo e Indicadores (KPIs)",
        "Identificação do Fecho e Controlo Operacional",
        "Checklist de Validação de Fecho Mensal",
        "Demonstração de Resultados por Natureza (PGCA)",
        "Balanço Patrimonial à Data de Fecho (PGCA)",
        "Demonstração de Fluxos de Caixa (PGCA)",
        "Situação Fiscal (IVA Modelo 7 e Folha Salarial)",
        "Balancete de Verificação Detalhado (AOA)",
        "Relação de Lançamentos Publicados no Período",
        "Registo de Auditoria e Assinaturas",
      ]
    : [
        "Resumo Executivo e Indicadores Anuais (KPIs)",
        "Demonstração de Resultados Anual por Natureza (N vs N-1)",
        "Balanço Patrimonial de Encerramento (N vs N-1)",
        "Demonstração de Fluxos de Caixa (PGCA)",
        "Evolução Mensal e Períodos Contabilísticos",
        "Apuramento de Resultados (6/7/87 → 88 → 81) e Enquadramento Fiscal",
        "Balancete Anual Consolidado (AOA)",
        "Checklist de Encerramento Anual",
        "Registo de Auditoria e Assinaturas",
      ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-report-modal-title"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-[#DADCE0] bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Cabeçalho */}
        <div className="px-6 py-4 border-b border-[#E8EAED] flex items-start justify-between gap-4 bg-[#F8FAFD]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {target.justClosed ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-900 px-2.5 py-0.5 text-[11px] font-semibold">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {isMonthly ? "Fecho Mensal Concluído" : "Fecho Anual Concluído"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F0FE] text-[#1967D2] px-2.5 py-0.5 text-[11px] font-semibold">
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  Relatório Detalhado de Fecho
                </span>
              )}
              {overrideDetected ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-950 px-2.5 py-0.5 text-[11px] font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  Fecho excepcional (Admin)
                </span>
              ) : null}
            </div>
            <h2
              id="close-report-modal-title"
              className="text-lg font-semibold text-[#17243A]"
            >
              {target.companyName} — {label}
            </h2>
            <p className="text-xs text-[#5F6368]">
              O relatório detalhado em formato A4 imprimível (PDF) está pronto para abertura,
              impressão ou arquivo contabilístico.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela do relatório"
            className="rounded-lg p-1.5 text-[#5F6368] hover:bg-[#E8EAED] hover:text-[#202124] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Barra de acções principais */}
        <div className="px-6 py-3.5 border-b border-[#E8EAED] bg-white flex flex-wrap items-center gap-2.5">
          <a
            href={urls.pdfInlineUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Abrir PDF Imprimível
          </a>
          <a
            href={urls.pdfDownloadUrl}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-4 py-2 text-xs font-medium text-[#202124] transition-colors"
          >
            <Download className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
            Descarregar PDF (.pdf)
          </a>
          <a
            href={urls.docxUrl}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#185ABC] hover:bg-[#174EA6] px-4 py-2 text-xs font-semibold text-white transition-colors"
          >
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            Word (.docx) Editável
          </a>
          <a
            href={urls.xlsxUrl}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-4 py-2 text-xs font-medium text-[#202124] transition-colors"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
            Excel (.xlsx)
          </a>
        </div>

        {/* Conteúdo / Pré-visualização de KPIs */}
        <div className="px-6 py-5 overflow-y-auto space-y-5 flex-1">
          {loading ? (
            <div className="py-8 text-center text-sm text-[#5F6368]">
              A preparar resumo detalhado do relatório...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-950 flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              <button
                type="button"
                onClick={loadData}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1 font-medium text-rose-900 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Tentar novamente
              </button>
            </div>
          ) : payload ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-[#E8EAED] bg-[#F8FAFD] p-3">
                  <div className="text-[#5F6368]">
                    {isMonthly ? "Volume de Negócios" : "Proveitos (Cl. 6)"}
                  </div>
                  <div className="text-sm font-semibold text-[#17243A] mt-1 tabular-nums">
                    {formatKz(revenueMinor)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E8EAED] bg-[#F8FAFD] p-3">
                  <div className="text-[#5F6368]">Custos + Imposto</div>
                  <div className="text-sm font-semibold text-[#17243A] mt-1 tabular-nums">
                    {formatKz(costsPlusTaxMinor)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#C2E7FF] bg-[#E8F0FE]/60 p-3">
                  <div className="text-[#1967D2]">Resultado Líquido</div>
                  <div className="text-sm font-semibold text-[#1A73E8] mt-1 tabular-nums">
                    {formatKz(netResultMinor, { signed: true })}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E8EAED] bg-[#F8FAFD] p-3">
                  <div className="text-[#5F6368]">Total do Activo</div>
                  <div className="text-sm font-semibold text-[#17243A] mt-1 tabular-nums">
                    {formatKz(totalAssetsMinor)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium border ${
                    tbBalanced
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-rose-200 bg-rose-50 text-rose-900"
                  }`}
                >
                  {tbBalanced ? "Balancete Equilibrado" : "Balancete Divergente"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-2.5 py-1 font-medium text-[#3C4043]">
                  {checksPassed}/{checksList.length} verificações OK
                </span>
                {isMonthly ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-2.5 py-1 font-medium text-[#3C4043]">
                      {overview?.summary?.entriesPosted ?? 0} lançamentos publicados
                    </span>
                    {overview?.vat ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-2.5 py-1 font-medium text-[#3C4043]">
                        IVA Modelo 7 incluído
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#DADCE0] bg-white px-2.5 py-1 font-medium text-[#3C4043]">
                    {overview?.summary?.periodsClosed ?? 0}/{overview?.summary?.periodsTotal ?? 0} meses fechados · Apuramento 6/7/87 → 88
                  </span>
                )}
              </div>

              <div className="rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-4 space-y-2">
                <div className="text-xs font-semibold text-[#202124]">
                  Secções incluídas no PDF imprimível (A4):
                </div>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-[#444746]">
                  {sectionsList.map((item) => (
                    <li key={item} className="flex items-start gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#1A73E8] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : null}
        </div>

        {/* Rodapé */}
        <div className="px-6 py-3 border-t border-[#E8EAED] bg-[#F8FAFD] flex items-center justify-between gap-2">
          <span className="text-[11px] text-[#5F6368]">
            Dica: ao abrir o PDF imprimível, use Ctrl+P (ou o botão Imprimir do navegador) para imprimir ou guardar.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-4 py-1.5 text-xs font-medium text-[#202124] cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
