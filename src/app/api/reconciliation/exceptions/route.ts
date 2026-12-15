import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { getReviewExceptions } from "@/services/reconciliation-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Informe companyId.");
    const exceptions = await getReviewExceptions(db, ctx, {
      companyId,
      periodId: searchParams.get("periodId") ?? undefined,
    });
    return NextResponse.json(exceptions);
  } catch (err) {
    return handleApiError(err);
  }
}
