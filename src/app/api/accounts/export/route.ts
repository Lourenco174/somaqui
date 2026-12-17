import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { generateExcelBuffer } from "@/lib/excel-export";
import { generatePdfBuffer } from "@/lib/pdf-generator";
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

    if (format === "xlsx") {
      const xlsx = await generateExcelBuffer({
        sheetName: "Plano de Contas",
        title: "Plano de Contas da Empresa (PGCA)",
        subtitle: `${report.accounts.length} contas · ${report.chartVersion?.name ?? "PGCA"}`,
        companyName: report.company.name,
        companyNif: report.company.nif,
        columns: [
          { header: "Código", key: "code", width: 14 },
          { header: "Designação", key: "name", width: 42 },
          { header: "Classe", key: "classCode", width: 10, align: "center" },
          { header: "Natureza", key: "type", width: 14, align: "center" },
          { header: "Política", key: "policy", width: 16, align: "center" },
          { header: "Activa", key: "active", width: 10, align: "center" },
        ],
        rows: report.accounts.map((a) => ({
          code: a.code,
          name: a.name,
          classCode: a.classCode ?? "",
          type: a.type,
          policy: a.postingPolicy,
          active: a.isActive ? "Sim" : "Não",
        })),
      });

      return new NextResponse(new Uint8Array(xlsx), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="somaqui-plano-contas-${report.company.nif}.xlsx"`,
        },
      });
    }

    if (format === "pdf") {
      const pdf = generatePdfBuffer({
        title: "Plano de Contas (PGCA)",
        subtitle: `${report.accounts.length} contas · ${report.chartVersion?.name ?? "PGCA"}`,
        companyName: report.company.name,
        companyNif: report.company.nif,
        footerNote: "SOMAQUI · Um produto DISRUPTA · Plano de Contas",
        orientation: "portrait",
        sections: [
          {
            type: "table",
            columns: [
              { header: "Código", width: 72 },
              { header: "Designação da Conta", width: 255 },
              { header: "Natureza", width: 78, align: "center" },
              { header: "Política", width: 70, align: "center" },
              { header: "Activa", width: 40, align: "center" },
            ],
            rows: report.accounts.map((a) => [
              a.code,
              a.name,
              a.type,
              a.postingPolicy === "AGGREGATION" ? "Integradora" : "Movimento",
              a.isActive ? "Sim" : "Não",
            ]),
          },
        ],
      });

      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="somaqui-plano-contas-${report.company.nif}.pdf"`,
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
