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
 * sem afectar quaisquer escritórios reais. Requer perfil ADMIN no escritório demo
 * e modo demonstração explicitamente activado.
 */
export async function POST(request: Request) {
  try {
    const [{ db, ctx }, storage] = await Promise.all([requireSession(), getStorageMode()]);
    assertRole(ctx, ["ADMIN"], "repor os dados de demonstração");

    if (!storage.demoMode || !ctx.workspace.isDemo) {
      throw new ForbiddenError(
        "A reposição de demonstração só está disponível em escritórios de demonstração com SOMAQUI_DEMO_MODE activo."
      );
    }

    const result = await resetDemoData(db);

    // Recria sessão válida para o administrador de demonstração após a reposição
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
