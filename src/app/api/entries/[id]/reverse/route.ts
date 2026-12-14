import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { reverseEntrySchema } from "@/lib/validation";
import { reverseJournalEntry } from "@/services/ledger-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = reverseEntrySchema.parse(await request.json());
    const result = await reverseJournalEntry(db, ctx, id, body);
    recordMetric("somaqui.entry.reversed", 1, { outcome: "success" });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    recordMetric("somaqui.entry.reversed", 1, { outcome: "error" });
    return handleApiError(err);
  }
}
