import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { buildCsv, formatDateAO } from "@/lib/format";
import { minorToCsvDecimal } from "@/lib/money";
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

    const report = await getAccountLedger(db, ctx, {
      companyId,
      accountId,
      periodId: searchParams.get("periodId") ?? undefined,
      journalId: searchParams.get("journalId") ?? undefined,
    });

    if (searchParams.get("format") === "csv") {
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
            m.lineDescription,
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
