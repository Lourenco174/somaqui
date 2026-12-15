import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import {
  closePeriodGuarded,
  getMonthlyClosePortfolio,
  toggleManualCloseCheck,
} from "@/services/close-migration-service";

export async function GET() {
  try {
    const { db, ctx } = await requireSession();
    const data = await getMonthlyClosePortfolio(db, ctx);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = await request.json();

    if (body?.action === "CLOSE_PERIOD") {
      const parsed = z
        .object({
          companyId: z.string().uuid(),
          periodId: z.string().uuid(),
          confirmCompanyId: z.string().uuid(),
        })
        .parse(body);
      const period = await closePeriodGuarded(db, ctx, parsed);
      return NextResponse.json({ period });
    }

    const parsed = z
      .object({
        companyId: z.string().uuid(),
        periodId: z.string().uuid(),
        templateId: z.string().uuid(),
        isCompleted: z.boolean(),
        notes: z.string().max(400).optional(),
      })
      .parse(body);
    const check = await toggleManualCloseCheck(db, ctx, parsed);
    return NextResponse.json({ check });
  } catch (err) {
    return handleApiError(err);
  }
}
