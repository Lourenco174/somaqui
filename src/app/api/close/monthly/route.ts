import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { docxResponse, pdfResponse, safeFileToken, xlsxResponse } from "@/lib/export-response";
import {
  generateMonthlyCloseDocx,
  generateMonthlyCloseExcel,
  generateMonthlyClosePdf,
  getMonthlyCloseReportData,
} from "@/services/monthly-close-report-service";

const uuidSchema = z.string().uuid();

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const rawCompanyId = req.nextUrl.searchParams.get("companyId");
    const rawPeriodId = req.nextUrl.searchParams.get("periodId");
    if (!rawCompanyId || !rawPeriodId) {
      throw new ValidationError("Indique companyId e periodId para gerar o relatório de fecho mensal.");
    }

    const companyIdParsed = uuidSchema.safeParse(rawCompanyId);
    const periodIdParsed = uuidSchema.safeParse(rawPeriodId);
    if (!companyIdParsed.success || !periodIdParsed.success) {
      throw new ValidationError("Os parâmetros companyId e periodId devem ser UUIDs válidos.");
    }

    const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
    const download = req.nextUrl.searchParams.get("download") === "1";
    const variant: "detailed" | "summary" =
      req.nextUrl.searchParams.get("variant") === "summary" ? "summary" : "detailed";
    const variantSuffix = variant === "summary" ? "-resumido" : "";

    const report = await getMonthlyCloseReportData(db, ctx, {
      companyId: companyIdParsed.data,
      periodId: periodIdParsed.data,
    });

    const companyToken = safeFileToken(report.company.nif);
    const periodToken = safeFileToken(report.period.name);

    if (format === "pdf") {
      const pdf = generateMonthlyClosePdf(report, variant);
      return pdfResponse(
        pdf,
        `somaqui-fecho-mensal${variantSuffix}-${companyToken}-${periodToken}.pdf`,
        !download
      );
    }

    if (format === "docx") {
      const docx = generateMonthlyCloseDocx(report, variant);
      return docxResponse(
        docx,
        `somaqui-fecho-mensal${variantSuffix}-${companyToken}-${periodToken}.docx`
      );
    }

    if (format === "xlsx") {
      const xlsx = await generateMonthlyCloseExcel(report);
      return xlsxResponse(xlsx, `somaqui-fecho-mensal-${companyToken}-${periodToken}.xlsx`);
    }

    return NextResponse.json(report);
  } catch (err) {
    return handleApiError(err);
  }
}
