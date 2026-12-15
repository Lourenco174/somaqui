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
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderSync,
  Info,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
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

const NAV_ITEMS = [
  { href: "/", label: "Visão geral", Icon: LayoutDashboard },
  { href: "/fecho", label: "Fecho", Icon: CalendarCheck2 },
  { href: "/empresas", label: "Empresas", Icon: Building2 },
  { href: "/documentos", label: "Documentos", Icon: FileText },
  { href: "/tarefas", label: "Tarefas", Icon: CheckSquare },
  { href: "/lancamentos", label: "Lançamentos", Icon: BookOpen },
  { href: "/reconciliacao", label: "Reconciliação", Icon: ArrowLeftRight },
  { href: "/fiscalidade", label: "Fiscalidade AO", Icon: Landmark },
  { href: "/copilot", label: "Copilot IA", Icon: Sparkles },
  { href: "/escritorio", label: "Escritório & Portal", Icon: Briefcase },
  { href: "/migracao", label: "Migração", Icon: FolderSync },
  { href: "/relatorios", label: "Relatórios", Icon: BarChart3 },
];

const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Administrador",
  ACCOUNTANT: "Contabilista",
  TECHNICIAN: "Técnico",
};

export function AppShell({
  user,
  workspace,
  license,
  role,
  workspaces,
  storage,
  children,
}: NavSessionProps) {
  const pathname = usePathname();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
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
        "Repor os dados fictícios do ambiente de demonstração para o estado inicial? Escritórios reais não são afectados."
      )
    ) {
      return;
    }
    setResettingDemo(true);
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      if (res.ok) {
        window.location.assign("/");
      }
    } finally {
      setResettingDemo(false);
    }
  }

  const activeNavItem =
    NAV_ITEMS.find((item) => (item.href === "/" ? pathname === "/" : pathname.startsWith(item.href))) ??
    (pathname.startsWith("/equipa") ? { label: "Equipa e Permissões" } : null);

  return (
    <div className="min-h-screen flex bg-[#FAF8F2] text-[#17243A] overflow-x-clip">
      {/* Sidebar esquerda retráctil (Desktop lg+): elimina qualquer sobreposição horizontal */}
      <aside
        aria-label="Menu lateral"
        className={`hidden lg:flex flex-col shrink-0 border-r border-[#E5E1D7] bg-white sticky top-0 h-screen transition-[width] duration-200 ${
          sidebarCollapsed ? "w-[72px]" : "w-60"
        }`}
      >
        <div className="h-16 px-3.5 border-b border-[#ECE8DF] flex items-center justify-between gap-2">
          <Link
            href="/"
            className="flex items-center min-w-0 focus-visible:outline-2 rounded-md"
            aria-label="Somaqui — Ir para Visão geral"
          >
            {sidebarCollapsed ? (
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#17243A] text-sm font-bold text-[#16B89A]">
                S
              </span>
            ) : (
              <SomaquiWordmark className="h-7 w-auto" />
            )}
          </Link>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? "Expandir barra lateral" : "Recolher barra lateral"}
            title={sidebarCollapsed ? "Expandir barra lateral" : "Recolher barra lateral"}
            className="inline-flex items-center justify-center rounded-lg border border-[#E5E1D7] p-1.5 text-[#5A6578] hover:bg-[#FAF8F2] hover:text-[#17243A] cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav
          className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1"
          aria-label="Navegação principal"
        >
          {NAV_ITEMS.map(({ href, label, Icon }) => {
            const isActive = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                title={sidebarCollapsed ? label : undefined}
                className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium whitespace-nowrap transition-colors ${
                  sidebarCollapsed ? "justify-center" : ""
                } ${
                  isActive
                    ? "bg-[#17243A] text-white"
                    : "text-[#4A576B] hover:bg-[#FAF8F2] hover:text-[#17243A]"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${isActive ? "text-[#16B89A]" : "text-[#6D7A8E]"}`}
                  aria-hidden="true"
                />
                {!sidebarCollapsed ? <span className="truncate">{label}</span> : null}
              </Link>
            );
          })}

          {role === "ADMIN" ? (
            <div className="pt-2 mt-2 border-t border-[#ECE8DF]">
              <Link
                href="/equipa"
                title={sidebarCollapsed ? "Equipa e Definições" : undefined}
                className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium whitespace-nowrap transition-colors ${
                  sidebarCollapsed ? "justify-center" : ""
                } ${
                  pathname.startsWith("/equipa")
                    ? "bg-[#17243A] text-white"
                    : "text-[#4A576B] hover:bg-[#FAF8F2] hover:text-[#17243A]"
                }`}
              >
                <Users
                  className={`h-4 w-4 shrink-0 ${
                    pathname.startsWith("/equipa") ? "text-[#16B89A]" : "text-[#6D7A8E]"
                  }`}
                  aria-hidden="true"
                />
                {!sidebarCollapsed ? <span className="truncate">Equipa e Definições</span> : null}
              </Link>
            </div>
          ) : null}
        </nav>

        <div className="border-t border-[#ECE8DF] p-2.5 space-y-2">
          {!sidebarCollapsed ? (
            <div className="px-2 py-1 rounded-lg bg-[#FAF8F2] border border-[#ECE8DF]">
              <div className="text-[11px] font-semibold text-[#17243A] truncate">{workspace.name}</div>
              <div className="text-[10px] text-[#5A6578] truncate">
                Moeda padrão: {workspace.defaultCurrency}
              </div>
            </div>
          ) : null}
        </div>
      </aside>

      {/* Área principal direita */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Faixa informativa apenas se ambiente for demonstração ou armazenamento temporário */}
        {workspace.isDemo || !storage.isPersistent ? (
          <div className="bg-[#17243A] text-[#FAF8F2] text-xs px-4 py-1.5">
            <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 text-[#16B89A] shrink-0" aria-hidden="true" />
                {workspace.isDemo
                  ? "Ambiente de demonstração com dados fictícios."
                  : storage.label}
              </span>
              <div className="flex items-center gap-3">
                {!storage.isPersistent ? (
                  <span className="text-[#9EEBD9] font-medium">{storage.label}</span>
                ) : null}
                {workspace.isDemo &&
                storage.demoMode &&
                !(storage.driver === "postgres" && storage.environment === "production") &&
                role === "ADMIN" ? (
                  <button
                    type="button"
                    disabled={resettingDemo}
                    onClick={handleResetDemo}
                    className="inline-flex items-center gap-1 rounded border border-[#16B89A]/50 bg-[#16B89A]/15 hover:bg-[#16B89A]/25 px-2 py-0.5 text-[11px] font-medium text-[#9EEBD9] cursor-pointer disabled:opacity-60"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    {resettingDemo ? "A repor..." : "Repor demo"}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {/* Alerta de licença expirada / suspensa ou teste de 7 dias */}
        {license && (license.isBlocked || license.effectiveStatus === "TRIAL") ? (
          <div
            className={`text-xs px-4 py-1.5 border-b ${
              license.isBlocked
                ? "bg-rose-700 text-white border-rose-800"
                : "bg-sky-50 text-sky-950 border-sky-200"
            }`}
          >
            <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
              <span>
                {license.effectiveStatus === "SUSPENDED"
                  ? "Licença suspensa pela administração. Operações de escrita bloqueadas até regularização."
                  : license.effectiveStatus === "EXPIRED"
                  ? `A licença (${license.planType}) expirou. Renove para o plano Mensal ou Anual para continuar a publicar.`
                  : `Período de teste (7 dias): restam ${license.daysRemaining} dia(s) · Chave ${license.licenseKey}.`}
              </span>
            </div>
          </div>
        ) : null}

        {/* Barra superior compacta e sem colisões */}
        <header className="sticky top-0 z-30 border-b border-[#E5E1D7] bg-white/95 backdrop-blur-xs">
          <div className="px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen((v) => !v)}
                aria-label="Abrir menu de navegação"
                className="lg:hidden inline-flex items-center justify-center rounded-lg border border-[#E5E1D7] p-2 text-[#17243A] cursor-pointer shrink-0"
              >
                {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>

              <Link
                href="/"
                className="lg:hidden shrink-0 focus-visible:outline-2 rounded-md"
                aria-label="Somaqui — Ir para Visão geral"
              >
                <SomaquiWordmark className="h-6 w-auto" />
              </Link>

              <div className="hidden lg:flex items-center gap-2 min-w-0">
                <span className="text-sm font-semibold text-[#17243A] truncate">
                  {activeNavItem?.label ?? "Contabilidade"}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <CommandPalette />
              {workspaces.length > 1 ? (
                <select
                  aria-label="Escritório activo"
                  value={workspace.id}
                  disabled={switching}
                  onChange={(e) => handleSwitchWorkspace(e.target.value)}
                  className="hidden sm:block max-w-[190px] truncate rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-2.5 py-1.5 text-xs font-medium text-[#17243A]"
                >
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="hidden md:inline-block max-w-[190px] truncate rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-2.5 py-1.5 text-xs font-medium text-[#17243A]">
                  {workspace.name}
                </span>
              )}

              <div className="hidden sm:flex flex-col items-end leading-tight whitespace-nowrap">
                <span className="text-xs font-semibold text-[#17243A]">{user.name}</span>
                <span className="text-[11px] text-[#5A6578]">{ROLE_LABELS[role]}</span>
              </div>

              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                title="Terminar sessão"
                aria-label="Terminar sessão"
                className="inline-flex items-center justify-center rounded-lg border border-[#E5E1D7] p-2 text-[#4A576B] hover:bg-[#FAF8F2] hover:text-[#17243A] cursor-pointer disabled:opacity-50"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Menu mobile / tablet */}
          {mobileOpen ? (
            <div className="lg:hidden border-t border-[#E5E1D7] bg-white px-4 py-3 space-y-1">
              <div className="pb-2 mb-2 border-b border-[#ECE8DF] text-xs text-[#5A6578]">
                <strong className="text-[#17243A]">{workspace.name}</strong> · {user.name} (
                {ROLE_LABELS[role]})
              </div>
              {NAV_ITEMS.map(({ href, label, Icon }) => {
                const isActive = href === "/" ? pathname === "/" : pathname.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${
                      isActive
                        ? "bg-[#17243A] text-white"
                        : "text-[#4A576B] hover:bg-[#FAF8F2]"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${isActive ? "text-[#16B89A]" : "text-[#6D7A8E]"}`}
                    />
                    {label}
                  </Link>
                );
              })}
              {role === "ADMIN" ? (
                <Link
                  href="/equipa"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-[#4A576B] hover:bg-[#FAF8F2]"
                >
                  <Users className="h-4 w-4 text-[#16B89A]" />
                  Equipa e Definições
                </Link>
              ) : null}
            </div>
          ) : null}
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
