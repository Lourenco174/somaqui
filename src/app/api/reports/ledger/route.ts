import { NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { sanitizeEntryDescriptionForDisplay } from "@/lib/audit-labels";
import { handleApiError, ValidationError } from "@/lib/errors";
import { generateDocxBuffer } from "@/lib/docx-generator";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { docxResponse } from "@/lib/export-response";
import { buildCsv, formatDateAO } from "@/lib/format";
import { formatKz, minorToCsvDecimal } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { getAccountLedger } from "@/services/report-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    const accountId = searchParams.get("accountId");
    if (!companyId || !accountId) {
      throw new ValidationError("Selecione a empresa e a conta para consultar o Razão.");
    }

    const format = (searchParams.get("format") ?? "json").toLowerCase();
    const download = searchParams.get("download") === "1";
    const rawYear = searchParams.get("fiscalYear");
    const fiscalYear = rawYear ? Number(rawYear) : undefined;
    const [company, report] = await Promise.all([
      assertCompanyAccess(db, ctx, companyId),
      getAccountLedger(db, ctx, {
        companyId,
        accountId,
        periodId: searchParams.get("periodId") ?? undefined,
        fiscalYear,
        journalId: searchParams.get("journalId") ?? undefined,
      }),
    ]);

    const periodLabel = report.periodName ?? "Todos os períodos";
    const safeCode = report.account.code.replace(/[^a-zA-Z0-9._-]/g, "_");

    if (format === "xlsx") {
      const xlsx = await generateExcelBuffer({
        sheetName: `Razão ${safeCode}`,
        title: `Extracto de Razão — ${report.account.code} ${report.account.name}`,
        subtitle: "Valores em Kwanzas (AOA)",
        companyName: company.name,
        companyNif: company.nif,
        periodLabel,
        columns: [
          { header: "Data", key: "date", width: 13, align: "center" },
          { header: "N.º Lanç.", key: "entryNum", width: 12, align: "center" },
          { header: "Diário", key: "journal", width: 12, align: "center" },
          { header: "Descrição", key: "desc", width: 38 },
          { header: "Documento Origem", key: "doc", width: 22 },
          { header: "Débito (AOA)", key: "debit", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Crédito (AOA)", key: "credit", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Saldo Acumulado (AOA)", key: "balance", width: 20, align: "right", numFmt: AOA_NUM_FMT },
        ],
        rows: [
          {
            date: "",
            entryNum: "",
            journal: "",
            desc: "Saldo de Abertura",
            doc: "",
            debit: minorToExcelNumber(report.opening.debitMinor),
            credit: minorToExcelNumber(report.opening.creditMinor),
            balance: minorToExcelNumber(report.opening.netMinor),
          },
          ...report.movements.map((m) => ({
            date: formatDateAO(m.entryDate),
            entryNum: `#${m.entryNumber}`,
            journal: m.journalCode,
            desc: sanitizeEntryDescriptionForDisplay(m.lineDescription || m.entryDescription),
            doc: m.sourceDocumentNumber
              ? `${m.sourceDocumentType ?? ""} ${m.sourceDocumentNumber}`.trim()
              : "",
            debit: minorToExcelNumber(m.debitMinor),
            credit: minorToExcelNumber(m.creditMinor),
            balance: minorToExcelNumber(m.runningBalanceMinor),
          })),
        ],
        totalsRow: {
          desc: "TOTAIS DO PERÍODO / SALDO FINAL",
          debit: minorToExcelNumber(report.totals.periodDebitMinor),
          credit: minorToExcelNumber(report.totals.periodCreditMinor),
          balance: minorToExcelNumber(report.totals.closingNetMinor),
        },
      });

      return new NextResponse(new Uint8Array(xlsx), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="somaqui-razao-${safeCode}.xlsx"`,
        },
      });
    }

    if (format === "pdf" || format === "docx") {
      const docPayload = {
        title: `Extracto de Razão — ${report.account.code} ${report.account.name}`,
        subtitle: "PGCA Oficial · Valores em Kwanzas (AOA)",
        companyName: company.name,
        companyNif: company.nif,
        periodLabel,
        footerNote: `SOMAQUI · Um produto DISRUPTA · Razão Conta ${report.account.code}`,
        orientation: "landscape" as const,
        sections: [
          {
            type: "kpis" as const,
            kpis: [
              { label: "Saldo de Abertura", value: formatKz(report.opening.netMinor, { signed: true }) },
              { label: "Total Débitos", value: formatKz(report.totals.periodDebitMinor) },
              { label: "Total Créditos", value: formatKz(report.totals.periodCreditMinor) },
              { label: "Saldo Final", value: formatKz(report.totals.closingNetMinor, { signed: true }) },
            ],
          },
          {
            type: "table" as const,
            columns: [
              { header: "Data", width: 66, align: "center" as const },
              { header: "Lanç.", width: 62, align: "center" as const },
              { header: "Diário", width: 54, align: "center" as const },
              { header: "Descrição", width: 224 },
              { header: "Doc. Origem", width: 96 },
              { header: "Débito", width: 86, align: "right" as const },
              { header: "Crédito", width: 86, align: "right" as const },
              { header: "Saldo Acum.", width: 88, align: "right" as const },
            ],
            rows: [
              [
                "",
                "",
                "",
                { text: "Saldo de Abertura", bold: true },
                "",
                report.opening.debitMinor > 0
                  ? formatKz(report.opening.debitMinor, { showCurrency: false })
                  : "-",
                report.opening.creditMinor > 0
                  ? formatKz(report.opening.creditMinor, { showCurrency: false })
                  : "-",
                { text: formatKz(report.opening.netMinor, { showCurrency: false, signed: true }), bold: true },
              ],
              ...report.movements.map((m) => [
                formatDateAO(m.entryDate),
                `#${m.entryNumber}`,
                m.journalCode,
                sanitizeEntryDescriptionForDisplay(m.lineDescription || m.entryDescription),
                m.sourceDocumentNumber
                  ? `${m.sourceDocumentType ?? ""} ${m.sourceDocumentNumber}`.trim()
                  : "-",
                m.debitMinor > 0 ? formatKz(m.debitMinor, { showCurrency: false }) : "-",
                m.creditMinor > 0 ? formatKz(m.creditMinor, { showCurrency: false }) : "-",
                formatKz(m.runningBalanceMinor, { showCurrency: false, signed: true }),
              ]),
              [
                "",
                "",
                "",
                { text: "TOTAIS DO PERÍODO / SALDO FINAL", bold: true },
                "",
                { text: formatKz(report.totals.periodDebitMinor, { showCurrency: false }), bold: true },
                { text: formatKz(report.totals.periodCreditMinor, { showCurrency: false }), bold: true },
                { text: formatKz(report.totals.closingNetMinor, { showCurrency: false, signed: true }), bold: true },
              ],
            ],
          },
        ],
      };

      if (format === "docx") {
        return docxResponse(generateDocxBuffer(docPayload), `somaqui-razao-${safeCode}.docx`);
      }

      const pdf = generatePdfBuffer(docPayload);

      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `${download ? "attachment" : "inline"}; filename="somaqui-razao-${safeCode}.pdf"`,
        },
      });
    }

    if (format === "csv") {
      const csv = buildCsv(
        [
          "Conta",
          "Data",
          "N.º Lançamento",
          "Diário",
          "Descrição",
          "Documento Origem",
          "Débito (AOA)",
          "Crédito (AOA)",
          "Saldo Acumulado (AOA)",
        ],
        [
          [
            `${report.account.code} - ${report.account.name}`,
            "",
            "",
            "",
            "Saldo de Abertura",
            "",
            minorToCsvDecimal(report.opening.debitMinor),
            minorToCsvDecimal(report.opening.creditMinor),
            minorToCsvDecimal(report.opening.netMinor),
          ],
          ...report.movements.map((m) => [
            `${report.account.code} - ${report.account.name}`,
            formatDateAO(m.entryDate),
            m.entryNumber,
            m.journalCode,
            sanitizeEntryDescriptionForDisplay(m.lineDescription || m.entryDescription),
            m.sourceDocumentNumber ? `${m.sourceDocumentType ?? ""} ${m.sourceDocumentNumber}`.trim() : "",
            minorToCsvDecimal(m.debitMinor),
            minorToCsvDecimal(m.creditMinor),
            minorToCsvDecimal(m.runningBalanceMinor),
          ]),
        ]
      );

      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="somaqui-razao-${report.account.code}.csv"`,
        },
      });
    }

    return NextResponse.json(report);
  } catch (err) {
    return handleApiError(err);
  }
}
