import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateAccountSchema } from "@/lib/validation";
import { updateAccount } from "@/services/company-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = updateAccountSchema.parse(await request.json());
    const account = await updateAccount(db, ctx, id, body);
    return NextResponse.json({ account });
  } catch (err) {
    return handleApiError(err);
  }
}
