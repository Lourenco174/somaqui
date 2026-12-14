import { NextResponse } from "next/server";
import { ensureDbReady, getDb, getStorageMode } from "@/db";
import { isPublicSignupEnabled, isUsingExplicitSessionSecret } from "@/lib/env";
import { ConfigurationError, handleApiError } from "@/lib/errors";
import { PGC_DEFAULT_VERSION_CODE } from "@/lib/pgc-catalog";
import { getProductionSetupStatus } from "@/services/bootstrap-service";

export async function GET() {
  try {
    await ensureDbReady();
    const [db, storage] = await Promise.all([getDb(), getStorageMode()]);
    const setup = await getProductionSetupStatus(db);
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
    if (err instanceof ConfigurationError) {
      return NextResponse.json(
        {
          ok: false,
          error: err.message,
          code: err.code,
          storage: {
            driver: "unconfigured",
            isPersistent: false,
            demoMode: false,
            environment: "production",
            label: "Base de dados persistente não configurada",
          },
          pgcCatalogVersion: PGC_DEFAULT_VERSION_CODE,
          ownerBootstrapped: false,
          ownerBootstrapRequired: true,
          publicSignupEnabled: isPublicSignupEnabled(),
          sessionSecretConfigured: isUsingExplicitSessionSecret(),
          demoAccountsEnabled: false,
        },
        { status: 503 }
      );
    }
    return handleApiError(err);
  }
}
