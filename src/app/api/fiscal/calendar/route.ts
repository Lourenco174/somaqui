import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  generateAngolaFiscalCalendarForCompany,
  getOfficeFiscalCalendarAndProfitability,
  updateFiscalObligation,
} from "@/services/phase3-differentiation-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId") ?? undefined;
    const yr = req.nextUrl.searchParams.get("fiscalYear");
    const data = await getOfficeFiscalCalendarAndProfitability(db, ctx, {
      companyId,
      fiscalYear: yr ? Number(yr) : undefined,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();
    if (!body.companyId) throw new ValidationError("Indique companyId.");
    const res = await generateAngolaFiscalCalendarForCompany(db, ctx, {
      companyId: String(body.companyId),
      fiscalYear: Number(body.fiscalYear ?? new Date().getFullYear()),
    });
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();
    if (!body.obligationId) throw new ValidationError("Indique obligationId.");
    const updated = await updateFiscalObligation(db, ctx, {
      obligationId: String(body.obligationId),
      status: body.status,
      addMinutes: body.addMinutes !== undefined ? Number(body.addMinutes) : undefined,
      extendedDueDate: body.extendedDueDate,
      extensionNote: body.extensionNote,
      assignedUserId: body.assignedUserId,
    });
    return NextResponse.json({ obligation: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
