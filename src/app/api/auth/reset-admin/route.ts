import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { setSessionCookie } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { checkAndConsumeRateLimit, extractClientIp, resetRateLimit } from "@/lib/rate-limit";
import { strongPasswordSchema } from "@/lib/validation";
import { resetPlatformAdminCredentials } from "@/services/bootstrap-service";

const resetAdminSchema = z.object({
  resetToken: z.string().trim().min(16, "Introduza a chave de recuperação válida."),
  newEmail: z.string().trim().email("Indique um endereço de e-mail válido."),
  newPassword: strongPasswordSchema,
  newName: z.string().trim().max(120).optional(),
});

export async function POST(request: Request) {
  try {
    const db = await getDb();
    const ip = extractClientIp(request);
    const ipKey = `reset-admin:ip:${ip}`;

    await checkAndConsumeRateLimit(db, ipKey, {
      maxAttempts: 5,
      windowMs: 15 * 60 * 1000,
      blockMs: 30 * 60 * 1000,
    });

    const body = resetAdminSchema.parse(await request.json());
    const result = await resetPlatformAdminCredentials(db, body);

    await resetRateLimit(db, ipKey);
    await setSessionCookie(result.session.rawToken, result.session.expiresAt, request);

    return NextResponse.json({
      ok: true,
      user: result.user,
      redirectTo: "/admin",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
