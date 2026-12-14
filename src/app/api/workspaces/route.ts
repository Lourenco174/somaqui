import { NextResponse } from "next/server";
import { z } from "zod";
import { getStorageMode } from "@/db";
import { requireSession, setSessionCookie } from "@/lib/auth";
import { ForbiddenError, handleApiError } from "@/lib/errors";
import { createWorkspaceForExistingAdmin } from "@/services/workspace-service";

const schema = z.object({
  name: z.string().trim().min(2, "Indique o nome do escritório.").max(120),
});

export async function POST(request: Request) {
  try {
    const [{ db, ctx }, storage] = await Promise.all([requireSession(), getStorageMode()]);
    if (storage.driver === "pglite-vercel-demo") {
      throw new ForbiddenError(
        "A criação de novos escritórios permanentes requer base de dados PostgreSQL persistente (DATABASE_URL)."
      );
    }
    const body = schema.parse(await request.json());
    const { workspace, session } = await createWorkspaceForExistingAdmin(db, ctx, body.name);
    await setSessionCookie(session.rawToken, session.expiresAt, request);
    return NextResponse.json({ workspace }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
