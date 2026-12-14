import React from "react";
import { redirect } from "next/navigation";
import { ensureDbReady, getStorageMode, type StorageMode } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { ConfigurationError } from "@/lib/errors";
import { LoginClient } from "./login-client";

export const dynamic = "force-dynamic";

function sanitizeNextPath(raw: string | undefined): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/login")) {
    return "/";
  }
  return raw;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; next?: string }>;
}) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params.next);
  let reason = params.reason === "expired" ? "expired" : null;
  let storage: StorageMode | null = null;
  let configError: string | null = null;
  let hasStaleCookie = false;

  try {
    await ensureDbReady();
    const [resolution, mode] = await Promise.all([getSessionResolution(), getStorageMode()]);
    storage = mode;

    if (resolution.status === "authenticated") {
      redirect(nextPath);
    }
    if (resolution.status === "expired" || resolution.status === "invalid") {
      reason = "expired";
      hasStaleCookie = true;
    }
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
      storage={storage}
      reason={reason}
      nextPath={nextPath}
      configError={configError}
      hasStaleCookie={hasStaleCookie}
    />
  );
}
