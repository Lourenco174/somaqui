import { NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import {
  formatEntryStatusPt,
  sanitizeEntryDescriptionForDisplay,
} from "@/lib/audit-labels";
import { handleApiError, ValidationError } from "@/lib/errors";
import { generateDocxBuffer } from "@/lib/docx-generator";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { docxResponse } from "@/lib/export-response";
import { buildCsv, formatDateAO } from "@/lib/format";
import { formatKz, minorToCsvDecimal } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { getJournalReport } from "@/services/report-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Selecione uma empresa para consultar o Diário.");

    const format = (searchParams.get("format") ?? "json").toLowerCase();
    const download = searchParams.get("download") === "1";
    const rawYear = searchParams.get("fiscalYear");
    const fiscalYear = rawYear ? Number(rawYear) : undefined;
    const periodId = searchParams.get("periodId") ?? undefined;
    const [company, report] = await Promise.all([
      assertCompanyAccess(db, ctx, companyId),
      getJournalReport(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        journalId: searchParams.get("journalId") ?? undefined,
        accountId: searchParams.get("accountId") ?? undefined,
      }),
    ]);

    const uniquePeriods = [...new Set(report.rows.map((r) => r.periodName))];
    const periodLabel =
      uniquePeriods.length === 1
        ? uniquePeriods[0]
        : !periodId && fiscalYear
        ? `Exercício ${fiscalYear}`
        : "Vários períodos";

    if (format === "xlsx") {
      const xlsx = await generateExcelBuffer({
        sheetName: "Diário Geral",
        title: "Diário Geral de Lançamentos",
        subtitle: `${report.rows.length} linhas · Valores em Kwanzas (AOA)`,
        companyName: company.name,
        companyNif: company.nif,
        periodLabel,
        columns: [
          { header: "N.º Lanç.", key: "entryNumber", width: 11, align: "center" },
          { header: "Data", key: "entryDate", width: 13, align: "center" },
          { header: "Diário", key: "journalCode", width: 10, align: "center" },
          { header: "Período", key: "periodName", width: 15 },
          { header: "Conta", key: "accountCode", width: 12 },
          { header: "Designação da Conta", key: "accountName", width: 28 },
          { header: "Descrição", key: "lineDescription", width: 32 },
          { header: "Doc. Origem", key: "doc", width: 18 },
          { header: "Débito (AOA)", key: "debit", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Crédito (AOA)", key: "credit", width: 18, align: "right", numFmt: AOA_NUM_FMT },
        ],
        rows: report.rows.map((r) => ({
          entryNumber: r.entryNumber,
          entryDate: formatDateAO(r.entryDate),
          journalCode: r.journalCode,
          periodName: r.periodName,
          accountCode: r.accountCode,
          accountName: r.accountName,
          lineDescription: sanitizeEntryDescriptionForDisplay(r.lineDescription || r.entryDescription),
          doc: r.sourceDocumentNumber
            ? `${r.sourceDocumentType ?? ""} ${r.sourceDocumentNumber}`.trim()
            : "",
          debit: minorToExcelNumber(r.debitMinor),
          credit: minorToExcelNumber(r.creditMinor),
        })),
        totalsRow: {
          accountName: "TOTAIS DO DIÁRIO (AOA)",
          debit: minorToExcelNumber(report.totals.totalDebitMinor),
          credit: minorToExcelNumber(report.totals.totalCreditMinor),
        },
      });

      return new NextResponse(new Uint8Array(xlsx), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="somaqui-diario-${company.nif}.xlsx"`,
        },
      });
    }

    if (format === "pdf" || format === "docx") {
      const docPayload = {
        title: "Diário Geral de Lançamentos",
        subtitle: "PGCA Oficial · Valores em Kwanzas (AOA)",
        companyName: company.name,
        companyNif: company.nif,
        periodLabel,
        footerNote: "SOMAQUI · Um produto DISRUPTA · Diário Geral",
        orientation: "landscape" as const,
        sections: [
          {
            type: "kpis" as const,
            kpis: [
              { label: "Linhas de Movimento", value: String(report.rows.length) },
              { label: "Total Débitos", value: formatKz(report.totals.totalDebitMinor) },
              { label: "Total Créditos", value: formatKz(report.totals.totalCreditMinor) },
              { label: "Estado", value: report.totals.isBalanced ? "Equilibrado" : "Divergente" },
            ],
          },
          {
            type: "table" as const,
            columns: [
              { header: "Data", width: 62, align: "center" as const },
              { header: "Lanç.", width: 52, align: "center" as const },
              { header: "Diário", width: 46, align: "center" as const },
              { header: "Conta", width: 54 },
              { header: "Designação", width: 150 },
              { header: "Descrição", width: 154 },
              { header: "Doc.", width: 72 },
              { header: "Débito", width: 86, align: "right" as const },
              { header: "Crédito", width: 86, align: "right" as const },
            ],
            rows: [
              ...report.rows.map((r) => [
                formatDateAO(r.entryDate),
                `#${r.entryNumber}`,
                r.journalCode,
                r.accountCode,
                r.accountName,
                sanitizeEntryDescriptionForDisplay(r.lineDescription || r.entryDescription),
                r.sourceDocumentNumber ?? "-",
                r.debitMinor > 0 ? formatKz(r.debitMinor, { showCurrency: false }) : "-",
                r.creditMinor > 0 ? formatKz(r.creditMinor, { showCurrency: false }) : "-",
              ]),
              [
                "",
                "",
                "",
                "",
                { text: "TOTAIS GERAIS DO DIÁRIO (AOA)", bold: true },
                "",
                "",
                { text: formatKz(report.totals.totalDebitMinor, { showCurrency: false }), bold: true },
                { text: formatKz(report.totals.totalCreditMinor, { showCurrency: false }), bold: true },
              ],
            ],
          },
        ],
      };

      if (format === "docx") {
        return docxResponse(generateDocxBuffer(docPayload), `somaqui-diario-${company.nif}.docx`);
      }

      const pdf = generatePdfBuffer(docPayload);

      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `${download ? "attachment" : "inline"}; filename="somaqui-diario-${company.nif}.pdf"`,
        },
      });
    }

    if (format === "csv") {
      const csv = buildCsv(
        [
          "N.º Lançamento",
          "Data",
          "Diário",
          "Período",
          "Estado",
          "Conta",
          "Designação da Conta",
          "Descrição",
          "Documento Origem",
          "Débito (AOA)",
          "Crédito (AOA)",
        ],
        report.rows.map((r) => [
          r.entryNumber,
          formatDateAO(r.entryDate),
          r.journalCode,
          r.periodName,
          formatEntryStatusPt(r.entryStatus),
          r.accountCode,
          r.accountName,
          sanitizeEntryDescriptionForDisplay(r.lineDescription || r.entryDescription),
          r.sourceDocumentNumber ? `${r.sourceDocumentType ?? ""} ${r.sourceDocumentNumber}`.trim() : "",
          minorToCsvDecimal(r.debitMinor),
          minorToCsvDecimal(r.creditMinor),
        ])
      );

      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="somaqui-diario.csv"`,
        },
      });
    }

    return NextResponse.json(report);
  } catch (err) {
    return handleApiError(err);
  }
}
