import type { StatementKind } from "@/components/financial-statements-panel";

export type CanonicalReportTab =
  | "balancete"
  | "demonstracoes"
  | "diario-razao"
  | "entregas-agt"
  | "normas-ifrs"
  | "historico";

export const CANONICAL_REPORT_TABS: CanonicalReportTab[] = [
  "balancete",
  "demonstracoes",
  "diario-razao",
  "entregas-agt",
  "normas-ifrs",
  "historico",
];

export interface ReportRouteResolution {
  tab: CanonicalReportTab;
  kind?: StatementKind;
  subview?: "diario" | "conta";
  mode?: "analytical" | "razao";
  externalRedirect?: string;
  redirected: boolean;
}

export const REPORT_LEGACY_REDIRECTS: Array<{
  oldUrl: string;
  newUrl: string;
  description: string;
}> = [
  {
    oldUrl: "/relatorios?tab=trial-balance",
    newUrl: "/relatorios?tab=balancete",
    description: "Balancete",
  },
  {
    oldUrl: "/relatorios?tab=financial-statements",
    newUrl: "/relatorios?tab=demonstracoes",
    description: "Demonstrações financeiras",
  },
  {
    oldUrl: "/relatorios?tab=cash-flow",
    newUrl: "/relatorios?tab=demonstracoes&kind=cash_flow_direct",
    description: "Fluxo de Caixa dentro de Demonstrações financeiras",
  },
  {
    oldUrl: "/relatorios?tab=ledger",
    newUrl: "/relatorios?tab=diario-razao&view=conta",
    description: "Extracto por conta dentro de Diário e Razão",
  },
  {
    oldUrl: "/relatorios?tab=journal",
    newUrl: "/relatorios?tab=diario-razao&view=diario",
    description: "Lançamentos detalhados dentro de Diário e Razão",
  },
  {
    oldUrl: "/relatorios?tab=saft",
    newUrl: "/relatorios?tab=entregas-agt",
    description: "Entregas à AGT (SAF-T)",
  },
  {
    oldUrl: "/relatorios?tab=ifrs",
    newUrl: "/relatorios?tab=normas-ifrs",
    description: "Normas IAS/IFRS",
  },
  {
    oldUrl: "/relatorios?tab=audit",
    newUrl: "/relatorios?tab=historico",
    description: "Histórico de alterações",
  },
  {
    oldUrl: "/relatorios?tab=telemetry",
    newUrl: "/equipa#metricas",
    description: "Métricas movidas para a área de administração do escritório",
  },
];

function getParam(
  input: URLSearchParams | Record<string, string | null | undefined>,
  key: string
): string | null {
  if (input instanceof URLSearchParams) return input.get(key);
  const v = input[key];
  return v ?? null;
}

export function resolveLegacyReportRoute(
  searchParams: URLSearchParams | Record<string, string | null | undefined>
): ReportRouteResolution {
  const rawTab = (getParam(searchParams, "tab") ?? "").trim().toLowerCase();
  const rawKind = (getParam(searchParams, "kind") ?? "").trim() as StatementKind | "";
  const rawMode = (getParam(searchParams, "mode") ?? "").trim().toLowerCase();
  const rawView = (getParam(searchParams, "view") ?? "").trim().toLowerCase();

  if (CANONICAL_REPORT_TABS.includes(rawTab as CanonicalReportTab)) {
    return {
      tab: rawTab as CanonicalReportTab,
      kind: rawKind || undefined,
      subview: rawView === "conta" || rawView === "diario" ? rawView : undefined,
      mode: rawMode === "razao" ? "razao" : rawMode === "analytical" ? "analytical" : undefined,
      redirected: false,
    };
  }

  switch (rawTab) {
    case "trial-balance":
      return {
        tab: "balancete",
        mode: rawMode === "razao" ? "razao" : "analytical",
        redirected: true,
      };
    case "financial-statements":
      return {
        tab: "demonstracoes",
        kind:
          rawKind === "ifrs_compliance"
            ? undefined
            : rawKind === "comparative_tb"
            ? "balance_sheet"
            : rawKind || undefined,
        redirected: true,
      };
    case "cash-flow":
      return {
        tab: "demonstracoes",
        kind: "cash_flow_direct",
        redirected: true,
      };
    case "ledger":
      return {
        tab: "diario-razao",
        subview: "conta",
        redirected: true,
      };
    case "journal":
      return {
        tab: "diario-razao",
        subview: "diario",
        redirected: true,
      };
    case "saft":
      return {
        tab: "entregas-agt",
        redirected: true,
      };
    case "ifrs":
      return {
        tab: "normas-ifrs",
        redirected: true,
      };
    case "audit":
      return {
        tab: "historico",
        redirected: true,
      };
    case "telemetry":
      return {
        tab: "balancete",
        externalRedirect: "/equipa#metricas",
        redirected: true,
      };
    default:
      return {
        tab: "balancete",
        redirected: false,
      };
  }
}
