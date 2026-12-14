import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateEntrySchema } from "@/lib/validation";
import {
  deleteDraftEntry,
  getJournalEntryDetail,
  updateJournalEntry,
} from "@/services/ledger-service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const entry = await getJournalEntryDetail(db, ctx, id);
    return NextResponse.json({ entry });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = updateEntrySchema.parse(await request.json());
    const entry = await updateJournalEntry(db, ctx, id, body);
    return NextResponse.json({ entry });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    await deleteDraftEntry(db, ctx, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
