"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  Mail,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
} from "lucide-react";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";

interface PortalUploadItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  ingestionChannel: string;
  ocrStatus: string;
  ocrConfidence: number;
  isLinkedToAccounting: boolean;
  extractedSupplier: string | null;
  extractedInvoiceNumber: string | null;
  extractedTotalMinor: number | null;
  createdAt: string;
}

interface PortalObligation {
  id: string;
  title: string;
  legalBasis: string;
  dueDate: string;
  extendedDueDate?: string | null;
  status: string;
}

interface PortalPayload {
  officeName: string;
  officeContact?: {
    name: string;
    phone: string;
    email: string;
    accountantName?: string;
    ocpcaNumber?: string;
  };
  linkMeta?: {
    label: string;
    expiresAt: string;
    whatsappPhone: string;
  };
  company: {
    id: string;
    name: string;
    nif: string;
    regimeIva: string;
    province: string;
  };
  activePeriod: { id: string; name: string } | null;
  simpleHealth: {
    saldoCaixaBancosMinor: number;
    quemDeveClientesMinor: number;
    oQueTemPagarMinor: number;
    faturacaoPeriodoMinor: number;
    resultadoLiquidoMinor: number;
    previsaoIvaPagarMinor: number;
    previsaoIrtMinor: number;
    previsaoInssMinor: number;
  };
  upcomingObligations: PortalObligation[];
  recentUploads?: PortalUploadItem[];
  documentStats?: {
    totalUploaded: number;
    processedCount: number;
    pendingCount: number;
  };
}

function getRegimeLabel(regime: string): string {
  switch (regime) {
    case "GERAL":
      return "IVA Regime Geral (14%)";
    case "SIMPLIFICADO":
      return "IVA Regime Simplificado (7%)";
    case "CAIXA":
      return "IVA Regime de Caixa";
    case "EXCLUSAO":
      return "IVA Regime de Exclusão";
    default:
      return regime;
  }
}

