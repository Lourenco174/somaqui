import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { getDashboardOverview } from "@/services/report-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = new URL(request.url).searchParams.get("companyId") ?? undefined;
    const data = await getDashboardOverview(db, ctx, { companyId });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
