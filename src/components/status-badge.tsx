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
    className: "bg-[#FEF7E0] text-[#B06000]",
    Icon: Clock,
  },
  IN_REVIEW: {
    label: "Em análise",
    className: "bg-[#E8F0FE] text-[#1967D2]",
    Icon: Eye,
  },
  PENDING: {
    label: "Pendente",
    className: "bg-[#FEF7E0] text-[#B06000]",
    Icon: AlertTriangle,
  },
  POSTED: {
    label: "Publicado",
    className: "bg-[#E6F4EA] text-[#137333]",
    Icon: CheckCircle2,
  },
  DRAFT: {
    label: "Rascunho",
    className: "bg-[#F1F3F4] text-[#5F6368]",
    Icon: FileEdit,
  },
  SUBMITTED: {
    label: "Para revisão",
    className: "bg-[#E8F0FE] text-[#1967D2]",
    Icon: Eye,
  },
  REVERSED: {
    label: "Estornado",
    className: "bg-[#FCE8E6] text-[#C5221F]",
    Icon: RotateCcw,
  },
  OPEN: {
    label: "Aberto",
    className: "bg-[#E6F4EA] text-[#137333]",
    Icon: Unlock,
  },
  CLOSED: {
    label: "Fechado",
    className: "bg-[#F1F3F4] text-[#5F6368]",
    Icon: Lock,
  },
  TODO: {
    label: "Por fazer",
    className: "bg-[#F1F3F4] text-[#5F6368]",
    Icon: Clock,
  },
  IN_PROGRESS: {
    label: "Em curso",
    className: "bg-[#E8F0FE] text-[#1967D2]",
    Icon: Eye,
  },
  WAITING: {
    label: "A aguardar",
    className: "bg-[#FEF7E0] text-[#B06000]",
    Icon: AlertTriangle,
  },
  DONE: {
    label: "Concluída",
    className: "bg-[#E6F4EA] text-[#137333]",
    Icon: CheckCircle2,
  },
  ACTIVE: {
    label: "Activa",
    className: "bg-[#E6F4EA] text-[#137333]",
    Icon: CheckCircle2,
  },
  ARCHIVED: {
    label: "Arquivada",
    className: "bg-[#F1F3F4] text-[#5F6368]",
    Icon: Archive,
  },
  BLOCKED: {
    label: "Com pendências",
    className: "bg-[#FEF7E0] text-[#B06000]",
    Icon: AlertTriangle,
  },
  READY: {
    label: "Pronto",
    className: "bg-[#E6F4EA] text-[#137333]",
    Icon: CheckCircle2,
  },
  PENDING_VALIDATION: {
    label: "Por validar",
    className: "bg-[#FEF7E0] text-[#B06000]",
    Icon: AlertTriangle,
  },
  VALIDATED: {
    label: "Validada",
    className: "bg-[#E6F4EA] text-[#137333]",
    Icon: CheckCircle2,
  },
  APPLIED: {
    label: "Aplicado",
    className: "bg-[#E6F4EA] text-[#137333]",
    Icon: CheckCircle2,
  },
  ROLLED_BACK: {
    label: "Revertido",
    className: "bg-[#F1F3F4] text-[#5F6368]",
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
    className: "bg-[#F1F3F4] text-[#5F6368]",
    Icon: Clock,
  };
  const Icon = cfg.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${cfg.className}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{overrideLabel ?? cfg.label}</span>
    </span>
  );
}
