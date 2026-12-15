"use client";

import React, { useState } from "react";
import Link from "next/link";
import { KeyRound, LogOut, ShieldCheck } from "lucide-react";
import type { StorageMode } from "@/db";

interface AdminShellProps {
  user: { id: string; name: string; email: string };
  storage: StorageMode;
  children: React.ReactNode;
}

/**
 * Shell totalmente independente do software de contabilidade.
 * Dedicado exclusivamente à administração da plataforma Somaqui (licenças, empresas e utilizadores).
 */
export function AdminShell({ user, storage, children }: AdminShellProps) {
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/admin/login");
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] text-[#17243A]">
      <header className="sticky top-0 z-30 border-b border-[#1E2E4A] bg-[#0F1A2B] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/admin"
              className="inline-flex items-center gap-2.5 focus-visible:outline-2 rounded-md"
            >
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#16B89A]/20 border border-[#16B89A]/50">
                <KeyRound className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              </span>
              <div className="leading-tight">
                <div className="text-sm font-bold tracking-tight text-white">
                  Somaqui · Portal Admin
                </div>
                <div className="text-[11px] text-[#9EB0C9]">
                  Gestão de Licenças, Empresas e Utilizadores
                </div>
              </div>
            </Link>
            <span className="hidden md:inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              {storage.isPersistent ? "PostgreSQL Produção" : storage.label}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:flex flex-col items-end leading-tight">
              <span className="text-xs font-semibold text-white">{user.name}</span>
              <span className="text-[11px] text-[#9EB0C9]">{user.email}</span>
            </div>
            <button
              type="button"
              disabled={loggingOut}
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-3 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5 text-[#16B89A]" aria-hidden="true" />
              <span>{loggingOut ? "A sair..." : "Terminar sessão"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">{children}</main>
    </div>
  );
}
