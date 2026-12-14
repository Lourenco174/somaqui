import { NextResponse } from "next/server";
import { getDb, getStorageMode } from "@/db";
import { setSessionCookie } from "@/lib/auth";
import { ForbiddenError, handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { registerWorkspaceSchema } from "@/lib/validation";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

export async function POST(request: Request) {
  const startedAt = performance.now();
  try {
    const [db, storage] = await Promise.all([getDb(), getStorageMode()]);
    if (storage.driver === "pglite-vercel-demo") {
      throw new ForbiddenError(
        "A criação de novos escritórios permanentes requer PostgreSQL persistente (DATABASE_URL). Neste ambiente de demonstração temporário, utilize uma das contas de demonstração."
      );
    }

    const body = registerWorkspaceSchema.parse(await request.json());
    const res = await registerWorkspaceAndAdmin(db, body);
    await setSessionCookie(res.session.rawToken, res.session.expiresAt, request);
    recordMetric("somaqui.workspace.registered", 1, { outcome: "success" });
    return NextResponse.json(
      { ok: true, workspace: res.workspace, user: res.user, storage },
      { status: 201 }
    );
  } catch (err) {
    recordMetric("somaqui.workspace.registered", 1, { outcome: "error" });
    return handleApiError(err);
  } finally {
    recordMetric("somaqui.workspace.register_duration_ms", performance.now() - startedAt);
  }
}
