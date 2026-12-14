import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { createUserSchema } from "@/lib/validation";
import { createWorkspaceUser, listWorkspaceMembers } from "@/services/workspace-service";

export async function GET() {
  try {
    const { db, ctx } = await requireSession();
    const members = await listWorkspaceMembers(db, ctx);
    return NextResponse.json({ members });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = createUserSchema.parse(await request.json());
    const member = await createWorkspaceUser(db, ctx, body);
    return NextResponse.json({ member }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
