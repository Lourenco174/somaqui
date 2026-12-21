"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, KeyRound } from "lucide-react";
import { PasswordInput } from "@/components/password-input";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { ThemeToggle } from "@/components/theme-toggle";

const DEMO_PROFILES = [
  {
    role: "Administrador",
    name: "Helena Tchimboto",
    email: "admin@somaqui.demo",
    pass: "Somaqui2026!",
  },
  {
    role: "Contabilista",
    name: "Mateus Cassule",
    email: "contabilista@somaqui.demo",
    pass: "Somaqui2026!",
  },
  {
    role: "Técnico",
    name: "Ana Domingos",
    email: "tecnico@somaqui.demo",
    pass: "Somaqui2026!",
  },
];

type AuthTab =
  | "login"
  | "bootstrap"
  | "invite"
  | "register"
  | "forgot"
  | "reset"
  | "reset-admin";

interface LoginClientProps {
  demoMode: boolean;
  isPersistent: boolean;
  ephemeralLabel: string | null;
  canPublicRegister: boolean;
  canResetAdmin: boolean;
  requestedAdminReset: boolean;
  reason: string | null;
  nextPath: string;
  configError: string | null;
  hasStaleCookie: boolean;
  ownerBootstrapRequired: boolean;
  bootstrapTokenConfigured: boolean;
  inviteToken: string | null;
  resetToken?: string | null;
}

