import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { reopenPeriodSchema } from "@/lib/validation";
import { reopenPeriod } from "@/services/company-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = reopenPeriodSchema.parse(await request.json());
    const period = await reopenPeriod(db, ctx, id, body.reason);
    recordMetric("somaqui.period.reopened", 1, { outcome: "success" });
    return NextResponse.json({ period });
  } catch (err) {
    recordMetric("somaqui.period.reopened", 1, { outcome: "error" });
    return handleApiError(err);
  }
}
