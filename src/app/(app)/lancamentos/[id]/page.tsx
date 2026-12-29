"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Lock,
  Printer,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { sanitizeEntryDescriptionForDisplay } from "@/lib/audit-labels";
import { apiFetchJson, ClientApiError } from "@/lib/client-api";
import { formatDateAO, formatDateTimeAO } from "@/lib/format";
import { formatKz } from "@/lib/money";

interface EntryDetail {
  id: string;
  companyId: string;
  companyName: string;
  periodId: string;
  periodName: string;
  periodStatus: string;
  journalCode: string;
  journalName: string;
  entryNumber: number;
  entryDate: string;
  description: string;
  status: string;
  totalDebitMinor: number;
  totalCreditMinor: number;
  reversalOfEntryId: string | null;
  reversedByEntryId: string | null;
  reversalReason: string | null;
  rejectionReason?: string | null;
  postedAt: string | null;
  createdAt: string;
  sourceDocument: {
    id: string;
    docType: string;
    docNumber: string;
    docDate: string;
    description: string;
    amountMinor: number;
  } | null;
  lines: {
    id: string;
    lineNumber: number;
    accountId: string;
    accountCode: string;
    accountName: string;
    description: string;
    lineDate: string;
    debitMinor: number;
    creditMinor: number;
  }[];
}

