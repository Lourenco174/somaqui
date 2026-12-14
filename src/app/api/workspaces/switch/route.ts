import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { switchActiveWorkspace } from "@/services/workspace-service";

const schema = z.object({
  workspaceId: z.string().uuid("Escritório inválido."),
});

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = schema.parse(await request.json());
    await switchActiveWorkspace(db, ctx, body.workspaceId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
