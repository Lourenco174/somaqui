import { NextRequest, NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { safeFileToken, xlsxResponse } from "@/lib/export-response";
import { formatDateAO } from "@/lib/format";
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
    const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
    const inline = req.nextUrl.searchParams.get("inline") === "1";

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
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="mapa-amortizacoes-dp207-15.pdf"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "xlsx") {
      const [company, data] = await Promise.all([
        assertCompanyAccess(db, ctx, companyId),
        listFixedAssets(db, ctx, companyId),
      ]);
      const totalCost = data.assets.reduce((s, a) => s + a.acquisitionCostMinor, 0);
      const totalAccum = data.assets.reduce((s, a) => s + a.accumulatedDeprMinor, 0);
      const totalNbv = data.assets.reduce((s, a) => s + a.netBookValueMinor, 0);
      const xlsx = await generateExcelBuffer({
        sheetName: "Mapa Amortizações",
        title: "Mapa de Activos Fixos e Amortizações (DP 207/15)",
        subtitle: `${data.assets.length} bem(ns) · Valores em Kwanzas (AOA)`,
        companyName: company.name,
        companyNif: company.nif,
        columns: [
          { header: "Código", key: "code", width: 12 },
          { header: "Descrição", key: "desc", width: 34 },
          { header: "Categoria", key: "cat", width: 11, align: "center" },
          { header: "Aquisição", key: "acq", width: 13, align: "center" },
          { header: "Custo (AOA)", key: "cost", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Taxa Contab. (%)", key: "rate", width: 15, align: "right", numFmt: "0.00" },
          { header: "Taxa Fiscal Máx. (%)", key: "maxRate", width: 18, align: "right", numFmt: "0.00" },
          { header: "Amort. Acumulada (AOA)", key: "accum", width: 22, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Valor Líquido (AOA)", key: "nbv", width: 20, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Estado", key: "status", width: 13, align: "center" },
          { header: "Excede limite fiscal", key: "exceeds", width: 18, align: "center" },
        ],
        rows: data.assets.map((a) => ({
          code: a.assetCode,
          desc: a.description,
          cat: a.categoryCode,
          acq: formatDateAO(a.acquisitionDate),
          cost: minorToExcelNumber(a.acquisitionCostMinor),
          rate: a.accountingRateBps / 100,
          maxRate: a.fiscalMaxRateBps / 100,
          accum: minorToExcelNumber(a.accumulatedDeprMinor),
          nbv: minorToExcelNumber(a.netBookValueMinor),
          status:
            a.status === "ACTIVE"
              ? "Activo"
              : a.status === "DISPOSED"
              ? "Alienação/Abate"
              : "Totalm. Amort.",
          exceeds: a.exceedsFiscalLimit ? "Sim" : "Não",
        })),
        totalsRow: {
          code: "TOTAL",
          desc: `${data.assets.length} bem(ns)`,
          cost: minorToExcelNumber(totalCost),
          accum: minorToExcelNumber(totalAccum),
          nbv: minorToExcelNumber(totalNbv),
        },
      });
      return xlsxResponse(xlsx, `somaqui-activos-fixos-${safeFileToken(company.nif)}.xlsx`);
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
