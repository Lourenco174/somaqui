import { eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import { authRateLimits } from "@/db/schema";
import { RateLimitError } from "./errors";

export interface RateLimitOptions {
  maxAttempts?: number;
  windowMs?: number;
  blockMs?: number;
  nowMs?: number;
}

const DEFAULT_MAX_ATTEMPTS = 8;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000; // 15 min
const DEFAULT_BLOCK_MS = 15 * 60 * 1000; // 15 min

export function extractClientIp(request?: Request): string {
  if (!request) return "unknown";
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "unknown";
}

/**
 * Rate limiting persistente na tabela `auth_rate_limits` (PostgreSQL/PGlite),
 * partilhado entre todas as instâncias serverless.
 */
export async function checkAndConsumeRateLimit(
  db: AppDb,
  key: string,
  opts?: RateLimitOptions
): Promise<{ remaining: number }> {
  const maxAttempts = opts?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const windowMs = opts?.windowMs ?? DEFAULT_WINDOW_MS;
  const blockMs = opts?.blockMs ?? DEFAULT_BLOCK_MS;
  const nowMs = opts?.nowMs ?? Date.now();
  const now = new Date(nowMs);

  const [existing] = await db
    .select()
    .from(authRateLimits)
    .where(eq(authRateLimits.key, key))
    .limit(1);

  if (existing?.blockedUntil && existing.blockedUntil.getTime() > nowMs) {
    const retryAfterSeconds = Math.ceil((existing.blockedUntil.getTime() - nowMs) / 1000);
    throw new RateLimitError(
      `Demasiadas tentativas. Por segurança, aguarde ${Math.max(1, Math.ceil(retryAfterSeconds / 60))} minuto(s) antes de tentar novamente.`,
      retryAfterSeconds
    );
  }

  const windowExpired =
    !existing || existing.windowStartedAt.getTime() + windowMs <= nowMs;

  if (windowExpired) {
    await db
      .insert(authRateLimits)
      .values({
        key,
        attemptCount: 1,
        windowStartedAt: now,
        blockedUntil: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: authRateLimits.key,
        set: {
          attemptCount: 1,
          windowStartedAt: now,
          blockedUntil: null,
          updatedAt: now,
        },
      });
    return { remaining: Math.max(0, maxAttempts - 1) };
  }

  const nextCount = existing.attemptCount + 1;
  if (nextCount > maxAttempts) {
    const blockedUntil = new Date(nowMs + blockMs);
    await db
      .update(authRateLimits)
      .set({
        attemptCount: nextCount,
        blockedUntil,
        updatedAt: now,
      })
      .where(eq(authRateLimits.key, key));

    const retryAfterSeconds = Math.ceil(blockMs / 1000);
    throw new RateLimitError(
      `Limite de tentativas excedido. Por segurança, o acesso foi temporariamente limitado por ${Math.ceil(blockMs / 60_000)} minutos.`,
      retryAfterSeconds
    );
  }

  await db
    .update(authRateLimits)
    .set({
      attemptCount: nextCount,
      updatedAt: now,
    })
    .where(eq(authRateLimits.key, key));

  return { remaining: Math.max(0, maxAttempts - nextCount) };
}

export async function resetRateLimit(db: AppDb, key: string): Promise<void> {
  await db.delete(authRateLimits).where(eq(authRateLimits.key, key));
}
