"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  CalendarCheck2,
  Check,
  CheckSquare,
  ChevronDown,
  FileText,
  FolderSync,
  Home,
  Info,
  KeyRound,
  Landmark,
  LogOut,
  Menu,
  MoreHorizontal,
  Plus,
  Printer,
  RotateCcw,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { CommandPalette } from "./command-palette";
import { PasswordInput } from "./password-input";
import { SomaquiWordmark } from "./somaqui-logo";
import { ThemeToggle } from "./theme-toggle";
import type { StorageMode } from "@/db";
import {
  ACTIVE_COMPANY_EVENT,
  COMPANIES_CHANGED_EVENT,
  clearTenantClientStorage,
  getStoredCompanyId,
  notifyCompanyChanged,
  setStoredCompanyId,
} from "@/lib/active-company";
import type { AuthLicenseSummary } from "@/lib/auth";
import { MIN_PASSWORD_LENGTH } from "@/lib/default-password";
import type { Role } from "@/lib/validation";

interface NavSessionProps {
  user: { id: string; name: string; email: string; isPlatformAdmin: boolean };
  workspace: { id: string; name: string; slug: string; defaultCurrency: string; isDemo: boolean };
  license?: AuthLicenseSummary | null;
  role: Role;
  workspaces: {
    id: string;
    name: string;
    slug: string;
    role: Role;
    isDemo: boolean;
    nif?: string;
    companyCount?: number;
  }[];
  storage: StorageMode;
  children: React.ReactNode;
}

// Navegação horizontal principal (Layout 3 — Rótulos explícitos para contabilistas)
const TOP_NAV = [
  { href: "/", label: "Início", Icon: Home },
  { href: "/empresas", label: "Empresas", Icon: Building2 },
  { href: "/documentos", label: "Facturas & Docs", Icon: FileText },
  { href: "/lancamentos", label: "Lançamentos", Icon: BookOpen },
  { href: "/reconciliacao", label: "Bancos", Icon: ArrowLeftRight },
  { href: "/fiscalidade", label: "Impostos & Folha", Icon: Landmark },
  { href: "/relatorios", label: "Relatórios", Icon: BarChart3 },
  { href: "/fecho", label: "Fechos", Icon: CalendarCheck2 },
];

// Atalhos directos e áreas complementares no menu "Mais" (2 colunas equilibradas)
const MORE_SHORTCUT_GROUPS = [
  {
    title: "Impostos, Mapas & Normas",
    items: [
      {
        href: "/impressao",
        label: "Central de Impressão",
        hint: "Ver e imprimir relatórios detalhados ou resumidos (actuais e já processados)",
        Icon: Printer,
      },
      {
        href: "/fiscalidade?tab=folha",
        label: "Folha Salarial (IRT + INSS)",
        hint: "Processar salários, recibos e Modelo 2",
        Icon: Users,
      },
      {
        href: "/fiscalidade?tab=iva",
        label: "DP IVA & Retenções 6,5%",
        hint: "Apuramento IVA Mod. 7 e retenções na fonte",
        Icon: Landmark,
      },
      {
        href: "/fiscalidade?tab=industrial",
        label: "Imposto Industrial (Mod. 1)",
        hint: "Apuramento anual, prejuízos e crédito 6,5%",
        Icon: Landmark,
      },
      {
        href: "/fiscalidade?tab=activos",
        label: "Activos Fixos & Inventários",
        hint: "Imobilizado (DP 207/15) e Circular 05/2026",
        Icon: BarChart3,
      },
      {
        href: "/relatorios?tab=demonstracoes",
        label: "Demonstrações financeiras",
        hint: "Balanço, DR, Fluxo de Caixa, Capital Próprio e Notas",
        Icon: BarChart3,
      },
      {
        href: "/relatorios?tab=demonstracoes&kind=cash_flow_direct",
        label: "Fluxo de Caixa",
        hint: "Método directo e indirecto em PDF, Word e Excel",
        Icon: BarChart3,
      },
      {
        href: "/relatorios?tab=demonstracoes&kind=notes",
        label: "Notas às Contas",
        hint: "PGCA (1–49) e IAS/IFRS em PDF, Word e Excel",
        Icon: FileText,
      },
      {
        href: "/relatorios?tab=normas-ifrs",
        label: "Normas internacionais (IAS/IFRS)",
        hint: "Lista de conformidade internacional",
        Icon: BarChart3,
      },
    ],
  },
  {
    title: "Fechos, Automação & Escritório",
    items: [
      {
        href: "/fecho?tab=mensal#autopilot",
        label: "Piloto Automático Mensal",
        hint: "Lançar OCR/QR, recorrentes, amortizações e IVA",
        Icon: Sparkles,
      },
      {
        href: "/relatorios?tab=entregas-agt",
        label: "Entregas à AGT (SAF-T)",
        hint: "Validar e exportar ficheiro oficial",
        Icon: FileText,
      },
      {
        href: "/fecho?tab=anual",
        label: "Fecho Anual & Resultados",
        hint: "Encerrar exercício, 6/7→88 e abrir ano",
        Icon: CalendarCheck2,
      },
      {
        href: "/escritorio",
        label: "Calendário AGT & Portal Cliente",
        hint: "Prazos fiscais, WhatsApp e relatório executivo",
        Icon: Briefcase,
      },
      {
        href: "/migracao",
        label: "Importar Dados (Excel / SAF-T)",
        hint: "Migrar saldos e movimentos em lote",
        Icon: FolderSync,
      },
      {
        href: "/tarefas",
        label: "Tarefas do Escritório",
        hint: "Acompanhar entregas e prazos da equipa",
        Icon: CheckSquare,
      },
      {
        href: "/copilot",
        label: "Assistente de Auditoria (IA)",
        hint: "Detectar erros e consultar saldos",
        Icon: Sparkles,
      },
      {
        href: "/equipa",
        label: "Equipa & Permissões",
        hint: "Convidar utilizadores e gerir acessos",
        Icon: Users,
      },
    ],
  },
];

