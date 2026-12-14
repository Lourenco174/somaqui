import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { exportCompanyChartReport, formatChartExportCsv } from "@/services/pgc-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) {
      throw new ValidationError("Informe o parâmetro companyId para exportar o plano de contas.");
    }

    const report = await exportCompanyChartReport(db, ctx, companyId);
    const format = (searchParams.get("format") ?? "csv").toLowerCase();

    if (format === "json") {
      return NextResponse.json(report, {
        headers: {
          "Content-Disposition": `attachment; filename="somaqui-plano-contas-${report.company.nif}.json"`,
        },
      });
    }

    const csv = formatChartExportCsv(report);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="somaqui-plano-contas-${report.company.nif}.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
