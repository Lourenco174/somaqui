import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { rejectEntrySchema } from "@/lib/validation";
import { rejectJournalEntry } from "@/services/ledger-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = rejectEntrySchema.parse(await request.json());
    const entry = await rejectJournalEntry(db, ctx, id, body.reason);
    return NextResponse.json({ entry });
  } catch (err) {
    return handleApiError(err);
  }
}