function getObligationBadge(ob: PortalObligation): { label: string; cls: string } {
  if (ob.status === "SUBMITTED") {
    return {
      label: "Submetida",
      cls: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    };
  }
  const target = ob.extendedDueDate || ob.dueDate;
  const targetMs = new Date(`${target}T00:00:00Z`).getTime();
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
  const days = Math.round((targetMs - todayMs) / 86400000);

  if (days < 0) {
    return {
      label: "Em atraso",
      cls: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300",
    };
  }
  if (days === 0) {
    return {
      label: "Vence hoje",
      cls: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    };
  }
  if (days <= 7) {
    return {
      label: `Em ${days}d`,
      cls: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    };
  }
  return {
    label: `Em ${days}d`,
    cls: "border-sky-300 bg-sky-50 text-sky-900 dark:border-[#1D9BF0]/40 dark:bg-[#1D9BF0]/15 dark:text-[#7DD3FC]",
  };
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ClientPortalPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [data, setData] = useState<PortalPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [dragActive, setDragActive] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState<{
    type: "ok" | "err";
    lines: string[];
  } | null>(null);

  const loadPortal = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (opts?.silent) setRefreshing(true);
      try {
        const res = await fetch(`/api/portal/${token}`, { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || "Link inválido ou expirado.");
        setData(json as PortalPayload);
        setError(null);
      } catch (e) {
        if (!opts?.silent) {
          setError(e instanceof Error ? e.message : "Não foi possível carregar o portal.");
        }
      } finally {
        setRefreshing(false);
      }
    },
    [token]
  );

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  async function handleUploadFiles(fileList: FileList | File[] | null) {
    if (!fileList) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setUploading(true);
    setUploadFeedback(null);
    const okLines: string[] = [];
    const errLines: string[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setUploadProgress({ current: i + 1, total: files.length });
        try {
          const form = new FormData();
          form.append("file", file);
          const res = await fetch(`/api/portal/${token}`, { method: "POST", body: form });
          const j = await res.json().catch(() => ({}));
          if (!res.ok) {
            errLines.push(`${file.name}: ${j.error || "falha ao enviar."}`);
            continue;
          }
          const up = j.uploaded ?? {};
          const extras: string[] = [`leitura ${up.ocrConfidence ?? 0}%`];
          if (up.extractedInvoiceNumber) extras.push(`n.º ${up.extractedInvoiceNumber}`);
          if (typeof up.extractedTotalMinor === "number") {
            extras.push(formatKz(up.extractedTotalMinor));
          }
          okLines.push(`"${up.filename || file.name}" recebido (${extras.join(" · ")}).`);
        } catch (e) {
          errLines.push(
            `${file.name}: ${e instanceof Error ? e.message : "erro de ligação ao servidor."}`
          );
        }
      }

      if (errLines.length > 0 && okLines.length === 0) {
        setUploadFeedback({ type: "err", lines: errLines });
      } else {
        setUploadFeedback({
          type: errLines.length > 0 ? "err" : "ok",
          lines: [...okLines, ...errLines],
        });
      }

      if (okLines.length > 0) {
        await loadPortal({ silent: true });
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer?.files?.length) {
      handleUploadFiles(e.dataTransfer.files);
    }
  }

  if (error) {
    return (
      <main className="min-h-screen bg-[#F5F7FA] dark:bg-[#05070B] text-[#090D14] dark:text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-rose-200 dark:border-rose-500/35 bg-white dark:bg-[#0C1018] p-8 text-center space-y-4">
          <SomaquiWordmark variant="color" className="h-6 w-auto mx-auto" />
          <div className="h-10 w-10 rounded-full bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 inline-flex items-center justify-center mx-auto">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-lg font-semibold text-balance">Acesso indisponível</h1>
          <p className="text-sm text-rose-700 dark:text-rose-300 text-pretty">{error}</p>
          <p className="text-xs text-[#525E70] dark:text-[#8B95A5]">
            Solicite um novo link seguro ao seu escritório de contabilidade.
          </p>
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="min-h-screen bg-[#F5F7FA] dark:bg-[#05070B] text-[#525E70] dark:text-[#8B95A5] flex flex-col items-center justify-center gap-3 p-6">
        <SomaquiWordmark variant="color" className="h-6 w-auto" />
        <div className="flex items-center gap-2 text-sm">
          <RefreshCw className="h-4 w-4 animate-spin text-[#005288] dark:text-[#1D9BF0]" aria-hidden="true" />
          <span>A carregar o Portal do Cliente...</span>
        </div>
      </main>
    );
  }

  const h = data.simpleHealth;
  const totalTaxesMinor =
    h.previsaoIvaPagarMinor + h.previsaoIrtMinor + h.previsaoInssMinor;
  const isProfit = h.resultadoLiquidoMinor >= 0;
  const officePhone = (data.officeContact?.phone || "").replace(/[^\d+]/g, "");
  const officePhoneClean = officePhone.replace(/^\+/, "");
  const officeEmail = data.officeContact?.email || "";
  const officeWaHref = officePhoneClean
    ? `https://wa.me/${officePhoneClean}?text=${encodeURIComponent(
        `Olá ${data.officeName}! Tenho uma questão sobre a contabilidade da empresa ${data.company.name} (NIF ${data.company.nif}).`
      )}`
    : "";
  const recentUploads = data.recentUploads ?? [];
  const docStats = data.documentStats ?? {
    totalUploaded: recentUploads.length,
    processedCount: recentUploads.filter((u) => u.isLinkedToAccounting).length,
    pendingCount: recentUploads.filter((u) => !u.isLinkedToAccounting).length,
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA] dark:bg-[#05070B] text-[#090D14] dark:text-white">
      {/* Barra superior limpa SOMAQUI */}
      <header className="sticky top-0 z-30 h-14 border-b border-[#DFE4EC] dark:border-[#1B2332] bg-white/95 dark:bg-[#05070B]/95 backdrop-blur-xs">
        <div className="max-w-5xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <SomaquiWordmark variant="color" className="h-[18px] sm:h-[20px] w-auto shrink-0" />
            <span className="inline-flex items-center leading-none rounded border border-[#005288]/30 dark:border-[#1D9BF0]/40 bg-[#E6F0F8] dark:bg-[#1D9BF0]/15 text-[#005288] dark:text-[#7DD3FC] px-2 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-widest whitespace-nowrap">
              Portal do Cliente
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded border border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-mono text-emerald-900 dark:text-emerald-300 leading-none whitespace-nowrap">
              <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
              Ligação encriptada
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Cartão executivo da empresa e contactos do escritório */}
        <section className="rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5 sm:p-6">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-[#005288] dark:text-[#38BDF8]">
                <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{data.officeName}</span>
                {data.activePeriod ? (
                  <span className="text-[#525E70] dark:text-[#8B95A5]">
                    · Período {data.activePeriod.name}
                  </span>
                ) : null}
              </div>

              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-[#090D14] dark:text-white">
                {data.company.name}
              </h1>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#525E70] dark:text-[#94A3B8]">
                <span className="font-mono whitespace-nowrap">NIF {data.company.nif}</span>
                <span className="whitespace-nowrap">{getRegimeLabel(data.company.regimeIva)}</span>
                {data.company.province ? (
                  <span className="whitespace-nowrap">{data.company.province}</span>
                ) : null}
                {data.officeContact?.accountantName ? (
                  <span className="whitespace-nowrap">
                    Contabilista: {data.officeContact.accountantName}
                    {data.officeContact.ocpcaNumber
                      ? ` (OCPCA ${data.officeContact.ocpcaNumber})`
                      : ""}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={refreshing}
                onClick={() => loadPortal({ silent: true })}
                className="h-9 inline-flex items-center justify-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#101521] hover:bg-[#EAEFF6] dark:hover:bg-[#161E2E] px-3 text-xs font-medium text-[#090D14] dark:text-[#E2E8F0] whitespace-nowrap leading-none cursor-pointer transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>{refreshing ? "A actualizar..." : "Actualizar"}</span>
              </button>

              {officeWaHref ? (
                <a
                  href={officeWaHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-3.5 text-xs font-medium text-white whitespace-nowrap leading-none transition-colors"
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Falar no WhatsApp</span>
                </a>
              ) : null}

              {officeEmail ? (
                <a
                  href={`mailto:${officeEmail}?subject=${encodeURIComponent(
                    `Contacto Portal Cliente — ${data.company.name}`
                  )}`}
                  className="h-9 inline-flex items-center justify-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#080B12] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-3 text-xs font-medium text-[#090D14] dark:text-[#E2E8F0] whitespace-nowrap leading-none transition-colors"
                >
                  <Mail className="h-3.5 w-3.5 text-[#005288] dark:text-[#38BDF8]" aria-hidden="true" />
                  <span>E-mail</span>
                </a>
              ) : null}
            </div>
          </div>
        </section>

        {/* 6 KPIs de saúde financeira em linguagem clara */}
        <section aria-label="Resumo financeiro" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div className="flex flex-col justify-between rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5">
            <div className="text-xs font-medium text-[#525E70] dark:text-[#8B95A5] flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5 text-[#005288] dark:text-[#1D9BF0] shrink-0" aria-hidden="true" />
              <span>Caixa e Bancos</span>
            </div>
            <div className="text-2xl font-semibold font-mono tabular-nums whitespace-nowrap mt-2 text-[#005288] dark:text-[#38BDF8]">
              {formatKz(h.saldoCaixaBancosMinor)}
            </div>
            <p className="text-[11px] text-[#525E70] dark:text-[#8B95A5] mt-1.5">
              Disponibilidade imediata registada
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5">
            <div className="text-xs font-medium text-[#525E70] dark:text-[#8B95A5]">
              Clientes a Receber
            </div>
            <div className="text-2xl font-semibold font-mono tabular-nums whitespace-nowrap mt-2 text-[#090D14] dark:text-white">
              {formatKz(h.quemDeveClientesMinor)}
            </div>
            <p className="text-[11px] text-[#525E70] dark:text-[#8B95A5] mt-1.5">
              Valores pendentes de recebimento
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5">
            <div className="text-xs font-medium text-[#525E70] dark:text-[#8B95A5]">
              Fornecedores / A Pagar
            </div>
            <div className="text-2xl font-semibold font-mono tabular-nums whitespace-nowrap mt-2 text-[#090D14] dark:text-white">
              {formatKz(h.oQueTemPagarMinor)}
            </div>
            <p className="text-[11px] text-[#525E70] dark:text-[#8B95A5] mt-1.5">
              Obrigações correntes com terceiros e Estado
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5">
            <div className="text-xs font-medium text-[#525E70] dark:text-[#8B95A5]">
              Facturação do Período
            </div>
            <div className="text-2xl font-semibold font-mono tabular-nums whitespace-nowrap mt-2 text-[#090D14] dark:text-white">
              {formatKz(h.faturacaoPeriodoMinor)}
            </div>
            <p className="text-[11px] text-[#525E70] dark:text-[#8B95A5] mt-1.5">
              Volume de negócios apurado
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5">
            <div className="text-xs font-medium text-[#525E70] dark:text-[#8B95A5] flex items-center gap-1.5">
              {isProfit ? (
                <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <TrendingDown className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
              )}
              <span>Resultado Líquido</span>
            </div>
            <div
              className={`text-2xl font-semibold font-mono tabular-nums whitespace-nowrap mt-2 ${
                isProfit
                  ? "text-emerald-700 dark:text-emerald-300"
                  : "text-rose-700 dark:text-rose-300"
              }`}
            >
              {formatKz(h.resultadoLiquidoMinor)}
            </div>
            <p className="text-[11px] text-[#525E70] dark:text-[#8B95A5] mt-1.5">
              {isProfit ? "Lucro estimado no período" : "Prejuízo estimado no período"}
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10 p-5">
            <div className="text-xs font-medium text-amber-900 dark:text-amber-200">
              Previsão de Impostos do Mês
            </div>
            <div className="text-2xl font-semibold font-mono tabular-nums whitespace-nowrap mt-2 text-amber-950 dark:text-amber-100">
              {formatKz(totalTaxesMinor)}
            </div>
            <p className="text-[11px] font-mono tabular-nums text-amber-900/85 dark:text-amber-200/85 mt-1.5">
              IVA {formatKz(h.previsaoIvaPagarMinor)} · IRT {formatKz(h.previsaoIrtMinor)} · INSS{" "}
              {formatKz(h.previsaoInssMinor)}
            </p>
          </div>
        </section>

        {/* Envio de facturas e recibos (drag & drop, múltiplos ficheiros e câmara mobile) */}
        <section className="rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#090D14] dark:text-white">
                Enviar facturas e recibos ao contabilista
              </h2>
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-0.5">
                Carregue um ou vários ficheiros (PDF, JPG, PNG) ou fotografe directamente no telemóvel.
                Os documentos entram encriptados no cofre do escritório.
              </p>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-[#525E70] dark:text-[#8B95A5] whitespace-nowrap">
              <span>{docStats.totalUploaded} enviado(s)</span>
              <span>·</span>
              <span className="text-emerald-700 dark:text-emerald-300">
                {docStats.processedCount} contabilizado(s)
              </span>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
              dragActive
                ? "border-[#005288] dark:border-[#1D9BF0] bg-[#E6F0F8] dark:bg-[#1D9BF0]/15"
                : "border-[#C8D1DF] dark:border-[#28354B] bg-[#F8F9FA] dark:bg-[#080B12]"
            }`}
          >
            <Upload
              className="h-7 w-7 text-[#005288] dark:text-[#1D9BF0] mx-auto mb-2"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-[#090D14] dark:text-white">
              {uploading && uploadProgress
                ? `A enviar ${uploadProgress.current} de ${uploadProgress.total}...`
                : "Arraste os ficheiros para aqui ou escolha uma opção abaixo"}
            </p>
            <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-1">
              Suporta PDF, JPG, PNG, WEBP, CSV, XML e TXT (até 10 MB por ficheiro)
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <label className="h-10 inline-flex items-center justify-center gap-2 rounded-full bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-5 text-xs font-medium text-white whitespace-nowrap leading-none cursor-pointer transition-colors">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Seleccionar ficheiros</span>
                <input
                  type="file"
                  multiple
                  disabled={uploading}
                  accept="image/*,.pdf,.csv,.xml,.txt"
                  onChange={(e) => {
                    handleUploadFiles(e.target.files);
                    e.currentTarget.value = "";
                  }}
                  className="sr-only"
                />
              </label>

              <label className="h-10 inline-flex items-center justify-center gap-2 rounded-full border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#EAEFF6] dark:hover:bg-[#161E2E] px-5 text-xs font-medium text-[#090D14] dark:text-white whitespace-nowrap leading-none cursor-pointer transition-colors">
                <Camera className="h-3.5 w-3.5 text-[#005288] dark:text-[#1D9BF0]" aria-hidden="true" />
                <span>Tirar foto (telemóvel)</span>
                <input
                  type="file"
                  disabled={uploading}
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => {
                    handleUploadFiles(e.target.files);
                    e.currentTarget.value = "";
                  }}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {uploadFeedback ? (
            <div
              role="status"
              className={`rounded-lg border px-4 py-3 text-xs space-y-1 ${
                uploadFeedback.type === "ok"
                  ? "border-emerald-200 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-950 dark:text-emerald-200"
                  : "border-rose-200 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/15 text-rose-950 dark:text-rose-200"
              }`}
            >
              {uploadFeedback.lines.map((line, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  {uploadFeedback.type === "ok" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span>{line}</span>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        {/* Grelha: Documentos enviados recentemente + Próximos prazos fiscais AGT */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Documentos enviados recentemente */}
          <section className="rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-semibold flex items-center gap-2 text-[#090D14] dark:text-white">
                <FileText className="h-4 w-4 text-[#005288] dark:text-[#1D9BF0] shrink-0" aria-hidden="true" />
                <span>Documentos enviados ({recentUploads.length})</span>
              </h2>
              {docStats.pendingCount > 0 ? (
                <span className="rounded-full border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-mono font-medium text-amber-900 dark:text-amber-200 whitespace-nowrap">
                  {docStats.pendingCount} em tratamento
                </span>
              ) : null}
            </div>

            {recentUploads.length === 0 ? (
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] py-4 text-center">
                Ainda não enviou documentos por este portal.
              </p>
            ) : (
              <ul className="divide-y divide-[#EEF1F6] dark:divide-[#161E2E] text-xs">
                {recentUploads.map((up) => (
                  <li key={up.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium text-[#090D14] dark:text-white truncate">
                        {up.filename}
                      </div>
                      <div className="text-[11px] text-[#525E70] dark:text-[#8B95A5] flex flex-wrap gap-x-2">
                        <span className="font-mono">{formatDateAO(up.createdAt)}</span>
                        <span>{formatFileSize(up.sizeBytes)}</span>
                        <span>OCR {up.ocrConfidence}%</span>
                        {up.extractedInvoiceNumber ? (
                          <span className="font-mono">Doc. {up.extractedInvoiceNumber}</span>
                        ) : null}
                        {up.extractedSupplier ? (
                          <span className="truncate max-w-[180px]">{up.extractedSupplier}</span>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-mono font-medium whitespace-nowrap leading-none ${
                          up.isLinkedToAccounting
                            ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300"
                            : "border-sky-300 bg-sky-50 text-sky-900 dark:border-[#1D9BF0]/40 dark:bg-[#1D9BF0]/15 dark:text-[#7DD3FC]"
                        }`}
                      >
                        {up.isLinkedToAccounting ? (
                          <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        {up.isLinkedToAccounting ? "Contabilizado" : "Em tratamento"}
                      </span>
                      {typeof up.extractedTotalMinor === "number" ? (
                        <span className="text-[11px] font-mono tabular-nums font-medium text-[#090D14] dark:text-[#E2E8F0] whitespace-nowrap">
                          {formatKz(up.extractedTotalMinor)}
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Próximos prazos fiscais AGT */}
          <section className="rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] p-5 space-y-3">
            <h2 className="text-sm sm:text-base font-semibold flex items-center gap-2 text-[#090D14] dark:text-white">
              <Calendar className="h-4 w-4 text-[#005288] dark:text-[#1D9BF0] shrink-0" aria-hidden="true" />
              <span>Próximos prazos fiscais AGT</span>
            </h2>

            {data.upcomingObligations?.length > 0 ? (
              <ul className="divide-y divide-[#EEF1F6] dark:divide-[#161E2E] text-xs">
                {data.upcomingObligations.map((ob) => {
                  const badge = getObligationBadge(ob);
                  const due = ob.extendedDueDate || ob.dueDate;
                  return (
                    <li key={ob.id} className="py-3 flex items-baseline justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-[#090D14] dark:text-white">
                          {ob.title}
                        </div>
                        <div className="text-[11px] text-[#525E70] dark:text-[#8B95A5]">
                          {ob.legalBasis}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-[#005288] dark:text-[#38BDF8]">
                          {formatDateAO(due)}
                        </span>
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-mono font-medium whitespace-nowrap leading-none ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-[#525E70] dark:text-[#8B95A5] py-4 text-center">
                Sem prazos pendentes configurados para os próximos dias.
              </p>
            )}
          </section>
        </div>
      </main>

      {/* Rodapé institucional */}
      <footer className="border-t border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#05070B]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#525E70] dark:text-[#8B95A5]">
          <span className="font-mono">
            {data.linkMeta?.expiresAt
              ? `Acesso seguro válido até ${formatDateAO(data.linkMeta.expiresAt)}`
              : `Portal do Cliente · ${data.officeName}`}
          </span>
          <span>
            Um produto{" "}
            <strong className="font-semibold tracking-wide text-[#005288] dark:text-[#38BDF8]">
              DISRUPTA
            </strong>
          </span>
        </div>
      </footer>
    </div>
  );
}
