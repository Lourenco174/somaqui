import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { listChartVersions } from "@/services/pgc-service";

export async function GET() {
  try {
    const { db } = await requireSession();
    const versions = await listChartVersions(db);
    return NextResponse.json({ versions });
  } catch (err) {
    return handleApiError(err);
  }
}
