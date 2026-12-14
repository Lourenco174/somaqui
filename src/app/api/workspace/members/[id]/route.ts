import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateMemberSchema } from "@/lib/validation";
import { updateWorkspaceMember } from "@/services/workspace-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = updateMemberSchema.parse(await request.json());
    const member = await updateWorkspaceMember(db, ctx, id, body);
    return NextResponse.json({ member });
  } catch (err) {
    return handleApiError(err);
  }
}
