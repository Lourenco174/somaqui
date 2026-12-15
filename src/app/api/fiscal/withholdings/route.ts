import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  generateWithholdingCertificatesPdf,
  listTaxWithholdings,
  recordTaxWithholdingItem,
} from "@/services/angola-fiscal-engine";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const periodId = req.nextUrl.searchParams.get("periodId") ?? undefined;
    const format = req.nextUrl.searchParams.get("format") ?? "json";
    if (!companyId) throw new ValidationError("Indique companyId.");

    if (format === "pdf") {
      const pdf = await generateWithholdingCertificatesPdf(db, ctx, { companyId, periodId });
      return new NextResponse(new Uint8Array(pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="mapa-retencoes-angola.pdf"',
          "Cache-Control": "no-store",
        },
      });
    }

    const data = await listTaxWithholdings(db, ctx, { companyId, periodId });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    const result = await recordTaxWithholdingItem(db, ctx, {
      companyId: String(body.companyId),
      periodId: String(body.periodId),
      counterpartyId: body.counterpartyId ?? null,
      documentId: body.documentId ?? null,
      taxType: body.taxType,
      direction: body.direction,
      regime: body.regime,
      counterpartyName: String(body.counterpartyName ?? ""),
      counterpartyNif: String(body.counterpartyNif ?? ""),
      documentNumber: String(body.documentNumber ?? ""),
      documentDate: String(body.documentDate ?? new Date().toISOString().slice(0, 10)),
      grossMinor: Number(body.grossMinor),
      vatRateBps: body.vatRateBps !== undefined ? Number(body.vatRateBps) : 0,
      vatCaptiveRateBps: body.vatCaptiveRateBps !== undefined ? Number(body.vatCaptiveRateBps) : 0,
      exemptCategory: body.exemptCategory,
      cdtCountryCode: body.cdtCountryCode,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
