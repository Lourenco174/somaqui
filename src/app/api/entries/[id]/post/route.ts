import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { postJournalEntry } from "@/services/ledger-service";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const startedAt = performance.now();
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const entry = await postJournalEntry(db, ctx, id);
    recordMetric("somaqui.entry.posted", 1, { outcome: "success" });
    return NextResponse.json({ entry });
  } catch (err) {
    recordMetric("somaqui.entry.posted", 1, { outcome: "error" });
    return handleApiError(err);
  } finally {
    recordMetric("somaqui.entry.post_duration_ms", performance.now() - startedAt);
  }
}
