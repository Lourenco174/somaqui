import { NextResponse } from "next/server";
import { getStorageMode } from "@/db";
import { clearSessionCookie, getSessionResolution } from "@/lib/auth";
import { ConfigurationError, handleApiError } from "@/lib/errors";

export async function GET(request: Request) {
  try {
    const [resolution, storage] = await Promise.all([
      getSessionResolution(),
      getStorageMode(),
    ]);

    if (resolution.status !== "authenticated") {
      if (resolution.status === "expired" || resolution.status === "invalid") {
        await clearSessionCookie(request);
      }
      return NextResponse.json(
        {
          authenticated: false,
          sessionStatus: resolution.status,
          demoAccountsEnabled: storage.demoMode,
          storage,
        },
        { status: 200 }
      );
    }

    const { ctx } = resolution;
    return NextResponse.json({
      authenticated: true,
      sessionStatus: "authenticated",
      demoAccountsEnabled: storage.demoMode,
      storage,
      user: ctx.user,
      workspace: ctx.workspace,
      license: ctx.license,
      role: ctx.role,
      allCompanies: ctx.allCompanies,
      workspaces: ctx.workspaces,
    });
  } catch (err) {
    if (err instanceof ConfigurationError) {
      return NextResponse.json(
        {
          authenticated: false,
          error: err.message,
          code: err.code,
          demoAccountsEnabled: false,
          storage: {
            driver: "unconfigured",
            isPersistent: false,
            demoMode: false,
            environment: "production",
            label: "Armazenamento persistente não configurado (DATABASE_URL em falta)",
          },
        },
        { status: 503 }
      );
    }
    return handleApiError(err);
  }
}
