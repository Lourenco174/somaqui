"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Lock,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { PasswordInput } from "@/components/password-input";
import { SomaquiWordmark } from "@/components/somaqui-logo";

const DEMO_PROFILES = [
  {
    role: "Administrador do escritório",
    name: "Helena Tchimboto",
    email: "admin@somaqui.demo",
    pass: "Somaqui2026!",
    desc: "Gere utilizadores, empresas, períodos, aprova lançamentos e consulta auditoria.",
  },
  {
    role: "Contabilista / Supervisor",
    name: "Mateus Cassule",
    email: "contabilista@somaqui.demo",
    pass: "Somaqui2026!",
    desc: "Revê, aprova, publica e estorna lançamentos, fecha períodos e gera relatórios.",
  },
  {
    role: "Técnico contabilístico",
    name: "Ana Domingos",
    email: "tecnico@somaqui.demo",
    pass: "Somaqui2026!",
    desc: "Regista documentos, trata tarefas e prepara rascunhos para revisão.",
  },
];

type AuthTab = "login" | "bootstrap" | "invite" | "register" | "forgot" | "reset";

interface LoginClientProps {
  demoMode: boolean;
  isPersistent: boolean;
  ephemeralLabel: string | null;
  canPublicRegister: boolean;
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

  const initialMode: AuthTab = resetToken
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
        setError(data.error ?? "Não foi possível concluir o acesso.");
        return;
      }
      window.location.assign(nextPath || "/");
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
  if (showBootstrapTab) tabs.push({ id: "bootstrap", label: "Activar proprietário" });
  if (inviteToken) tabs.push({ id: "invite", label: "Aceitar convite" });
  if (showRegisterTab) tabs.push({ id: "register", label: "Criar escritório" });

  const headingText =
    mode === "forgot"
      ? "Recuperar palavra-passe"
      : mode === "reset"
      ? "Definir nova palavra-passe"
      : mode === "bootstrap"
      ? "Activar proprietário"
      : mode === "invite"
      ? "Aceitar convite"
      : mode === "register"
      ? "Criar escritório"
      : "Iniciar sessão";

  const subtitleText =
    mode === "forgot"
      ? "Indique o seu e-mail profissional para receber um link único com validade de 1 hora."
      : mode === "reset"
      ? "Escolha uma palavra-passe forte com pelo menos 12 caracteres."
      : "Use a sua conta profissional do escritório no Somaqui.";

  return (
    <main className="min-h-screen bg-[#F0F4F9] text-[#1F1F1F] flex flex-col justify-center items-center px-4 py-8 sm:px-6">
      {/* Cartão clássico estilo Conta Google (Material Design 3 · 28px · 2 colunas) */}
      <div className="w-full max-w-[920px] rounded-[28px] bg-white px-7 py-9 sm:px-11 sm:py-11 border border-[#E0E3EB]/80 shadow-[0_1px_2px_rgba(60,64,67,0.08)]">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Coluna Esquerda: Marca Somaqui + Título Google Account + Confiança */}
          <section className="lg:col-span-5 space-y-5">
            <div className="space-y-4">
              <SomaquiWordmark className="h-8 w-auto" />
              <div className="space-y-2">
                <h1 className="text-[28px] sm:text-[32px] font-normal tracking-tight text-[#1F1F1F] leading-tight">
                  {headingText}
                </h1>
                <p className="text-[15px] text-[#444746] leading-relaxed">{subtitleText}</p>
              </div>
            </div>

            {configError ? (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 p-4 space-y-1.5 text-xs text-rose-900"
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
                  Configuração pendente
                </div>
                <p className="leading-relaxed">{configError}</p>
              </div>
            ) : null}

            {!demoMode && isPersistent ? (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#E8F0FE] px-3.5 py-1.5 text-xs font-medium text-[#0B57D0]">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Nuvem protegida · Backups diários
              </div>
            ) : null}

            {demoMode ? (
              <div className="rounded-2xl border border-[#E0E3EB] bg-[#F8FAFD] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#444746]">
                    Perfis de demonstração
                  </span>
                  <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                    Demo
                  </span>
                </div>
                {!isPersistent && ephemeralLabel ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950 flex items-start gap-2">
                    <Database className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{ephemeralLabel}</span>
                  </div>
                ) : null}
                <div className="space-y-1.5">
                  {DEMO_PROFILES.map((p) => (
                    <button
                      key={p.email}
                      type="button"
                      onClick={() => fillDemo(p)}
                      className="w-full text-left rounded-xl border border-[#E0E3EB] bg-white hover:bg-[#EDF2FA] hover:border-[#0B57D0]/40 px-3 py-2 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#1F1F1F] flex items-center gap-1.5">
                          <UserCheck className="h-3.5 w-3.5 text-[#0B57D0]" aria-hidden="true" />
                          {p.role}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-[#5F6368] mt-0.5">{p.email}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="space-y-2.5 pt-2 text-xs text-[#444746]">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#0B57D0] shrink-0" aria-hidden="true" />
                  <span>PGCA oficial (Decreto n.º 82/01 + IVA) e SAF-T (AO)</span>
                </li>
                <li className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-[#0B57D0] shrink-0" aria-hidden="true" />
                  <span>Isolamento rigoroso por escritório e auditoria imutável</span>
                </li>
              </ul>
            )}
          </section>

          {/* Coluna Direita: Formulário Material Design 3 */}
          <section className="lg:col-span-7 space-y-5">
            {reason === "expired" ? (
              <div
                role="status"
                className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5"
              >
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  <strong>Sessão expirada ou terminada.</strong> Por segurança, inicie sessão
                  novamente para continuar.
                </span>
              </div>
            ) : null}

            {tabs.length > 1 && mode !== "forgot" && mode !== "reset" ? (
              <div
                role="tablist"
                className="flex flex-wrap gap-1.5 rounded-full bg-[#F0F4F9] p-1 border border-[#E0E3EB]"
              >
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={mode === t.id}
                    onClick={() => {
                      setMode(t.id);
                      setError(null);
                    }}
                    className={`flex-1 rounded-full py-2 px-3 text-xs font-medium transition-colors cursor-pointer ${
                      mode === t.id
                        ? "bg-[#C2E7FF] text-[#001D35] font-semibold"
                        : "text-[#444746] hover:bg-white/70"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "bootstrap" ? (
                <>
                  {!bootstrapTokenConfigured ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                      Configure <code className="font-mono">OWNER_BOOTSTRAP_TOKEN</code> nas
                      variáveis de ambiente para activar a primeira conta proprietária.
                    </div>
                  ) : null}
                  <div>
                    <label
                      htmlFor="bootstrapToken"
                      className="block text-xs font-medium text-[#444746] mb-1.5"
                    >
                      Token único de inicialização
                    </label>
                    <input
                      id="bootstrapToken"
                      type="password"
                      required
                      disabled={Boolean(configError)}
                      value={bootstrapToken}
                      onChange={(e) => setBootstrapToken(e.target.value)}
                      placeholder="Cole o token único do proprietário"
                      className="w-full rounded-lg border border-[#747775] bg-white px-3.5 py-2.5 text-sm font-mono text-[#1F1F1F] focus:border-[#0B57D0] focus:ring-2 focus:ring-[#0B57D0]/15 focus:outline-none"
                    />
                  </div>
                </>
              ) : null}

              {mode === "invite" ? (
                <>
                  <div>
                    <label
                      htmlFor="inviteCode"
                      className="block text-xs font-medium text-[#444746] mb-1.5"
                    >
                      Código do convite
                    </label>
                    <input
                      id="inviteCode"
                      type="text"
                      required
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      className="w-full rounded-lg border border-[#747775] bg-[#F8FAFD] px-3.5 py-2.5 text-xs font-mono text-[#1F1F1F] focus:border-[#0B57D0] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="inviteName"
                      className="block text-xs font-medium text-[#444746] mb-1.5"
                    >
                      Nome completo (opcional)
                    </label>
                    <input
                      id="inviteName"
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Confirme o seu nome"
                      className="w-full rounded-lg border border-[#747775] bg-white px-3.5 py-2.5 text-sm text-[#1F1F1F] focus:border-[#0B57D0] focus:outline-none"
                    />
                  </div>
                </>
              ) : null}

              {mode === "bootstrap" || mode === "register" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="workspaceName"
                      className="block text-xs font-medium text-[#444746] mb-1.5"
                    >
                      Nome do escritório
                    </label>
                    <input
                      id="workspaceName"
                      type="text"
                      required
                      disabled={Boolean(configError)}
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="Ex.: Luanda Conta & Consultoria"
                      className="w-full rounded-lg border border-[#747775] bg-white px-3.5 py-2.5 text-sm text-[#1F1F1F] focus:border-[#0B57D0] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="adminName"
                      className="block text-xs font-medium text-[#444746] mb-1.5"
                    >
                      Nome do administrador
                    </label>
                    <input
                      id="adminName"
                      type="text"
                      required
                      disabled={Boolean(configError)}
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Ex.: João Manuel"
                      className="w-full rounded-lg border border-[#747775] bg-white px-3.5 py-2.5 text-sm text-[#1F1F1F] focus:border-[#0B57D0] focus:outline-none"
                    />
                  </div>
                </div>
              ) : null}

              {mode === "reset" ? (
                <div>
                  <label
                    htmlFor="resetCode"
                    className="block text-xs font-medium text-[#444746] mb-1.5"
                  >
                    Token de recuperação
                  </label>
                  <input
                    id="resetCode"
                    type="text"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    className="w-full rounded-lg border border-[#747775] bg-[#F8FAFD] px-3.5 py-2.5 text-xs font-mono text-[#1F1F1F] focus:border-[#0B57D0] focus:outline-none"
                  />
                </div>
              ) : null}

              {mode !== "invite" && mode !== "reset" ? (
                <div>
                  <label
                    htmlFor="email"
                    className="block text-xs font-medium text-[#444746] mb-1.5"
                  >
                    E-mail profissional
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    disabled={Boolean(configError)}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nome@escritorio.ao"
                    className="w-full rounded-lg border border-[#747775] bg-white px-3.5 py-2.5 text-sm text-[#1F1F1F] placeholder:text-[#747775] focus:border-[#0B57D0] focus:ring-2 focus:ring-[#0B57D0]/15 focus:outline-none transition-colors"
                  />
                </div>
              ) : null}

              {mode !== "forgot" ? (
                <div>
                  <label
                    htmlFor="password"
                    className="block text-xs font-medium text-[#444746] mb-1.5"
                  >
                    {mode === "reset" ? "Nova palavra-passe" : "Palavra-passe"}
                  </label>
                  <PasswordInput
                    id="password"
                    required
                    minLength={mode === "login" ? 6 : 12}
                    disabled={Boolean(configError)}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    value={password}
                    onChange={setPassword}
                    showRequirements={mode !== "login"}
                    placeholder={
                      mode === "login" ? "Introduza a sua palavra-passe" : "Mínimo 12 caracteres (Aa1!)"
                    }
                  />
                </div>
              ) : null}

              {infoMsg ? (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950"
                >
                  {infoMsg}
                </div>
              ) : null}

              {error ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900"
                >
                  {error}
                </div>
              ) : null}

              {/* Barra inferior estilo Conta Google: link à esquerda + botão pill azul à direita */}
              <div className="pt-3 flex flex-wrap items-center justify-between gap-3">
                {mode === "login" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode("forgot");
                      setError(null);
                      setInfoMsg(null);
                    }}
                    className="rounded-full px-3 py-2 -ml-3 text-sm font-medium text-[#0B57D0] hover:bg-[#EDF2FA] transition-colors cursor-pointer"
                  >
                    Esqueci a palavra-passe
                  </button>
                ) : mode === "forgot" || mode === "reset" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMode("login");
                      setError(null);
                      setInfoMsg(null);
                    }}
                    className="rounded-full px-3 py-2 -ml-3 text-sm font-medium text-[#0B57D0] hover:bg-[#EDF2FA] transition-colors cursor-pointer"
                  >
                    Voltar ao início de sessão
                  </button>
                ) : (
                  <span />
                )}

                <button
                  type="submit"
                  disabled={loading || Boolean(configError)}
                  className="inline-flex items-center justify-center rounded-full bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 px-7 py-2.5 text-sm font-medium text-white shadow-[0_1px_2px_rgba(60,64,67,0.2)] transition-colors cursor-pointer"
                >
                  {loading
                    ? "A processar..."
                    : mode === "login"
                    ? "Entrar"
                    : mode === "forgot"
                    ? "Enviar instruções"
                    : mode === "reset"
                    ? "Guardar palavra-passe"
                    : mode === "bootstrap"
                    ? "Activar conta"
                    : mode === "invite"
                    ? "Aceitar convite"
                    : "Criar escritório"}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>

      {/* Rodapé minimalista estilo Google Account */}
      <footer className="w-full max-w-[920px] mt-4 px-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#444746]">
        <span>Português (Angola)</span>
        <div className="flex items-center gap-5">
          <span>Contabilidade Cloud</span>
          <span>Privacidade</span>
          <span>Termos</span>
        </div>
      </footer>
    </main>
  );
}
