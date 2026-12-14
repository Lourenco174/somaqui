import { NextResponse } from "next/server";
import { ensureDbReady, getStorageMode } from "@/db";
import { isUsingExplicitSessionSecret } from "@/lib/env";
import { ConfigurationError, handleApiError } from "@/lib/errors";

export async function GET() {
  try {
    await ensureDbReady();
    const storage = await getStorageMode();
    return NextResponse.json({
      ok: true,
      storage,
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
          sessionSecretConfigured: isUsingExplicitSessionSecret(),
          demoAccountsEnabled: false,
        },
        { status: 503 }
      );
    }
    return handleApiError(err);
  }
}
