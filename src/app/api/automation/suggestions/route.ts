import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  generateSuggestionsForPeriod,
  listSuggestions,
  reviewSuggestionsBatch,
} from "@/services/automation-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Informe companyId.");
    const status = searchParams.get("status") ?? "PENDING_REVIEW";
    const suggestions = await listSuggestions(db, ctx, companyId, status);
    return NextResponse.json({ suggestions });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = z
      .object({
        companyId: z.string().uuid(),
        periodId: z.string().uuid(),
      })
      .parse(await request.json());
    const res = await generateSuggestionsForPeriod(db, ctx, body);
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = z
      .object({
        companyId: z.string().uuid(),
        suggestionIds: z.array(z.string().uuid()).min(1),
        decision: z.enum(["APPROVE_DRAFT", "APPROVE_POST", "REJECT"]),
        confirmedPreview: z.boolean().default(false),
      })
      .parse(await request.json());
    const res = await reviewSuggestionsBatch(db, ctx, body);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
