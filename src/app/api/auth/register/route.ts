import { NextResponse } from "next/server";
import { getDb, getStorageMode } from "@/db";
import { setSessionCookie } from "@/lib/auth";
import { isPublicSignupEnabled } from "@/lib/env";
import { ForbiddenError, handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { checkAndConsumeRateLimit, extractClientIp } from "@/lib/rate-limit";
import { registerWorkspaceSchema } from "@/lib/validation";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

export async function POST(request: Request) {
  const startedAt = performance.now();
  try {
    const [db, storage] = await Promise.all([getDb(), getStorageMode()]);

    if (!isPublicSignupEnabled()) {
      throw new ForbiddenError(
        "O registo público aberto está desactivado por segurança. Utilize o procedimento de inicialização do proprietário (/api/auth/bootstrap) ou um convite único emitido pelo administrador do escritório."
      );
    }

    if (storage.driver === "pglite-vercel-demo") {
      throw new ForbiddenError(
        "A criação de novos escritórios permanentes requer PostgreSQL persistente (DATABASE_URL)."
      );
    }

    const ip = extractClientIp(request);
    await checkAndConsumeRateLimit(db, `register:ip:${ip}`, {
      maxAttempts: 5,
      windowMs: 60 * 60 * 1000,
      blockMs: 60 * 60 * 1000,
    });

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
