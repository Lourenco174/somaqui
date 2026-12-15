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

  const initials = getInitials(user.name);

  return (
    <div className="min-h-screen flex bg-[#F8FAFD] text-[#1F1F1F] overflow-x-clip">
      {/* Sidebar estilo Google Drive / Gmail Material Design 3 (#F8FAFD contínuo + FAB + pill #C2E7FF) */}
      <aside
        aria-label="Menu lateral"
        className={`hidden lg:flex flex-col shrink-0 bg-[#F8FAFD] sticky top-0 h-screen transition-[width] duration-200 ${
          sidebarCollapsed ? "w-[78px]" : "w-[252px]"
        }`}
      >
        {/* Logo + botão recolher */}
        <div className="h-16 px-4 flex items-center justify-between gap-2">
          <Link
            href="/"
            className="flex items-center min-w-0 focus-visible:outline-2 rounded-full"
            aria-label="Somaqui — Ir para Visão geral"
          >
            {sidebarCollapsed ? (
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-2xl bg-[#0B57D0] text-sm font-bold text-white shadow-xs">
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
            className="inline-flex items-center justify-center rounded-full p-2 text-[#444746] hover:bg-[#E8EDF5] hover:text-[#1F1F1F] cursor-pointer shrink-0 transition-colors"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Botão FAB elevado estilo Google Drive (+ Novo lançamento) */}
        <div className={`px-3 pt-1 pb-3 ${sidebarCollapsed ? "flex justify-center" : ""}`}>
          <Link
            href="/lancamentos"
            title="Novo lançamento"
            className={`md3-fab inline-flex items-center justify-center gap-2.5 rounded-2xl text-[13.5px] font-medium cursor-pointer ${
              sidebarCollapsed ? "h-12 w-12 p-0" : "px-4 py-3"
            }`}
          >
            <Plus className="h-5 w-5 text-[#0B57D0] shrink-0" aria-hidden="true" />
            {!sidebarCollapsed ? <span>Novo lançamento</span> : null}
          </Link>
        </div>

        {/* Navegação com pills Material 3 (#C2E7FF activo) */}
        <nav
          className="flex-1 overflow-y-auto px-3 py-1 space-y-0.5"
          aria-label="Navegação principal"
        >
          {NAV_ITEMS.map(({ href, label, Icon }) => {
            const isActive = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                title={sidebarCollapsed ? label : undefined}
                className={`flex items-center gap-3 rounded-full px-3.5 py-2 text-[13.5px] whitespace-nowrap transition-colors ${
                  sidebarCollapsed ? "justify-center px-0 h-10 w-10 mx-auto" : ""
                } ${
                  isActive
                    ? "bg-[#C2E7FF] text-[#001D35] font-semibold"
                    : "text-[#444746] font-medium hover:bg-[#E8EDF5] hover:text-[#1F1F1F]"
                }`}
              >
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 ${
                    isActive ? "text-[#001D35]" : "text-[#444746]"
                  }`}
                  aria-hidden="true"
                />
                {!sidebarCollapsed ? <span className="truncate">{label}</span> : null}
              </Link>
            );
          })}

          {role === "ADMIN" ? (
            <div className="pt-2.5 mt-2.5 border-t border-[#E0E3EB]">
              <Link
                href="/equipa"
                title={sidebarCollapsed ? "Equipa e Definições" : undefined}
                className={`flex items-center gap-3 rounded-full px-3.5 py-2 text-[13.5px] whitespace-nowrap transition-colors ${
                  sidebarCollapsed ? "justify-center px-0 h-10 w-10 mx-auto" : ""
                } ${
                  pathname.startsWith("/equipa")
                    ? "bg-[#C2E7FF] text-[#001D35] font-semibold"
                    : "text-[#444746] font-medium hover:bg-[#E8EDF5] hover:text-[#1F1F1F]"
                }`}
              >
                <Users
                  className={`h-[18px] w-[18px] shrink-0 ${
                    pathname.startsWith("/equipa") ? "text-[#001D35]" : "text-[#444746]"
                  }`}
                  aria-hidden="true"
                />
                {!sidebarCollapsed ? <span className="truncate">Equipa e Definições</span> : null}
              </Link>
            </div>
          ) : null}
        </nav>

        {/* Rodapé discreto da sidebar */}
        {!sidebarCollapsed ? (
          <div className="p-3">
            <div className="px-3.5 py-2.5 rounded-2xl bg-white border border-[#E0E3EB]/80">
              <div className="text-xs font-semibold text-[#1F1F1F] truncate">{workspace.name}</div>
              <div className="text-[11px] text-[#5F6368] truncate mt-0.5">
                Moeda funcional: {workspace.defaultCurrency}
              </div>
            </div>
          </div>
        ) : null}
      </aside>

      {/* Área principal direita (Google Workspace Chrome + Superfície branca arredondada 24px) */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Faixa informativa apenas se ambiente for demonstração ou armazenamento temporário */}
        {workspace.isDemo || !storage.isPersistent ? (
          <div className="bg-[#0B57D0] text-white text-xs px-4 py-1.5">
            <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 text-[#C2E7FF] shrink-0" aria-hidden="true" />
                {workspace.isDemo
                  ? "Ambiente de demonstração com dados fictícios."
                  : storage.label}
              </span>
              <div className="flex items-center gap-3">
                {!storage.isPersistent ? (
                  <span className="text-[#C2E7FF] font-medium">{storage.label}</span>
                ) : null}
                {workspace.isDemo &&
                storage.demoMode &&
                !(storage.driver === "postgres" && storage.environment === "production") &&
                role === "ADMIN" ? (
                  <button
                    type="button"
                    disabled={resettingDemo}
                    onClick={handleResetDemo}
                    className="inline-flex items-center gap-1 rounded-full border border-white/30 bg-white/15 hover:bg-white/25 px-2.5 py-0.5 text-[11px] font-medium text-white cursor-pointer disabled:opacity-60"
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
            className={`text-xs px-4 py-1.5 ${
              license.isBlocked
                ? "bg-[#B3261E] text-white"
                : "bg-[#E8F0FE] text-[#001D35] border-b border-[#C2E7FF]"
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

        {/* Barra superior estilo Google Drive: Pesquisa global pill + Workspace + Avatar */}
        <header className="sticky top-0 z-30 bg-[#F8FAFD]/95 backdrop-blur-xs">
          <div className="px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen((v) => !v)}
                aria-label="Abrir menu de navegação"
                className="lg:hidden inline-flex items-center justify-center rounded-full p-2 text-[#444746] hover:bg-[#E8EDF5] cursor-pointer shrink-0"
              >
                {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>

              <Link
                href="/"
                className="lg:hidden shrink-0 focus-visible:outline-2 rounded-full"
                aria-label="Somaqui — Ir para Visão geral"
              >
                <SomaquiWordmark className="h-6 w-auto" />
              </Link>

              <div className="hidden sm:flex flex-1 min-w-0">
                <CommandPalette />
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {workspaces.length > 1 ? (
                <select
                  aria-label="Escritório activo"
                  value={workspace.id}
                  disabled={switching}
                  onChange={(e) => handleSwitchWorkspace(e.target.value)}
                  className="hidden md:block max-w-[190px] truncate rounded-full border border-[#E0E3EB] bg-white px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] hover:bg-[#EDF2FA]"
                >
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="hidden xl:inline-block max-w-[190px] truncate rounded-full border border-[#E0E3EB] bg-white px-3.5 py-1.5 text-xs font-medium text-[#444746]">
                  {workspace.name}
                </span>
              )}

              <div className="hidden sm:flex items-center gap-2.5 pl-1">
                <div className="flex flex-col items-end leading-tight whitespace-nowrap">
                  <span className="text-xs font-semibold text-[#1F1F1F]">{user.name}</span>
                  <span className="text-[11px] text-[#5F6368]">{ROLE_LABELS[role]}</span>
                </div>
                <span
                  aria-hidden="true"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#0B57D0] text-xs font-semibold text-white shrink-0"
                >
                  {initials}
                </span>
              </div>

              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                title="Terminar sessão"
                aria-label="Terminar sessão"
                className="inline-flex items-center justify-center rounded-full p-2 text-[#444746] hover:bg-[#E8EDF5] hover:text-[#1F1F1F] cursor-pointer disabled:opacity-50 transition-colors"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Menu mobile / tablet estilo Material 3 */}
          {mobileOpen ? (
            <div className="lg:hidden border-t border-[#E0E3EB] bg-white px-4 py-3 space-y-1 shadow-md">
              <div className="pb-2.5 mb-2 border-b border-[#E0E3EB] flex items-center justify-between gap-2 text-xs text-[#5F6368]">
                <span className="truncate">
                  <strong className="text-[#1F1F1F]">{workspace.name}</strong> · {user.name}
                </span>
                <span className="rounded-full bg-[#E8F0FE] px-2 py-0.5 text-[11px] font-medium text-[#0B57D0] shrink-0">
                  {ROLE_LABELS[role]}
                </span>
              </div>
              {NAV_ITEMS.map(({ href, label, Icon }) => {
                const isActive = href === "/" ? pathname === "/" : pathname.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 rounded-full px-3.5 py-2 text-sm font-medium ${
                      isActive
                        ? "bg-[#C2E7FF] text-[#001D35] font-semibold"
                        : "text-[#444746] hover:bg-[#F0F4F9]"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${isActive ? "text-[#001D35]" : "text-[#444746]"}`}
                    />
                    {label}
                  </Link>
                );
              })}
              {role === "ADMIN" ? (
                <Link
                  href="/equipa"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2.5 rounded-full px-3.5 py-2 text-sm font-medium text-[#444746] hover:bg-[#F0F4F9]"
                >
                  <Users className="h-4 w-4 text-[#0B57D0]" />
                  Equipa e Definições
                </Link>
              ) : null}
            </div>
          ) : null}
        </header>

        {/* Área de trabalho principal: Cartão branco contínuo 24px (estilo Google Drive / Gmail) */}
        <main className="flex-1 w-full px-3 sm:px-5 pb-5 min-w-0">
          <div className="google-workspace-canvas max-w-[1440px] mx-auto bg-white rounded-[24px] border border-[#E0E3EB]/80 shadow-[0_1px_2px_rgba(60,64,67,0.05)] p-4 sm:p-6 lg:p-7 min-h-[calc(100vh-5.5rem)]">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
