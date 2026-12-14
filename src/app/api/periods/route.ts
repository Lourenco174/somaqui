import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { periodSchema } from "@/lib/validation";
import { createPeriod, listPeriods } from "@/services/company-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") ?? undefined;
    const periods = await listPeriods(db, ctx, companyId);
    return NextResponse.json({ periods });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = periodSchema.parse(await request.json());
    const period = await createPeriod(db, ctx, body);
    return NextResponse.json({ period }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
