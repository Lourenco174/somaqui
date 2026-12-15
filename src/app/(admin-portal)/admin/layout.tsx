import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shield } from "lucide-react";
import { getStorageMode } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { ConfigurationError } from "@/lib/errors";
import { AdminShell } from "@/components/admin-shell";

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
        <main className="min-h-screen bg-[#0F1A2B] text-white flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-2xl border border-white/15 bg-[#17243A] p-6 space-y-3">
            <h1 className="text-lg font-semibold">Portal Admin — Base de dados não configurada</h1>
            <p className="text-sm text-[#C7D3E3]">{err.message}</p>
          </div>
        </main>
      );
    }
    throw err;
  }

  if (resolution.status !== "authenticated") {
    if (resolution.status === "expired" || resolution.status === "invalid") {
      redirect("/admin/login?reason=expired");
    }
    redirect("/admin/login");
  }

  const { ctx } = resolution;

  if (!ctx.user.isPlatformAdmin) {
    return (
      <main className="min-h-screen bg-[#0F1A2B] text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-white/15 bg-[#17243A] p-8 text-center space-y-4">
          <Shield className="h-9 w-9 text-[#16B89A] mx-auto" />
          <h1 className="text-lg font-semibold">Acesso restrito ao Portal Admin</h1>
          <p className="text-xs text-[#C7D3E3] leading-relaxed">
            A conta <span className="font-mono">{ctx.user.email}</span> pertence ao software de
            contabilidade e não possui privilégios de Administrador Geral da Plataforma Somaqui.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link
              href="/admin/login"
              className="rounded-lg bg-[#16B89A] px-4 py-2 text-xs font-semibold text-[#0F1A2B]"
            >
              Entrar como Admin
            </Link>
            <Link
              href="/"
              className="rounded-lg border border-white/20 px-4 py-2 text-xs font-semibold text-white"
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
