import { NextRequest, NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { safeFileToken, xlsxResponse } from "@/lib/export-response";
import { formatDateAO } from "@/lib/format";
import {
  disposeFixedAssetSchema,
  fixedAssetAccountConfigSchema,
  publishReopenedAssetDeprSchema,
  reopenPeriodForAssetDeprSchema,
  reverseFixedAssetDisposalSchema,
  updateFixedAssetSchema,
} from "@/lib/validation";
import {
  createFixedAsset,
  disposeFixedAsset,
  generateFixedAssetsMapPdf,
  listFixedAssetCategories,
  listFixedAssets,
  previewFixedAssetDisposal,
  publishReopenedAssetDepreciation,
  reopenPeriodAndCreateMissingDepreciationDraft,
  reverseFixedAssetDisposal,
  runMonthlyDepreciationDraft,
  updateFixedAsset,
  updateFixedAssetAccountConfig,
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
      const activeCount = data.summary.activeCount + data.summary.fullyDepreciatedCount;
      const xlsx = await generateExcelBuffer({
        sheetName: "Mapa Amortizações",
        title: "Mapa de Activos Fixos e Amortizações (DP 207/15)",
        subtitle: `${activeCount} bem(ns) em exploração · ${data.summary.disposedCount} abatido(s) · Totais do activo excluem bens abatidos · Valores em Kwanzas (AOA)`,
        companyName: company.name,
        companyNif: company.nif,
        columns: [
          { header: "Código", key: "code", width: 14 },
          { header: "Descrição", key: "desc", width: 32 },
          { header: "Categoria", key: "cat", width: 10, align: "center" },
          { header: "Aquisição", key: "acq", width: 13, align: "center" },
          { header: "Custo (AOA)", key: "cost", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Taxa Contab. (%)", key: "rate", width: 14, align: "right", numFmt: "0.00" },
          { header: "Taxa Fiscal Máx. (%)", key: "maxRate", width: 17, align: "right", numFmt: "0.00" },
          { header: "Amort. Acumulada (AOA)", key: "accum", width: 21, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Valor Líquido (AOA)", key: "nbv", width: 19, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Estado", key: "status", width: 14, align: "center" },
          { header: "Data Abate", key: "disposalDate", width: 13, align: "center" },
          { header: "Motivo Abate", key: "disposalReason", width: 22 },
          { header: "Valor Venda (AOA)", key: "proceeds", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Mais/Menos-Valia (AOA)", key: "gainLoss", width: 20, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Excede limite fiscal", key: "exceeds", width: 17, align: "center" },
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
          nbv: minorToExcelNumber(a.status === "DISPOSED" ? 0 : a.netBookValueMinor),
          status:
            a.status === "ACTIVE"
              ? "Activo"
              : a.status === "DISPOSED"
              ? "Abatido"
              : "Totalm. Amort.",
          disposalDate: a.disposalDate ? formatDateAO(a.disposalDate) : "",
          disposalReason: a.status === "DISPOSED" ? a.disposalReasonLabel : "",
          proceeds: a.status === "DISPOSED" ? minorToExcelNumber(a.disposalProceedsMinor ?? 0) : "",
          gainLoss: a.status === "DISPOSED" ? minorToExcelNumber(a.gainLossMinor ?? 0) : "",
          exceeds: a.exceedsFiscalLimit ? "Sim" : "Não",
        })),
        totalsRow: {
          code: "TOTAL ACT.",
          desc: `${activeCount} activos · ${data.summary.disposedCount} abatidos`,
          cost: minorToExcelNumber(data.summary.activeCostMinor),
          accum: minorToExcelNumber(data.summary.activeAccumDeprMinor),
          nbv: minorToExcelNumber(data.summary.activeNetBookValueMinor),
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

    if (body.action === "preview_disposal") {
      const res = await previewFixedAssetDisposal(db, ctx, {
        assetId: String(body.assetId ?? ""),
        disposalDate: String(body.disposalDate ?? ""),
        reason: body.reason,
        reasonDetail: body.reasonDetail,
        disposalProceedsMinor: Number(body.disposalProceedsMinor ?? 0),
        proceedsAccountKind: body.proceedsAccountKind,
        proceedsAccountId: body.proceedsAccountId ?? null,
        periodId: body.periodId,
      });
      return NextResponse.json(res);
    }

    if (body.action === "reopen_period_for_depreciation") {
      const parsed = reopenPeriodForAssetDeprSchema.parse(body);
      const res = await reopenPeriodAndCreateMissingDepreciationDraft(db, ctx, parsed);
      return NextResponse.json(res, { status: 201 });
    }

    if (body.action === "publish_reopened_depreciation") {
      const parsed = publishReopenedAssetDeprSchema.parse(body);
      const res = await publishReopenedAssetDepreciation(db, ctx, parsed);
      return NextResponse.json(res);
    }

    if (body.action === "dispose") {
      const parsed = disposeFixedAssetSchema.parse(body);
      const res = await disposeFixedAsset(db, ctx, {
        assetId: parsed.assetId,
        disposalDate: parsed.disposalDate,
        reason: parsed.reason,
        reasonDetail: parsed.reasonDetail,
        disposalProceedsMinor: parsed.disposalProceedsMinor,
        proceedsAccountKind: parsed.proceedsAccountKind,
        proceedsAccountId: parsed.proceedsAccountId,
        periodId: parsed.periodId,
      });
      return NextResponse.json(res);
    }

    if (body.action === "reverse_disposal") {
      const parsed = reverseFixedAssetDisposalSchema.parse(body);
      const res = await reverseFixedAssetDisposal(db, ctx, parsed);
      return NextResponse.json(res);
    }

    if (body.action === "update_account_config") {
      const parsed = fixedAssetAccountConfigSchema.parse(body);
      const res = await updateFixedAssetAccountConfig(db, ctx, parsed.companyId, parsed.config);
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
      assetAccountId: body.assetAccountId ?? null,
      accumDeprAccountId: body.accumDeprAccountId ?? null,
      deprExpenseAccountId: body.deprExpenseAccountId ?? null,
      acquisitionDate: String(body.acquisitionDate),
      startUseDate: String(body.startUseDate ?? body.acquisitionDate),
      acquisitionCostMinor: Number(body.acquisitionCostMinor),
      residualValueMinor: Number(body.residualValueMinor ?? 0),
      accountingRateBps:
        body.accountingRateBps !== undefined ? Number(body.accountingRateBps) : undefined,
    });
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const parsed = updateFixedAssetSchema.parse(await req.json());
    const { assetId, ...patch } = parsed;
    const res = await updateFixedAsset(db, ctx, assetId, patch);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
