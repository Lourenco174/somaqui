import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { buildCsv } from "@/lib/format";
import { minorToCsvDecimal } from "@/lib/money";
import { getTrialBalance } from "@/services/report-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) {
      throw new ValidationError("Selecione uma empresa para consultar o Balancete.");
    }

    const report = await getTrialBalance(db, ctx, {
      companyId,
      periodId: searchParams.get("periodId") ?? undefined,
      journalId: searchParams.get("journalId") ?? undefined,
    });

    if (searchParams.get("format") === "csv") {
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
