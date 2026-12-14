import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  clearSessionCookie,
  revokeSessionToken,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (raw) {
      const db = await getDb();
      await revokeSessionToken(db, raw);
    }
    await clearSessionCookie(request);
    return NextResponse.json({ ok: true });
  } catch (err) {
    // Limpa sempre o cookie do browser mesmo se a BD falhar
    await clearSessionCookie(request).catch(() => {});
    return handleApiError(err);
  }
}
