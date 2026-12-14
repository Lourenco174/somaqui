import { NextResponse } from "next/server";
import { getDb, getStorageMode } from "@/db";
import { setSessionCookie } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { checkAndConsumeRateLimit, extractClientIp, resetRateLimit } from "@/lib/rate-limit";
import { acceptInviteSchema } from "@/lib/validation";
import { acceptWorkspaceInvitation } from "@/services/bootstrap-service";

export async function POST(request: Request) {
  try {
    const [db, storage] = await Promise.all([getDb(), getStorageMode()]);
    const ip = extractClientIp(request);
    const rateKey = `invite:ip:${ip}`;
    await checkAndConsumeRateLimit(db, rateKey, {
      maxAttempts: 8,
      windowMs: 15 * 60 * 1000,
      blockMs: 15 * 60 * 1000,
    });

    const body = acceptInviteSchema.parse(await request.json());
    const res = await acceptWorkspaceInvitation(db, body);
    await resetRateLimit(db, rateKey);
    await setSessionCookie(res.session.rawToken, res.session.expiresAt, request);

    return NextResponse.json({
      ok: true,
      user: res.user,
      workspaceId: res.workspaceId,
      storage,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
