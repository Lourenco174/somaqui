import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { createEntrySchema, type EntryStatus } from "@/lib/validation";
import { createJournalEntry, listJournalEntries } from "@/services/ledger-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") ?? undefined;
    const periodId = searchParams.get("periodId") ?? undefined;
    const journalId = searchParams.get("journalId") ?? undefined;
    const status = (searchParams.get("status") ?? "ALL") as EntryStatus | "ALL";

    const entries = await listJournalEntries(db, ctx, {
      companyId,
      periodId,
      journalId,
      status,
    });
    return NextResponse.json({ entries });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  try {
    const { db, ctx } = await requireSession();
    const body = createEntrySchema.parse(await request.json());
    const entry = await createJournalEntry(db, ctx, body);
    recordMetric("somaqui.entry.created", 1, { outcome: "success" });
    return NextResponse.json({ entry }, { status: 201 });
  } catch (err) {
    recordMetric("somaqui.entry.created", 1, { outcome: "error" });
    return handleApiError(err);
  } finally {
    recordMetric("somaqui.entry.create_duration_ms", performance.now() - startedAt);
  }
}