export function LoginClient({
  demoMode,
  isPersistent,
  ephemeralLabel,
  canPublicRegister,
  canResetAdmin,
  requestedAdminReset,
  reason,
  nextPath,
  configError,
  hasStaleCookie,
  ownerBootstrapRequired,
  bootstrapTokenConfigured,
  inviteToken,
  resetToken = null,
}: LoginClientProps) {
  const showBootstrapTab =
    !configError && !demoMode && ownerBootstrapRequired && isPersistent;
  const showRegisterTab = canPublicRegister;

  const initialMode: AuthTab = requestedAdminReset
    ? "reset-admin"
    : resetToken
    ? "reset"
    : inviteToken
    ? "invite"
    : showBootstrapTab
    ? "bootstrap"
    : "login";

  const [mode, setMode] = useState<AuthTab>(initialMode);
  const [email, setEmail] = useState(
    demoMode && initialMode === "login" ? "admin@somaqui.demo" : ""
  );
  const [password, setPassword] = useState(
    demoMode && initialMode === "login" ? "Somaqui2026!" : ""
  );
  const [workspaceName, setWorkspaceName] = useState("");
  const [adminName, setAdminName] = useState("");
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [adminResetKey, setAdminResetKey] = useState("");
  const [inviteCode, setInviteCode] = useState(inviteToken ?? "");
  const [resetCode, setResetCode] = useState(resetToken ?? "");
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (hasStaleCookie) {
      fetch("/api/auth/me", { cache: "no-store" }).catch(() => {});
    }
  }, [hasStaleCookie]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (configError) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      if (mode === "forgot") {
        const res = await fetch("/api/auth/forgot-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error ?? "Não foi possível processar o pedido de recuperação.");
          return;
        }
        setInfoMsg(
          data.message ??
            "Se o e-mail existir, enviámos instruções de recuperação válidas por 1 hora."
        );
        return;
      }

      if (mode === "reset") {
        const res = await fetch("/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: resetCode, newPassword: password }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error ?? "Não foi possível redefinir a palavra-passe.");
          return;
        }
        setInfoMsg(
          data.message ??
            "Palavra-passe redefinida com sucesso. Inicie sessão com a nova palavra-passe."
        );
        if (data.email) setEmail(data.email);
        setPassword("");
        setMode("login");
        return;
      }

      if (mode === "reset-admin") {
        const res = await fetch("/api/auth/reset-admin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            resetToken: adminResetKey,
            newEmail: email,
            newPassword: password,
            newName: adminName.trim() || undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error ?? "Não foi possível repor as credenciais do administrador.");
          return;
        }
        window.location.assign(data.redirectTo || "/admin");
        return;
      }

      let endpoint = "/api/auth/login";
      let payload: Record<string, unknown> = { email, password };

      if (mode === "bootstrap") {
        endpoint = "/api/auth/bootstrap";
        payload = {
          bootstrapToken,
          workspaceName,
          adminName,
          email,
          password,
        };
      } else if (mode === "invite") {
        endpoint = "/api/auth/accept-invite";
        payload = {
          token: inviteCode,
          name: adminName.trim() || undefined,
          password,
        };
      } else if (mode === "register") {
        endpoint = "/api/auth/register";
        payload = { workspaceName, adminName, email, password };
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "E-mail ou palavra-passe incorrectos.");
        return;
      }

      // Login unificado: se for credencial de Administrador Geral (e não for demo), encaminha para /admin
      const isPlatformAdmin = Boolean(data.user?.isPlatformAdmin);
      const isDemoSession = Boolean(data.isDemoWorkspace);
      const destination =
        isPlatformAdmin && !isDemoSession && (!nextPath || nextPath === "/" || nextPath.startsWith("/admin"))
          ? "/admin"
          : nextPath || "/";

      window.location.assign(destination);
    } catch {
      setError("Erro de ligação ao servidor. Verifique a rede e tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  function fillDemo(p: (typeof DEMO_PROFILES)[number]) {
    setMode("login");
    setEmail(p.email);
    setPassword(p.pass);
    setError(null);
  }

  const tabs: Array<{ id: AuthTab; label: string }> = [
    { id: "login", label: "Iniciar sessão" },
  ];
  if (showBootstrapTab) tabs.push({ id: "bootstrap", label: "Activar conta" });
  if (inviteToken) tabs.push({ id: "invite", label: "Aceitar convite" });
  if (showRegisterTab) tabs.push({ id: "register", label: "Criar escritório" });

  const headingText =
    mode === "forgot"
      ? "Recuperar palavra-passe"
      : mode === "reset"
      ? "Nova palavra-passe"
      : mode === "reset-admin"
      ? "Repor conta Admin"
      : mode === "bootstrap"
      ? "Activar plataforma"
      : mode === "invite"
      ? "Aceitar convite"
      : mode === "register"
      ? "Criar escritório"
      : "Iniciar sessão";

  const subtitleText =
    mode === "forgot"
      ? "Introduza o seu e-mail para receber o link de recuperação."
      : mode === "reset"
      ? "Defina uma nova palavra-passe segura."
      : mode === "reset-admin"
      ? "Defina o novo e-mail e a nova palavra-passe do administrador usando a chave de recuperação."
      : "Use a sua conta Somaqui. O acesso ao escritório ou ao painel de administração é automático.";

  return (
    <main className="relative min-h-screen bg-[#F5F7FA] dark:bg-[#05070B] text-[#090D14] dark:text-white flex flex-col justify-center items-center px-4 py-16 sm:py-8">
      <div className="fixed top-4 left-4 right-4 z-20 flex items-center justify-between pointer-events-none">
        <Link
          href="/"
          className="pointer-events-auto h-8 inline-flex items-center gap-1.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-white dark:bg-[#0C1018] hover:bg-[#F4F6F9] dark:hover:bg-[#161E2E] px-3 text-xs font-medium text-[#090D14] dark:text-[#E2E8F0] whitespace-nowrap leading-none transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Voltar ao site</span>
        </Link>
        <div className="pointer-events-auto">
          <ThemeToggle />
        </div>
      </div>
      {/* Cartão arquitectónico estilo SpaceX / Mission Control */}
      <div className="w-full max-w-[860px] rounded-xl border border-[#DFE4EC] dark:border-[#1B2332] bg-white dark:bg-[#0C1018] px-6 py-8 sm:px-10 sm:py-10 shadow-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* Coluna Esquerda: identidade SOMAQUI Orbital Q */}
          <section className="lg:col-span-5 space-y-4">
            <Link href="/" aria-label="Voltar ao site SOMAQUI" className="inline-flex">
              <SomaquiWordmark className="h-6 sm:h-7 w-auto" />
            </Link>
            <div className="space-y-2 pt-2">
              <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#005288] dark:text-[#1D9BF0]">
                Acesso Seguro · Contabilidade AO
              </p>
              <h1 className="text-[26px] font-semibold tracking-tight text-balance text-[#090D14] dark:text-white leading-snug">
                {headingText}
              </h1>
              <p className="text-sm font-normal text-pretty text-[#525E70] dark:text-[#8B95A5] leading-relaxed">
                {subtitleText}
              </p>
            </div>

            {demoMode ? (
              <div className="pt-2 space-y-1.5">
                <p className="text-[10px] font-mono uppercase tracking-wider text-[#525E70] dark:text-[#8B95A5]">
                  Contas de demonstração
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {DEMO_PROFILES.map((p) => (
                    <button
                      key={p.email}
                      type="button"
                      onClick={() => fillDemo(p)}
                      className="rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#080B12] hover:border-[#005288] dark:hover:border-[#1D9BF0] px-3 py-1 text-xs font-medium text-[#2C3645] dark:text-[#CBD5E1] transition-colors cursor-pointer"
                    >
                      {p.role}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {ephemeralLabel ? (
              <p className="text-xs font-mono text-[#525E70] dark:text-[#8B95A5] pt-2">
                {ephemeralLabel}
              </p>
            ) : null}
          </section>

          {/* Coluna Direita: formulário de autenticação */}
          <section className="lg:col-span-7 space-y-5">
            {tabs.length > 1 ? (
              <div className="flex flex-wrap gap-1.5" role="tablist">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={mode === t.id}
                    onClick={() => {
                      setMode(t.id);
                      setError(null);
                      setInfoMsg(null);
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer border ${
                      mode === t.id
                        ? "border-[#005288]/40 dark:border-[#1D9BF0]/40 bg-[#E6F0F8] dark:bg-[#1D9BF0]/15 text-[#005288] dark:text-[#7DD3FC]"
                        : "border-transparent text-[#525E70] dark:text-[#8B95A5] hover:bg-[#F4F6F9] dark:hover:bg-[#141C2B]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            ) : null}

            {configError ? (
              <div
                role="alert"
                className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                <span>{configError}</span>
              </div>
            ) : null}

            {reason === "expired" ? (
              <div
                role="status"
                className="rounded-2xl bg-[#E8F0FE] px-4 py-3 text-xs text-[#1967D2] flex items-center gap-2"
              >
                <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>A sua sessão terminou. Inicie sessão novamente.</span>
              </div>
            ) : null}

            {infoMsg ? (
              <div
                role="status"
                className="rounded-2xl bg-emerald-50 px-4 py-3 text-xs text-emerald-800 flex items-start gap-2"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
                <span>{infoMsg}</span>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "bootstrap" ? (
                <>
                  {!bootstrapTokenConfigured ? (
                    <div className="rounded-2xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                      Configure <code className="font-mono">OWNER_BOOTSTRAP_TOKEN</code> na Vercel ou gere um convite inicial.
                    </div>
                  ) : null}
                  <div>
                    <label htmlFor="bootstrapToken" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Token de activação
                    </label>
                    <input
                      id="bootstrapToken"
                      type="password"
                      required
                      value={bootstrapToken}
                      onChange={(e) => setBootstrapToken(e.target.value)}
                      placeholder="Cole o token único"
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm font-mono text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="workspaceName" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Nome do escritório
                    </label>
                    <input
                      id="workspaceName"
                      type="text"
                      required
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="Ex.: Kwanza & Rigor"
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="adminName" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Seu nome completo
                    </label>
                    <input
                      id="adminName"
                      type="text"
                      required
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Ex.: Lourenço Gonçalves"
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                </>
              ) : null}

              {mode === "reset-admin" ? (
                <>
                  <div className="rounded-2xl bg-[#F8F9FA] border border-[#E8EAED] px-3.5 py-2.5 text-xs text-[#5F6368] flex items-start gap-2">
                    <KeyRound className="h-4 w-4 text-[#1A73E8] shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Utilize a chave <code className="font-mono text-[#202124]">OWNER_BOOTSTRAP_TOKEN</code> (ou{" "}
                      <code className="font-mono text-[#202124]">SOMAQUI_ADMIN_RESET_TOKEN</code>) das definições da Vercel.
                    </span>
                  </div>
                  <div>
                    <label htmlFor="adminResetKey" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Chave de recuperação (Vercel)
                    </label>
                    <input
                      id="adminResetKey"
                      type="password"
                      required
                      value={adminResetKey}
                      onChange={(e) => setAdminResetKey(e.target.value)}
                      placeholder="Cole o OWNER_BOOTSTRAP_TOKEN"
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm font-mono text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="resetAdminName" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Nome do administrador (opcional)
                    </label>
                    <input
                      id="resetAdminName"
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Manter nome actual ou introduzir novo"
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                </>
              ) : null}

              {mode === "invite" ? (
                <>
                  <div>
                    <label htmlFor="inviteCode" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Código do convite
                    </label>
                    <input
                      id="inviteCode"
                      type="text"
                      required
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm font-mono text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="inviteName" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Nome completo
                    </label>
                    <input
                      id="inviteName"
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                </>
              ) : null}

              {mode === "register" ? (
                <>
                  <div>
                    <label htmlFor="regWorkspaceName" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Nome do escritório
                    </label>
                    <input
                      id="regWorkspaceName"
                      type="text"
                      required
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="regAdminName" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                      Nome do responsável
                    </label>
                    <input
                      id="regAdminName"
                      type="text"
                      required
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                    />
                  </div>
                </>
              ) : null}

              {mode === "reset" ? (
                <div>
                  <label htmlFor="resetCode" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                    Código de recuperação
                  </label>
                  <input
                    id="resetCode"
                    type="text"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    className="w-full rounded-lg border border-[#DADCE0] px-3.5 py-2.5 text-sm font-mono text-[#202124] focus:border-[#1A73E8] focus:outline-none"
                  />
                </div>
              ) : null}

              {mode !== "invite" && mode !== "reset" ? (
                <div>
                  <label htmlFor="email" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                    {mode === "reset-admin" ? "Novo e-mail do Admin" : "E-mail"}
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@empresa.ao"
                    className="w-full rounded-lg border border-[#DADCE0] bg-white px-3.5 py-3 text-sm text-[#202124] placeholder:text-[#80868B] focus:border-[#1A73E8] focus:outline-none transition-colors"
                  />
                </div>
              ) : null}

              {mode !== "forgot" ? (
                <div>
                  <label htmlFor="password" className="block text-xs font-medium text-[#5F6368] mb-1.5">
                    {mode === "reset" || mode === "reset-admin"
                      ? "Nova palavra-passe"
                      : "Palavra-passe"}
                  </label>
                  <PasswordInput
                    id="password"
                    required
                    value={password}
                    onChange={setPassword}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    showRequirements={mode !== "login"}
                    placeholder={
                      mode === "login"
                        ? "Introduza a sua palavra-passe"
                        : "Mínimo 12 caracteres (Aa1!)"
                    }
                  />
                </div>
              ) : null}

              {error ? (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
                >
                  {error}
                </div>
              ) : null}

              <div className="pt-3 flex flex-wrap items-center justify-between gap-3">
                {mode === "login" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode("forgot");
                      setError(null);
                      setInfoMsg(null);
                    }}
                    className="text-xs font-medium text-[#005288] dark:text-[#38BDF8] hover:bg-[#E6F0F8] dark:hover:bg-[#1D9BF0]/15 rounded-md px-3 py-2 -ml-3 whitespace-nowrap leading-none transition-colors cursor-pointer"
                  >
                    Esqueci a palavra-passe
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setMode("login");
                      setError(null);
                      setInfoMsg(null);
                    }}
                    className="text-xs font-medium text-[#005288] dark:text-[#38BDF8] hover:bg-[#E6F0F8] dark:hover:bg-[#1D9BF0]/15 rounded-md px-3 py-2 -ml-3 whitespace-nowrap leading-none transition-colors cursor-pointer"
                  >
                    Voltar ao início de sessão
                  </button>
                )}

                <button
                  type="submit"
                  disabled={loading || Boolean(configError)}
                  className="inline-flex items-center justify-center rounded-md bg-[#005288] dark:bg-[#1D9BF0] hover:bg-[#003E68] dark:hover:bg-[#1484D1] disabled:opacity-50 px-6 py-2.5 text-sm font-semibold text-white whitespace-nowrap leading-none transition-colors cursor-pointer"
                >
                  {loading
                    ? "A processar..."
                    : mode === "forgot"
                    ? "Enviar link"
                    : mode === "reset"
                    ? "Guardar palavra-passe"
                    : mode === "reset-admin"
                    ? "Repor e entrar no Admin"
                    : mode === "bootstrap"
                    ? "Activar e entrar"
                    : mode === "invite"
                    ? "Aceitar e entrar"
                    : mode === "register"
                    ? "Criar e entrar"
                    : "Entrar"}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>

      {/* Rodapé minimalista (sem expor link de reposição Admin publicamente; acessível via ?mode=reset-admin) */}
      <footer className="w-full max-w-[860px] mt-4 px-1 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono uppercase tracking-wider text-[#525E70] dark:text-[#64748B]">
        <span>Português (Angola) · PGCA</span>
        <span>Um produto DISRUPTA</span>
      </footer>
    </main>
  );
}
