import { NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { buildCsv } from "@/lib/format";
import { formatKz, minorToCsvDecimal } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { getTrialBalance } from "@/services/report-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) {
      throw new ValidationError("Selecione uma empresa para consultar o Balancete.");
    }

    const format = (searchParams.get("format") ?? "json").toLowerCase();
    const rawYear = searchParams.get("fiscalYear");
    const fiscalYear = rawYear ? Number(rawYear) : undefined;
    const [company, report] = await Promise.all([
      assertCompanyAccess(db, ctx, companyId),
      getTrialBalance(db, ctx, {
        companyId,
        periodId: searchParams.get("periodId") ?? undefined,
        fiscalYear,
        journalId: searchParams.get("journalId") ?? undefined,
      }),
    ]);

    const periodLabel =
      report.period?.name ?? (fiscalYear ? `Exercício ${fiscalYear}` : "Todos os períodos");

    if (format === "xlsx") {
      const xlsx = await generateExcelBuffer({
        sheetName: "Balancete",
        title: "Balancete de Verificação (PGCA)",
        subtitle: "Valores em Kwanzas (AOA)",
        companyName: company.name,
        companyNif: company.nif,
        periodLabel,
        columns: [
          { header: "Código", key: "code", width: 12 },
          { header: "Conta", key: "name", width: 34 },
          { header: "Natureza", key: "type", width: 14, align: "center" },
          { header: "Abertura Déb. (AOA)", key: "opD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Abertura Créd. (AOA)", key: "opC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Mov. Débito (AOA)", key: "perD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Mov. Crédito (AOA)", key: "perC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Saldo Devedor (AOA)", key: "clD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Saldo Credor (AOA)", key: "clC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
        ],
        rows: report.rows.map((r) => ({
          code: r.code,
          name: r.name,
          type: r.type,
          opD: minorToExcelNumber(r.openingDebitMinor),
          opC: minorToExcelNumber(r.openingCreditMinor),
          perD: minorToExcelNumber(r.periodDebitMinor),
          perC: minorToExcelNumber(r.periodCreditMinor),
          clD: minorToExcelNumber(r.closingDebitMinor),
          clC: minorToExcelNumber(r.closingCreditMinor),
        })),
        totalsRow: {
          code: "TOTAL",
          name: "Totais Gerais do Balancete (AOA)",
          opD: minorToExcelNumber(report.totals.openingDebitMinor),
          opC: minorToExcelNumber(report.totals.openingCreditMinor),
          perD: minorToExcelNumber(report.totals.periodDebitMinor),
          perC: minorToExcelNumber(report.totals.periodCreditMinor),
          clD: minorToExcelNumber(report.totals.closingDebitMinor),
          clC: minorToExcelNumber(report.totals.closingCreditMinor),
        },
      });

      return new NextResponse(new Uint8Array(xlsx), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="somaqui-balancete-${company.nif}.xlsx"`,
        },
      });
    }

    if (format === "pdf") {
      const pdf = generatePdfBuffer({
        title: "Balancete de Verificação (PGCA)",
        subtitle: "Decreto n.º 82/01 · Valores em Kwanzas (AOA)",
        companyName: company.name,
        companyNif: company.nif,
        periodLabel,
        footerNote: "SOMAQUI · Um produto DISRUPTA · Balancete de Verificação",
        orientation: "landscape",
        sections: [
          {
            type: "kpis",
            kpis: [
              { label: "Contas Movimentadas", value: String(report.rows.length) },
              { label: "Movimentos Débito", value: formatKz(report.totals.periodDebitMinor) },
              { label: "Movimentos Crédito", value: formatKz(report.totals.periodCreditMinor) },
              {
                label: "Equilíbrio",
                value:
                  report.totals.closingDebitMinor === report.totals.closingCreditMinor
                    ? "Equilibrado"
                    : "Divergente",
              },
            ],
          },
          {
            type: "table",
            columns: [
              { header: "Código", width: 56 },
              { header: "Conta", width: 196 },
              { header: "Ab. Débito", width: 85, align: "right" },
              { header: "Ab. Crédito", width: 85, align: "right" },
              { header: "Mov. Débito", width: 85, align: "right" },
              { header: "Mov. Crédito", width: 85, align: "right" },
              { header: "Saldo Dev.", width: 85, align: "right" },
              { header: "Saldo Cred.", width: 85, align: "right" },
            ],
            rows: [
              ...report.rows.map((r) => [
                r.code,
                r.name,
                r.openingDebitMinor > 0 ? formatKz(r.openingDebitMinor, { showCurrency: false }) : "-",
                r.openingCreditMinor > 0 ? formatKz(r.openingCreditMinor, { showCurrency: false }) : "-",
                r.periodDebitMinor > 0 ? formatKz(r.periodDebitMinor, { showCurrency: false }) : "-",
                r.periodCreditMinor > 0 ? formatKz(r.periodCreditMinor, { showCurrency: false }) : "-",
                r.closingDebitMinor > 0 ? formatKz(r.closingDebitMinor, { showCurrency: false }) : "-",
                r.closingCreditMinor > 0 ? formatKz(r.closingCreditMinor, { showCurrency: false }) : "-",
              ]),
              [
                { text: "TOTAL", bold: true },
                { text: "TOTAIS GERAIS (AOA)", bold: true },
                { text: formatKz(report.totals.openingDebitMinor, { showCurrency: false }), bold: true },
                { text: formatKz(report.totals.openingCreditMinor, { showCurrency: false }), bold: true },
                { text: formatKz(report.totals.periodDebitMinor, { showCurrency: false }), bold: true },
                { text: formatKz(report.totals.periodCreditMinor, { showCurrency: false }), bold: true },
                { text: formatKz(report.totals.closingDebitMinor, { showCurrency: false }), bold: true },
                { text: formatKz(report.totals.closingCreditMinor, { showCurrency: false }), bold: true },
              ],
            ],
          },
          {
            type: "signatures",
            signatures: [
              { role: "A Administração / Gerência", name: "____________________________" },
              { role: "O Contabilista Certificado", name: ctx.user.name },
            ],
          },
        ],
      });

      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="somaqui-balancete-${company.nif}.pdf"`,
        },
      });
    }

    if (format === "csv") {
      const csv = buildCsv(
        [
          "Código",
          "Conta",
          "Natureza",
          "Saldo Abertura Débito (AOA)",
          "Saldo Abertura Crédito (AOA)",
          "Movimentos Débito (AOA)",
          "Movimentos Crédito (AOA)",
          "Saldo Final Devedor (AOA)",
          "Saldo Final Credor (AOA)",
        ],
        [
          ...report.rows.map((r) => [
            r.code,
            r.name,
            r.type,
            minorToCsvDecimal(r.openingDebitMinor),
            minorToCsvDecimal(r.openingCreditMinor),
            minorToCsvDecimal(r.periodDebitMinor),
            minorToCsvDecimal(r.periodCreditMinor),
            minorToCsvDecimal(r.closingDebitMinor),
            minorToCsvDecimal(r.closingCreditMinor),
          ]),
          [
            "TOTAL",
            "Total Geral do Balancete",
            "",
            minorToCsvDecimal(report.totals.openingDebitMinor),
            minorToCsvDecimal(report.totals.openingCreditMinor),
            minorToCsvDecimal(report.totals.periodDebitMinor),
            minorToCsvDecimal(report.totals.periodCreditMinor),
            minorToCsvDecimal(report.totals.closingDebitMinor),
            minorToCsvDecimal(report.totals.closingCreditMinor),
          ],
        ]
      );

      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="somaqui-balancete.csv"`,
        },
      });
    }

    return NextResponse.json(report);
  } catch (err) {
    return handleApiError(err);
  }
}
