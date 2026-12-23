import React from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ensureDbReady, getDb, getStorageMode, type StorageMode } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { getAdminResetTokens, isPublicSignupEnabled } from "@/lib/env";
import { ConfigurationError } from "@/lib/errors";
import { getProductionSetupStatus } from "@/services/bootstrap-service";
import { LoginClient } from "./login-client";

export const metadata: Metadata = {
  title: "Entrar na Conta",
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = "force-dynamic";

function sanitizeNextPath(raw: string | undefined): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/login") || raw.startsWith("/admin/login")) {
    return "/";
  }
  return raw;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    reason?: string;
    next?: string;
    invite?: string;
    resetToken?: string;
    mode?: string;
  }>;
}) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params.next);
  const inviteToken = params.invite?.trim() || null;
  const resetToken = params.resetToken?.trim() || null;
  const requestedAdminReset = params.mode === "reset-admin";
  let reason = params.reason === "expired" ? "expired" : null;
  let storage: StorageMode | null = null;
  let configError: string | null = null;
  let hasStaleCookie = false;
  let ownerBootstrapRequired = false;
  let bootstrapTokenConfigured = false;
  const canResetAdmin = getAdminResetTokens().length > 0;

  try {
    await ensureDbReady();
    const [db, resolution, mode] = await Promise.all([
      getDb(),
      getSessionResolution(),
      getStorageMode(),
    ]);
    storage = mode;

    if (
      resolution.status === "authenticated" &&
      !inviteToken &&
      !resetToken &&
      !requestedAdminReset
    ) {
      const target =
        resolution.ctx.user.isPlatformAdmin && (nextPath === "/" || nextPath.startsWith("/admin"))
          ? "/admin"
          : nextPath;
      redirect(target);
    }
    if (resolution.status === "expired" || resolution.status === "invalid") {
      reason = "expired";
      hasStaleCookie = true;
    }

    const setup = await getProductionSetupStatus(db);
    ownerBootstrapRequired = setup.ownerBootstrapRequired;
    bootstrapTokenConfigured = setup.bootstrapTokenConfigured;
  } catch (err) {
    if (err instanceof ConfigurationError) {
      configError = err.message;
    } else {
      throw err;
    }
  }

  return (
    <LoginClient
      demoMode={Boolean(storage?.demoMode)}
      isPersistent={Boolean(storage?.isPersistent)}
      ephemeralLabel={storage && !storage.isPersistent ? storage.label : null}
      canPublicRegister={Boolean(
        !configError && isPublicSignupEnabled() && storage?.driver !== "pglite-vercel-demo"
      )}
      canResetAdmin={Boolean(!configError && !ownerBootstrapRequired && canResetAdmin)}
      requestedAdminReset={Boolean(requestedAdminReset && canResetAdmin)}
      reason={reason}
      nextPath={nextPath}
      configError={configError}
      hasStaleCookie={hasStaleCookie}
      ownerBootstrapRequired={ownerBootstrapRequired}
      bootstrapTokenConfigured={bootstrapTokenConfigured}
      inviteToken={inviteToken}
      resetToken={resetToken}
    />
  );
}
