import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { closePeriodSchema } from "@/lib/validation";
import { closePeriod } from "@/services/company-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    let body: { overrideBlockers?: boolean; overrideReason?: string } = {};
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const raw = await request.text();
      if (raw.trim().length > 0) {
        body = closePeriodSchema.parse(JSON.parse(raw));
      }
    }
    const period = await closePeriod(db, ctx, id, body);
    recordMetric("somaqui.period.closed", 1, { outcome: "success" });
    return NextResponse.json({ period });
  } catch (err) {
    recordMetric("somaqui.period.closed", 1, { outcome: "error" });
    return handleApiError(err);
  }
}
