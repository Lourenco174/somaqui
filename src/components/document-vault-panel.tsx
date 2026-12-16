"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  FileImage,
  FileText,
  FileUp,
  Lock,
  Mail,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { formatKz } from "@/lib/money";

interface Props {
  companyId: string;
}

type VaultFilter = "ALL" | "HIGH_OCR" | "NEEDS_REVIEW" | "DUPLICATES";

const METHOD_LABELS: Record<string, string> = {
  QR_AGT: "QR Code AGT",
  OCR_VISION: "Vision IA",
  OCR_TESSERACT: "OCR Tesseract (PT)",
  PDF_TEXT: "Leitor PDF",
  TEXT_PARSER: "Parser de Texto",
  FILENAME_HEURISTIC: "Nome do ficheiro",
};

export function getVaultOcrBadgeState(
  ocrConfidence: number | null | undefined,
  arithmeticMismatch?: boolean
) {
  const conf = Number(ocrConfidence ?? 0);
  const hasMismatch = Boolean(arithmeticMismatch);
  if (hasMismatch) {
    return {
      tone: "amber" as const,
      needsReview: true,
      hasMismatch: true,
      label: `Rever · ${conf}%`,
    };
  }
  if (conf < 80) {
    return {
      tone: "amber" as const,
      needsReview: true,
      hasMismatch: false,
      label: `${conf}%`,
    };
  }
  return {
    tone: "emerald" as const,
    needsReview: false,
    hasMismatch: false,
    label: `${conf}%`,
  };
}

function getFileVisual(filename: string) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) {
    return {
      icon: FileText,
      bg: "bg-rose-50",
      text: "text-rose-600",
      badge: "PDF",
    };
  }
  if (lower.endsWith(".xml") || lower.endsWith(".csv") || lower.endsWith(".txt")) {
    return {
      icon: FileCode2,
      bg: "bg-emerald-50",
      text: "text-emerald-700",
      badge: lower.split(".").pop()?.toUpperCase() ?? "DOC",
    };
  }
  return {
    icon: FileImage,
    bg: "bg-[#E8F0FE]",
    text: "text-[#0B57D0]",
    badge: "IMG",
  };
}

