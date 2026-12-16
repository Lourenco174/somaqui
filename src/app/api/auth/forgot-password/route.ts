import { NextResponse } from "next/server";
import { ensureDbReady, getDb } from "@/db";
import { getCanonicalAppOrigin } from "@/lib/app-url";
import { handleApiError } from "@/lib/errors";
import {
  checkAndConsumeRateLimit,
  extractClientIp,
} from "@/lib/rate-limit";
import { forgotPasswordSchema } from "@/lib/validation";
import { requestPasswordReset } from "@/services/password-reset-service";

export async function POST(request: Request) {
  try {
    await ensureDbReady();
    const db = await getDb();
    const ip = extractClientIp(request);
    await checkAndConsumeRateLimit(db, `forgot:${ip}`, {
      maxAttempts: 6,
      windowMs: 15 * 60 * 1000,
      blockMs: 15 * 60 * 1000,
    });

    const body = forgotPasswordSchema.parse(await request.json());
    const origin = getCanonicalAppOrigin(request.url);
    await requestPasswordReset(db, body.email, origin);

    return NextResponse.json({
      ok: true,
      message:
        "Se o e-mail corresponder a uma conta activa, receberá instruções com um link único válido por 1 hora. Caso o escritório não tenha SMTP configurado, contacte o administrador do escritório.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
