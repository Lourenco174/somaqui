"use client";

import React, { useState } from "react";
import { AlertTriangle, KeyRound, ShieldCheck } from "lucide-react";
import { PasswordInput } from "@/components/password-input";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import type { StorageMode } from "@/db";

interface AdminLoginClientProps {
  storage: StorageMode | null;
  reason: string | null;
  configError: string | null;
  ownerBootstrapRequired: boolean;
  bootstrapTokenConfigured: boolean;
}

export function AdminLoginClient({
  storage,
  reason,
  configError,
  ownerBootstrapRequired,
  bootstrapTokenConfigured,
}: AdminLoginClientProps) {
  const showBootstrap =
    !configError && ownerBootstrapRequired && Boolean(storage?.isPersistent);
  const [mode, setMode] = useState<"login" | "bootstrap">(showBootstrap ? "bootstrap" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("Somaqui Administração");
  const [adminName, setAdminName] = useState("");
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (configError) return;
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === "bootstrap" ? "/api/auth/bootstrap" : "/api/auth/login";
      const payload =
        mode === "bootstrap"
          ? { bootstrapToken, workspaceName, adminName, email, password }
          : { email, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Não foi possível autenticar no Portal Admin.");
        return;
      }

      if (mode === "login" && data.user && data.user.isPlatformAdmin === false) {
        await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
        setError(
          "Esta conta não tem privilégios de Administrador Geral do Portal Admin. Utilize o acesso do software de contabilidade em /login."
        );
        return;
      }

      window.location.assign("/admin");
    } catch {
      setError("Erro de ligação ao servidor.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#F0F4F9] text-[#1F1F1F] flex flex-col justify-center items-center px-4 py-8">
      <div className="w-full max-w-[860px] rounded-[28px] bg-white px-7 py-9 sm:px-11 sm:py-11 border border-[#E0E3EB]/80 shadow-[0_1px_2px_rgba(60,64,67,0.08)]">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          <section className="lg:col-span-5 space-y-4">
            <SomaquiWordmark className="h-8 w-auto" />
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#E8F0FE] px-3 py-1 text-xs font-medium text-[#0B57D0]">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              Portal Admin · Licenças
            </div>
            <h1 className="text-[28px] font-normal tracking-tight text-[#1F1F1F] leading-tight">
              Consola de Administração
            </h1>
            <p className="text-sm text-[#444746] leading-relaxed">
              Gestão autónoma de licenças (7 dias, Mensal, Anual), clientes e utilizadores —
              separada do ambiente contabilístico.
            </p>
            <div className="inline-flex items-center gap-1.5 text-xs text-[#5F6368] pt-2">
              <ShieldCheck className="h-4 w-4 text-[#0B57D0]" aria-hidden="true" />
              <span>Acesso restrito a Super-Administradores</span>
            </div>
          </section>

          <section className="lg:col-span-7 space-y-4">
            {reason === "expired" ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <span>Sessão expirada. Inicie sessão novamente no Portal Admin.</span>
              </div>
            ) : null}

            {configError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
                {configError}
              </div>
            ) : null}

            {showBootstrap ? (
              <div className="grid grid-cols-2 gap-1 rounded-full bg-[#F0F4F9] p-1 border border-[#E0E3EB]">
                <button
                  type="button"
                  onClick={() => {
                    setMode("bootstrap");
                    setError(null);
                  }}
                  className={`rounded-full py-2 text-xs font-medium cursor-pointer ${
                    mode === "bootstrap" ? "bg-[#C2E7FF] text-[#001D35] font-semibold" : "text-[#444746]"
                  }`}
                >
                  Activar proprietário
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setError(null);
                  }}
                  className={`rounded-full py-2 text-xs font-medium cursor-pointer ${
                    mode === "login" ? "bg-[#C2E7FF] text-[#001D35] font-semibold" : "text-[#444746]"
                  }`}
                >
                  Iniciar sessão
                </button>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "bootstrap" ? (
                <>
                  {!bootstrapTokenConfigured ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                      Configure <code className="font-mono">OWNER_BOOTSTRAP_TOKEN</code> para
                      activar a primeira conta proprietária.
                    </div>
                  ) : null}
                  <div>
                    <label className="block text-xs font-medium text-[#444746] mb-1.5">
                      Token único de inicialização
                    </label>
                    <input
                      type="password"
                      required
                      value={bootstrapToken}
                      onChange={(e) => setBootstrapToken(e.target.value)}
                      placeholder="Cole o token único do proprietário"
                      className="w-full rounded-lg border border-[#747775] px-3.5 py-2.5 text-sm font-mono focus:border-[#0B57D0] focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#444746] mb-1.5">
                        Organização
                      </label>
                      <input
                        required
                        value={workspaceName}
                        onChange={(e) => setWorkspaceName(e.target.value)}
                        className="w-full rounded-lg border border-[#747775] px-3.5 py-2.5 text-sm focus:border-[#0B57D0] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#444746] mb-1.5">
                        Nome do proprietário
                      </label>
                      <input
                        required
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        placeholder="Ex.: Lourenço Gonçalves"
                        className="w-full rounded-lg border border-[#747775] px-3.5 py-2.5 text-sm focus:border-[#0B57D0] focus:outline-none"
                      />
                    </div>
                  </div>
                </>
              ) : null}

              <div>
                <label className="block text-xs font-medium text-[#444746] mb-1.5">
                  E-mail do administrador
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@empresa.ao"
                  className="w-full rounded-lg border border-[#747775] px-3.5 py-2.5 text-sm focus:border-[#0B57D0] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#444746] mb-1.5">
                  Palavra-passe
                </label>
                <PasswordInput
                  required
                  value={password}
                  onChange={setPassword}
                  showRequirements={mode === "bootstrap"}
                  placeholder={mode === "bootstrap" ? "Mín. 12 caracteres (Aa1!)" : "Introduza a sua palavra-passe"}
                />
              </div>

              {error ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900"
                >
                  {error}
                </div>
              ) : null}

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={loading || Boolean(configError)}
                  className="inline-flex items-center justify-center rounded-full bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-50 px-7 py-2.5 text-sm font-medium text-white shadow-xs cursor-pointer"
                >
                  {loading
                    ? "A autenticar..."
                    : mode === "bootstrap"
                    ? "Activar Portal Admin"
                    : "Entrar no Portal Admin"}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>

      <footer className="w-full max-w-[860px] mt-4 px-3 flex items-center justify-between text-xs text-[#444746]">
        <span>Português (Angola)</span>
        <span>Somaqui · Portal Admin Autónomo</span>
      </footer>
    </main>
  );
}
