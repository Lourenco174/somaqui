import React from "react";
import { redirect } from "next/navigation";
import { getStorageMode } from "@/db";
import { getOptionalSession } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";

export const dynamic = "force-dynamic";

export default async function AuthenticatedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [ctx, storage] = await Promise.all([getOptionalSession(), getStorageMode()]);
  if (!ctx) {
    redirect("/login");
  }

  return (
    <AppShell
      user={ctx.user}
      workspace={ctx.workspace}
      role={ctx.role}
      workspaces={ctx.workspaces}
      storage={storage}
    >
      {children}
    </AppShell>
  );
}
