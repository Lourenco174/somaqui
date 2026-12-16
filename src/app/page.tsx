import React from "react";
import { getStorageMode } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { ConfigurationError } from "@/lib/errors";
import { AppShell } from "@/components/app-shell";
import { DashboardOverview } from "@/components/dashboard-overview";
import { LandingPage } from "@/components/landing-page";

export const dynamic = "force-dynamic";

/**
 * Raiz pública e autenticada da SOMAQUI:
 * - Visitantes sem sessão vêem a Landing Page institucional (Proposta 1 estilo Google + Planos + DISRUPTA).
 * - Utilizadores autenticados entram directamente no Painel Operacional (AppShell + DashboardOverview).
 */
export default async function HomePage() {
  try {
    const [resolution, storage] = await Promise.all([getSessionResolution(), getStorageMode()]);
    if (resolution.status === "authenticated") {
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
          <DashboardOverview ctx={ctx} />
        </AppShell>
      );
    }
  } catch (err) {
    if (!(err instanceof ConfigurationError)) {
      // Em caso de falha transitória ao resolver sessão, apresenta a landing page limpa
    }
  }

  return <LandingPage />;
}
