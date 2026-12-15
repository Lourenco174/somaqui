import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { generateExecutiveAdvisoryReport } from "@/services/phase3-differentiation-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const periodId = req.nextUrl.searchParams.get("periodId") ?? undefined;
    const format = req.nextUrl.searchParams.get("format") === "pdf" ? "pdf" : "json";
    if (!companyId) throw new ValidationError("Indique companyId.");

    const res = await generateExecutiveAdvisoryReport(db, ctx, {
      companyId,
      periodId,
      format,
    });
    if ("pdf" in res && res.pdf) {
      return new NextResponse(new Uint8Array(res.pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${res.filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
