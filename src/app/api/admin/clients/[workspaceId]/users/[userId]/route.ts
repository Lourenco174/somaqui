import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { adminUpdateUserSchema } from "@/lib/validation";
import { adminUpdateClientUser } from "@/services/admin-license-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ workspaceId: string; userId: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { workspaceId, userId } = await context.params;
    const body = adminUpdateUserSchema.parse(await request.json());
    const user = await adminUpdateClientUser(db, ctx, workspaceId, userId, body);
    return NextResponse.json({ user });
  } catch (err) {
    return handleApiError(err);
  }
}
