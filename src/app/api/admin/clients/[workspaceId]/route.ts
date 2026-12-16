import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { adminDeleteClientWorkspace } from "@/services/admin-license-service";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ workspaceId: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { workspaceId } = await context.params;
    const result = await adminDeleteClientWorkspace(db, ctx, workspaceId);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
