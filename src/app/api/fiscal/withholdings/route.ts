import { NextRequest, NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { safeFileToken, xlsxResponse } from "@/lib/export-response";
import { formatDateAO } from "@/lib/format";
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
    const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
    const inline = req.nextUrl.searchParams.get("inline") === "1";
    if (!companyId) throw new ValidationError("Indique companyId.");

    if (format === "pdf") {
      const pdf = await generateWithholdingCertificatesPdf(db, ctx, { companyId, periodId });
      return new NextResponse(new Uint8Array(pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="mapa-retencoes-angola.pdf"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const data = await listTaxWithholdings(db, ctx, { companyId, periodId });

    if (format === "xlsx") {
      const company = await assertCompanyAccess(db, ctx, companyId);
      const taxTypePt: Record<string, string> = {
        II_6_5: "Imposto Industrial 6,5%",
        AUTO_FATURACAO: "Auto-facturação (IVA)",
        IP_RENDA: "Imposto Predial (rendas)",
        IAC: "Imposto s/ Aplicação de Capitais",
        IMPOSTO_SELO: "Imposto de Selo",
      };
      const xlsx = await generateExcelBuffer({
        sheetName: "Retenções na Fonte",
        title: "Mapa de Retenções na Fonte e IVA Cativo",
        subtitle: `${data.items.length} registo(s) · Valores em Kwanzas (AOA)`,
        companyName: company.name,
        companyNif: company.nif,
        columns: [
          { header: "Data Doc.", key: "date", width: 13, align: "center" },
          { header: "Tipo de Imposto", key: "taxType", width: 28 },
          { header: "Regime", key: "regime", width: 14 },
          { header: "Beneficiário", key: "name", width: 30 },
          { header: "NIF", key: "nif", width: 16 },
          { header: "N.º Documento", key: "doc", width: 18 },
          { header: "Base (AOA)", key: "gross", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Taxa Ret. (%)", key: "rate", width: 13, align: "right", numFmt: "0.00" },
          { header: "Retenção (AOA)", key: "wh", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "IVA Cativo (AOA)", key: "vatCap", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Líquido a Pagar (AOA)", key: "net", width: 20, align: "right", numFmt: AOA_NUM_FMT },
        ],
        rows: data.items.map((i) => ({
          date: formatDateAO(i.documentDate),
          taxType: taxTypePt[i.taxType] ?? i.taxType,
          regime: i.regime,
          name: i.counterpartyName,
          nif: i.counterpartyNif,
          doc: i.documentNumber,
          gross: minorToExcelNumber(i.grossMinor),
          rate: i.withholdingRateBps / 100,
          wh: minorToExcelNumber(i.withholdingMinor),
          vatCap: minorToExcelNumber(i.vatCaptiveMinor),
          net: minorToExcelNumber(i.netPayableMinor),
        })),
        totalsRow: {
          date: "TOTAL",
          taxType: `${data.items.length} registo(s)`,
          gross: minorToExcelNumber(data.totals.totalGrossMinor),
          wh: minorToExcelNumber(data.totals.totalWithholdingMinor),
          vatCap: minorToExcelNumber(data.totals.totalVatCaptiveMinor),
        },
      });
      return xlsxResponse(xlsx, `somaqui-retencoes-${safeFileToken(company.nif)}.xlsx`);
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
