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
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderSync,
  Home,
  Info,
  Landmark,
  LogOut,
  Menu,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { CommandPalette } from "./command-palette";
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

// 5 itens essenciais do dia-a-dia (simples como o Google Drive)
const PRIMARY_NAV = [
  { href: "/", label: "Início", shortLabel: "Início", Icon: Home },
  { href: "/empresas", label: "Empresas", shortLabel: "Empresas", Icon: Building2 },
  { href: "/documentos", label: "Documentos", shortLabel: "Docs", Icon: FileText },
  { href: "/lancamentos", label: "Lançamentos", shortLabel: "Lançar", Icon: BookOpen },
  { href: "/relatorios", label: "Relatórios", shortLabel: "Relatórios", Icon: BarChart3 },
];

// Barra inferior mobile estilo Google Mobile (4 principais + Mais)
const MOBILE_BOTTOM_NAV = [
  { href: "/", label: "Início", Icon: Home },
  { href: "/empresas", label: "Empresas", Icon: Building2 },
  { href: "/documentos", label: "Docs", Icon: FileText },
  { href: "/lancamentos", label: "Lançar", Icon: BookOpen },
];

// Ferramentas avançadas recolhíveis em "Mais" para manter o ecrã leve
const MORE_NAV = [
  { href: "/fecho", label: "Fecho mensal", Icon: CalendarCheck2 },
  { href: "/reconciliacao", label: "Reconciliação", Icon: ArrowLeftRight },
  { href: "/fiscalidade", label: "Fiscalidade AO", Icon: Landmark },
  { href: "/copilot", label: "Assistente IA", Icon: Sparkles },
  { href: "/tarefas", label: "Tarefas", Icon: CheckSquare },
  { href: "/migracao", label: "Importar dados", Icon: FolderSync },
  { href: "/escritorio", label: "Portal & Prazos", Icon: Briefcase },
  { href: "/equipa", label: "Equipa", Icon: Users },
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(isMoreRoute);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);

  // Selector superior "Trocar empresa" (mostra apenas empresas activas autorizadas deste escritório)
  const [activeCompanies, setActiveCompanies] = useState<
    Array<{ id: string; name: string; nif: string }>
  >([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string>("");
  const [companyMenuOpen, setCompanyMenuOpen] = useState(false);
  const companyMenuRef = useRef<HTMLDivElement>(null);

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
      if (chosen) {
        setStoredCompanyId(workspace.id, chosen);
      } else {
        setStoredCompanyId(workspace.id, "");
      }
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
    if (!companyMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (companyMenuRef.current && !companyMenuRef.current.contains(e.target as Node)) {
        setCompanyMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCompanyMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [companyMenuOpen]);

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

  const selectedCompany =
    activeCompanies.find((c) => c.id === activeCompanyId) ?? activeCompanies[0] ?? null;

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

  const initials = getInitials(user.name);

  // Desambiguar escritórios com o mesmo nome no selector com NIF ou contagem de empresas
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
        typeof w.companyCount === "number"
          ? `${w.companyCount} emp.`
          : w.slug.slice(-6);
      return `${w.name} · ${empLabel} (#${w.slug.slice(-4)})${demoTag}`;
    }
    return `${w.name}${demoTag}`;
  };

  function renderLink(
    item: { href: string; label: string; Icon: React.ComponentType<{ className?: string }> },
    closeMobile = false
  ) {
    const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
    const Icon = item.Icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        title={sidebarCollapsed && !closeMobile ? item.label : undefined}
        onClick={closeMobile ? () => setMobileOpen(false) : undefined}
        className={`flex items-center gap-3 rounded-full text-[13.5px] transition-colors ${
          sidebarCollapsed && !closeMobile ? "justify-center px-0 py-2.5" : "px-4 py-2.5 lg:py-2"
        } ${
          active
            ? "bg-[#E8F0FE] text-[#1967D2] font-medium"
            : "text-[#3C4043] font-normal hover:bg-[#F1F3F4]"
        }`}
      >
        <Icon
          className={`h-[18px] w-[18px] shrink-0 ${active ? "text-[#1967D2]" : "text-[#5F6368]"}`}
          aria-hidden="true"
        />
        {!sidebarCollapsed || closeMobile ? <span className="truncate">{item.label}</span> : null}
      </Link>
    );
  }

  return (
    <div className="min-h-screen flex bg-[#F8F9FA] text-[#202124] overflow-x-clip">
      {/* Barra lateral desktop estilo Google Drive */}
      <aside
        aria-label="Menu lateral"
        className={`hidden lg:flex flex-col shrink-0 bg-[#F8F9FA] sticky top-0 h-screen transition-[width] duration-200 ${
          sidebarCollapsed ? "w-[72px]" : "w-[236px]"
        }`}
      >
        <div className="h-14 px-4 flex items-center justify-between gap-2">
          <Link
            href="/"
            className="flex items-center min-w-0 focus-visible:outline-2 rounded-full"
            aria-label="Somaqui — Início"
          >
            {sidebarCollapsed ? (
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#1A73E8] text-sm font-medium text-white">
                S
              </span>
            ) : (
              <SomaquiWordmark className="h-6 w-auto" />
            )}
          </Link>

          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? "Expandir menu" : "Recolher menu"}
            className="rounded-full p-1.5 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer shrink-0 transition-colors"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Botão FAB leve estilo Google Drive */}
        <div className="px-3 pt-2 pb-4">
          <Link
            href="/lancamentos"
            title="Novo lançamento"
            className={`md3-fab inline-flex items-center gap-2.5 rounded-2xl text-sm font-medium text-[#202124] ${
              sidebarCollapsed ? "h-11 w-11 justify-center px-0" : "h-12 px-5"
            }`}
          >
            <Plus className="h-5 w-5 text-[#1A73E8] shrink-0" aria-hidden="true" />
            {!sidebarCollapsed ? <span>Novo</span> : null}
          </Link>
        </div>

        <nav
          aria-label="Navegação principal"
          className="flex-1 overflow-y-auto px-2.5 pb-4 space-y-0.5"
        >
          {PRIMARY_NAV.map((item) => renderLink(item))}

          <div className="pt-3 mt-3 border-t border-[#E8EAED]">
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={() => {
                  setSidebarCollapsed(false);
                  setMoreOpen(true);
                }}
                title="Mais ferramentas"
                className="w-full flex items-center justify-center py-2.5 rounded-full text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer"
              >
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setMoreOpen((v) => !v)}
                  aria-expanded={moreOpen}
                  className="w-full flex items-center justify-between px-4 py-2 rounded-full text-xs font-medium text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer transition-colors"
                >
                  <span>Mais ferramentas</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${moreOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>
                {moreOpen ? (
                  <div className="mt-1 space-y-0.5">
                    {MORE_NAV.map((item) => renderLink(item))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </nav>
      </aside>

      {/* Coluna principal */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-[#F8F9FA]/95 backdrop-blur-xs border-b border-transparent">
          <div className="h-full px-3 sm:px-5 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <button
                type="button"
                aria-label="Abrir menu"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden rounded-full p-2 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer shrink-0"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>

              <Link href="/" className="lg:hidden flex items-center shrink-0">
                <SomaquiWordmark className="h-5 w-auto" />
              </Link>

              <div className="hidden sm:flex flex-1 min-w-0">
                <CommandPalette workspaceId={workspace.id} />
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="sm:hidden">
                <CommandPalette compact workspaceId={workspace.id} />
              </div>

              {/* Botão superior "Trocar empresa" (isolado ao escritório activo) */}
              <div ref={companyMenuRef} className="relative">
                <button
                  type="button"
                  aria-label="Trocar empresa"
                  aria-expanded={companyMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setCompanyMenuOpen((v) => !v)}
                  className="h-9 inline-flex items-center gap-1.5 rounded-full bg-white hover:bg-[#F1F3F4] border border-[#DADCE0] px-2.5 sm:px-3 text-xs font-medium text-[#202124] max-w-[175px] sm:max-w-[240px] cursor-pointer transition-colors"
                >
                  <Building2 className="h-3.5 w-3.5 text-[#1A73E8] shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {selectedCompany ? selectedCompany.name : workspace.name}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#5F6368] shrink-0 transition-transform ${
                      companyMenuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {companyMenuOpen ? (
                  <div
                    role="menu"
                    aria-label="Trocar empresa"
                    className="somaqui-popover absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-[#DADCE0] bg-white shadow-xl overflow-hidden z-50"
                  >
                    <div className="px-3.5 py-2.5 bg-[#F8F9FA] border-b border-[#E8EAED]">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-slate-600">
                        Empresa activa
                      </div>
                      <div className="text-xs text-[#5F6368] truncate mt-0.5">
                        {workspace.name}
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto divide-y divide-[#F1F3F4]">
                      {activeCompanies.length === 0 ? (
                        <div className="px-3.5 py-3 text-xs text-[#5F6368]">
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
                                  ? "bg-[#E8F0FE] text-[#1967D2] font-medium"
                                  : "text-[#202124] hover:bg-[#F8F9FA]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="truncate">{c.name}</div>
                                <div className="text-[11px] font-mono text-[#5F6368]">
                                  NIF {c.nif}
                                </div>
                              </div>
                              {isCurrent ? (
                                <Check className="h-4 w-4 text-[#1A73E8] shrink-0" aria-hidden="true" />
                              ) : null}
                            </button>
                          );
                        })
                      )}
                    </div>

                    <div className="border-t border-[#E8EAED] bg-[#F8F9FA] p-2 space-y-2">
                      <Link
                        href="/empresas"
                        onClick={() => setCompanyMenuOpen(false)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-3 py-1.5 text-xs font-medium text-[#202124] transition-colors"
                      >
                        <Building2 className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" />
                        Gerir empresas ({activeCompanies.length})
                      </Link>

                      {workspaces.length > 1 ? (
                        <div className="pt-1.5 border-t border-[#E8EAED] space-y-1">
                          <label
                            htmlFor="header-workspace-switcher"
                            className="block px-1 text-[11px] font-medium text-slate-600"
                          >
                            Trocar de escritório
                          </label>
                          <select
                            id="header-workspace-switcher"
                            aria-label="Mudar de escritório"
                            disabled={switching}
                            value={workspace.id}
                            onChange={(e) => handleSwitchWorkspace(e.target.value)}
                            className="w-full rounded-xl border border-[#DADCE0] bg-white px-2.5 py-1.5 text-xs text-[#202124] cursor-pointer"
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

              <ThemeToggle />

              <div
                title={`${user.name} (${user.email})`}
                className="h-8 w-8 rounded-full bg-[#1A73E8] text-white text-xs font-medium inline-flex items-center justify-center shrink-0 select-none"
              >
                {initials}
              </div>

              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                title="Terminar sessão"
                className="inline-flex items-center gap-1.5 rounded-full hover:bg-[#F1F3F4] px-2 sm:px-2.5 py-1.5 text-xs font-normal text-[#5F6368] hover:text-[#202124] cursor-pointer disabled:opacity-50 transition-colors"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="hidden xl:inline">{loggingOut ? "A sair..." : "Sair"}</span>
              </button>
            </div>
          </div>
        </header>

        {workspace.isDemo || storage.demoMode ? (
          <div className="no-print mx-3 sm:mx-5 mb-2 rounded-2xl bg-[#FEF7E0] px-4 py-2 text-xs text-[#7A4F01] flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Ambiente de demonstração ({storage.label}).
            </span>
            <button
              type="button"
              disabled={resettingDemo}
              onClick={handleResetDemo}
              className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-medium text-[#7A4F01] border border-amber-300 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Repor demo
            </button>
          </div>
        ) : null}

        {!workspace.isDemo && license && license.isBlocked ? (
          <div className="no-print mx-3 sm:mx-5 mb-2 rounded-2xl bg-[#FCE8E6] px-4 py-2 text-xs text-[#C5221F]">
            Licença <strong>{license.effectiveStatus === "SUSPENDED" ? "suspensa" : "expirada"}</strong> — apenas leitura. Contacte a administração Somaqui para renovar.
          </div>
        ) : null}

        {/* Folha branca principal — com respiro inferior no telemóvel para a barra de navegação */}
        <div className="flex-1 px-2 sm:px-4 pb-24 lg:pb-4">
          <main className="google-workspace-canvas min-h-[calc(100vh-4.5rem)] rounded-2xl sm:rounded-3xl bg-white border border-[#E8EAED] px-4 sm:px-8 py-5 sm:py-6">
            <div className="max-w-[1200px] mx-auto">{children}</div>
          </main>
        </div>
      </div>

      {/* Barra de navegação inferior mobile estilo Google Drive / Gmail */}
      <nav
        aria-label="Navegação rápida mobile"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-xs border-t border-[#E8EAED] safe-pb"
      >
        <div className="grid grid-cols-5 h-16 px-1">
          {MOBILE_BOTTOM_NAV.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            const Icon = item.Icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="flex flex-col items-center justify-center gap-1 text-[11px] font-medium"
              >
                <span
                  className={`inline-flex items-center justify-center rounded-full px-4 py-1 transition-colors ${
                    active ? "bg-[#E8F0FE] text-[#1967D2]" : "text-[#5F6368]"
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <span className={active ? "text-[#1967D2]" : "text-[#5F6368]"}>{item.label}</span>
              </Link>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-[#5F6368] cursor-pointer"
          >
            <span
              className={`inline-flex items-center justify-center rounded-full px-4 py-1 transition-colors ${
                isMoreRoute || pathname.startsWith("/relatorios")
                  ? "bg-[#E8F0FE] text-[#1967D2]"
                  : "text-[#5F6368]"
              }`}
            >
              <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span
              className={
                isMoreRoute || pathname.startsWith("/relatorios")
                  ? "text-[#1967D2]"
                  : "text-[#5F6368]"
              }
            >
              Mais
            </span>
          </button>
        </div>
      </nav>

      {/* Menu lateral mobile completo */}
      {mobileOpen ? (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-[#202124]/35 flex"
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="w-[290px] max-w-[85vw] bg-white h-full flex flex-col shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#E8EAED]">
              <SomaquiWordmark className="h-6 w-auto" />
              <button
                type="button"
                aria-label="Fechar menu"
                onClick={() => setMobileOpen(false)}
                className="rounded-full p-2 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="px-4 py-3 bg-[#F8F9FA] border-b border-[#E8EAED]">
              <p className="text-xs font-medium text-[#202124] truncate">{user.name}</p>
              <p className="text-[11px] text-[#5F6368] truncate">{workspace.name}</p>
              {workspaces.length > 1 ? (
                <div className="mt-2 space-y-1">
                  <label
                    htmlFor="mobile-workspace-switcher"
                    className="block text-[11px] font-medium text-slate-600"
                  >
                    Escritório activo
                  </label>
                  <select
                    id="mobile-workspace-switcher"
                    aria-label="Mudar de escritório"
                    disabled={switching}
                    value={workspace.id}
                    onChange={(e) => handleSwitchWorkspace(e.target.value)}
                    className="w-full rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-xs text-[#202124]"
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

            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
              {PRIMARY_NAV.map((item) => renderLink(item, true))}
              <div className="pt-3 mt-3 border-t border-[#E8EAED] space-y-0.5">
                <p className="px-4 py-1 text-[11px] font-medium text-[#5F6368]">Mais ferramentas</p>
                {MORE_NAV.map((item) => renderLink(item, true))}
              </div>
            </nav>

            <div className="p-3 border-t border-[#E8EAED] safe-pb">
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full border border-[#DADCE0] py-2 text-xs font-medium text-[#3C4043] hover:bg-[#F1F3F4] cursor-pointer"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Terminar sessão
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