export function DocumentVaultPanel({ companyId }: Props) {
  const [files, setFiles] = useState<any[]>([]);
  const [inboxEmail, setInboxEmail] = useState("");
  const [selectedFile, setSelectedFile] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<VaultFilter>("ALL");
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    if (!companyId) return;
    const res = await fetch(`/api/documents/files?companyId=${companyId}`, { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      const loaded = d.files ?? [];
      setFiles(loaded);
      setInboxEmail(d.inboxEmail ?? "");
      if (!selectedFile && loaded.length > 0) setSelectedFile(loaded[0]);
    }
  }

  useEffect(() => {
    setSelectedFile(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  async function handleFilesUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || !companyId) return;
    setUploading(true);
    setMsg(null);
    setErr(null);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25_000);
    try {
      const form = new FormData();
      form.append("companyId", companyId);
      Array.from(fileList).forEach((f) => form.append("files", f));
      const res = await fetch("/api/documents/files", {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Falha ao carregar ficheiros.");
      const timedOutCount = (json.files ?? []).filter((f: any) =>
        Boolean(f.ocrExtractedJson?.ocrTimedOut || f.ocrExtracted?.ocrTimedOut)
      ).length;
      setMsg(
        timedOutCount > 0
          ? `${json.files.length} ficheiro(s) arquivado(s) com encriptação AES-256-GCM. O OCR de ${timedOutCount} imagem(ns) atingiu o limite rápido — reveja os campos no inspector.`
          : `${json.files.length} ficheiro(s) arquivado(s) com encriptação AES-256-GCM e extracção OCR/QR.`
      );
      if (json.files[0]) setSelectedFile(json.files[0]);
      await load();
    } catch (e: any) {
      if (e?.name === "AbortError") {
        setErr(
          "O carregamento excedeu o tempo limite. Tente novamente ou use um PDF/imagem mais leve."
        );
      } else {
        setErr(e.message || "Falha ao carregar ficheiros.");
      }
    } finally {
      clearTimeout(timeoutId);
      setUploading(false);
    }
  }

  function handleCopyInbox() {
    if (!inboxEmail || typeof navigator === "undefined") return;
    navigator.clipboard?.writeText(inboxEmail);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 1800);
  }

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((f) => {
      const ex = f.ocrExtractedJson ?? f.ocrExtracted ?? null;
      const badge = getVaultOcrBadgeState(f.ocrConfidence, ex?.arithmeticMismatch);
      if (filter === "HIGH_OCR" && badge.needsReview) return false;
      if (filter === "NEEDS_REVIEW" && !badge.needsReview) return false;
      if (filter === "DUPLICATES" && !f.semanticDuplicateReason) return false;

      if (!q) return true;
      const hay = [
        f.filename,
        ex?.supplierNif?.value,
        ex?.invoiceNumber?.value,
        ex?.issueDate?.value,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [files, filter, searchQuery]);

  const counts = useMemo(
    () => ({
      all: files.length,
      highOcr: files.filter((f) => {
        const ex = f.ocrExtractedJson ?? f.ocrExtracted ?? null;
        return !getVaultOcrBadgeState(f.ocrConfidence, ex?.arithmeticMismatch).needsReview;
      }).length,
      review: files.filter((f) => {
        const ex = f.ocrExtractedJson ?? f.ocrExtracted ?? null;
        return getVaultOcrBadgeState(f.ocrConfidence, ex?.arithmeticMismatch).needsReview;
      }).length,
      duplicates: files.filter((f) => Boolean(f.semanticDuplicateReason)).length,
    }),
    [files]
  );

  return (
    <section className="rounded-3xl border border-[#E0E3EB] bg-white p-5 sm:p-6 space-y-4">
      {/* Cabeçalho estilo Google Drive */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-medium text-[#1F1F1F] flex items-center gap-2">
              <span className="h-8 w-8 rounded-full bg-[#E8F0FE] text-[#0B57D0] inline-flex items-center justify-center">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </span>
              Arquivo Digital Privado · OCR &amp; QR Code
            </h2>
            <span className="rounded-full bg-[#F0F4F9] px-2.5 py-0.5 text-[11px] font-medium text-[#444746]">
              AES-256-GCM · Links 15 min
            </span>
          </div>
          <p className="text-xs text-[#444746] mt-1">
            Carregue facturas em PDF ou imagem para extracção automática de NIF, valores, IVA e detecção de duplicados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {inboxEmail ? (
            <button
              type="button"
              onClick={handleCopyInbox}
              title="Copiar endereço de entrada por e-mail"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F4F9] hover:bg-[#E1E9F5] border border-[#E0E3EB] px-3.5 py-1.5 text-xs text-[#1F1F1F] transition-colors cursor-pointer"
            >
              <Mail className="h-3.5 w-3.5 text-[#0B57D0]" aria-hidden="true" />
              <code className="font-mono font-medium">{inboxEmail}</code>
              {copiedEmail ? (
                <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3 text-[#444746]" aria-hidden="true" />
              )}
            </button>
          ) : null}

          <label className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-xs font-medium text-white shadow-xs transition-colors cursor-pointer">
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{uploading ? "A processar OCR..." : "Foto / Carregar PDF"}</span>
            <input
              type="file"
              multiple
              accept="image/*,.pdf,.txt,.xml,.csv"
              disabled={uploading}
              onChange={(e) => {
                handleFilesUpload(e.target.files);
                e.target.value = "";
              }}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      {/* Zona Drag & Drop compacta estilo Google Drive */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          handleFilesUpload(e.dataTransfer.files);
        }}
        className={`flex flex-col sm:flex-row items-center justify-center gap-3 rounded-2xl border border-dashed px-5 py-4 text-center sm:text-left cursor-pointer transition-colors ${
          dragActive
            ? "border-[#0B57D0] bg-[#E8F0FE]/70"
            : "border-[#C4C7C5] bg-[#F8FAFD] hover:border-[#0B57D0] hover:bg-[#F0F4F9]"
        }`}
      >
        <div className="h-10 w-10 rounded-full bg-white border border-[#E0E3EB] flex items-center justify-center shrink-0">
          <FileUp className="h-5 w-5 text-[#0B57D0]" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#1F1F1F]">
            {uploading
              ? "A encriptar e extrair campos OCR / QR Code..."
              : "Arraste e largue múltiplos PDFs ou fotografias de facturas aqui"}
          </p>
          <p className="text-[11px] text-[#444746] mt-0.5">
            Suporta PDF, JPG, PNG, WEBP, XML e CSV até 10 MB por ficheiro · Armazenamento privado isolado por empresa.
          </p>
        </div>
        <input
          type="file"
          multiple
          accept="image/*,.pdf,.txt,.xml,.csv"
          disabled={uploading}
          onChange={(e) => {
            handleFilesUpload(e.target.files);
            e.target.value = "";
          }}
          className="sr-only"
        />
      </label>

      {msg ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900">
          {msg}
        </div>
      ) : null}
      {err ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-900">
          {err}
        </div>
      ) : null}

      {/* Barra de pesquisa e chips Material 3 + Split Drive / Inspector */}
      {files.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="h-4 w-4 text-[#444746] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Pesquisar no arquivo por ficheiro, NIF ou factura..."
                className="w-full rounded-full bg-[#E9EEF6] focus:bg-white border border-transparent focus:border-[#0B57D0] pl-10 pr-4 py-2 text-xs text-[#1F1F1F] placeholder:text-[#444746] transition-colors outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["ALL", `Todos (${counts.all})`],
                  ["HIGH_OCR", `OCR ≥ 80% (${counts.highOcr})`],
                  ["NEEDS_REVIEW", `Por rever (${counts.review})`],
                  ["DUPLICATES", `Duplicados (${counts.duplicates})`],
                ] as Array<[VaultFilter, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    filter === id
                      ? "bg-[#C2E7FF] text-[#001D35]"
                      : "border border-[#E0E3EB] bg-white text-[#444746] hover:bg-[#F0F4F9]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Lista de ficheiros estilo Google Drive */}
            <div
              className={`${
                selectedFile ? "lg:col-span-7" : "lg:col-span-12"
              } rounded-2xl border border-[#E0E3EB] overflow-hidden`}
            >
              <div className="grid grid-cols-12 gap-2 px-4 py-2.5 bg-[#F8FAFD] border-b border-[#E0E3EB] text-[11px] font-medium text-[#444746]">
                <span className="col-span-6">Ficheiro</span>
                <span className="col-span-3">NIF / Factura</span>
                <span className="col-span-3 text-right">Confiança OCR</span>
              </div>
              <div className="divide-y divide-[#EDF0F5] max-h-[380px] overflow-y-auto">
                {filteredFiles.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#444746]">
                    Nenhum ficheiro corresponde aos filtros seleccionados.
                  </div>
                ) : (
                  filteredFiles.map((f) => {
                    const vis = getFileVisual(f.filename || "");
                    const Icon = vis.icon;
                    const isSelected = selectedFile?.id === f.id;
                    const ex = f.ocrExtractedJson ?? f.ocrExtracted ?? null;
                    const badge = getVaultOcrBadgeState(f.ocrConfidence, ex?.arithmeticMismatch);
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSelectedFile(f)}
                        className={`w-full text-left grid grid-cols-12 gap-2 items-center px-4 py-3 text-xs transition-colors cursor-pointer ${
                          isSelected ? "bg-[#E8F0FE]" : "hover:bg-[#F8FAFD]"
                        }`}
                      >
                        <div className="col-span-6 flex items-center gap-2.5 min-w-0">
                          <span
                            className={`h-8 w-8 rounded-lg ${vis.bg} ${vis.text} inline-flex items-center justify-center shrink-0`}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <p className="font-medium text-[#1F1F1F] truncate">{f.filename}</p>
                            {f.semanticDuplicateReason ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-800">
                                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                Possível duplicado
                              </span>
                            ) : (
                              <span className="text-[10px] text-[#444746]">
                                {ex?.totalMinor?.value != null
                                  ? formatKz(ex.totalMinor.value)
                                  : "Valor por rever"}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="col-span-3 min-w-0 text-[11px] text-[#444746]">
                          <p className="font-mono truncate">
                            {ex?.invoiceNumber?.value ?? "—"}
                          </p>
                          <p className="text-[10px] text-[#5F6368] truncate">
                            {ex?.supplierNif?.value ?? "Sem NIF"}
                          </p>
                        </div>

                        <div className="col-span-3 flex justify-end">
                          <span
                            title={
                              badge.hasMismatch
                                ? ex?.arithmeticNote || "Divergência aritmética Base+IVA≠Total"
                                : undefined
                            }
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                              badge.tone === "emerald"
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                : "bg-amber-50 text-amber-800 border border-amber-200"
                            }`}
                          >
                            {badge.hasMismatch ? (
                              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-700" aria-hidden="true" />
                            ) : null}
                            <span>{badge.label}</span>
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Inspector lateral direito estilo Google Drive */}
            {selectedFile ? (() => {
              const ex = selectedFile.ocrExtractedJson ?? selectedFile.ocrExtracted ?? null;
              const methodLabel = METHOD_LABELS[ex?.extractionMethod ?? ""] ?? ex?.extractionMethod ?? "OCR";
              return (
              <aside className="lg:col-span-5 rounded-2xl border border-[#E0E3EB] bg-[#F8FAFD] p-4 sm:p-5 space-y-4 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="h-9 w-9 rounded-xl bg-white border border-[#E0E3EB] text-[#0B57D0] inline-flex items-center justify-center shrink-0">
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-medium text-sm text-[#1F1F1F] truncate">{selectedFile.filename}</h3>
                      <p className="text-[11px] text-[#444746] flex flex-wrap items-center gap-1.5">
                        <span>{methodLabel} · {selectedFile.ocrConfidence ?? 0}% confiança</span>
                        {ex?.arithmeticMismatch ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                            <AlertTriangle className="h-3 w-3 shrink-0 text-amber-700" aria-hidden="true" />
                            Rever
                          </span>
                        ) : null}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedFile(null)}
                    aria-label="Fechar inspector de ficheiro"
                    className="rounded-full p-1 text-[#444746] hover:bg-[#E8EAED] cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {selectedFile.semanticDuplicateReason ? (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                    <span>{selectedFile.semanticDuplicateReason}</span>
                  </div>
                ) : null}

                {ex?.arithmeticMismatch ? (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-rose-950">
                    {ex.arithmeticNote}
                  </div>
                ) : null}

                <div className="rounded-2xl bg-white border border-[#E0E3EB] divide-y divide-[#EDF0F5]">
                  {ex?.supplierName?.value ? (
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                      <span className="text-[#444746]">Fornecedor</span>
                      <strong className="text-[#1F1F1F] text-right truncate max-w-[60%]">
                        {ex.supplierName.value}
                      </strong>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-[#444746]">NIF Fornecedor</span>
                    <strong className="font-mono text-[#1F1F1F]">
                      {ex?.supplierNif?.value ?? "Por rever"}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-[#444746]">N.º Factura</span>
                    <strong className="font-mono text-[#1F1F1F]">
                      {ex?.invoiceNumber?.value ?? "Por rever"}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-[#444746]">Data de Emissão</span>
                    <strong className="text-[#1F1F1F]">
                      {ex?.issueDate?.value ?? "Por rever"}
                    </strong>
                  </div>
                  {ex?.baseMinor?.value != null ? (
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#444746]">Base Tributável</span>
                      <strong className="tabular-nums text-[#1F1F1F] whitespace-nowrap">
                        {formatKz(ex.baseMinor.value)}
                      </strong>
                    </div>
                  ) : null}
                  {ex?.vatMinor?.value != null ? (
                    <div className="flex items-center justify-between px-3.5 py-2.5">
                      <span className="text-[#444746]">
                        IVA{ex?.vatRatePct?.value != null ? ` (${ex.vatRatePct.value}%)` : ""}
                      </span>
                      <strong className="tabular-nums text-[#1F1F1F] whitespace-nowrap">
                        {formatKz(ex.vatMinor.value)}
                      </strong>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-[#444746]">Total Extraído</span>
                    <strong className="text-sm font-semibold tabular-nums text-[#0B57D0] whitespace-nowrap">
                      {ex?.totalMinor?.value != null
                        ? formatKz(ex.totalMinor.value)
                        : "Por rever"}
                    </strong>
                  </div>
                </div>

                {ex?.suggestedWithholding ? (
                  <div className="rounded-xl bg-[#E8F0FE] px-3 py-2 text-[11px] font-medium text-[#001D35]">
                    {ex.suggestedWithholding}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Link
                    href={`/lancamentos?companyId=${companyId}`}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] px-4 py-2 text-xs font-medium text-white transition-colors"
                  >
                    <span>Criar lançamento</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  {selectedFile.signedUrl ? (
                    <a
                      href={selectedFile.signedUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#F0F4F9] px-3.5 py-2 text-xs font-medium text-[#1F1F1F] transition-colors"
                    >
                      <span>Abrir ficheiro</span>
                      <ExternalLink className="h-3 w-3 text-[#0B57D0]" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              </aside>
              );
            })() : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
