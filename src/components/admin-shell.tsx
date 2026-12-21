"use client";

import React, { useState } from "react";
import Link from "next/link";
import { CheckCircle2, LogOut, Settings, ShieldCheck, X } from "lucide-react";
import { PasswordInput } from "@/components/password-input";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import type { StorageMode } from "@/db";
import { clearTenantClientStorage } from "@/lib/active-company";

interface AdminShellProps {
  user: { id: string; name: string; email: string };
  storage: StorageMode;
  children: React.ReactNode;
}

/**
 * Portal Admin independente do software de contabilidade, com estética leve estilo Google Admin Console.
 * Inclui gestão da própria conta de administrador (alterar nome, e-mail e palavra-passe).
 */
export function AdminShell({ user, storage, children }: AdminShellProps) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const [displayUser, setDisplayUser] = useState(user);
  const [newName, setNewName] = useState(user.name);
  const [newEmail, setNewEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [saveOk, setSaveOk] = useState<string | null>(null);

  async function handleLogout() {
    setLoggingOut(true);
    clearTenantClientStorage();
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveErr(null);
    setSaveOk(null);
    try {
      const res = await fetch("/api/admin/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newName: newName.trim(),
          newEmail: newEmail.trim(),
          newPassword: newPassword.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveErr(data.error ?? "Não foi possível actualizar a conta.");
        return;
      }
      if (data.user) setDisplayUser(data.user);
      setCurrentPassword("");
      setNewPassword("");
      setSaveOk("Credenciais do administrador actualizadas com sucesso.");
    } catch {
      setSaveErr("Erro de ligação ao servidor.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F9FA] dark:bg-[#05070B] text-[#090D14] dark:text-white">
      <header
        data-somaqui-command-bar="true"
        className="sticky top-0 z-30 h-14 border-b border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#05070B] text-[#090D14] dark:text-white"
      >
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-full flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/admin"
              className="inline-flex items-center gap-2.5 focus-visible:outline-2 rounded"
            >
              <SomaquiWordmark variant="color" className="h-5 sm:h-[22px] w-auto" />
              <span className="inline-flex items-center leading-none rounded border border-[#005288]/30 dark:border-[#1D9BF0]/40 bg-[#E6F0F8] dark:bg-[#1D9BF0]/15 text-[#005288] dark:text-[#7DD3FC] px-2 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-widest">
                Admin
              </span>
            </Link>
            <span className="hidden md:inline-flex items-center gap-1.5 rounded border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 px-2.5 py-0.5 text-[11px] font-mono leading-none whitespace-nowrap">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              {storage.isPersistent ? "Produção activa" : storage.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex flex-col items-end leading-tight mr-1">
              <span className="text-xs font-medium text-[#090D14] dark:text-white">{displayUser.name}</span>
              <span className="text-[11px] font-mono text-[#525E70] dark:text-[#8B95A5]">{displayUser.email}</span>
            </div>

            <ThemeToggle />

            <button
              type="button"
              onClick={() => {
                setSaveErr(null);
                setSaveOk(null);
                setAccountOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#161E2E] px-2.5 py-1.5 h-8 text-xs font-medium text-[#090D14] dark:text-[#E2E8F0] whitespace-nowrap leading-none cursor-pointer transition-colors"
            >
              <Settings className="h-3.5 w-3.5 text-[#525E70] dark:text-[#8B95A5]" aria-hidden="true" />
              <span className="hidden sm:inline">Minha conta</span>
              <span className="sm:hidden">Conta</span>
            </button>

            <button
              type="button"
              disabled={loggingOut}
              onClick={handleLogout}
              aria-label="Terminar sessão"
              className="inline-flex items-center gap-1.5 rounded-md border border-transparent hover:border-[#DFE4EC] dark:hover:border-[#1E2738] hover:bg-[#F4F6F9] dark:hover:bg-[#161E2E] px-2.5 py-1.5 h-8 text-xs text-[#525E70] dark:text-[#94A3B8] hover:text-[#090D14] dark:hover:text-white whitespace-nowrap leading-none cursor-pointer disabled:opacity-50 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{loggingOut ? "A sair..." : "Sair"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="google-workspace-canvas flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-7 safe-pb">
        <div className="rounded-lg bg-white border border-[#DFE4EC] p-4 sm:p-6">{children}</div>
      </main>

      {/* Modal para alterar e-mail e palavra-passe do Admin */}
      {accountOpen ? (
        <div
          className="fixed inset-0 z-50 bg-[#05070B]/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setAccountOpen(false)}
        >
          <div
            role="dialog"
            data-somaqui-dialog="true"
            aria-modal="true"
            aria-label="Conta do Administrador"
            className="w-full max-w-md rounded-xl border border-[#DFE4EC] bg-white p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-left text-[#202124]">Minha conta Admin</h2>
                <p className="text-xs text-[#5F6368] mt-0.5">
                  Actualize o seu e-mail de acesso ou defina uma nova palavra-passe.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setAccountOpen(false)}
                className="rounded-full p-1.5 text-[#5F6368] hover:bg-[#F1F3F4] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {saveOk ? (
              <div className="rounded-2xl bg-[#E6F4EA] px-3.5 py-2.5 text-xs text-[#137333] flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{saveOk}</span>
              </div>
            ) : null}

            {saveErr ? (
              <div role="alert" className="rounded-2xl bg-[#FCE8E6] px-3.5 py-2.5 text-xs text-[#C5221F]">
                {saveErr}
              </div>
            ) : null}

            <form onSubmit={handleSaveAccount} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#5F6368] mb-1">Nome</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5F6368] mb-1">E-mail do Admin</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full rounded-lg border border-[#DADCE0] px-3 py-2 text-sm text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5F6368] mb-1">
                  Palavra-passe actual (obrigatória)
                </label>
                <PasswordInput
                  required
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  autoComplete="current-password"
                  placeholder="Confirme a palavra-passe actual"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5F6368] mb-1">
                  Nova palavra-passe (opcional)
                </label>
                <PasswordInput
                  value={newPassword}
                  onChange={setNewPassword}
                  autoComplete="new-password"
                  showRequirements
                  placeholder="Deixe vazio para manter a actual"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAccountOpen(false)}
                  className="rounded-full border border-[#DADCE0] px-4 py-2 text-xs font-medium text-[#3C4043] hover:bg-[#F1F3F4] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 px-5 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  {saving ? "A guardar..." : "Guardar alterações"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
