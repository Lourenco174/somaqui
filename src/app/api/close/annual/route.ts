import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { docxResponse, pdfResponse, safeFileToken, xlsxResponse } from "@/lib/export-response";
import {
  createFiscalYearPeriods,
  executeAnnualClose,
  generateAnnualCloseDocx,
  generateAnnualCloseExcel,
  generateAnnualClosePdf,
  getAnnualCloseDetailedReport,
  getAnnualCloseOverview,
  openNextFiscalYearAndTransferResult,
  runAnnualResultClosing,
} from "@/services/annual-close-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Indique companyId.");
    const fiscalYear = Number(req.nextUrl.searchParams.get("fiscalYear") ?? new Date().getFullYear());
    const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
    const download = req.nextUrl.searchParams.get("download") === "1";
    const detailed = req.nextUrl.searchParams.get("detailed") === "1";
    const variant: "detailed" | "summary" =
      req.nextUrl.searchParams.get("variant") === "summary" ? "summary" : "detailed";
    const variantSuffix = variant === "summary" ? "-resumido" : "";

    if (format === "pdf" || format === "docx") {
      const detailedReport = await getAnnualCloseDetailedReport(db, ctx, {
        companyId,
        fiscalYear,
      });
      const token = safeFileToken(detailedReport.overview.company.nif);
      if (format === "docx") {
        const docx = generateAnnualCloseDocx(
          detailedReport.overview,
          detailedReport.details,
          variant
        );
        return docxResponse(
          docx,
          `somaqui-fecho-anual${variantSuffix}-${token}-${detailedReport.overview.fiscalYear}.docx`
        );
      }
      const pdf = generateAnnualClosePdf(
        detailedReport.overview,
        detailedReport.details,
        variant
      );
      return pdfResponse(
        pdf,
        `somaqui-fecho-anual${variantSuffix}-${token}-${detailedReport.overview.fiscalYear}.pdf`,
        !download
      );
    }

    if (format === "json" && detailed) {
      const detailedReport = await getAnnualCloseDetailedReport(db, ctx, {
        companyId,
        fiscalYear,
      });
      return NextResponse.json(detailedReport);
    }

    if (format === "xlsx") {
      const detailedReport = await getAnnualCloseDetailedReport(db, ctx, {
        companyId,
        fiscalYear,
      });
      const token = safeFileToken(detailedReport.overview.company.nif);
      const xlsx = await generateAnnualCloseExcel(detailedReport.overview, detailedReport.details);
      return xlsxResponse(
        xlsx,
        `somaqui-fecho-anual-${token}-${detailedReport.overview.fiscalYear}.xlsx`
      );
    }

    const overview = await getAnnualCloseOverview(db, ctx, { companyId, fiscalYear });
    return NextResponse.json(overview);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();
    const action = String(body?.action ?? "");

    if (action === "CREATE_YEAR_PERIODS") {
      const parsed = z
        .object({
          companyId: z.string().uuid(),
          fiscalYear: z.coerce.number().int().min(2000).max(2100),
          mode: z
            .enum(["FULL_YEAR", "CLOSING_MONTH", "FIRST_MONTH", "NEXT_MONTH"])
            .optional(),
        })
        .parse(body);
      const res = await createFiscalYearPeriods(db, ctx, parsed);
      return NextResponse.json(res, { status: 201 });
    }

    if (action === "CLOSE_RESULTS") {
      const parsed = z
        .object({
          companyId: z.string().uuid(),
          fiscalYear: z.coerce.number().int().min(2000).max(2100),
          autoPost: z.boolean().optional(),
        })
        .parse(body);
      const res = await runAnnualResultClosing(db, ctx, parsed);
      return NextResponse.json(res, { status: 201 });
    }

    if (action === "CLOSE_YEAR") {
      const parsed = z
        .object({
          companyId: z.string().uuid(),
          fiscalYear: z.coerce.number().int().min(2000).max(2100),
          confirmCompanyId: z.string().uuid(),
          overrideBlockers: z.boolean().optional(),
          overrideReason: z.string().max(400).optional(),
        })
        .parse(body);
      const res = await executeAnnualClose(db, ctx, parsed);
      return NextResponse.json(res);
    }

    if (action === "OPEN_NEXT_YEAR") {
      const parsed = z
        .object({
          companyId: z.string().uuid(),
          fromFiscalYear: z.coerce.number().int().min(2000).max(2100),
          createAllMonths: z.boolean().optional(),
          transfer88To81: z.boolean().optional(),
          autoPost: z.boolean().optional(),
        })
        .parse(body);
      const res = await openNextFiscalYearAndTransferResult(db, ctx, parsed);
      return NextResponse.json(res, { status: 201 });
    }

    throw new ValidationError("Acção inválida em /api/close/annual.");
  } catch (err) {
    return handleApiError(err);
  }
}
