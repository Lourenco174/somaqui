import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateCounterpartySchema } from "@/lib/validation";
import { updateCounterparty } from "@/services/counterparty-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = updateCounterpartySchema.parse(await request.json());
    const counterparty = await updateCounterparty(db, ctx, id, body);
    return NextResponse.json({ counterparty });
  } catch (err) {
    return handleApiError(err);
  }
}
