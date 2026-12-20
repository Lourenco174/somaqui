"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCode2,
  FileImage,
  FileText,
  FileUp,
  Lock,
  Mail,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import {
  preprocessPhotoAndScanQrClient,
  scanCanvasForQrCode,
} from "@/lib/client-ocr-preprocess";
import { formatKz, minorToInputString, parseMoneyToMinor } from "@/lib/money";

interface Props {
  companyId: string;
}

type VaultFilter = "ALL" | "HIGH_OCR" | "NEEDS_REVIEW" | "DUPLICATES" | "POSTED";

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
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<VaultFilter>("ALL");
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Automação pós-leitura OCR/QR
  const [autoCreateEntry, setAutoCreateEntry] = useState(true);
  const [autoPostHighConf, setAutoPostHighConf] = useState(false);

  // Edição manual inline no inspector
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({
    supplierName: "",
    supplierNif: "",
    invoiceNumber: "",
    issueDate: "",
    baseText: "",
    vatText: "",
    totalText: "",
  });

  // Câmara ao vivo + Scanner QR
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [liveQrStatus, setLiveQrStatus] = useState("Aponte a câmara ao QR Code ou factura...");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const qrCapturedRef = useRef(false);

  async function load(preferSelectId?: string) {
    if (!companyId) return;
    const res = await fetch(`/api/documents/files?companyId=${companyId}`, { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      const loaded = d.files ?? [];
      setFiles(loaded);
      setInboxEmail(d.inboxEmail ?? "");
      if (preferSelectId) {
        const match = loaded.find((x: any) => x.id === preferSelectId);
        if (match) setSelectedFile(match);
      } else if (selectedFile) {
        const refreshed = loaded.find((x: any) => x.id === selectedFile.id);
        setSelectedFile(refreshed ?? loaded[0] ?? null);
      } else if (loaded.length > 0) {
        setSelectedFile(loaded[0]);
      }
    }
  }

  useEffect(() => {
    setSelectedFile(null);
    setEditing(false);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startEdit(f: any) {
    const ex = f.ocrExtractedJson ?? f.ocrExtracted ?? {};
    setEditForm({
      supplierName: ex.supplierName?.value ?? "",
      supplierNif: ex.supplierNif?.value ?? "",
      invoiceNumber: ex.invoiceNumber?.value ?? "",
      issueDate: ex.issueDate?.value ?? "",
      baseText: ex.baseMinor?.value != null ? minorToInputString(ex.baseMinor.value) : "",
      vatText: ex.vatMinor?.value != null ? minorToInputString(ex.vatMinor.value) : "",
      totalText: ex.totalMinor?.value != null ? minorToInputString(ex.totalMinor.value) : "",
    });
    setEditing(true);
  }

  async function uploadPreparedFiles(rawFiles: File[], explicitQrHints?: string[]) {
    if (rawFiles.length === 0 || !companyId) return;
    setUploading(true);
    setMsg(null);
    setErr(null);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 50_000);
    try {
      const form = new FormData();
      form.append("companyId", companyId);
      form.append("autoCreateEntry", String(autoCreateEntry));
      form.append("autoPostHighConfidence", String(autoPostHighConf));

      const hints: string[] = [];
      for (let i = 0; i < rawFiles.length; i++) {
        const raw = rawFiles[i];
        const pre = await preprocessPhotoAndScanQrClient(raw);
        form.append("files", pre.file);
        hints.push(explicitQrHints?.[i] || pre.qrText || "");
      }
      form.append("clientQrHints", JSON.stringify(hints));

      const res = await fetch("/api/documents/files", {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Falha ao carregar ficheiros.");

      const uploadedList: any[] = json.files ?? [];
      const autoEntriesCount = uploadedList.filter((f) => Boolean(f.autoEntry)).length;
      const timedOutCount = uploadedList.filter((f) =>
        Boolean(f.ocrExtractedJson?.ocrTimedOut || f.ocrExtracted?.ocrTimedOut)
      ).length;
      const skippedReasons = uploadedList
        .map((f) => f.autoEntrySkippedReason)
        .filter(Boolean) as string[];

      const parts = [
        `${uploadedList.length} ficheiro(s) arquivado(s) com encriptação AES-256-GCM.`,
      ];
      if (autoEntriesCount > 0) {
        parts.push(
          `${autoEntriesCount} lançamento(s) contabilístico(s) criado(s) automaticamente após leitura OCR/QR.`
        );
      } else if (autoCreateEntry && skippedReasons.length > 0) {
        parts.push(`Lançamento automático pendente: ${skippedReasons[0]}`);
      }
      if (timedOutCount > 0) {
        parts.push(
          `OCR de ${timedOutCount} imagem(ns) atingiu o limite rápido — reveja os campos no inspector.`
        );
      }
      setMsg(parts.join(" "));
      if (json.errors?.length > 0) {
        setErr(json.errors.map((e: any) => `${e.filename}: ${e.error}`).join(" | "));
      }
      const firstId = uploadedList[0]?.id;
      await load(firstId);
    } catch (e: any) {
      if (e?.name === "AbortError") {
        setErr("O carregamento excedeu o tempo limite. Tente novamente ou use um PDF/imagem mais leve.");
      } else {
        setErr(e.message || "Falha ao carregar ficheiros.");
      }
    } finally {
      clearTimeout(timeoutId);
      setUploading(false);
    }
  }

  async function handleFilesUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    await uploadPreparedFiles(Array.from(fileList));
  }

  function stopCamera() {
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    qrCapturedRef.current = false;
  }

  async function openCameraModal() {
    setCameraError(null);
    setLiveQrStatus("A iniciar câmara...");
    setCameraOpen(true);
    qrCapturedRef.current = false;
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        throw new Error("O browser não suporta acesso directo à câmara neste dispositivo.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setLiveQrStatus("Aponte para o QR Code ou para a factura completa.");

      // Espera o ref do video montar
      setTimeout(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          videoRef.current.play().catch(() => {});
        }
      }, 60);

      // Scan contínuo de QR Code a cada 450ms
      scanIntervalRef.current = setInterval(() => {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || qrCapturedRef.current) return;
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!w || !h) return;

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, w, h);

        const qr = scanCanvasForQrCode(canvas);
        if (qr) {
          qrCapturedRef.current = true;
          setLiveQrStatus("QR Code detectado! A enviar e contabilizar...");
          canvas.toBlob(
            async (blob) => {
              stopCamera();
              setCameraOpen(false);
              if (blob) {
                const file = new File([blob], `qr-factura-${Date.now()}.jpg`, {
                  type: "image/jpeg",
                });
                await uploadPreparedFiles([file], [qr]);
              }
            },
            "image/jpeg",
            0.92
          );
        }
      }, 450);
    } catch (e: any) {
      setCameraError(e?.message || "Não foi possível abrir a câmara. Verifique as permissões do browser.");
    }
  }

  function capturePhotoFromCamera() {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const qrHint = scanCanvasForQrCode(canvas) || "";
    canvas.toBlob(
      async (blob) => {
        stopCamera();
        setCameraOpen(false);
        if (blob) {
          const file = new File([blob], `foto-factura-${Date.now()}.jpg`, {
            type: "image/jpeg",
          });
          await uploadPreparedFiles([file], [qrHint]);
        }
      },
      "image/jpeg",
      0.92
    );
  }

  async function handleReprocess(fileId: string) {
    setBusyAction("reprocess");
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/documents/files", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reprocess", fileId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao reprocessar OCR/QR.");
      setMsg(
        `Leitura reprocessada (${METHOD_LABELS[json.file?.ocrExtractedJson?.extractionMethod] ?? "OCR"} · ${json.file?.ocrConfidence ?? 0}% confiança).`
      );
      await load(fileId);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveEdit(fileId: string) {
    setBusyAction("save_edit");
    setMsg(null);
    setErr(null);
    try {
      const parseOpt = (s: string) => (s.trim() ? parseMoneyToMinor(s) : null);
      const res = await fetch("/api/documents/files", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_fields",
          fileId,
          fields: {
            supplierName: editForm.supplierName.trim() || null,
            supplierNif: editForm.supplierNif.trim() || null,
            invoiceNumber: editForm.invoiceNumber.trim() || null,
            issueDate: editForm.issueDate.trim() || null,
            baseMinor: parseOpt(editForm.baseText),
            vatMinor: parseOpt(editForm.vatText),
            totalMinor: parseOpt(editForm.totalText),
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao guardar correcções.");
      setEditing(false);
      setMsg("Campos actualizados e validados.");
      await load(fileId);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePostSingleFile(fileId: string, autoPost = false) {
    setBusyAction("post_single");
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/automation/autopilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "post_vault_file", fileId, autoPost }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Falha ao contabilizar ficheiro.");
      setMsg(
        `Lançamento #${json.entryNumber} (${json.status}) criado automaticamente em ${json.expenseAccountCode} — ${json.expenseAccountName} (${formatKz(json.totalMinor)}).`
      );
      await load(fileId);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePostBatchValid() {
    setBusyAction("post_batch");
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/automation/autopilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "post_all_valid_vault_files",
          companyId,
          autoPost: autoPostHighConf,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Falha ao contabilizar lote.");
      setMsg(
        `Contabilização em lote concluída: ${json.createdCount} lançamento(s) criado(s), ${json.skippedCount} reservado(s) para revisão manual.`
      );
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusyAction(null);
    }
  }

  function handleCopyInbox() {
    if (!inboxEmail || typeof navigator === "undefined") return;
    navigator.clipboard?.writeText(inboxEmail);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 1800);
  }

  const readyToPostCount = useMemo(() => {
    return files.filter((f) => {
      if (f.documentId || f.semanticDuplicateReason) return false;
      const ex = f.ocrExtractedJson ?? f.ocrExtracted ?? null;
      if (ex?.arithmeticMismatch) return false;
      return (f.ocrConfidence ?? 0) >= 70 && Boolean(ex?.totalMinor?.value > 0);
    }).length;
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((f) => {
      const ex = f.ocrExtractedJson ?? f.ocrExtracted ?? null;
      const badge = getVaultOcrBadgeState(f.ocrConfidence, ex?.arithmeticMismatch);
      if (filter === "HIGH_OCR" && badge.needsReview) return false;
      if (filter === "NEEDS_REVIEW" && !badge.needsReview) return false;
      if (filter === "DUPLICATES" && !f.semanticDuplicateReason) return false;
      if (filter === "POSTED" && !f.documentId) return false;

      if (!q) return true;
      const hay = [
        f.filename,
        ex?.supplierName?.value,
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
      posted: files.filter((f) => Boolean(f.documentId)).length,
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
              EXIF · Multi-Escala QR · PDF Scanned
            </span>
          </div>
          <p className="text-xs text-[#444746] mt-1">
            Carregue facturas em PDF ou foto (ou leia pela câmara). Após leitura bem-sucedida de OCR/QR, o lançamento equilibrado é criado automaticamente.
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

          {readyToPostCount > 0 ? (
            <button
              type="button"
              disabled={busyAction === "post_batch"}
              onClick={handlePostBatchValid}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-full bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-medium text-white shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {busyAction === "post_batch"
                  ? "A contabilizar..."
                  : `Contabilizar válidos (${readyToPostCount})`}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            disabled={uploading}
            onClick={openCameraModal}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-full border border-[#0B57D0] bg-white hover:bg-[#E8F0FE] px-4 py-2 text-xs font-medium text-[#0B57D0] transition-colors cursor-pointer disabled:opacity-50"
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Câmara / Ler QR</span>
          </button>

          <label className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-4 py-2 text-xs font-medium text-white shadow-xs transition-colors cursor-pointer">
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{uploading ? "A processar OCR/QR..." : "Foto / Carregar PDF"}</span>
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

      {/* Opções de lançamento automático pós-leitura */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl bg-[#F8FAFD] border border-[#E0E3EB] px-4 py-2.5 text-xs">
        <label className="inline-flex items-center gap-2 text-[#1F1F1F] font-medium cursor-pointer">
          <input
            type="checkbox"
            checked={autoCreateEntry}
            onChange={(e) => setAutoCreateEntry(e.target.checked)}
            className="accent-[#0B57D0]"
          />
          <span>Lançar automaticamente após leitura OCR/QR (Base + IVA + Fornecedor)</span>
        </label>
        {autoCreateEntry ? (
          <label className="inline-flex items-center gap-2 text-[#444746] cursor-pointer">
            <input
              type="checkbox"
              checked={autoPostHighConf}
              onChange={(e) => setAutoPostHighConf(e.target.checked)}
              className="accent-[#0B57D0]"
            />
            <span>Publicar automaticamente se confiança ≥ 90%</span>
          </label>
        ) : null}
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
              ? "A optimizar imagem, ler QR Code/OCR e preparar lançamento..."
              : "Arraste e largue múltiplos PDFs (incluindo digitalizados) ou fotografias de facturas aqui"}
          </p>
          <p className="text-[11px] text-[#444746] mt-0.5">
            Corrige rotação EXIF do telemóvel, lê QR Codes nos cantos/rodapé e faz 2 passagens OCR antes de gerar o lançamento.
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

      {/* Lista e Inspector */}
      {files.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="h-4 w-4 text-[#444746] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Pesquisar por ficheiro, fornecedor, NIF ou factura..."
                className="w-full rounded-full bg-[#E9EEF6] focus:bg-white border border-transparent focus:border-[#0B57D0] pl-10 pr-4 py-2 text-xs text-[#1F1F1F] placeholder:text-[#444746] transition-colors outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["ALL", `Todos (${counts.all})`],
                  ["HIGH_OCR", `OCR ≥ 80% (${counts.highOcr})`],
                  ["NEEDS_REVIEW", `Por rever (${counts.review})`],
                  ["POSTED", `Lançados (${counts.posted})`],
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
            {/* Lista de ficheiros */}
            <div
              className={`${
                selectedFile ? "lg:col-span-7" : "lg:col-span-12"
              } rounded-2xl border border-[#E0E3EB] overflow-hidden`}
            >
              <div className="grid grid-cols-12 gap-2 px-4 py-2.5 bg-[#F8FAFD] border-b border-[#E0E3EB] text-[11px] font-medium text-[#444746]">
                <span className="col-span-6">Ficheiro</span>
                <span className="col-span-3">NIF / Factura</span>
                <span className="col-span-3 text-right">Estado / OCR</span>
              </div>
              <div className="divide-y divide-[#EDF0F5] max-h-[420px] overflow-y-auto">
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
                        onClick={() => {
                          setSelectedFile(f);
                          setEditing(false);
                        }}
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
                            {f.linkedEntry ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700">
                                <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                Lançado #{f.linkedEntry.entryNumber}
                              </span>
                            ) : f.semanticDuplicateReason ? (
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
                          <p className="font-mono truncate">{ex?.invoiceNumber?.value ?? "—"}</p>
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

            {/* Inspector lateral */}
            {selectedFile ? (() => {
              const ex = selectedFile.ocrExtractedJson ?? selectedFile.ocrExtracted ?? null;
              const methodLabel =
                METHOD_LABELS[ex?.extractionMethod ?? ""] ?? ex?.extractionMethod ?? "OCR";
              const canAutoPostNow =
                !selectedFile.documentId &&
                !ex?.arithmeticMismatch &&
                Boolean(ex?.totalMinor?.value > 0);
              return (
                <aside className="lg:col-span-5 rounded-2xl border border-[#E0E3EB] bg-[#F8FAFD] p-4 sm:p-5 space-y-3.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="h-9 w-9 rounded-xl bg-white border border-[#E0E3EB] text-[#0B57D0] inline-flex items-center justify-center shrink-0">
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="font-medium text-sm text-[#1F1F1F] truncate">
                          {selectedFile.filename}
                        </h3>
                        <p className="text-[11px] text-[#444746] flex flex-wrap items-center gap-1.5">
                          <span>
                            {methodLabel} · {selectedFile.ocrConfidence ?? 0}% confiança
                          </span>
                          {ex?.arithmeticMismatch ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-700" />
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

                  {selectedFile.linkedEntry ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-950 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        Lançamento #{selectedFile.linkedEntry.entryNumber} ({selectedFile.linkedEntry.status})
                      </span>
                      <Link
                        href={`/lancamentos/${selectedFile.linkedEntry.id}`}
                        className="font-semibold text-[#0B57D0] hover:underline"
                      >
                        Abrir →
                      </Link>
                    </div>
                  ) : null}

                  {selectedFile.semanticDuplicateReason ? (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                      <span>{selectedFile.semanticDuplicateReason}</span>
                    </div>
                  ) : null}

                  {ex?.arithmeticMismatch ? (
                    <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-rose-950">
                      {ex.arithmeticNote}
                    </div>
                  ) : null}

                  {editing ? (
                    <div className="rounded-2xl bg-white border border-[#0B57D0]/40 p-3.5 space-y-2.5">
                      <div className="grid grid-cols-1 gap-2">
                        <label className="space-y-0.5">
                          <span className="text-[11px] text-[#444746]">Fornecedor</span>
                          <input
                            value={editForm.supplierName}
                            onChange={(e) => setEditForm((p) => ({ ...p, supplierName: e.target.value }))}
                            className="w-full rounded-lg border border-[#C4C7C5] px-2.5 py-1.5 text-xs"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="space-y-0.5">
                            <span className="text-[11px] text-[#444746]">NIF</span>
                            <input
                              value={editForm.supplierNif}
                              onChange={(e) => setEditForm((p) => ({ ...p, supplierNif: e.target.value }))}
                              className="w-full rounded-lg border border-[#C4C7C5] px-2.5 py-1.5 text-xs font-mono"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="text-[11px] text-[#444746]">N.º Factura</span>
                            <input
                              value={editForm.invoiceNumber}
                              onChange={(e) => setEditForm((p) => ({ ...p, invoiceNumber: e.target.value }))}
                              className="w-full rounded-lg border border-[#C4C7C5] px-2.5 py-1.5 text-xs font-mono"
                            />
                          </label>
                        </div>
                        <label className="space-y-0.5">
                          <span className="text-[11px] text-[#444746]">Data (AAAA-MM-DD)</span>
                          <input
                            type="date"
                            value={editForm.issueDate}
                            onChange={(e) => setEditForm((p) => ({ ...p, issueDate: e.target.value }))}
                            className="w-full rounded-lg border border-[#C4C7C5] px-2.5 py-1.5 text-xs"
                          />
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          <label className="space-y-0.5">
                            <span className="text-[11px] text-[#444746]">Base</span>
                            <input
                              value={editForm.baseText}
                              onChange={(e) => setEditForm((p) => ({ ...p, baseText: e.target.value }))}
                              className="w-full rounded-lg border border-[#C4C7C5] px-2 py-1.5 text-xs tabular-nums"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="text-[11px] text-[#444746]">IVA</span>
                            <input
                              value={editForm.vatText}
                              onChange={(e) => setEditForm((p) => ({ ...p, vatText: e.target.value }))}
                              className="w-full rounded-lg border border-[#C4C7C5] px-2 py-1.5 text-xs tabular-nums"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="text-[11px] text-[#444746]">Total</span>
                            <input
                              value={editForm.totalText}
                              onChange={(e) => setEditForm((p) => ({ ...p, totalText: e.target.value }))}
                              className="w-full rounded-lg border border-[#C4C7C5] px-2 py-1.5 text-xs tabular-nums"
                            />
                          </label>
                        </div>
                      </div>
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyAction === "save_edit"}
                          onClick={() => handleSaveEdit(selectedFile.id)}
                          className="inline-flex items-center gap-1 rounded-full bg-[#0B57D0] text-white px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                        >
                          <Save className="h-3.5 w-3.5" />
                          Guardar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditing(false)}
                          className="rounded-full border border-[#C4C7C5] px-3 py-1.5 text-xs text-[#444746] cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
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
                  )}

                  {ex?.suggestedWithholding ? (
                    <div className="rounded-xl bg-[#E8F0FE] px-3 py-2 text-[11px] font-medium text-[#001D35]">
                      {ex.suggestedWithholding}
                    </div>
                  ) : null}

                  {/* Acções OCR / Edição / Lançamento Automático */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAction === "reprocess"}
                      onClick={() => handleReprocess(selectedFile.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#F0F4F9] px-3 py-1.5 text-[11px] font-medium text-[#1F1F1F] cursor-pointer"
                    >
                      <RefreshCw className={`h-3 w-3 ${busyAction === "reprocess" ? "animate-spin" : ""}`} />
                      Reprocessar OCR/QR
                    </button>
                    {!editing ? (
                      <button
                        type="button"
                        onClick={() => startEdit(selectedFile)}
                        className="inline-flex items-center gap-1 rounded-full border border-[#C4C7C5] bg-white hover:bg-[#F0F4F9] px-3 py-1.5 text-[11px] font-medium text-[#1F1F1F] cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                        Editar Campos
                      </button>
                    ) : null}
                  </div>

                  <div className="flex flex-col gap-2 pt-1">
                    {canAutoPostNow ? (
                      <button
                        type="button"
                        disabled={busyAction === "post_single"}
                        onClick={() => handlePostSingleFile(selectedFile.id, false)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {busyAction === "post_single"
                            ? "A contabilizar..."
                            : "Contabilizar Agora (Auto PGC + IVA)"}
                        </span>
                      </button>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/lancamentos?companyId=${companyId}&fromVaultFile=${selectedFile.id}`}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] px-4 py-2 text-xs font-medium text-white transition-colors"
                      >
                        <span>Abrir no Compositor</span>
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
                  </div>
                </aside>
              );
            })() : null}
          </div>
        </div>
      ) : null}

      {/* Modal de Câmara ao Vivo / Leitor QR Code */}
      {cameraOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            stopCamera();
            setCameraOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Câmara e Leitor de QR Code"
            className="w-full max-w-lg rounded-3xl bg-white overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E0E3EB]">
              <h3 className="text-sm font-semibold text-[#1F1F1F] flex items-center gap-2">
                <Camera className="h-4 w-4 text-[#0B57D0]" />
                Digitalizar Factura ou QR Code AGT
              </h3>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  setCameraOpen(false);
                }}
                aria-label="Fechar câmara"
                className="rounded-full p-1 text-[#444746] hover:bg-[#F0F4F9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {cameraError ? (
                <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
                  {cameraError}
                </div>
              ) : (
                <>
                  <div className="relative aspect-[4/3] w-full rounded-2xl bg-black overflow-hidden">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/70 border-dashed" />
                  </div>
                  <p className="text-center text-xs text-[#444746]">{liveQrStatus}</p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={capturePhotoFromCamera}
                      className="inline-flex items-center gap-2 rounded-full bg-[#0B57D0] hover:bg-[#0842A0] px-5 py-2.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Camera className="h-4 w-4" />
                      Fotografar Factura
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopCamera();
                        setCameraOpen(false);
                      }}
                      className="rounded-full border border-[#C4C7C5] px-4 py-2.5 text-xs font-medium text-[#444746] cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
