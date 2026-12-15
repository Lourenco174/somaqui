import React from "react";
import { redirect } from "next/navigation";
import { getStorageMode } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { ConfigurationError } from "@/lib/errors";
import { AppShell } from "@/components/app-shell";
import { SomaquiWordmark } from "@/components/somaqui-logo";

export const dynamic = "force-dynamic";

export default async function AuthenticatedLayout({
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
        <main className="min-h-screen bg-[#F8F9FA] text-[#202124] flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-[28px] border border-[#E8EAED] bg-white p-8 space-y-4 shadow-xs">
            <SomaquiWordmark className="h-7 w-auto" />
            <h1 className="text-xl font-normal text-[#202124]">
              Base de dados persistente não configurada
            </h1>
            <p className="text-sm text-[#5F6368] leading-relaxed">{err.message}</p>
            <p className="text-xs text-[#5F6368]">
              Por segurança, o Somaqui recusa iniciar em produção sem persistência garantida.
              Configure <code className="font-mono">DATABASE_URL</code> nas definições do projecto
              (ex.: Neon Postgres) e execute um novo deploy.
            </p>
          </div>
        </main>
      );
    }
    throw err;
  }

  if (resolution.status !== "authenticated") {
    if (resolution.status === "expired" || resolution.status === "invalid") {
      redirect("/login?reason=expired");
    }
    redirect("/login");
  }

  const { ctx } = resolution;

  return (
    <AppShell
      user={ctx.user}
      workspace={ctx.workspace}
      license={ctx.license}
      role={ctx.role}
      workspaces={ctx.workspaces}
      storage={storage}
    >
      {children}
    </AppShell>
  );
}
