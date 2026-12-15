"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  CalendarCheck2,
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
  Plus,
  RotateCcw,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { CommandPalette } from "./command-palette";
import { SomaquiWordmark } from "./somaqui-logo";
import type { StorageMode } from "@/db";
import type { AuthLicenseSummary } from "@/lib/auth";
import type { Role } from "@/lib/validation";

interface NavSessionProps {
  user: { id: string; name: string; email: string; isPlatformAdmin: boolean };
  workspace: { id: string; name: string; slug: string; defaultCurrency: string; isDemo: boolean };
  license?: AuthLicenseSummary | null;
  role: Role;
  workspaces: { id: string; name: string; slug: string; role: Role; isDemo: boolean }[];
  storage: StorageMode;
  children: React.ReactNode;
}

// 5 itens essenciais do dia-a-dia (simples como o Google Drive)
const PRIMARY_NAV = [
  { href: "/", label: "Início", Icon: Home },
  { href: "/empresas", label: "Empresas", Icon: Building2 },
  { href: "/documentos", label: "Documentos", Icon: FileText },
  { href: "/lancamentos", label: "Lançamentos", Icon: BookOpen },
  { href: "/relatorios", label: "Relatórios", Icon: BarChart3 },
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
  const isMoreRoute = MORE_NAV.some((item) => pathname.startsWith(item.href));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(isMoreRoute);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  async function handleSwitchWorkspace(workspaceId: string) {
    if (workspaceId === workspace.id) return;
    setSwitching(true);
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

  const initials = getInitials(user.name);

  function renderLink(item: (typeof PRIMARY_NAV)[number], closeMobile = false) {
    const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
    const Icon = item.Icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        title={sidebarCollapsed && !closeMobile ? item.label : undefined}
        onClick={closeMobile ? () => setMobileOpen(false) : undefined}
        className={`flex items-center gap-3 rounded-full text-[13.5px] transition-colors ${
          sidebarCollapsed && !closeMobile ? "justify-center px-0 py-2.5" : "px-4 py-2"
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
      {/* Barra lateral leve estilo Google Drive (5 itens principais + Mais recolhível) */}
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

        {/* Selector de escritório apenas se pertencer a vários */}
        {!sidebarCollapsed && workspaces.length > 1 ? (
          <div className="px-3 py-3 border-t border-[#E8EAED]">
            <select
              aria-label="Mudar de escritório"
              disabled={switching}
              value={workspace.id}
              onChange={(e) => handleSwitchWorkspace(e.target.value)}
              className="w-full rounded-full border border-[#DADCE0] bg-white px-3 py-1.5 text-xs text-[#3C4043] cursor-pointer"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </aside>

      {/* Coluna principal */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-[#F8F9FA]/95 backdrop-blur-xs">
          <div className="h-full px-3 sm:px-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-1 min-w-0">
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
                <CommandPalette />
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-white border border-[#E8EAED] px-3 py-1 text-xs font-normal text-[#5F6368] max-w-[180px] truncate">
                <span className="h-1.5 w-1.5 rounded-full bg-[#137333] shrink-0" aria-hidden="true" />
                <span className="truncate">{workspace.name}</span>
              </span>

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
                className="inline-flex items-center gap-1.5 rounded-full hover:bg-[#F1F3F4] px-2.5 py-1.5 text-xs font-normal text-[#5F6368] hover:text-[#202124] cursor-pointer disabled:opacity-50 transition-colors"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="hidden xl:inline">{loggingOut ? "A sair..." : "Sair"}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Banner discreto apenas em modo demo ou licença bloqueada */}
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

        {/* Folha branca principal — espaçosa e limpa estilo Google */}
        <div className="flex-1 px-2 sm:px-4 pb-4">
          <main className="google-workspace-canvas min-h-[calc(100vh-4.5rem)] rounded-3xl bg-white border border-[#E8EAED] px-5 sm:px-8 py-6">
            <div className="max-w-[1200px] mx-auto">{children}</div>
          </main>
        </div>
      </div>

      {/* Menu mobile */}
      {mobileOpen ? (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-[#202124]/35 flex"
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="w-[270px] max-w-[85vw] bg-white h-full flex flex-col shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#E8EAED]">
              <SomaquiWordmark className="h-6 w-auto" />
              <button
                type="button"
                aria-label="Fechar menu"
                onClick={() => setMobileOpen(false)}
                className="rounded-full p-1.5 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-3">
              <Link
                href="/lancamentos"
                onClick={() => setMobileOpen(false)}
                className="md3-fab w-full inline-flex items-center justify-center gap-2 rounded-2xl py-2.5 text-sm font-medium text-[#202124]"
              >
                <Plus className="h-4 w-4 text-[#1A73E8]" aria-hidden="true" />
                Novo lançamento
              </Link>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 pb-4 space-y-0.5">
              {PRIMARY_NAV.map((item) => renderLink(item, true))}
              <div className="pt-3 mt-3 border-t border-[#E8EAED] space-y-0.5">
                <p className="px-4 py-1 text-[11px] font-medium text-[#5F6368]">Mais ferramentas</p>
                {MORE_NAV.map((item) => renderLink(item, true))}
              </div>
            </nav>

            <div className="p-3 border-t border-[#E8EAED]">
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                className="w-full inline-flex items-center justify-center gap-2 rounded-full border border-[#DADCE0] py-2 text-xs text-[#3C4043] hover:bg-[#F1F3F4] cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Terminar sessão
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
