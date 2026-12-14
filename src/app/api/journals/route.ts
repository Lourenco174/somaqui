import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { journalSchema } from "@/lib/validation";
import { createJournal, listJournals } from "@/services/company-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Informe o parâmetro companyId.");
    const items = await listJournals(db, ctx, companyId);
    return NextResponse.json({ journals: items });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = journalSchema.parse(await request.json());
    const journal = await createJournal(db, ctx, body);
    return NextResponse.json({ journal }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
