import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  createRecurringTemplate,
  listRecurringTemplates,
  runRecurringTemplatesForPeriod,
} from "@/services/recurring-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Indique companyId.");
    const templates = await listRecurringTemplates(db, ctx, companyId);
    return NextResponse.json({ templates });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "run_period") {
      const result = await runRecurringTemplatesForPeriod(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
      });
      return NextResponse.json(result, { status: 201 });
    }

    const template = await createRecurringTemplate(db, ctx, {
      companyId: String(body.companyId),
      journalId: String(body.journalId),
      name: String(body.name),
      category: body.category,
      frequency: body.frequency,
      dayOfMonth: body.dayOfMonth !== undefined ? Number(body.dayOfMonth) : 1,
      startDate: String(body.startDate),
      endDate: body.endDate ?? null,
      totalInstallments: body.totalInstallments !== undefined ? Number(body.totalInstallments) : null,
      lines: Array.isArray(body.lines) ? body.lines : [],
    });
    return NextResponse.json({ template }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
