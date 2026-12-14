import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateTaskSchema } from "@/lib/validation";
import { updateTask } from "@/services/document-task-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = updateTaskSchema.parse(await request.json());
    const task = await updateTask(db, ctx, id, body);
    return NextResponse.json({ task });
  } catch (err) {
    return handleApiError(err);
  }
}
