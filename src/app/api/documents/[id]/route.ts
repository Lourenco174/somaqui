import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateDocumentSchema } from "@/lib/validation";
import { updateDocument } from "@/services/document-task-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = updateDocumentSchema.parse(await request.json());
    const doc = await updateDocument(db, ctx, id, body);
    return NextResponse.json({ document: doc });
  } catch (err) {
    return handleApiError(err);
  }
}
