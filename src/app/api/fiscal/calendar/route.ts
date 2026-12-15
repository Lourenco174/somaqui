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
    const fiscalYear = yr ? Number(yr) : new Date().getFullYear();

    let data = await getOfficeFiscalCalendarAndProfitability(db, ctx, {
      companyId,
      fiscalYear,
    });

    // Se a empresa seleccionada ainda não tiver obrigações geradas para o exercício, gera automaticamente
    if (
      companyId &&
      data.obligations.length === 0 &&
      (ctx.role === "ADMIN" || ctx.role === "ACCOUNTANT")
    ) {
      await generateAngolaFiscalCalendarForCompany(db, ctx, { companyId, fiscalYear });
      data = await getOfficeFiscalCalendarAndProfitability(db, ctx, {
        companyId,
        fiscalYear,
      });
    }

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
    const companyId = String(body.companyId);
    const fiscalYear = Number(body.fiscalYear ?? new Date().getFullYear());
    const res = await generateAngolaFiscalCalendarForCompany(db, ctx, {
      companyId,
      fiscalYear,
    });
    const calendar = await getOfficeFiscalCalendarAndProfitability(db, ctx, {
      companyId,
      fiscalYear,
    });
    return NextResponse.json({ ...res, calendar }, { status: 201 });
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
