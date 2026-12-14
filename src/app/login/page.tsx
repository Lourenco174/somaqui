"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, CheckCircle2, ShieldCheck, UserCheck } from "lucide-react";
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

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("admin@somaqui.demo");
  const [password, setPassword] = useState("Somaqui2026!");
  const [workspaceName, setWorkspaceName] = useState("");
  const [adminName, setAdminName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login"
          ? { email, password }
          : { workspaceName, adminName, email, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Não foi possível concluir o acesso.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Erro de ligação ao servidor. Tente novamente.");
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

  return (
    <main className="min-h-screen bg-[#FAF8F2] text-[#17243A] flex flex-col justify-between px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-5xl my-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Lado esquerdo: contexto do produto e contas de demonstração */}
        <section className="lg:col-span-6 space-y-6">
          <div className="space-y-3">
            <SomaquiWordmark className="h-10 w-auto" />
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#17243A]">
              Contabilidade cloud pensada para escritórios em Angola.
            </h1>
            <p className="text-sm sm:text-base text-[#4A576B] leading-relaxed">
              Menos procura de informação e menos trabalho repetitivo no fecho mensal. Rigor em
              partidas dobradas em AOA/Kz, separação rigorosa entre empresas-clientes e trilho
              auditável completo.
            </p>
          </div>

          <div className="rounded-xl border border-[#E5E1D7] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#17243A]">
                Contas de demonstração (dados fictícios)
              </span>
              <span className="rounded-full bg-[#E9F8F5] px-2.5 py-0.5 text-xs font-medium text-[#0E7461]">
                MVP
              </span>
            </div>
            <p className="text-xs text-[#5A6578]">
              Seleccione um perfil abaixo para testar o controlo de permissões no servidor
              (palavra-passe de demonstração: <code className="font-mono">Somaqui2026!</code>).
            </p>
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

          <div className="flex flex-wrap gap-4 text-xs text-[#5A6578]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              Isolamento rigoroso por escritório
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              Partidas dobradas com precisão em cêntimos
            </span>
          </div>
        </section>

        {/* Lado direito: formulário de login / criação de escritório */}
        <section className="lg:col-span-6">
          <div className="rounded-2xl border border-[#E5E1D7] bg-white p-6 sm:p-8 shadow-xs">
            <div
              className="grid grid-cols-2 gap-1 rounded-lg bg-[#FAF8F2] p-1 border border-[#E5E1D7] mb-6"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "login"}
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`rounded-md py-2 text-sm font-medium transition-colors cursor-pointer ${
                  mode === "login"
                    ? "bg-[#17243A] text-white"
                    : "text-[#4A576B] hover:text-[#17243A]"
                }`}
              >
                Iniciar sessão
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "register"}
                onClick={() => {
                  setMode("register");
                  setEmail("");
                  setPassword("");
                  setError(null);
                }}
                className={`rounded-md py-2 text-sm font-medium transition-colors cursor-pointer ${
                  mode === "register"
                    ? "bg-[#17243A] text-white"
                    : "text-[#4A576B] hover:text-[#17243A]"
                }`}
              >
                Criar escritório
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "register" ? (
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
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="Ex.: Luanda Conta & Consultoria"
                      className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A] placeholder:text-[#8A94A6]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="adminName"
                      className="block text-sm font-medium text-[#17243A] mb-1"
                    >
                      Nome do administrador
                    </label>
                    <input
                      id="adminName"
                      type="text"
                      required
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="Ex.: João Manuel"
                      className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A] placeholder:text-[#8A94A6]"
                    />
                  </div>
                </>
              ) : null}

              <div>
                <label htmlFor="email" className="block text-sm font-medium text-[#17243A] mb-1">
                  E-mail profissional
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nome@escritorio.ao"
                  className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A] placeholder:text-[#8A94A6]"
                />
              </div>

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
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "Mínimo 8 caracteres" : "••••••••"}
                  className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3.5 py-2.5 text-sm text-[#17243A]"
                />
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
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#17243A] hover:bg-[#233554] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                {mode === "register" ? (
                  <Building2 className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
                ) : null}
                <span>
                  {loading
                    ? "A processar..."
                    : mode === "login"
                    ? "Entrar no escritório"
                    : "Criar escritório e entrar"}
                </span>
                <ArrowRight className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
              </button>
            </form>

            <p className="mt-5 text-xs text-[#5A6578] leading-relaxed border-t border-[#ECE8DF] pt-4">
              Nota de transparência: este MVP utiliza plano de contas e relatórios configuráveis
              para validação profissional. Não afirma certificação AGT nem substitui enquadramento
              fiscal aprovado por contabilista inscrito em Angola.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