const MORE_NAV = MORE_SHORTCUT_GROUPS.flatMap((g) => g.items);

// Barra inferior mobile (4 principais + Mais)
const MOBILE_BOTTOM_NAV = [
  { href: "/", label: "Início", Icon: Home },
  { href: "/empresas", label: "Empresas", Icon: Building2 },
  { href: "/documentos", label: "Docs", Icon: FileText },
  { href: "/lancamentos", label: "Lançar", Icon: BookOpen },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SQ";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AppShell({
  user,
  workspace,
  license,
  workspaces,
  storage,
  children,
}: NavSessionProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isMoreRoute = MORE_NAV.some((item) => pathname.startsWith(item.href));
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);

  // Modal universal "Alterar palavra-passe" (acessível a todos os perfis)
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [pwdCurrent, setPwdCurrent] = useState("");
  const [pwdNext, setPwdNext] = useState("");
  const [pwdConfirm, setPwdConfirm] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Selector superior "Trocar empresa" (isolado ao escritório activo)
  const [activeCompanies, setActiveCompanies] = useState<
    Array<{ id: string; name: string; nif: string }>
  >([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string>("");
  const [companyMenuOpen, setCompanyMenuOpen] = useState(false);
  const companyMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const morePopoverRef = useRef<HTMLDivElement>(null);
  const [morePopoverPos, setMorePopoverPos] = useState<{ top: number; left: number; width: number }>({
    top: 100,
    left: 16,
    width: 720,
  });

  const updateMorePopoverPosition = useCallback(() => {
    const btn = moreButtonRef.current;
    if (!btn || typeof window === "undefined") return;
    const rect = btn.getBoundingClientRect();
    const width = Math.min(720, Math.max(300, window.innerWidth - 24));
    const preferredLeft = rect.left;
    const maxLeft = Math.max(12, window.innerWidth - width - 12);
    const left = Math.max(12, Math.min(preferredLeft, maxLeft));
    const top = Math.round(rect.bottom + 6);
    setMorePopoverPos({ top, left: Math.round(left), width: Math.round(width) });
  }, []);

  const loadAuthorizedCompanies = useCallback(async () => {
    try {
      const res = await fetch("/api/companies?status=ACTIVE", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
      const list: Array<{ id: string; name: string; nif: string }> = (json.companies ?? []).map(
        (c: any) => ({
          id: String(c.id),
          name: String(c.name),
          nif: String(c.nif ?? ""),
        })
      );
      setActiveCompanies(list);

      const urlCompanyId =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("companyId") ?? ""
          : "";
      const pathMatch = pathname.match(/^\/empresas\/([0-9a-f-]{36})$/i);
      const pathCompanyId = pathMatch?.[1] ?? "";
      const stored = getStoredCompanyId(workspace.id);

      const chosen =
        (pathCompanyId && list.some((c) => c.id === pathCompanyId) && pathCompanyId) ||
        (urlCompanyId && list.some((c) => c.id === urlCompanyId) && urlCompanyId) ||
        (stored && list.some((c) => c.id === stored) && stored) ||
        list[0]?.id ||
        "";

      setActiveCompanyId(chosen);
      setStoredCompanyId(workspace.id, chosen);
    } catch {
      // ignora erro de rede transitório
    }
  }, [pathname, workspace.id]);

  useEffect(() => {
    loadAuthorizedCompanies();
  }, [loadAuthorizedCompanies]);

  useEffect(() => {
    const onCompaniesChanged = () => {
      loadAuthorizedCompanies();
    };
    const onCompanyChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ companyId?: string; workspaceId?: string }>).detail;
      if (detail?.workspaceId && detail.workspaceId !== workspace.id) return;
      if (detail?.companyId) {
        setActiveCompanyId(detail.companyId);
      }
    };
    window.addEventListener(COMPANIES_CHANGED_EVENT, onCompaniesChanged);
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => {
      window.removeEventListener(COMPANIES_CHANGED_EVENT, onCompaniesChanged);
      window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    };
  }, [loadAuthorizedCompanies, workspace.id]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    updateMorePopoverPosition();
    window.addEventListener("resize", updateMorePopoverPosition);
    window.addEventListener("scroll", updateMorePopoverPosition, true);
    return () => {
      window.removeEventListener("resize", updateMorePopoverPosition);
      window.removeEventListener("scroll", updateMorePopoverPosition, true);
    };
  }, [moreMenuOpen, updateMorePopoverPosition]);

  useEffect(() => {
    if (!companyMenuOpen && !moreMenuOpen && !pwdModalOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        companyMenuOpen &&
        companyMenuRef.current &&
        !companyMenuRef.current.contains(target)
      ) {
        setCompanyMenuOpen(false);
      }
      if (
        moreMenuOpen &&
        moreMenuRef.current &&
        !moreMenuRef.current.contains(target) &&
        (!morePopoverRef.current || !morePopoverRef.current.contains(target))
      ) {
        setMoreMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCompanyMenuOpen(false);
        setMoreMenuOpen(false);
        setPwdModalOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [companyMenuOpen, moreMenuOpen, pwdModalOpen]);

  function openPasswordModal() {
    setMobileOpen(false);
    setPwdCurrent("");
    setPwdNext("");
    setPwdConfirm("");
    setPwdMsg(null);
    setPwdModalOpen(true);
  }

  async function handleChangeOwnPassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdMsg(null);
    if (pwdNext !== pwdConfirm) {
      setPwdMsg({ type: "err", text: "A confirmação da nova palavra-passe não coincide." });
      return;
    }
    if (pwdNext.trim().length < MIN_PASSWORD_LENGTH) {
      setPwdMsg({
        type: "err",
        text: `A nova palavra-passe deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`,
      });
      return;
    }
    setPwdSaving(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: pwdCurrent,
          newPassword: pwdNext,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPwdMsg({ type: "err", text: json.error ?? "Não foi possível alterar a palavra-passe." });
        return;
      }
      setPwdCurrent("");
      setPwdNext("");
      setPwdConfirm("");
      setPwdMsg({
        type: "ok",
        text: "Palavra-passe alterada com sucesso. Outras sessões activas foram encerradas.",
      });
    } catch {
      setPwdMsg({ type: "err", text: "Erro de ligação ao servidor." });
    } finally {
      setPwdSaving(false);
    }
  }

  function handleSelectCompany(companyId: string) {
    setActiveCompanyId(companyId);
    setStoredCompanyId(workspace.id, companyId);
    setCompanyMenuOpen(false);
    notifyCompanyChanged(companyId, workspace.id);

    if (/^\/empresas\/[0-9a-f-]{36}$/i.test(pathname)) {
      router.push(`/empresas/${companyId}`);
      return;
    }

    if (typeof window !== "undefined") {
      const scopedPages = [
        "/lancamentos",
        "/documentos",
        "/relatorios",
        "/fiscalidade",
        "/reconciliacao",
        "/fecho",
        "/migracao",
        "/escritorio",
        "/copilot",
        "/tarefas",
      ];
      if (scopedPages.some((p) => pathname === p)) {
        try {
          const url = new URL(window.location.href);
          url.searchParams.set("companyId", companyId);
          window.history.replaceState(null, "", `${url.pathname}${url.search}`);
        } catch {
          // ignore
        }
      }
    }
  }

  async function handleLogout() {
    setLoggingOut(true);
    clearTenantClientStorage();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  async function handleSwitchWorkspace(workspaceId: string) {
    if (workspaceId === workspace.id) return;
    setSwitching(true);
    setCompanyMenuOpen(false);
    clearTenantClientStorage();
    try {
      const res = await fetch("/api/workspaces/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId }),
      });
      if (res.status === 401) {
        window.location.assign("/login?reason=expired");
        return;
      }
      window.location.assign("/");
    } finally {
      setSwitching(false);
    }
  }

  async function handleResetDemo() {
    if (
      !window.confirm(
        "Repor os dados fictícios do ambiente de demonstração para o estado inicial?"
      )
    ) {
      return;
    }
    setResettingDemo(true);
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      if (res.ok) window.location.assign("/");
    } finally {
      setResettingDemo(false);
    }
  }

  const selectedCompany =
    activeCompanies.find((c) => c.id === activeCompanyId) ?? activeCompanies[0] ?? null;

  const initials = getInitials(user.name);

  // Desambiguar escritórios com o mesmo nome no selector
  const workspaceNameCounts = workspaces.reduce<Record<string, number>>((acc, w) => {
    const k = w.name.trim().toLowerCase();
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
  const formatWorkspaceOption = (w: {
    name: string;
    slug: string;
    isDemo?: boolean;
    nif?: string;
    companyCount?: number;
  }) => {
    const count = workspaceNameCounts[w.name.trim().toLowerCase()] ?? 0;
    const demoTag = w.isDemo && !/demo/i.test(w.name) ? " [Demo]" : "";
    if (count > 1) {
      if (w.nif) return `${w.name} · NIF ${w.nif}${demoTag}`;
      const empLabel =
        typeof w.companyCount === "number" ? `${w.companyCount} emp.` : w.slug.slice(-6);
      return `${w.name} · ${empLabel} (#${w.slug.slice(-4)})${demoTag}`;
    }
    return `${w.name}${demoTag}`;
  };

  function isNavActive(href: string) {
    const baseHref = href.split("?")[0];
    return baseHref === "/" ? pathname === "/" : pathname.startsWith(baseHref);
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FA] dark:bg-[#05070B] text-[#090D14] dark:text-white overflow-x-clip">
      {/* =====================================================================
          Cabeçalho Duplo Command Top-Nav Full-Width (Branco no Claro · Preto Espacial no Escuro)
          ===================================================================== */}
      <header data-app-topbar="true" className="no-print sticky top-0 z-30">
        {/* Linha 1: Barra de Comando */}
        <div
          data-somaqui-command-bar="true"
          className="h-14 bg-white dark:bg-[#05070B] text-[#090D14] dark:text-white border-b border-[#DFE4EC] dark:border-[#1B2332]"
        >
          <div className="max-w-[1440px] mx-auto h-full px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-3">
            {/* Esquerda: Menu mobile + Logótipo Orbital Q + Separador / + Trocar Empresa */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                aria-label="Abrir menu"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden h-8 w-8 inline-flex items-center justify-center rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#0C1018] text-[#334155] dark:text-[#CBD5E1] hover:text-[#090D14] dark:hover:text-white cursor-pointer shrink-0"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>

              <Link
                href="/"
                aria-label="SOMAQUI — Início"
                className="flex items-center shrink-0 focus-visible:outline-2 rounded"
              >
                <SomaquiWordmark variant="color" className="h-[18px] sm:h-[22px] w-auto" />
              </Link>

              <span
                aria-hidden="true"
                className="hidden sm:inline text-[#CBD5E1] dark:text-[#2B3548] text-lg font-light select-none"
              >
                /
              </span>

              {/* Selector superior "Trocar empresa" em destaque */}
              <div ref={companyMenuRef} className="relative min-w-0">
                <button
                  type="button"
                  aria-label="Trocar empresa"
                  aria-expanded={companyMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setCompanyMenuOpen((v) => !v)}
                  className="h-8 inline-flex items-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#0C1018] hover:bg-[#EAEFF6] dark:hover:bg-[#141C2B] hover:border-[#C8D1DF] dark:hover:border-[#2E3C54] px-2.5 text-xs font-medium text-[#090D14] dark:text-white max-w-[165px] sm:max-w-[260px] cursor-pointer transition-colors"
                >
                  <Building2 className="h-3.5 w-3.5 text-[#005288] dark:text-[#1D9BF0] shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {selectedCompany ? selectedCompany.name : workspace.name}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#525E70] dark:text-[#8B95A5] shrink-0 transition-transform ${
                      companyMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {companyMenuOpen ? (
                  <div
                    role="menu"
                    aria-label="Trocar empresa"
                    className="somaqui-popover absolute left-0 sm:left-0 mt-2 w-76 max-w-[calc(100vw-1.5rem)] rounded-lg border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] text-[#090D14] dark:text-white shadow-2xl overflow-hidden z-50"
                  >
                    <div className="px-3.5 py-2.5 bg-[#F4F6F9] dark:bg-[#080B12] border-b border-[#DFE4EC] dark:border-[#1B2332]">
                      <div className="text-[10px] font-mono font-semibold uppercase tracking-widest text-[#525E70] dark:text-[#8B95A5]">
                        Empresa activa
                      </div>
                      <div className="text-xs text-[#090D14] dark:text-[#CBD5E1] truncate mt-0.5 font-medium">
                        {workspace.name}
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto divide-y divide-[#EEF1F6] dark:divide-[#161E2E]">
                      {activeCompanies.length === 0 ? (
                        <div className="px-3.5 py-3 text-xs text-[#525E70] dark:text-[#8B95A5]">
                          Nenhuma empresa activa neste escritório.
                        </div>
                      ) : (
                        activeCompanies.map((c) => {
                          const isCurrent = selectedCompany?.id === c.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isCurrent}
                              onClick={() => handleSelectCompany(c.id)}
                              className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                                isCurrent
                                  ? "bg-[#E6F0F8] dark:bg-[#1D9BF0]/15 text-[#005288] dark:text-[#7DD3FC] font-medium"
                                  : "text-[#090D14] dark:text-[#E2E8F0] hover:bg-[#F4F6F9] dark:hover:bg-[#131926]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="truncate">{c.name}</div>
                                <div className="text-[11px] font-mono text-[#525E70] dark:text-[#8B95A5]">
                                  NIF {c.nif}
                                </div>
                              </div>
                              {isCurrent ? (
                                <Check
                                  className="h-4 w-4 text-[#005288] dark:text-[#1D9BF0] shrink-0"
                                  aria-hidden="true"
                                />
                              ) : null}
                            </button>
                          );
                        })
                      )}
                    </div>

                    <div className="border-t border-[#DFE4EC] dark:border-[#1B2332] bg-[#F4F6F9] dark:bg-[#080B12] p-2 space-y-2">
                      <Link
                        href="/empresas"
                        onClick={() => setCompanyMenuOpen(false)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#E8EDF4] dark:hover:bg-[#141C2B] px-3 py-1.5 text-xs font-medium text-[#090D14] dark:text-white transition-colors"
                      >
                        <Building2
                          className="h-3.5 w-3.5 text-[#005288] dark:text-[#1D9BF0]"
                          aria-hidden="true"
                        />
                        Gerir empresas ({activeCompanies.length})
                      </Link>

                      {workspaces.length > 1 ? (
                        <div className="pt-1.5 border-t border-[#DFE4EC] dark:border-[#1B2332] space-y-1">
                          <label
                            htmlFor="header-workspace-switcher"
                            className="block px-1 text-[10px] font-mono uppercase tracking-wider text-[#525E70] dark:text-[#8B95A5]"
                          >
                            Trocar de escritório
                          </label>
                          <select
                            id="header-workspace-switcher"
                            aria-label="Mudar de escritório"
                            disabled={switching}
                            value={workspace.id}
                            onChange={(e) => handleSwitchWorkspace(e.target.value)}
                            className="w-full rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] px-2.5 py-1.5 text-xs text-[#090D14] dark:text-white cursor-pointer"
                          >
                            {workspaces.map((ws) => (
                              <option key={ws.id} value={ws.id}>
                                {formatWorkspaceOption(ws)}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Direita: Pesquisa + Tema + Avatar + Sair + CTA + Novo Lançamento */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="hidden md:block">
                <CommandPalette workspaceId={workspace.id} />
              </div>
              <div className="md:hidden">
                <CommandPalette compact workspaceId={workspace.id} />
              </div>

              <ThemeToggle />

              <button
                type="button"
                onClick={openPasswordModal}
                title={`${user.name} (${user.email}) — Alterar palavra-passe`}
                aria-label="Alterar a minha palavra-passe"
                className="h-8 w-8 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#0C1018] hover:border-[#005288] dark:hover:border-[#1D9BF0] text-[#090D14] dark:text-[#E2E8F0] text-[11px] font-mono font-semibold inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                {initials}
              </button>

              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                title="Terminar sessão"
                aria-label="Terminar sessão"
                className="h-8 inline-flex items-center gap-1.5 rounded-md border border-transparent hover:border-[#DFE4EC] dark:hover:border-[#1E2738] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] px-2 text-xs text-[#525E70] dark:text-[#94A3B8] hover:text-[#090D14] dark:hover:text-white cursor-pointer disabled:opacity-50 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden 2xl:inline">{loggingOut ? "A sair..." : "Sair"}</span>
              </button>

              <Link
                href="/lancamentos"
                className="hidden lg:inline-flex h-8 items-center gap-1.5 rounded-md bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] px-3 text-xs font-semibold text-white whitespace-nowrap transition-colors"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Novo Lançamento</span>
              </Link>
            </div>
          </div>
        </div>

        {/* Linha 2: Navegação Horizontal Full-Width (Desktop) */}
        <nav
          aria-label="Navegação principal"
          data-somaqui-subnav="true"
          className="hidden lg:block bg-white dark:bg-[#0A0E16] border-b border-[#DFE4EC] dark:border-[#1B2332]"
        >
          <div className="max-w-[1440px] mx-auto px-6 lg:px-8 h-11 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 h-full min-w-0">
              <div className="flex items-center gap-1 h-full min-w-0 overflow-x-auto">
                {TOP_NAV.map((item) => {
                  const active = isNavActive(item.href);
                  const Icon = item.Icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`relative h-full inline-flex items-center gap-2 px-3 text-[13px] whitespace-nowrap leading-none transition-colors border-b-2 ${
                        active
                          ? "border-[#005288] dark:border-[#1D9BF0] text-[#090D14] dark:text-white font-medium"
                          : "border-transparent text-[#525E70] dark:text-[#8B95A5] hover:text-[#090D14] dark:hover:text-white"
                      }`}
                    >
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? "text-[#005288] dark:text-[#1D9BF0]" : "opacity-75"
                        }`}
                        aria-hidden="true"
                      />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>

              {/* Menu "Mais" posicionado como popover fixo em 2 colunas (sempre 100% visível no ecrã) */}
              <div ref={moreMenuRef} className="relative h-full flex items-center shrink-0">
                <button
                  ref={moreButtonRef}
                  type="button"
                  aria-expanded={moreMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => {
                    updateMorePopoverPosition();
                    setMoreMenuOpen((v) => !v);
                  }}
                  className={`h-full inline-flex items-center gap-1.5 px-3 text-[13px] whitespace-nowrap leading-none cursor-pointer transition-colors border-b-2 ${
                    isMoreRoute
                      ? "border-[#005288] dark:border-[#1D9BF0] text-[#090D14] dark:text-white font-medium"
                      : "border-transparent text-[#525E70] dark:text-[#8B95A5] hover:text-[#090D14] dark:hover:text-white"
                  }`}
                >
                  <span>Mais</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${moreMenuOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>

                {moreMenuOpen ? (
                  <div
                    ref={morePopoverRef}
                    role="menu"
                    aria-label="Mais funcionalidades e atalhos"
                    style={{
                      top: `${morePopoverPos.top}px`,
                      left: `${morePopoverPos.left}px`,
                      width: `${morePopoverPos.width}px`,
                    }}
                    className="somaqui-popover fixed z-[100] max-h-[calc(100vh-110px)] overflow-y-auto rounded-xl border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] shadow-2xl p-3 grid grid-cols-1 md:grid-cols-2 gap-3"
                  >
                    {MORE_SHORTCUT_GROUPS.map((group) => (
                      <div
                        key={group.title}
                        className="space-y-0.5 md:not-last:border-r md:not-last:border-[#EEF1F6] md:dark:not-last:border-[#1B2332] md:not-last:pr-3"
                      >
                        <div className="px-2.5 pb-1.5 pt-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider text-[#525E70] dark:text-[#8B95A5]">
                          {group.title}
                        </div>
                        {group.items.map((item) => {
                          const Icon = item.Icon;
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={() => setMoreMenuOpen(false)}
                              className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#090D14] dark:text-[#CBD5E1] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B] transition-colors"
                            >
                              <Icon
                                className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#005288] dark:text-[#1D9BF0]"
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <div className="font-medium leading-tight">{item.label}</div>
                                <div className="text-[11px] text-[#525E70] dark:text-[#8B95A5] leading-snug mt-0.5">
                                  {item.hint}
                                </div>
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Indicador discreto do escritório / NIF à direita da sub-barra */}
            <div className="hidden xl:flex items-center gap-2 text-[11px] font-mono text-[#525E70] dark:text-[#8B95A5] shrink-0">
              {selectedCompany ? (
                <span>NIF {selectedCompany.nif}</span>
              ) : (
                <span>{workspace.name}</span>
              )}
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span className="uppercase tracking-wider">AOA</span>
            </div>
          </div>
        </nav>
      </header>

      {/* Banners operacionais (Demo / Licença a expirar) */}
      {workspace.isDemo || storage.demoMode ? (
        <div className="no-print max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 pt-3">
          <div className="rounded-lg border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-2 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Ambiente de demonstração ({storage.label}).
            </span>
            <button
              type="button"
              disabled={resettingDemo}
              onClick={handleResetDemo}
              className="inline-flex items-center gap-1 rounded-md bg-white dark:bg-[#0C1018] px-3 py-1 text-xs font-medium text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-500/40 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              {resettingDemo ? "A repor..." : "Repor demo"}
            </button>
          </div>
        </div>
      ) : null}

      {license && !workspace.isDemo && license.daysRemaining <= 5 ? (
        <div className="no-print max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 pt-3">
          <div className="rounded-lg border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-2 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              Licença{" "}
              <strong>
                {license.planType === "TRIAL_7D"
                  ? "Teste 7 dias"
                  : license.planType === "MONTHLY"
                  ? "Mensal"
                  : "Anual"}
              </strong>{" "}
              expira em <strong>{license.daysRemaining} dia(s)</strong>. Contacte o administrador para
              renovação sem interrupção.
            </span>
          </div>
        </div>
      ) : null}

      {/* Área Principal Full-Width (100% livre para tabelas contabilísticas largas) */}
      <main className="google-workspace-canvas flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-6 pb-24 lg:pb-10">
        {children}
      </main>

      {/* Gaveta mobile (Branca no Modo Claro · Preto Espacial no Modo Escuro) */}
      {mobileOpen ? (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-[#05070B]/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-[82vw] max-w-72 bg-white dark:bg-[#05070B] text-[#090D14] dark:text-white border-r border-[#DFE4EC] dark:border-[#1B2332] flex flex-col h-full shadow-2xl">
            <div className="h-14 px-4 border-b border-[#DFE4EC] dark:border-[#1B2332] flex items-center justify-between">
              <SomaquiWordmark variant="color" className="h-5 w-auto" />
              <button
                type="button"
                aria-label="Fechar menu"
                onClick={() => setMobileOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-[#DFE4EC] dark:border-[#1E2738] text-[#525E70] dark:text-[#94A3B8] hover:text-[#090D14] dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-3 border-b border-[#DFE4EC] dark:border-[#1B2332]">
              <Link
                href="/lancamentos"
                onClick={() => setMobileOpen(false)}
                className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Novo Lançamento
              </Link>
            </div>

            <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
              <div>
                <p className="px-2.5 pb-1.5 text-[10px] font-mono uppercase tracking-widest text-[#525E70] dark:text-[#64748B]">
                  Dia-a-Dia Contabilístico
                </p>
                <div className="space-y-0.5">
                  {TOP_NAV.map((item) => {
                    const active = isNavActive(item.href);
                    const Icon = item.Icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-xs transition-colors border-l-2 ${
                          active
                            ? "border-[#005288] dark:border-[#1D9BF0] bg-[#E6F0F8] dark:bg-[#1D9BF0]/15 text-[#005288] dark:text-white font-medium"
                            : "border-transparent text-[#525E70] dark:text-[#94A3B8] hover:bg-[#F4F6F9] dark:hover:bg-[#0C1018] hover:text-[#090D14] dark:hover:text-white"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>

              {MORE_SHORTCUT_GROUPS.map((group) => (
                <div key={group.title}>
                  <p className="px-2.5 pb-1.5 text-[10px] font-mono uppercase tracking-widest text-[#525E70] dark:text-[#64748B]">
                    {group.title}
                  </p>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const active = isNavActive(item.href);
                      const Icon = item.Icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMobileOpen(false)}
                          className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-xs transition-colors border-l-2 ${
                            active
                              ? "border-[#005288] dark:border-[#1D9BF0] bg-[#E6F0F8] dark:bg-[#1D9BF0]/15 text-[#005288] dark:text-white font-medium"
                              : "border-transparent text-[#525E70] dark:text-[#94A3B8] hover:bg-[#F4F6F9] dark:hover:bg-[#0C1018] hover:text-[#090D14] dark:hover:text-white"
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            <div className="p-3 border-t border-[#DFE4EC] dark:border-[#1B2332] space-y-2 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-[#090D14] dark:text-white truncate">{user.name}</div>
                <div className="text-[11px] text-[#525E70] dark:text-[#64748B] truncate font-mono">{user.email}</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openPasswordModal}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#0C1018] px-2.5 py-1.5 text-xs text-[#334155] dark:text-[#CBD5E1] hover:text-[#090D14] dark:hover:text-white cursor-pointer"
                >
                  <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Alterar palavra-passe</span>
                </button>
                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={handleLogout}
                  className="rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#0C1018] px-3 py-1.5 text-xs text-[#334155] dark:text-[#CBD5E1] hover:text-[#090D14] dark:hover:text-white cursor-pointer shrink-0"
                >
                  Sair
                </button>
              </div>
            </div>
          </aside>
        </div>
      ) : null}

      {/* Modal universal de alteração de palavra-passe */}
      {pwdModalOpen ? (
        <div
          className="fixed inset-0 z-50 bg-[#05070B]/55 flex items-center justify-center p-4"
          onClick={() => setPwdModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Alterar a minha palavra-passe"
            data-somaqui-dialog="true"
            className="w-full max-w-md rounded-2xl border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#090D14] dark:text-white flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[#005288] dark:text-[#1D9BF0]" aria-hidden="true" />
                  <span>Alterar a minha palavra-passe</span>
                </h2>
                <p className="text-xs text-[#525E70] dark:text-[#8B95A5] mt-1">
                  {user.name} · <span className="font-mono">{user.email}</span>
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setPwdModalOpen(false)}
                className="rounded-full p-1.5 text-[#525E70] dark:text-[#8B95A5] hover:bg-[#F4F6F9] dark:hover:bg-[#161E2E] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {pwdMsg ? (
              <div
                role={pwdMsg.type === "err" ? "alert" : "status"}
                className={`rounded-xl px-3.5 py-2.5 text-xs ${
                  pwdMsg.type === "err"
                    ? "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:border-rose-500/35"
                    : "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:border-emerald-500/35"
                }`}
              >
                {pwdMsg.text}
              </div>
            ) : null}

            <form onSubmit={handleChangeOwnPassword} className="space-y-3 text-xs">
              <div>
                <label
                  htmlFor="shell-pwd-current"
                  className="block font-medium text-[#2C3645] dark:text-[#CBD5E1] mb-1"
                >
                  Palavra-passe actual
                </label>
                <PasswordInput
                  id="shell-pwd-current"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  autoComplete="current-password"
                  value={pwdCurrent}
                  onChange={setPwdCurrent}
                  placeholder="Introduza a senha actual"
                />
              </div>

              <div>
                <label
                  htmlFor="shell-pwd-new"
                  className="block font-medium text-[#2C3645] dark:text-[#CBD5E1] mb-1"
                >
                  Nova palavra-passe (mín. {MIN_PASSWORD_LENGTH} caracteres)
                </label>
                <PasswordInput
                  id="shell-pwd-new"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  autoComplete="new-password"
                  value={pwdNext}
                  onChange={setPwdNext}
                  placeholder={`Escolha a nova senha (mín. ${MIN_PASSWORD_LENGTH} caracteres)`}
                />
              </div>

              <div>
                <label
                  htmlFor="shell-pwd-confirm"
                  className="block font-medium text-[#2C3645] dark:text-[#CBD5E1] mb-1"
                >
                  Confirmar nova palavra-passe
                </label>
                <PasswordInput
                  id="shell-pwd-confirm"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  autoComplete="new-password"
                  value={pwdConfirm}
                  onChange={setPwdConfirm}
                  placeholder="Repita a nova senha"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwdModalOpen(false)}
                  className="rounded-lg border border-[#DFE4EC] dark:border-[#1E2738] px-4 py-2 text-xs font-medium text-[#2C3645] dark:text-[#CBD5E1] hover:bg-[#F4F6F9] dark:hover:bg-[#161E2E] cursor-pointer"
                >
                  Fechar
                </button>
                <button
                  type="submit"
                  disabled={pwdSaving}
                  className="rounded-lg bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {pwdSaving ? "A guardar..." : "Guardar nova senha"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Barra inferior mobile fixa */}
      <nav
        aria-label="Navegação rápida mobile"
        className="lg:hidden no-print fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#05070B]/95 backdrop-blur-xs border-t border-[#DFE4EC] dark:border-[#1B2332] safe-pb"
      >
        <div className="grid grid-cols-5 h-15">
          {MOBILE_BOTTOM_NAV.map((item) => {
            const active = isNavActive(item.href);
            const Icon = item.Icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  active ? "text-[#005288] dark:text-[#1D9BF0]" : "text-[#525E70] dark:text-[#8B95A5]"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span className="truncate max-w-full px-1">{item.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[#525E70] dark:text-[#8B95A5] cursor-pointer"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>Mais</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
