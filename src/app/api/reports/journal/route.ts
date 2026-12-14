import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { buildCsv, formatDateAO } from "@/lib/format";
import { minorToCsvDecimal } from "@/lib/money";
import { getJournalReport } from "@/services/report-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Selecione uma empresa para consultar o Diário.");

    const report = await getJournalReport(db, ctx, {
      companyId,
      periodId: searchParams.get("periodId") ?? undefined,
      journalId: searchParams.get("journalId") ?? undefined,
      accountId: searchParams.get("accountId") ?? undefined,
    });

    if (searchParams.get("format") === "csv") {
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
          r.entryStatus,
          r.accountCode,
          r.accountName,
          r.lineDescription,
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
