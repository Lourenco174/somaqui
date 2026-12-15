import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  createFixedAsset,
  disposeFixedAsset,
  generateFixedAssetsMapPdf,
  listFixedAssetCategories,
  listFixedAssets,
  runMonthlyDepreciationDraft,
} from "@/services/assets-einvoice-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const cae = req.nextUrl.searchParams.get("cae") ?? undefined;
    const format = req.nextUrl.searchParams.get("format") ?? "json";

    if (!companyId) {
      const catalog = await listFixedAssetCategories(db, cae);
      return NextResponse.json(catalog);
    }

    if (format === "pdf") {
      const pdf = await generateFixedAssetsMapPdf(db, ctx, companyId);
      return new NextResponse(new Uint8Array(pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="mapa-amortizacoes-dp207-15.pdf"',
          "Cache-Control": "no-store",
        },
      });
    }

    const [catalog, data] = await Promise.all([
      listFixedAssetCategories(db, cae),
      listFixedAssets(db, ctx, companyId),
    ]);
    return NextResponse.json({ catalog, ...data });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "run_depreciation") {
      const res = await runMonthlyDepreciationDraft(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
      });
      return NextResponse.json(res, { status: 201 });
    }

    if (body.action === "dispose") {
      const res = await disposeFixedAsset(db, ctx, {
        assetId: String(body.assetId),
        disposalDate: String(body.disposalDate),
        disposalProceedsMinor: Number(body.disposalProceedsMinor ?? 0),
      });
      return NextResponse.json(res);
    }

    if (!body.companyId || !body.assetCode || !body.description) {
      throw new ValidationError("Indique companyId, assetCode e description.");
    }

    const res = await createFixedAsset(db, ctx, {
      companyId: String(body.companyId),
      assetCode: String(body.assetCode),
      description: String(body.description),
      caeCode: body.caeCode,
      categoryCode: String(body.categoryCode ?? "G-08"),
      acquisitionDate: String(body.acquisitionDate),
      startUseDate: String(body.startUseDate ?? body.acquisitionDate),
      acquisitionCostMinor: Number(body.acquisitionCostMinor),
      residualValueMinor: Number(body.residualValueMinor ?? 0),
      accountingRateBps: body.accountingRateBps !== undefined ? Number(body.accountingRateBps) : undefined,
    });
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
