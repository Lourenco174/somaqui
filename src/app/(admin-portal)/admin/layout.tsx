import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shield } from "lucide-react";
import { getStorageMode } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { ConfigurationError } from "@/lib/errors";
import { AdminShell } from "@/components/admin-shell";
import { SomaquiWordmark } from "@/components/somaqui-logo";

export const dynamic = "force-dynamic";

export default async function AdminPortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let resolution;
  let storage;
  try {
    [resolution, storage] = await Promise.all([getSessionResolution(), getStorageMode()]);
  } catch (err) {
    if (err instanceof ConfigurationError) {
      return (
        <main className="min-h-screen bg-[#F0F4F9] text-[#202124] flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-[28px] border border-[#E8EAED] bg-white p-8 space-y-3 shadow-xs">
            <SomaquiWordmark className="h-7 w-auto" />
            <h1 className="text-lg font-normal">Base de dados não configurada</h1>
            <p className="text-sm text-[#5F6368]">{err.message}</p>
          </div>
        </main>
      );
    }
    throw err;
  }

  if (resolution.status !== "authenticated") {
    if (resolution.status === "expired" || resolution.status === "invalid") {
      redirect("/login?reason=expired&next=/admin");
    }
    redirect("/login?next=/admin");
  }

  const { ctx } = resolution;

  if (!ctx.user.isPlatformAdmin) {
    return (
      <main className="min-h-screen bg-[#F0F4F9] text-[#202124] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-[28px] border border-[#E8EAED] bg-white p-8 text-center space-y-4 shadow-xs">
          <div className="h-11 w-11 rounded-full bg-[#E8F0FE] text-[#1A73E8] inline-flex items-center justify-center mx-auto">
            <Shield className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-normal text-[#202124]">Acesso restrito ao Admin</h1>
          <p className="text-xs text-[#5F6368] leading-relaxed">
            A conta <span className="font-mono text-[#202124]">{ctx.user.email}</span> pertence ao software de
            contabilidade e não tem privilégios de Administrador Geral.
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <Link
              href="/login?next=/admin"
              className="rounded-full bg-[#1A73E8] hover:bg-[#1557B0] px-5 py-2 text-xs font-medium text-white"
            >
              Entrar como Admin
            </Link>
            <Link
              href="/"
              className="rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] px-5 py-2 text-xs font-medium text-[#3C4043]"
            >
              Voltar à contabilidade
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <AdminShell user={ctx.user} storage={storage}>
      {children}
    </AdminShell>
  );
}
