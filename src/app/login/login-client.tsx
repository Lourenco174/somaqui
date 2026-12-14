"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  KeyRound,
  Lock,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import type { StorageMode } from "@/db";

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

type AuthTab = "login" | "bootstrap" | "invite" | "register";

interface LoginClientProps {
  demoMode: boolean;
  storage: StorageMode | null;
  reason: string | null;
  nextPath: string;
  configError: string | null;
  hasStaleCookie: boolean;
  ownerBootstrapRequired: boolean;
  bootstrapTokenConfigured: boolean;
  publicSignupEnabled: boolean;
  inviteToken: string | null;
}

export function LoginClient({
  demoMode,
  storage,
  reason,
  nextPath,
  configError,
  hasStaleCookie,
  ownerBootstrapRequired,
  bootstrapTokenConfigured,
  publicSignupEnabled,
  inviteToken,
}: LoginClientProps) {
  const showBootstrapTab =
    !configError &&
    !demoMode &&
    ownerBootstrapRequired &&
    Boolean(storage?.isPersistent);
  const showRegisterTab =
    !configError &&
    publicSignupEnabled &&
    storage?.driver !== "pglite-vercel-demo";

  const initialMode: AuthTab = inviteToken
    ? "invite"
    : showBootstrapTab
    ? "bootstrap"
    : "login";

  const [mode, setMode] = useState<AuthTab>(initialMode);
  const [email, setEmail] = useState(demoMode && initialMode === "login" ? "admin@somaqui.demo" : "");
  const [password, setPassword] = useState(demoMode && initialMode === "login" ? "Somaqui2026!" : "");
  const [workspaceName, setWorkspaceName] = useState("");
  const [adminName, setAdminName] = useState("");
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [inviteCode, setInviteCode] = useState(inviteToken ?? "");
  const [error, setError] = useState<string | null>(null);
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
    setLoading(true);
    try {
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

  const tabs: Array<{ id: AuthTab; label: string }> = [{ id: "login", label: "Iniciar sessão" }];
  if (showBootstrapTab) tabs.push({ id: "bootstrap", label: "Activar proprietário" });
  if (inviteToken) tabs.push({ id: "invite", label: "Aceitar convite" });
  if (showRegisterTab) tabs.push({ id: "register", label: "Criar escritório" });

  return (
    <main className="min-h-screen bg-[#FAF8F2] text-[#17243A] flex flex-col justify-between px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-5xl my-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Lado esquerdo: contexto do produto (sem credenciais demo quando demoMode = false) */}
        <section className="lg:col-span-6 space-y-6">
          <div className="space-y-3">
            <SomaquiWordmark className="h-10 w-auto" />
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#17243A]">
              Contabilidade cloud multiempresa para escritórios em Angola.
            </h1>
            <p className="text-sm sm:text-base text-[#4A576B] leading-relaxed">
              Fecho mensal verificável com PGC Angolano versionado (Decreto n.º 82/01 + IVA),
              partidas dobradas em AOA/Kz, segregação estrita por escritório/empresa e trilho de
              auditoria imutável.
            </p>
          </div>

          {configError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 p-5 space-y-2 text-sm text-rose-950"
            >
              <div className="font-semibold flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-700 shrink-0" aria-hidden="true" />
                Armazenamento persistente não configurado
              </div>
              <p className="text-xs leading-relaxed">{configError}</p>
            </div>
          ) : null}

          {demoMode ? (
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#17243A]">
                  Ambiente de demonstração / staging (dados fictícios)
                </span>
                <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-medium text-amber-900">
                  Staging / Demo
                </span>
              </div>
              <p className="text-xs text-[#5A6578]">
                Este ambiente contém apenas dados fictícios de teste e nunca está ligado a clientes
                reais. Seleccione um perfil abaixo para validar o controlo de permissões no servidor.
              </p>
              {storage && !storage.isPersistent ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 flex items-start gap-2">
                  <Database className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong>Armazenamento temporário:</strong> {storage.label}
                  </span>
                </div>
              ) : null}
              <div className="space-y-2">
                {DEMO_PROFILES.map((p) => (
                  <button
                    key={p.email}
                    type="button"
                    onClick={() => fillDemo(p)}
                    className="w-full text-left rounded-lg border border-[#E5E1D7] bg-[#FAF8F2]/70 hover:bg-[#E9F8F5]/60 hover:border-[#16B89A] px-3.5 py-2.5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#17243A] flex items-center gap-1.5">
                        <UserCheck className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
                        {p.role}
                      </span>
                      <span className="text-xs font-mono text-[#5A6578]">{p.email}</span>
                    </div>
                    <p className="text-xs text-[#5A6578] mt-1">{p.desc}</p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#17243A]">
                  Ambiente operacional protegido
                </span>
                {storage?.isPersistent ? (
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-medium text-emerald-900">
                    PostgreSQL persistente
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-[#5A6578] leading-relaxed">
                {ownerBootstrapRequired
                  ? "Base de dados limpa pronta para inicialização do proprietário. Utilize o separador «Activar proprietário» com o token único configurado no servidor ou gerado via CLI (npm run owner:invite). Nenhuma empresa fictícia é pré-carregada."
                  : "Acesso restrito a utilizadores autorizados. Contas de demonstração e registo público aberto estão desactivados. Novos membros entram através de convite único enviado pelo administrador do escritório."}
              </p>
              {ownerBootstrapRequired && !bootstrapTokenConfigured ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                  Configure <code className="font-mono">OWNER_BOOTSTRAP_TOKEN</code> (&ge; 32
                  caracteres) nas variáveis de ambiente de produção ou execute{" "}
                  <code className="font-mono">npm run owner:invite</code> para emitir um token único.
                </div>
              ) : null}
            </div>
          )}

          <div className="flex flex-wrap gap-4 text-xs text-[#5A6578]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              Isolamento rigoroso por escritório
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              Partidas dobradas com precisão em cêntimos
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              Auditoria append-only e rate limiting
            </span>
          </div>
        </section>

        {/* Lado direito: formulário de acesso */}
        <section className="lg:col-span-6">
          <div className="rounded-2xl border border-[#E5E1D7] bg-white p-6 sm:p-8 shadow-xs">
            {reason === "expired" ? (
              <div
                role="status"
                className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2"
              >
                <AlertTriangle
                  className="h-4 w-4 text-amber-700 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  <strong>Sessão expirada ou terminada.</strong> Por segurança, inicie sessão
                  novamente para continuar.
                </span>
              </div>
            ) : null}

            {tabs.length > 1 ? (
              <div
                className="grid gap-1 rounded-lg bg-[#FAF8F2] p-1 border border-[#E5E1D7] mb-6"
                style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
                role="tablist"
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
                      if (t.id !== "login") {
                        setEmail("");
                        setPassword("");
                      }
                    }}
                    className={`rounded-md py-2 px-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                      mode === t.id
                        ? "bg-[#17243A] text-white"
                        : "text-[#4A576B] hover:text-[#17243A]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="mb-5">
                <h2 className="text-lg font-semibold text-[#17243A]">Iniciar sessão</h2>
                <p className="text-xs text-[#5A6578] mt-0.5">
                  Acesso reservado a contas autorizadas do escritório.
                </p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "bootstrap" ? (
                <>
                  <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs text-teal-950">
                    Criação única da conta proprietária e do escritório inicial. O token é consumido
                    automaticamente e nunca pode ser reutilizado.
                  </div>
                  <div>
                    <label
                      htmlFor="bootstrapToken"
                      className="block text-sm font-medium text-[#17243A] mb-1"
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
                      placeholder="Cole o token configurado no servidor"
                      className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm font-mono text-[#17243A]"
                    />
                  </div>
                </>
              ) : null}

              {mode === "invite" ? (
                <>
                  <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs text-teal-950">
                    Defina uma palavra-passe forte para activar o seu convite de acesso ao
                    escritório.
                  </div>
                  <div>
                    <label
                      htmlFor="inviteCode"
                      className="block text-sm font-medium text-[#17243A] mb-1"
                    >
                      Código do convite
                    </label>
                    <input
                      id="inviteCode"
                      type="text"
                      required
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      className="w-full rounded-lg border border-[#D8D3C8] bg-[#FAF8F2] px-3.5 py-2 text-xs font-mono text-[#17243A]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="inviteName"
                      className="block text-sm font-medium text-[#17243A] mb-1"
                    >
                      Nome completo (opcional)
                    </label>
                    <input
                      id="inviteName"
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Confirme o seu nome"
                      className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A]"
                    />
                  </div>
                </>
              ) : null}

              {mode === "bootstrap" || mode === "register" ? (
                <>
                  <div>
                    <label
                      htmlFor="workspaceName"
                      className="block text-sm font-medium text-[#17243A] mb-1"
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
                      className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="adminName"
                      className="block text-sm font-medium text-[#17243A] mb-1"
                    >
                      Nome completo do administrador
                    </label>
                    <input
                      id="adminName"
                      type="text"
                      required
                      disabled={Boolean(configError)}
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Ex.: João Manuel"
                      className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A]"
                    />
                  </div>
                </>
              ) : null}

              {mode !== "invite" ? (
                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-[#17243A] mb-1">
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
                    className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A]"
                  />
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="password"
                  className="block text-sm font-medium text-[#17243A] mb-1"
                >
                  Palavra-passe
                </label>
                <input
                  id="password"
                  type="password"
                  required
                  disabled={Boolean(configError)}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    mode === "bootstrap" || mode === "invite"
                      ? "Mínimo 12 caracteres (Aa1!)"
                      : "••••••••"
                  }
                  className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A]"
                />
                {mode === "bootstrap" || mode === "invite" ? (
                  <p className="text-[11px] text-[#5A6578] mt-1">
                    Obrigatório: pelo menos 12 caracteres com maiúscula, minúscula, número e
                    símbolo. Recomenda-se gestor de palavras-passe e MFA no acesso operacional.
                  </p>
                ) : null}
              </div>

              {error ? (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900"
                >
                  {error}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={loading || Boolean(configError)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#17243A] hover:bg-[#233554] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                {mode === "bootstrap" ? (
                  <KeyRound className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
                ) : mode === "register" ? (
                  <Building2 className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
                ) : null}
                <span>
                  {loading
                    ? "A processar..."
                    : mode === "login"
                    ? "Entrar no escritório"
                    : mode === "bootstrap"
                    ? "Activar conta proprietária"
                    : mode === "invite"
                    ? "Aceitar convite e entrar"
                    : "Criar escritório e entrar"}
                </span>
                <ArrowRight className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              </button>
            </form>

            <p className="mt-5 text-xs text-[#5A6578] leading-relaxed border-t border-[#ECE8DF] pt-4">
              Nota de conformidade: o Somaqui disponibiliza o PGC Angolano versionado (Decreto n.º
              82/01 + IVA) e controlo contabilístico verificável para validação por contabilista
              inscrito em Angola. Não afirma certificação AGT, homologação SAF-T ou facturação
              electrónica certificada.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
