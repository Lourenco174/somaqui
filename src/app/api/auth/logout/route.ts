import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { sessions } from "@/db/schema";
import { clearSessionCookie, hashSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

export async function POST() {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (raw) {
      const db = await getDb();
      await db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(raw)));
    }
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
