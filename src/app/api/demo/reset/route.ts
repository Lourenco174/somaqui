import { NextResponse } from "next/server";
import { getStorageMode } from "@/db";
import { DEMO_IDS, resetDemoData } from "@/db/seed-demo";
import {
  assertRole,
  createSessionRecord,
  requireSession,
  setSessionCookie,
} from "@/lib/auth";
import { ForbiddenError, handleApiError } from "@/lib/errors";

/**
 * Repõe exclusivamente os escritórios de demonstração (`is_demo = true`)
 * sem afectar quaisquer escritórios reais. Bloqueado sempre em produção persistente
 * ou quando `SOMAQUI_DEMO_MODE` está desactivado.
 */
export async function POST(request: Request) {
  try {
    const [{ db, ctx }, storage] = await Promise.all([requireSession(), getStorageMode()]);
    assertRole(ctx, ["ADMIN"], "repor os dados de demonstração");

    if (
      !storage.demoMode ||
      !ctx.workspace.isDemo ||
      (storage.driver === "postgres" && storage.environment === "production")
    ) {
      throw new ForbiddenError(
        "A reposição de demonstração está desactivada em produção e só existe em ambientes de demonstração isolados."
      );
    }

    const result = await resetDemoData(db);

    const session = await createSessionRecord(db, ctx.user.id, DEMO_IDS.wsMain, {
      email: ctx.user.email,
      isDemoWorkspace: true,
    });
    await setSessionCookie(session.rawToken, session.expiresAt, request);

    return NextResponse.json({
      ok: true,
      removedWorkspaces: result.removedWorkspaces,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
