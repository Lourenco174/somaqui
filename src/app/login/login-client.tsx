"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  Sun,
  X,
} from "lucide-react";
import { checkPasswordStrength } from "@/components/password-input";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { applyThemePreference } from "@/components/theme-toggle";
import "./login.css";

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
  const [showPassword, setShowPassword] = useState(false);
  const [slowNotice, setSlowNotice] = useState(false);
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

  function handleThemeToggle() {
    if (typeof document === "undefined") return;
    const isDark = document.documentElement.classList.contains("dark");
    applyThemePreference(isDark ? "light" : "dark");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (configError || loading) return;
    setError(null);
    setInfoMsg(null);
    setSlowNotice(false);
    setLoading(true);
    const slowTimer = setTimeout(() => setSlowNotice(true), 3000);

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
        isPlatformAdmin &&
        !isDemoSession &&
        (!nextPath || nextPath === "/" || nextPath.startsWith("/admin"))
          ? "/admin"
          : nextPath || "/";

      window.location.assign(destination);
    } catch {
      setError("Erro de ligação ao servidor. Verifique a rede e tente novamente.");
    } finally {
      clearTimeout(slowTimer);
      setSlowNotice(false);
      setLoading(false);
    }
  }

  function fillDemo(p: (typeof DEMO_PROFILES)[number]) {
    setMode("login");
    setEmail(p.email);
    setPassword(p.pass);
    setError(null);
    setInfoMsg(null);
  }

  const tabs: Array<{ id: AuthTab; label: string }> = [
    { id: "login", label: "Iniciar sessão" },
  ];
  if (showBootstrapTab) tabs.push({ id: "bootstrap", label: "Activar conta" });
  if (inviteToken) tabs.push({ id: "invite", label: "Aceitar convite" });
  if (showRegisterTab) tabs.push({ id: "register", label: "Criar escritório" });

  const headingText =
    mode === "forgot"
      ? "Recuperar senha"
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
      : mode === "bootstrap"
      ? "Configure o escritório e a conta principal da plataforma."
      : mode === "invite"
      ? "Conclua o seu registo com o código de convite recebido."
      : mode === "register"
      ? "Crie a conta do seu escritório de contabilidade."
      : "Aceda ao painel de contabilidade do seu escritório.";

  const passwordChecks = checkPasswordStrength(password);

  return (
    <div className="login-split-page">
      {/* Painel Institucional Azul-Marinho (Split Editorial estilo NotaÁgil) */}
      <aside className="login-split-brand">
        <Link href="/" className="login-brand-wordmark" aria-label="SOMAQUI — Página inicial">
          <SomaquiWordmark variant="inverse" className="h-7 w-auto" />
        </Link>

        <div className="login-brand-copy">
          <h2>Contabilidade rigorosa para escritórios e empresas em Angola.</h2>
          <p>PGCA · Balanço · DR · SAF-T (AO) · IVA · AGT</p>
        </div>

        <div className="login-brand-footer">
          Um produto Disrupta · Angola
        </div>
      </aside>

      {/* Painel Direito Clean (Claro / Escuro) */}
      <main className="login-split-main">
        <div className="login-split-topbar">
          <Link href="/" className="login-mobile-brand" aria-label="SOMAQUI">
            <SomaquiWordmark className="h-5 sm:h-6 w-auto" />
          </Link>

          <div className="login-topbar-actions">
            <Link href="/" className="login-back-link">
              Voltar ao site
            </Link>
            <button
              type="button"
              data-somaqui-theme-toggle="true"
              onClick={handleThemeToggle}
              className="login-theme-btn"
              aria-label="Alternar entre modo claro e escuro"
              title="Alternar modo claro / escuro"
            >
              <span className="inline-flex items-center gap-[7px] dark:hidden">
                <Moon size={14} aria-hidden="true" />
                <span>Modo escuro</span>
              </span>
              <span className="hidden items-center gap-[7px] dark:inline-flex">
                <Sun size={14} aria-hidden="true" />
                <span>Modo claro</span>
              </span>
            </button>
          </div>
        </div>

        <div className="login-split-body">
          <div className="login-split-form-wrap">
            <h1 className="login-split-heading">{headingText}</h1>
            <p className="login-split-sub">{subtitleText}</p>

            {tabs.length > 1 ? (
              <div className="login-tabs" role="tablist">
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
                    className={`login-tab ${mode === t.id ? "is-active" : ""}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            ) : null}

            {configError ? (
              <div role="alert" className="login-alert warning">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{configError}</span>
              </div>
            ) : null}

            {reason === "expired" && !error && !infoMsg ? (
              <div role="status" className="login-alert info">
                <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>A sua sessão terminou. Inicie sessão novamente.</span>
              </div>
            ) : null}

            {infoMsg ? (
              <div role="status" className="login-alert success">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{infoMsg}</span>
              </div>
            ) : null}

            {error ? (
              <div role="alert" className="login-alert error">
                <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="login-form">
              {mode === "bootstrap" ? (
                <>
                  {!bootstrapTokenConfigured ? (
                    <div className="login-alert warning login-alert-inline">
                      <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        Configure <code>OWNER_BOOTSTRAP_TOKEN</code> na Vercel ou gere um convite inicial.
                      </span>
                    </div>
                  ) : null}
                  <div className="login-md-field">
                    <label htmlFor="bootstrapToken">Token de activação</label>
                    <input
                      id="bootstrapToken"
                      type="password"
                      required
                      value={bootstrapToken}
                      onChange={(e) => setBootstrapToken(e.target.value)}
                      placeholder="Cole o token único"
                      className="is-mono"
                    />
                  </div>
                  <div className="login-md-field">
                    <label htmlFor="workspaceName">Nome do escritório</label>
                    <input
                      id="workspaceName"
                      type="text"
                      required
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="Ex.: Kwanza & Rigor"
                    />
                  </div>
                  <div className="login-md-field">
                    <label htmlFor="adminName">Seu nome completo</label>
                    <input
                      id="adminName"
                      type="text"
                      required
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Ex.: Lourenço Gonçalves"
                    />
                  </div>
                </>
              ) : null}

              {mode === "reset-admin" ? (
                <>
                  <div className="login-alert info login-alert-inline">
                    <KeyRound size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Utilize a chave <code>OWNER_BOOTSTRAP_TOKEN</code> (ou{" "}
                      <code>SOMAQUI_ADMIN_RESET_TOKEN</code>) das definições da Vercel.
                    </span>
                  </div>
                  <div className="login-md-field">
                    <label htmlFor="adminResetKey">Chave de recuperação (Vercel)</label>
                    <input
                      id="adminResetKey"
                      type="password"
                      required
                      value={adminResetKey}
                      onChange={(e) => setAdminResetKey(e.target.value)}
                      placeholder="Cole o OWNER_BOOTSTRAP_TOKEN"
                      className="is-mono"
                    />
                  </div>
                  <div className="login-md-field">
                    <label htmlFor="resetAdminName">Nome do administrador (opcional)</label>
                    <input
                      id="resetAdminName"
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Manter nome actual ou introduzir novo"
                    />
                  </div>
                </>
              ) : null}

              {mode === "invite" ? (
                <>
                  <div className="login-md-field">
                    <label htmlFor="inviteCode">Código do convite</label>
                    <input
                      id="inviteCode"
                      type="text"
                      required
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      className="is-mono"
                    />
                  </div>
                  <div className="login-md-field">
                    <label htmlFor="inviteName">Nome completo</label>
                    <input
                      id="inviteName"
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                    />
                  </div>
                </>
              ) : null}

              {mode === "register" ? (
                <>
                  <div className="login-md-field">
                    <label htmlFor="regWorkspaceName">Nome do escritório</label>
                    <input
                      id="regWorkspaceName"
                      type="text"
                      required
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                    />
                  </div>
                  <div className="login-md-field">
                    <label htmlFor="regAdminName">Nome do responsável</label>
                    <input
                      id="regAdminName"
                      type="text"
                      required
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                    />
                  </div>
                </>
              ) : null}

              {mode === "reset" ? (
                <div className="login-md-field">
                  <label htmlFor="resetCode">Código de recuperação</label>
                  <input
                    id="resetCode"
                    type="text"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    className="is-mono"
                  />
                </div>
              ) : null}

              {mode !== "invite" && mode !== "reset" ? (
                <div className="login-md-field">
                  <label htmlFor="email">
                    {mode === "reset-admin" ? "Novo e-mail do Admin" : "E-mail"}
                  </label>
                  <input
                    id="email"
                    type="email"
                    inputMode="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@empresa.ao"
                  />
                </div>
              ) : null}

              {mode !== "forgot" ? (
                <div className="login-md-field">
                  <label htmlFor="password">
                    {mode === "reset" || mode === "reset-admin"
                      ? "Nova palavra-passe"
                      : "Palavra-passe"}
                  </label>
                  <div className="login-md-password-wrap">
                    <input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      placeholder={
                        mode === "login"
                          ? "Introduza a sua palavra-passe"
                          : mode === "invite"
                          ? "Mínimo 4 caracteres"
                          : "Mínimo 12 caracteres (Aa1!)"
                      }
                    />
                    <button
                      type="button"
                      className="login-eye-btn"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={
                        showPassword ? "Ocultar palavra-passe" : "Mostrar palavra-passe"
                      }
                    >
                      {showPassword ? (
                        <EyeOff size={18} aria-hidden="true" />
                      ) : (
                        <Eye size={18} aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  {(mode === "bootstrap" ||
                    mode === "reset" ||
                    mode === "reset-admin" ||
                    mode === "register") &&
                  password.length > 0 ? (
                    <ul className="login-pw-checks">
                      {(
                        [
                          [passwordChecks.minLen, "Mínimo 12 caracteres"],
                          [passwordChecks.upper, "1 letra maiúscula (A–Z)"],
                          [passwordChecks.lower, "1 letra minúscula (a–z)"],
                          [passwordChecks.digit, "1 dígito numérico (0–9)"],
                          [passwordChecks.symbol, "1 símbolo especial (!@#$%)"],
                        ] as [boolean, string][]
                      ).map(([ok, label]) => (
                        <li
                          key={label}
                          className={`login-pw-check ${ok ? "is-ok" : ""}`}
                        >
                          {ok ? (
                            <Check size={12} className="shrink-0" aria-hidden="true" />
                          ) : (
                            <X size={12} className="shrink-0" aria-hidden="true" />
                          )}
                          <span>{label}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={loading || Boolean(configError)}
                className="login-btn"
              >
                {loading ? (
                  <div className="login-spinner" aria-label="A processar..." />
                ) : mode === "forgot" ? (
                  "Enviar link"
                ) : mode === "reset" ? (
                  "Guardar palavra-passe"
                ) : mode === "reset-admin" ? (
                  "Repor e entrar no Admin"
                ) : mode === "bootstrap" ? (
                  "Activar e entrar"
                ) : mode === "invite" ? (
                  "Aceitar e entrar"
                ) : mode === "register" ? (
                  "Criar e entrar"
                ) : (
                  "Entrar"
                )}
              </button>

              {slowNotice && loading ? (
                <p className="login-slow-notice">
                  A iniciar o servidor, aguarde um instante...
                </p>
              ) : null}
            </form>

            <div className="login-secondary-wrap">
              {mode === "login" ? (
                <button
                  type="button"
                  onClick={() => {
                    setMode("forgot");
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className="login-secondary-btn"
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
                  className="login-secondary-btn"
                >
                  Voltar ao início de sessão
                </button>
              )}
            </div>

            {demoMode ? (
              <div className="login-demo-strip">
                <p className="login-demo-label">Contas de demonstração</p>
                <div className="login-demo-actions">
                  {DEMO_PROFILES.map((p) => (
                    <button
                      key={p.email}
                      type="button"
                      onClick={() => fillDemo(p)}
                      className="login-demo-btn"
                    >
                      {p.role}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {ephemeralLabel ? (
              <p className="login-ephemeral-note">{ephemeralLabel}</p>
            ) : null}

            <p className="login-mobile-footer">
              © {new Date().getFullYear()} SOMAQUI · Um produto Disrupta · Angola
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
