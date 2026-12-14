import { NextResponse } from "next/server";
import { z } from "zod";
import { getStorageMode } from "@/db";
import { requireSession, setSessionCookie } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { switchActiveWorkspace } from "@/services/workspace-service";

const schema = z.object({
  workspaceId: z.string().uuid("Escritório inválido."),
});

export async function POST(request: Request) {
  try {
    const [{ db, ctx }, storage] = await Promise.all([requireSession(), getStorageMode()]);
    const body = schema.parse(await request.json());
    const rotated = await switchActiveWorkspace(db, ctx, body.workspaceId, {
      demoModeEnabled: storage.demoMode,
    });
    await setSessionCookie(rotated.rawToken, rotated.expiresAt, request);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
