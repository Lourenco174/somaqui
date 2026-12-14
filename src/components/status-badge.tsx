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
  // Documentos
  TO_PROCESS: {
    label: "Por tratar",
    className: "bg-amber-50 text-amber-900 border-amber-200",
    Icon: Clock,
  },
  IN_REVIEW: {
    label: "Em análise",
    className: "bg-sky-50 text-sky-900 border-sky-200",
    Icon: Eye,
  },
  PENDING: {
    label: "Pendente",
    className: "bg-orange-50 text-orange-900 border-orange-200",
    Icon: AlertTriangle,
  },
  POSTED: {
    label: "Publicado",
    className: "bg-emerald-50 text-emerald-900 border-emerald-200",
    Icon: CheckCircle2,
  },
  // Lançamentos
  DRAFT: {
    label: "Rascunho",
    className: "bg-slate-100 text-slate-800 border-slate-200",
    Icon: FileEdit,
  },
  SUBMITTED: {
    label: "Para revisão",
    className: "bg-sky-50 text-sky-900 border-sky-200",
    Icon: Eye,
  },
  REVERSED: {
    label: "Estornado",
    className: "bg-rose-50 text-rose-900 border-rose-200",
    Icon: RotateCcw,
  },
  // Períodos
  OPEN: {
    label: "Aberto",
    className: "bg-emerald-50 text-emerald-900 border-emerald-200",
    Icon: Unlock,
  },
  CLOSED: {
    label: "Fechado",
    className: "bg-slate-100 text-slate-800 border-slate-300",
    Icon: Lock,
  },
  // Tarefas
  TODO: {
    label: "Por fazer",
    className: "bg-slate-100 text-slate-800 border-slate-200",
    Icon: Clock,
  },
  IN_PROGRESS: {
    label: "Em curso",
    className: "bg-sky-50 text-sky-900 border-sky-200",
    Icon: Eye,
  },
  WAITING: {
    label: "A aguardar",
    className: "bg-amber-50 text-amber-900 border-amber-200",
    Icon: AlertTriangle,
  },
  DONE: {
    label: "Concluída",
    className: "bg-emerald-50 text-emerald-900 border-emerald-200",
    Icon: CheckCircle2,
  },
  // Empresas
  ACTIVE: {
    label: "Activa",
    className: "bg-emerald-50 text-emerald-900 border-emerald-200",
    Icon: CheckCircle2,
  },
  ARCHIVED: {
    label: "Arquivada",
    className: "bg-slate-100 text-slate-700 border-slate-300",
    Icon: Archive,
  },
  // Fecho empresa
  BLOCKED: {
    label: "Com pendências",
    className: "bg-amber-50 text-amber-900 border-amber-200",
    Icon: AlertTriangle,
  },
  READY: {
    label: "Pronto p/ fecho",
    className: "bg-emerald-50 text-emerald-900 border-emerald-200",
    Icon: CheckCircle2,
  },
  // Plano de contas validação
  PENDING_VALIDATION: {
    label: "Por validar",
    className: "bg-amber-50 text-amber-900 border-amber-200",
    Icon: AlertTriangle,
  },
  VALIDATED: {
    label: "Validada",
    className: "bg-emerald-50 text-emerald-900 border-emerald-200",
    Icon: CheckCircle2,
  },
  APPLIED: {
    label: "Aplicado",
    className: "bg-emerald-50 text-emerald-900 border-emerald-200",
    Icon: CheckCircle2,
  },
  ROLLED_BACK: {
    label: "Revertido",
    className: "bg-slate-100 text-slate-700 border-slate-300",
    Icon: RotateCcw,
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
    className: "bg-slate-100 text-slate-800 border-slate-200",
    Icon: Clock,
  };
  const Icon = cfg.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${cfg.className}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{overrideLabel ?? cfg.label}</span>
    </span>
  );
}
