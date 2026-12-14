import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { closePeriod } from "@/services/company-service";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const period = await closePeriod(db, ctx, id);
    recordMetric("somaqui.period.closed", 1, { outcome: "success" });
    return NextResponse.json({ period });
  } catch (err) {
    recordMetric("somaqui.period.closed", 1, { outcome: "error" });
    return handleApiError(err);
  }
}
