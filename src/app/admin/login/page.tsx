import React from "react";
import { redirect } from "next/navigation";
import { ensureDbReady, getDb, getStorageMode } from "@/db";
import { getSessionResolution } from "@/lib/auth";
import { ConfigurationError } from "@/lib/errors";
import { getProductionSetupStatus } from "@/services/bootstrap-service";
import { AdminLoginClient } from "./admin-login-client";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const params = await searchParams;
  let reason = params.reason === "expired" ? "expired" : null;
  let isPersistent = false;
  let configError: string | null = null;
  let ownerBootstrapRequired = false;
  let bootstrapTokenConfigured = false;

  try {
    await ensureDbReady();
    const [db, resolution, mode] = await Promise.all([
      getDb(),
      getSessionResolution(),
      getStorageMode(),
    ]);
    isPersistent = Boolean(mode.isPersistent);

    if (resolution.status === "authenticated" && resolution.ctx.user.isPlatformAdmin) {
      redirect("/admin");
    }
    if (resolution.status === "expired" || resolution.status === "invalid") {
      reason = "expired";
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
    <AdminLoginClient
      isPersistent={isPersistent}
      reason={reason}
      configError={configError}
      ownerBootstrapRequired={ownerBootstrapRequired}
      bootstrapTokenConfigured={bootstrapTokenConfigured}
    />
  );
}
