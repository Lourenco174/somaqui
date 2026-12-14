import { NextResponse } from "next/server";
import { getDb, getStorageMode } from "@/db";
import { setSessionCookie } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { checkAndConsumeRateLimit, extractClientIp, resetRateLimit } from "@/lib/rate-limit";
import { loginSchema } from "@/lib/validation";
import { loginWithEmailPassword } from "@/services/workspace-service";

export async function POST(request: Request) {
  const startedAt = performance.now();
  try {
    const body = loginSchema.parse(await request.json());
    const [db, storage] = await Promise.all([getDb(), getStorageMode()]);

    const ip = extractClientIp(request);
    const emailKey = `login:email:${body.email.trim().toLowerCase()}`;
    const ipKey = `login:ip:${ip}`;

    await checkAndConsumeRateLimit(db, ipKey, {
      maxAttempts: 20,
      windowMs: 15 * 60 * 1000,
      blockMs: 15 * 60 * 1000,
    });
    await checkAndConsumeRateLimit(db, emailKey, {
      maxAttempts: 8,
      windowMs: 15 * 60 * 1000,
      blockMs: 15 * 60 * 1000,
    });

    const res = await loginWithEmailPassword(db, body, {
      demoModeEnabled: storage.demoMode,
    });

    await Promise.all([resetRateLimit(db, emailKey), resetRateLimit(db, ipKey)]);
    await setSessionCookie(res.session.rawToken, res.session.expiresAt, request);
    recordMetric("somaqui.auth.login", 1, { outcome: "success" });
    return NextResponse.json({
      ok: true,
      user: res.user,
      workspaceId: res.workspaceId,
      isDemoWorkspace: res.isDemoWorkspace,
      storage,
    });
  } catch (err) {
    recordMetric("somaqui.auth.login", 1, { outcome: "error" });
    return handleApiError(err);
  } finally {
    recordMetric("somaqui.auth.login_duration_ms", performance.now() - startedAt);
  }
}
