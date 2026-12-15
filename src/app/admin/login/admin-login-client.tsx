"use client";

import React, { useState } from "react";
import { AlertTriangle, ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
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
    <main className="min-h-screen bg-[#0F1A2B] text-white flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#16B89A]/20 border border-[#16B89A]/40 mx-auto">
            <KeyRound className="h-6 w-6 text-[#16B89A]" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Somaqui · Portal Admin</h1>
          <p className="text-xs text-[#9EB0C9]">
            Acesso autónomo para emissão de licenças (7 dias, Mensal, Anual), cadastro de empresas e
            criação de utilizadores.
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white text-[#17243A] p-6 sm:p-7 shadow-xl space-y-5">
          {reason === "expired" ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
              <span>Sessão expirada. Inicie sessão novamente no Portal Admin.</span>
            </div>
          ) : null}

          {configError ? (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
              {configError}
            </div>
          ) : null}

          {showBootstrap ? (
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F4F6F9] p-1 border border-[#E5E1D7]">
              <button
                type="button"
                onClick={() => {
                  setMode("bootstrap");
                  setError(null);
                }}
                className={`rounded-md py-2 text-xs font-semibold cursor-pointer ${
                  mode === "bootstrap" ? "bg-[#0F1A2B] text-white" : "text-[#4A576B]"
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
                className={`rounded-md py-2 text-xs font-semibold cursor-pointer ${
                  mode === "login" ? "bg-[#0F1A2B] text-white" : "text-[#4A576B]"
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
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                    Configure <code className="font-mono">OWNER_BOOTSTRAP_TOKEN</code> na Vercel
                    para activar a primeira conta proprietária.
                  </div>
                ) : null}
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Token único de inicialização
                  </label>
                  <input
                    type="password"
                    required
                    value={bootstrapToken}
                    onChange={(e) => setBootstrapToken(e.target.value)}
                    placeholder="Cole o token único do proprietário"
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Nome da organização</label>
                  <input
                    required
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Nome do proprietário</label>
                  <input
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    placeholder="Ex.: Lourenço Gonçalves"
                    className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
                  />
                </div>
              </>
            ) : null}

            <div>
              <label className="block text-xs font-semibold mb-1">E-mail do administrador</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@empresa.ao"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Palavra-passe</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "bootstrap" ? "Mín. 12 caracteres (Aa1!)" : "••••••••"}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>

            {error ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
              >
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={loading || Boolean(configError)}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F1A2B] hover:bg-[#1C2D4A] disabled:opacity-50 px-4 py-2.5 text-sm font-semibold text-white cursor-pointer"
            >
              <span>
                {loading
                  ? "A autenticar..."
                  : mode === "bootstrap"
                  ? "Activar Portal Admin"
                  : "Entrar no Portal Admin"}
              </span>
              <ArrowRight className="h-4 w-4 text-[#16B89A]" />
            </button>
          </form>

          <div className="flex items-center justify-between pt-2 border-t border-[#ECE8DF] text-[11px] text-[#5A6578]">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-[#0E8A73]" />
              {storage?.isPersistent ? "PostgreSQL persistente" : "Ambiente isolado"}
            </span>
            <span>Portal separado da contabilidade</span>
          </div>
        </div>
      </div>
    </main>
  );
}