export default function EntryDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const entryId = params.id;

  const [entry, setEntry] = useState<EntryDetail | null>(null);
  const [role, setRole] = useState<string>("TECHNICIAN");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [showReverse, setShowReverse] = useState(false);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseDate, setReverseDate] = useState("");
  const [showReject, setShowReject] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [data, me] = await Promise.all([
        apiFetchJson<{ entry: EntryDetail }>(`/api/entries/${entryId}`),
        apiFetchJson<{ role?: string }>("/api/auth/me"),
      ]);
      if (me.role) setRole(me.role);
      setEntry(data.entry);
      setReverseDate(data.entry.entryDate);
    } catch (err) {
      setEntry(null);
      if (!(err instanceof ClientApiError && err.status === 404)) {
        setLoadError(err instanceof Error ? err.message : "Erro ao carregar lançamento.");
      }
    } finally {
      setLoading(false);
    }
  }, [entryId]);

  useEffect(() => {
    load();
  }, [load]);

  const canApproveOrReverse = role === "ADMIN" || role === "ACCOUNTANT";

  async function doPostAction(url: string, okText: string, body?: unknown) {
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Acção recusada pelo servidor." });
        return null;
      }
      setMsg({ type: "ok", text: okText });
      await load();
      return json;
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="p-6 text-sm text-[#5A6578]">A carregar lançamento...</div>;
  if (loadError) return <LoadErrorBanner message={loadError} onRetry={load} />;
  if (!entry) {
    return (
      <div className="rounded-xl border border-[#E5E1D7] bg-white p-8 text-center space-y-3">
        <p className="text-sm font-medium text-[#17243A]">
          Lançamento não encontrado ou sem permissão de acesso.
        </p>
        <Link href="/lancamentos" className="text-sm font-semibold text-[#0E8A73] hover:underline">
          Voltar para Lançamentos
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <Link
            href="/lancamentos"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#5A6578] hover:text-[#17243A] mb-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Lançamentos
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold text-[#17243A]">
              Lançamento #{entry.entryNumber}
            </h1>
            <StatusBadge status={entry.status} />
            <StatusBadge status={entry.periodStatus} overrideLabel={`Período ${entry.periodName} (${entry.periodStatus === "CLOSED" ? "Fechado" : "Aberto"})`} />
          </div>
          <p className="text-sm text-[#4A576B] mt-1">
            {sanitizeEntryDescriptionForDisplay(entry.description)}
          </p>
          <p className="text-xs text-[#5A6578] mt-0.5">
            <Link href={`/empresas/${entry.companyId}`} className="font-semibold hover:underline">
              {entry.companyName}
            </Link>{" "}
            · Diário {entry.journalCode} ({entry.journalName}) · Data{" "}
            {formatDateAO(entry.entryDate)}
            {entry.postedAt ? ` · Publicado em ${formatDateTimeAO(entry.postedAt)}` : ""}
          </p>
        </div>

        {/* Acções conforme estado e permissões */}
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/api/entries/${entry.id}?format=pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-2 text-xs font-medium text-[#202124] whitespace-nowrap transition-colors"
          >
            <Printer className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
            Imprimir PDF
          </a>
          <a
            href={`/api/entries/${entry.id}?format=xlsx`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-2 text-xs font-medium text-[#202124] whitespace-nowrap transition-colors"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" />
            Excel (.xlsx)
          </a>
          {entry.status === "DRAFT" ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  doPostAction(
                    `/api/entries/${entry.id}/submit`,
                    "Lançamento submetido para revisão de contabilista."
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer transition-colors"
              >
                <Send className="h-3.5 w-3.5" /> Submeter para revisão
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm("Eliminar este rascunho antes da publicação?")) return;
                  const res = await fetch(`/api/entries/${entry.id}`, { method: "DELETE" });
                  if (res.ok) {
                    router.push("/lancamentos");
                  } else {
                    const j = await res.json();
                    setMsg({ type: "err", text: j.error ?? "Não foi possível eliminar." });
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 text-rose-800 hover:bg-rose-50 px-3 py-2 text-xs font-medium cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" /> Eliminar rascunho
              </button>
            </>
          ) : null}

          {entry.status === "SUBMITTED" && canApproveOrReverse ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowReject((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 px-3.5 py-2 text-xs font-semibold text-amber-950 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Rejeitar / Devolver p/ rascunho
            </button>
          ) : null}

          {(entry.status === "DRAFT" || entry.status === "SUBMITTED") && canApproveOrReverse ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (
                  !window.confirm(
                    `Aprovar e publicar o lançamento #${entry.entryNumber} (${formatKz(entry.totalDebitMinor)})? Após publicação, o registo torna-se imutável e só pode ser corrigido por estorno.`
                  )
                ) {
                  return;
                }
                doPostAction(
                  `/api/entries/${entry.id}/post`,
                  "Lançamento aprovado e publicado definitivamente."
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-[#16B89A]" /> Aprovar e publicar
            </button>
          ) : null}

          {entry.status === "POSTED" && canApproveOrReverse ? (
            <button
              type="button"
              onClick={() => setShowReverse((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 px-3.5 py-2 text-xs font-semibold text-rose-900 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Estornar lançamento
            </button>
          ) : null}
        </div>
      </div>

      {msg ? (
        <div
          role="alert"
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            msg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {/* Aviso de imutabilidade e ligações de estorno */}
      {entry.status === "POSTED" || entry.status === "REVERSED" ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white px-4 py-3 text-xs text-[#4A576B] flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-[#17243A]" />
            Registo publicado e imutável — nunca é alterado nem eliminado silenciosamente.
          </span>
          {entry.reversedByEntryId ? (
            <Link
              href={`/lancamentos/${entry.reversedByEntryId}`}
              className="font-semibold text-rose-800 hover:underline"
            >
              Ver lançamento de estorno associado →
            </Link>
          ) : null}
          {entry.reversalOfEntryId ? (
            <Link
              href={`/lancamentos/${entry.reversalOfEntryId}`}
              className="font-semibold text-[#0E8A73] hover:underline"
            >
              Ver lançamento original estornado →
            </Link>
          ) : null}
        </div>
      ) : null}

      {entry.rejectionReason ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          <strong>Devolvido para rascunho em revisão anterior:</strong> {entry.rejectionReason}
        </div>
      ) : null}

      {showReject ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const res = await doPostAction(
              `/api/entries/${entry.id}/reject`,
              "Lançamento devolvido para rascunho com motivo registado em auditoria.",
              { reason: rejectReason }
            );
            if (res) {
              setShowReject(false);
              setRejectReason("");
            }
          }}
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3"
        >
          <div className="text-sm font-semibold text-amber-950">
            Devolver lançamento #{entry.entryNumber} para rascunho
          </div>
          <input
            required
            minLength={5}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Indique o motivo da devolução para correcção pelo técnico (mín. 5 caracteres)..."
            className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#17243A] px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              Confirmar devolução
            </button>
            <button
              type="button"
              onClick={() => {
                setShowReject(false);
                setRejectReason("");
              }}
              className="rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {entry.reversalReason ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-950">
          <strong>Motivo do estorno registado em auditoria:</strong> {entry.reversalReason}
        </div>
      ) : null}

      {/* Formulário de confirmação de estorno */}
      {showReverse ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const res = await doPostAction(
              `/api/entries/${entry.id}/reverse`,
              "Estorno publicado com sucesso. O registo original foi preservado.",
              { reason: reverseReason, reversalDate: reverseDate }
            );
            if (res) {
              setShowReverse(false);
              setReverseReason("");
            }
          }}
          className="rounded-xl border border-rose-300 bg-rose-50 p-5 space-y-3"
        >
          <h2 className="text-sm font-semibold text-rose-950">
            Confirmar estorno do lançamento #{entry.entryNumber}
          </h2>
          <p className="text-xs text-rose-900">
            Esta operação irreversível preserva este lançamento intacto (estado <em>Estornado</em>) e
            publica automaticamente um novo lançamento inverso com ligação auditável.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-rose-950 mb-1">
                Motivo do estorno (obrigatório)
              </label>
              <input
                required
                minLength={5}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="Ex.: Conta de despesa seleccionada incorrectamente; será lançado novo movimento."
                className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-rose-950 mb-1">
                Data do estorno
              </label>
              <input
                type="date"
                required
                value={reverseDate}
                onChange={(e) => setReverseDate(e.target.value)}
                className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-rose-700 hover:bg-rose-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Confirmar estorno
            </button>
            <button
              type="button"
              onClick={() => setShowReverse(false)}
              className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-xs font-medium cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {/* Documento de origem */}
      {entry.sourceDocument ? (
        <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <FileText className="h-4 w-4 text-[#16B89A] mt-0.5 shrink-0" />
            <div className="text-xs">
              <div className="font-semibold text-[#17243A]">
                Documento de origem: {entry.sourceDocument.docType}{" "}
                <span className="font-mono">{entry.sourceDocument.docNumber}</span>
              </div>
              <div className="text-[#5A6578]">
                {formatDateAO(entry.sourceDocument.docDate)} · {entry.sourceDocument.description} ·{" "}
                <strong className="tabular-nums">
                  {formatKz(entry.sourceDocument.amountMinor)}
                </strong>
              </div>
            </div>
          </div>
          <Link
            href={`/documentos?companyId=${entry.companyId}&search=${encodeURIComponent(entry.sourceDocument.docNumber)}`}
            className="text-xs font-semibold text-[#0E8A73] hover:underline"
          >
            Abrir nos Documentos →
          </Link>
        </div>
      ) : null}

      {/* Linhas contabilísticas */}
      <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-[#FAF8F2] text-xs uppercase text-[#5A6578] border-b border-[#ECE8DF]">
            <tr>
              <th className="px-5 py-3">#</th>
              <th className="px-4 py-3">Conta</th>
              <th className="px-4 py-3">Descrição</th>
              <th className="px-4 py-3 text-right whitespace-nowrap">Débito (AOA)</th>
              <th className="px-5 py-3 text-right whitespace-nowrap">Crédito (AOA)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ECE8DF]">
            {entry.lines.map((l) => (
              <tr key={l.id}>
                <td className="px-5 py-3 text-xs font-mono tabular-nums text-[#5A6578]">{l.lineNumber}</td>
                <td className="px-4 py-3">
                  <Link
                    href={`/relatorios?tab=ledger&companyId=${entry.companyId}&periodId=${entry.periodId}&accountId=${l.accountId}`}
                    className="font-medium text-[#17243A] hover:text-[#0E8A73]"
                  >
                    <span className="font-mono font-semibold">{l.accountCode}</span> —{" "}
                    {l.accountName}
                  </Link>
                </td>
                <td className="px-4 py-3 text-[#4A576B]">
                  {sanitizeEntryDescriptionForDisplay(l.description)}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                  {l.debitMinor > 0 ? formatKz(l.debitMinor) : "—"}
                </td>
                <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                  {l.creditMinor > 0 ? formatKz(l.creditMinor) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-[#FAF8F2] border-t border-[#E5E1D7] font-semibold">
            <tr>
              <td colSpan={3} className="px-5 py-3 text-right text-xs uppercase text-[#5A6578]">
                Totais do lançamento
              </td>
              <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                {formatKz(entry.totalDebitMinor)}
              </td>
              <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                {formatKz(entry.totalCreditMinor)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
