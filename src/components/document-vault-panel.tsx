"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, FileUp, Lock, Mail, Sparkles } from "lucide-react";
import { formatKz } from "@/lib/money";

interface Props {
  companyId: string;
}

export function DocumentVaultPanel({ companyId }: Props) {
  const [files, setFiles] = useState<any[]>([]);
  const [inboxEmail, setInboxEmail] = useState("");
  const [selectedFile, setSelectedFile] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    if (!companyId) return;
    const res = await fetch(`/api/documents/files?companyId=${companyId}`, { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setFiles(d.files ?? []);
      setInboxEmail(d.inboxEmail ?? "");
      if (!selectedFile && d.files?.length > 0) setSelectedFile(d.files[0]);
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
    try {
      const form = new FormData();
      form.append("companyId", companyId);
      Array.from(fileList).forEach((f) => form.append("files", f));
      const res = await fetch("/api/documents/files", { method: "POST", body: form });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Falha ao carregar ficheiros.");
      setMsg(
        `${json.files.length} ficheiro(s) arquivado(s) com encriptação AES-256-GCM e extracção OCR/QR.`
      );
      if (json.files[0]) setSelectedFile(json.files[0]);
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#17243A] flex items-center gap-1.5">
            <Lock className="h-4 w-4 text-[#0F967D]" aria-hidden="true" />
            Arquivo Digital Privado + Extracção OCR / QR Code (Split-Screen)
          </h2>
          <p className="text-xs text-[#5A6578] mt-0.5">
            Ficheiros encriptados (AES-256-GCM) com links assinados temporários (15 min) e detecção semântica de duplicados.
          </p>
        </div>

        {inboxEmail ? (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#FAF8F2] border border-[#E5E1D7] px-3 py-1.5 text-xs text-[#17243A]">
            <Mail className="h-3.5 w-3.5 text-[#0F967D]" aria-hidden="true" />
            <span>E-mail de entrada:</span>
            <code className="font-mono font-semibold">{inboxEmail}</code>
          </div>
        ) : null}
      </div>

      <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#DCD6C8] bg-[#FAF8F2]/70 hover:border-[#16B89A] p-5 text-center cursor-pointer transition-colors">
        <FileUp className="h-6 w-6 text-[#0F967D] mb-1.5" aria-hidden="true" />
        <span className="text-xs font-semibold text-[#17243A]">
          {uploading
            ? "A encriptar e extrair dados OCR/QR..."
            : "Arraste ou seleccione múltiplos PDFs / fotografias de facturas"}
        </span>
        <span className="text-[11px] text-[#5A6578] mt-0.5">
          PDF, JPG, PNG, WEBP, XML ou TXT (até 10 MB por ficheiro)
        </span>
        <input
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.xml,.csv"
          onChange={(e) => handleFilesUpload(e.target.files)}
          className="sr-only"
        />
      </label>

      {msg ? <p className="text-xs text-emerald-800">{msg}</p> : null}
      {err ? <p className="text-xs text-rose-700">{err}</p> : null}

      {files.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-2 max-h-96 overflow-y-auto pr-1">
            {files.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedFile(f)}
                className={`w-full text-left rounded-lg border p-3 text-xs cursor-pointer ${
                  selectedFile?.id === f.id
                    ? "border-[#16B89A] bg-[#E9F8F5]/60"
                    : "border-[#ECE8DF] hover:bg-[#FAF8F2]"
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold text-[#17243A]">
                  <span className="truncate">{f.filename}</span>
                  <span className="rounded bg-white border border-[#DCD6C8] px-1.5 py-0.5 text-[10px]">
                    OCR {f.ocrConfidence}%
                  </span>
                </div>
                {f.semanticDuplicateReason ? (
                  <div className="text-[11px] text-amber-800 mt-1 flex items-center gap-1">
                    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                    Possível duplicado semântico
                  </div>
                ) : null}
              </button>
            ))}
          </div>

          {selectedFile ? (
            <div className="lg:col-span-7 rounded-xl border border-[#ECE8DF] bg-[#FAF8F2] p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#17243A] flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#0F967D]" aria-hidden="true" />
                  Campos extraídos ({selectedFile.ocrExtractedJson?.extractionMethod ?? "OCR"})
                </span>
                <a
                  href={selectedFile.signedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#0F967D] hover:underline font-medium"
                >
                  Abrir documento privado
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>

              {selectedFile.semanticDuplicateReason ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-950">
                  {selectedFile.semanticDuplicateReason}
                </div>
              ) : null}

              {selectedFile.ocrExtractedJson?.arithmeticMismatch ? (
                <div className="rounded-lg border border-rose-300 bg-rose-50 p-2.5 text-rose-950">
                  {selectedFile.ocrExtractedJson.arithmeticNote}
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-2 bg-white rounded-lg border border-[#ECE8DF] p-3">
                <div>
                  <span className="text-[#5A6578]">NIF Fornecedor:</span>{" "}
                  <strong>{selectedFile.ocrExtractedJson?.supplierNif?.value ?? "Por rever"}</strong>
                </div>
                <div>
                  <span className="text-[#5A6578]">N.º Factura:</span>{" "}
                  <strong>{selectedFile.ocrExtractedJson?.invoiceNumber?.value ?? "Por rever"}</strong>
                </div>
                <div>
                  <span className="text-[#5A6578]">Data:</span>{" "}
                  <strong>{selectedFile.ocrExtractedJson?.issueDate?.value ?? "Por rever"}</strong>
                </div>
                <div>
                  <span className="text-[#5A6578]">Total:</span>{" "}
                  <strong>
                    {selectedFile.ocrExtractedJson?.totalMinor?.value != null
                      ? formatKz(selectedFile.ocrExtractedJson.totalMinor.value)
                      : "Por rever"}
                  </strong>
                </div>
              </div>

              {selectedFile.ocrExtractedJson?.suggestedWithholding ? (
                <div className="text-[11px] text-[#0F967D] font-medium">
                  {selectedFile.ocrExtractedJson.suggestedWithholding}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
