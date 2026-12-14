import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { getDashboardOverview } from "@/services/report-service";

export async function GET() {
  try {
    const { db, ctx } = await requireSession();
    const data = await getDashboardOverview(db, ctx);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
