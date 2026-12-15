import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import {
  convertToAoaWithFxDifference,
  listExchangeRates,
  upsertExchangeRate,
} from "@/services/fx-service";

const upsertSchema = z.object({
  rateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida (AAAA-MM-DD)."),
  currencyCode: z.string().trim().min(3).max(3),
  rateToAoa: z.number().positive(),
  source: z.string().trim().max(40).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const currency = req.nextUrl.searchParams.get("currency") ?? undefined;
    const convertAmount = req.nextUrl.searchParams.get("convertMinor");
    const bookingDate = req.nextUrl.searchParams.get("bookingDate");
    const closeDate = req.nextUrl.searchParams.get("closeDate") ?? undefined;

    if (convertAmount && bookingDate && currency) {
      const fx = await convertToAoaWithFxDifference(db, ctx.workspace.id, {
        currencyCode: currency,
        foreignAmountMinor: Number(convertAmount),
        bookingDate,
        settlementOrCloseDate: closeDate,
      });
      return NextResponse.json({ conversion: fx });
    }

    const rates = await listExchangeRates(db, ctx, currency);
    return NextResponse.json({ rates });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = upsertSchema.parse(await req.json());
    const rate = await upsertExchangeRate(db, ctx, body);
    return NextResponse.json({ rate }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
