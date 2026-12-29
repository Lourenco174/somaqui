import { NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { sanitizeEntryDescriptionForDisplay } from "@/lib/audit-labels";
import { handleApiError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { updateEntrySchema } from "@/lib/validation";
import {
  deleteDraftEntry,
  getJournalEntryDetail,
  updateJournalEntry,
} from "@/services/ledger-service";

const ENTRY_STATUS_PT: Record<string, string> = {
  DRAFT: "Rascunho",
  SUBMITTED: "Para revisão",
  POSTED: "Publicado",
  REVERSED: "Estornado",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const entry = await getJournalEntryDetail(db, ctx, id);
    const format = (new URL(request.url).searchParams.get("format") ?? "json").toLowerCase();

    if (format === "xlsx" || format === "pdf") {
      const company = await assertCompanyAccess(db, ctx, entry.companyId);

      if (format === "xlsx") {
        const xlsx = await generateExcelBuffer({
          sheetName: `Lancamento ${entry.entryNumber}`,
          title: `Nota de Lançamento #${entry.entryNumber} (${entry.journalCode})`,
          subtitle: `${sanitizeEntryDescriptionForDisplay(entry.description)} · Data ${formatDateAO(entry.entryDate)} · Estado: ${
            ENTRY_STATUS_PT[entry.status] ?? entry.status
          }`,
          companyName: company.name,
          companyNif: company.nif,
          periodLabel: entry.periodName,
          columns: [
            { header: "Linha", key: "line", width: 8, align: "center" },
            { header: "Conta", key: "code", width: 14 },
            { header: "Designação da Conta", key: "name", width: 32 },
            { header: "Histórico / Descrição", key: "desc", width: 36 },
            { header: "Débito (AOA)", key: "debit", width: 18, align: "right", numFmt: AOA_NUM_FMT },
            { header: "Crédito (AOA)", key: "credit", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          ],
          rows: entry.lines.map((l) => ({
            line: l.lineNumber,
            code: l.accountCode,
            name: l.accountName,
            desc: sanitizeEntryDescriptionForDisplay(l.description || entry.description),
            debit: minorToExcelNumber(l.debitMinor),
            credit: minorToExcelNumber(l.creditMinor),
          })),
          totalsRow: {
            name: "TOTAIS DO LANÇAMENTO (AOA)",
            debit: minorToExcelNumber(entry.totalDebitMinor),
            credit: minorToExcelNumber(entry.totalCreditMinor),
          },
        });

        return new NextResponse(new Uint8Array(xlsx), {
          headers: {
            "Content-Type":
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="somaqui-lancamento-${entry.entryNumber}.xlsx"`,
          },
        });
      }

      const pdf = generatePdfBuffer({
        title: `Comprovativo de Lançamento #${entry.entryNumber}`,
        subtitle: `Diário ${entry.journalCode} (${entry.journalName}) · Data ${formatDateAO(
          entry.entryDate
        )}`,
        companyName: company.name,
        companyNif: company.nif,
        periodLabel: entry.periodName,
        footerNote: "SOMAQUI · Um produto DISRUPTA · Comprovativo de Lançamento",
        orientation: "portrait",
        sections: [
          {
            type: "kpis",
            kpis: [
              { label: "Total Débito", value: formatKz(entry.totalDebitMinor) },
              { label: "Total Crédito", value: formatKz(entry.totalCreditMinor) },
              { label: "Estado", value: ENTRY_STATUS_PT[entry.status] ?? entry.status },
            ],
          },
          {
            type: "paragraph",
            text: `Descrição: ${sanitizeEntryDescriptionForDisplay(entry.description)}${
              entry.sourceDocument
                ? ` | Documento de origem: ${entry.sourceDocument.docType} ${entry.sourceDocument.docNumber} (${formatDateAO(
                    entry.sourceDocument.docDate
                  )})`
                : ""
            }`,
          },
          {
            type: "table",
            columns: [
              { header: "Conta", width: 58 },
              { header: "Designação", width: 150 },
              { header: "Histórico", width: 147 },
              { header: "Débito (Kz)", width: 80, align: "right" },
              { header: "Crédito (Kz)", width: 80, align: "right" },
            ],
            rows: [
              ...entry.lines.map((l) => [
                l.accountCode,
                l.accountName,
                sanitizeEntryDescriptionForDisplay(l.description || entry.description),
                l.debitMinor > 0 ? formatKz(l.debitMinor, { showCurrency: false }) : "-",
                l.creditMinor > 0 ? formatKz(l.creditMinor, { showCurrency: false }) : "-",
              ]),
              [
                { text: "TOTAL", bold: true },
                { text: "TOTAIS EQUILIBRADOS (AOA)", bold: true },
                "",
                { text: formatKz(entry.totalDebitMinor, { showCurrency: false }), bold: true },
                { text: formatKz(entry.totalCreditMinor, { showCurrency: false }), bold: true },
              ],
            ],
          },
          {
            type: "signatures",
            signatures: [
              { role: "Preparado por", name: ctx.user.name },
              { role: "Aprovado por (Contabilista)", name: "____________________________" },
            ],
          },
        ],
      });

      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="somaqui-lancamento-${entry.entryNumber}.pdf"`,
        },
      });
    }

    return NextResponse.json({ entry });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = updateEntrySchema.parse(await request.json());
    const entry = await updateJournalEntry(db, ctx, id, body);
    return NextResponse.json({ entry });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    await deleteDraftEntry(db, ctx, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
