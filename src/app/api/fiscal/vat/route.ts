import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  generateVatSettlementDraft,
  getVatPeriodSummary,
  reconcileAgtVatPrefill,
} from "@/services/angola-fiscal-engine";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const periodId = req.nextUrl.searchParams.get("periodId");
    const proRataPct = req.nextUrl.searchParams.get("proRataPct");
    if (!companyId || !periodId) {
      throw new ValidationError("Indique companyId e periodId.");
    }
    const summary = await getVatPeriodSummary(db, ctx, {
      companyId,
      periodId,
      proRataTaxablePct: proRataPct ? Number(proRataPct) : undefined,
    });
    return NextResponse.json(summary);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "generate_settlement_draft") {
      const result = await generateVatSettlementDraft(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
        proRataTaxablePct: body.proRataTaxablePct !== undefined ? Number(body.proRataTaxablePct) : undefined,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.action === "reconcile_agt_prefill") {
      const result = await reconcileAgtVatPrefill(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
        sourceFilename: String(body.sourceFilename ?? "dp-iva-agt.csv"),
        agtLines: Array.isArray(body.agtLines) ? body.agtLines : [],
      });
      return NextResponse.json(result, { status: 201 });
    }

    throw new ValidationError("Acção inválida em /api/fiscal/vat.");
  } catch (err) {
    return handleApiError(err);
  }
}
