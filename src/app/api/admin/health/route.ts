import { NextResponse } from "next/server";
import { getStorageMode } from "@/db";
import { requireSession } from "@/lib/auth";
import { isPublicSignupEnabled, isUsingExplicitSessionSecret } from "@/lib/env";
import { ForbiddenError, handleApiError } from "@/lib/errors";
import { PGC_DEFAULT_VERSION_CODE } from "@/lib/pgc-catalog";
import { getProductionSetupStatus } from "@/services/bootstrap-service";

/**
 * Diagnóstico operacional reservado exclusivamente ao Administrador Geral da Plataforma.
 */
export async function GET() {
  try {
    const { db, ctx } = await requireSession();
    if (!ctx.user.isPlatformAdmin) {
      throw new ForbiddenError("Diagnóstico interno reservado à administração da plataforma.");
    }
    const [storage, setup] = await Promise.all([
      getStorageMode(),
      getProductionSetupStatus(db),
    ]);
    return NextResponse.json({
      ok: true,
      storage,
      pgcCatalogVersion: PGC_DEFAULT_VERSION_CODE,
      ownerBootstrapped: setup.hasOperationalWorkspace,
      ownerBootstrapRequired: setup.ownerBootstrapRequired,
      publicSignupEnabled: isPublicSignupEnabled(),
      sessionSecretConfigured: isUsingExplicitSessionSecret(),
      demoAccountsEnabled: storage.demoMode,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
