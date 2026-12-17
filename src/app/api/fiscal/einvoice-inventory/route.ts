import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  createEInvoiceSeries,
  exportInventoryReport,
  getEInvoiceReadiness,
  prepareEInvoiceBatch,
  upsertInventoryItem,
} from "@/services/assets-einvoice-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const moduleKind = req.nextUrl.searchParams.get("module") ?? "both";
    const fiscalYear = Number(req.nextUrl.searchParams.get("fiscalYear") ?? new Date().getFullYear());
    const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase() as
      | "json"
      | "xml"
      | "csv"
      | "no_inventory_pdf"
      | "pdf"
      | "xlsx";

    if (!companyId) throw new ValidationError("Indique companyId.");

    if (moduleKind === "inventory" && format !== "json") {
      const exp = await exportInventoryReport(db, ctx, { companyId, fiscalYear, format });
      if ("buffer" in exp && exp.buffer) {
        const disp = format === "pdf" ? "inline" : "attachment";
        return new NextResponse(new Uint8Array(exp.buffer), {
          status: 200,
          headers: {
            "Content-Type": exp.contentType,
            "Content-Disposition": `${disp}; filename="${exp.filename}"`,
            "Cache-Control": "no-store",
          },
        });
      }
    }

    const [einvoice, inv] = await Promise.all([
      getEInvoiceReadiness(db, ctx, companyId),
      exportInventoryReport(db, ctx, { companyId, fiscalYear, format: "json" }),
    ]);

    return NextResponse.json({
      einvoice,
      inventory: "data" in inv ? inv.data : null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "create_series") {
      const series = await createEInvoiceSeries(db, ctx, {
        companyId: String(body.companyId),
        seriesCode: String(body.seriesCode),
        docType: String(body.docType ?? "FT"),
        agtSeriesRef: body.agtSeriesRef,
        environment: body.environment,
      });
      return NextResponse.json({ series }, { status: 201 });
    }

    if (body.action === "prepare_batch") {
      const batch = await prepareEInvoiceBatch(db, ctx, {
        companyId: String(body.companyId),
        periodId: body.periodId ?? null,
        seriesCode: String(body.seriesCode),
        invoices: Array.isArray(body.invoices) ? body.invoices : [],
      });
      return NextResponse.json({ batch }, { status: 201 });
    }

    if (body.action === "upsert_inventory") {
      const item = await upsertInventoryItem(db, ctx, {
        companyId: String(body.companyId),
        fiscalYear: Number(body.fiscalYear ?? new Date().getFullYear()),
        productCode: String(body.productCode),
        description: String(body.description),
        category: body.category ?? "M",
        unitOfMeasure: String(body.unitOfMeasure ?? "UN"),
        quantity: Number(body.quantity ?? 0),
        unitCostMinor: Number(body.unitCostMinor ?? 0),
        accountCode: body.accountCode,
      });
      return NextResponse.json({ item }, { status: 201 });
    }

    throw new ValidationError("Acção inválida em /api/fiscal/einvoice-inventory.");
  } catch (err) {
    return handleApiError(err);
  }
}
