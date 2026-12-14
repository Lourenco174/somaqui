import { NextResponse } from "next/server";
import { getDb, getStorageMode } from "@/db";
import { setSessionCookie } from "@/lib/auth";
import { ForbiddenError, handleApiError } from "@/lib/errors";
import { checkAndConsumeRateLimit, extractClientIp, resetRateLimit } from "@/lib/rate-limit";
import { ownerBootstrapSchema } from "@/lib/validation";
import { bootstrapOwnerAccount, getProductionSetupStatus } from "@/services/bootstrap-service";

export async function GET() {
  try {
    const [db, storage] = await Promise.all([getDb(), getStorageMode()]);
    const setup = await getProductionSetupStatus(db);
    return NextResponse.json({
      ...setup,
      demoMode: storage.demoMode,
      isPersistent: storage.isPersistent,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const [db, storage] = await Promise.all([getDb(), getStorageMode()]);
    if (storage.driver === "pglite-vercel-demo") {
      throw new ForbiddenError(
        "A inicialização da conta proprietária requer PostgreSQL persistente (DATABASE_URL)."
      );
    }

    const ip = extractClientIp(request);
    const rateKey = `bootstrap:ip:${ip}`;
    await checkAndConsumeRateLimit(db, rateKey, {
      maxAttempts: 5,
      windowMs: 30 * 60 * 1000,
      blockMs: 30 * 60 * 1000,
    });

    const body = ownerBootstrapSchema.parse(await request.json());
    const res = await bootstrapOwnerAccount(db, body);
    await resetRateLimit(db, rateKey);
    await setSessionCookie(res.session.rawToken, res.session.expiresAt, request);

    return NextResponse.json(
      { ok: true, workspace: res.workspace, user: res.user, storage },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
