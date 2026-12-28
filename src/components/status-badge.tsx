import React from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Eye,
  FileEdit,
  Lock,
  RotateCcw,
  Unlock,
} from "lucide-react";

type BadgeConfig = {
  label: string;
  className: string;
  Icon: React.ComponentType<{ className?: string }>;
};

const MAP: Record<string, BadgeConfig> = {
  TO_PROCESS: {
    label: "Por tratar",
    className:
      "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    Icon: Clock,
  },
  IN_REVIEW: {
    label: "Em análise",
    className:
      "border-sky-300 bg-sky-50 text-sky-900 dark:border-[#1D9BF0]/40 dark:bg-[#1D9BF0]/15 dark:text-[#7DD3FC]",
    Icon: Eye,
  },
  PENDING: {
    label: "Pendente",
    className:
      "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    Icon: AlertTriangle,
  },
  POSTED: {
    label: "Publicado",
    className:
      "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  DRAFT: {
    label: "Rascunho",
    className:
      "border-slate-300 bg-slate-100 text-slate-700 dark:border-[#2A3447] dark:bg-[#141B29] dark:text-[#94A3B8]",
    Icon: FileEdit,
  },
  SUBMITTED: {
    label: "Para revisão",
    className:
      "border-sky-300 bg-sky-50 text-sky-900 dark:border-[#1D9BF0]/40 dark:bg-[#1D9BF0]/15 dark:text-[#7DD3FC]",
    Icon: Eye,
  },
  REVERSED: {
    label: "Estornado",
    className:
      "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300",
    Icon: RotateCcw,
  },
  OPEN: {
    label: "Aberto",
    className:
      "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    Icon: Unlock,
  },
  CLOSED: {
    label: "Fechado",
    className:
      "border-slate-300 bg-slate-100 text-slate-700 dark:border-[#2A3447] dark:bg-[#141B29] dark:text-[#94A3B8]",
    Icon: Lock,
  },
  TODO: {
    label: "Por fazer",
    className:
      "border-slate-300 bg-slate-100 text-slate-700 dark:border-[#2A3447] dark:bg-[#141B29] dark:text-[#94A3B8]",
    Icon: Clock,
  },
  IN_PROGRESS: {
    label: "Em curso",
    className:
      "border-sky-300 bg-sky-50 text-sky-900 dark:border-[#1D9BF0]/40 dark:bg-[#1D9BF0]/15 dark:text-[#7DD3FC]",
    Icon: Eye,
  },
  WAITING: {
    label: "A aguardar",
    className:
      "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    Icon: AlertTriangle,
  },
  DONE: {
    label: "Concluída",
    className:
      "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  ACTIVE: {
    label: "Activa",
    className:
      "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  ARCHIVED: {
    label: "Arquivada",
    className:
      "border-slate-300 bg-slate-100 text-slate-700 dark:border-[#2A3447] dark:bg-[#141B29] dark:text-[#94A3B8]",
    Icon: Archive,
  },
  BLOCKED: {
    label: "Com pendências",
    className:
      "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    Icon: AlertTriangle,
  },
  READY: {
    label: "Pronto",
    className:
      "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  PENDING_VALIDATION: {
    label: "Por validar",
    className:
      "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    Icon: AlertTriangle,
  },
  VALIDATED: {
    label: "Validada",
    className:
      "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  APPLIED: {
    label: "Aplicado",
    className:
      "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  ROLLED_BACK: {
    label: "Revertido",
    className:
      "border-slate-300 bg-slate-100 text-slate-700 dark:border-[#2A3447] dark:bg-[#141B29] dark:text-[#94A3B8]",
    Icon: RotateCcw,
  },
  DISPOSED: {
    label: "Abatido",
    className:
      "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300",
    Icon: Archive,
  },
  FULLY_DEPRECIATED: {
    label: "Totalm. Amort.",
    className:
      "border-slate-300 bg-slate-100 text-slate-700 dark:border-[#2A3447] dark:bg-[#141B29] dark:text-[#94A3B8]",
    Icon: CheckCircle2,
  },
};

export function StatusBadge({
  status,
  overrideLabel,
}: {
  status: string;
  overrideLabel?: string;
}) {
  const cfg = MAP[status] ?? {
    label: status,
    className:
      "border-slate-300 bg-slate-100 text-slate-700 dark:border-[#2A3447] dark:bg-[#141B29] dark:text-[#94A3B8]",
    Icon: Clock,
  };
  const Icon = cfg.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-mono font-medium whitespace-nowrap ${cfg.className}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{overrideLabel ?? cfg.label}</span>
    </span>
  );
}
