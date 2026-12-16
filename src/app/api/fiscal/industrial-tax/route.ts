import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { industrialTaxFilings, taxLossCarryforwards } from "@/db/schema";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  addTaxLossCarryforward,
  calculateAndSaveIndustrialTax,
  getIndustrialTaxWithholdingCreditSuggestion,
} from "@/services/angola-fiscal-engine";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const fiscalYear = Number(req.nextUrl.searchParams.get("fiscalYear") ?? new Date().getFullYear());
    if (!companyId) throw new ValidationError("Indique companyId.");
    await assertCompanyAccess(db, ctx, companyId);

    const [filing, carryforwards, withholdingCredit] = await Promise.all([
      db
        .select()
        .from(industrialTaxFilings)
        .where(
          and(
            eq(industrialTaxFilings.workspaceId, ctx.workspace.id),
            eq(industrialTaxFilings.companyId, companyId),
            eq(industrialTaxFilings.fiscalYear, fiscalYear)
          )
        )
        .limit(1)
        .then((r) => r[0] ?? null),
      db
        .select()
        .from(taxLossCarryforwards)
        .where(
          and(
            eq(taxLossCarryforwards.workspaceId, ctx.workspace.id),
            eq(taxLossCarryforwards.companyId, companyId)
          )
        )
        .orderBy(asc(taxLossCarryforwards.originYear)),
      getIndustrialTaxWithholdingCreditSuggestion(db, ctx, { companyId, fiscalYear }),
    ]);

    return NextResponse.json({
      filing,
      carryforwards,
      fiscalYear,
      suggestedWithholdingsCreditMinor: withholdingCredit.suggestedWithholdingsCreditMinor,
      withholdingCreditAccounts: withholdingCredit.accounts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "add_loss") {
      const loss = await addTaxLossCarryforward(db, ctx, {
        companyId: String(body.companyId),
        originYear: Number(body.originYear),
        originalLossMinor: Number(body.originalLossMinor),
        notes: body.notes,
      });
      return NextResponse.json({ loss }, { status: 201 });
    }

    const result = await calculateAndSaveIndustrialTax(db, ctx, {
      companyId: String(body.companyId),
      fiscalYear: Number(body.fiscalYear ?? new Date().getFullYear()),
      adjustments: body.adjustments ?? {},
      createDraftEntryInPeriodId: body.createDraftEntryInPeriodId ?? null,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
