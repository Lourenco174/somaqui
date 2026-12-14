import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { submitJournalEntry } from "@/services/ledger-service";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const entry = await submitJournalEntry(db, ctx, id);
    return NextResponse.json({ entry });
  } catch (err) {
    return handleApiError(err);
  }
}
