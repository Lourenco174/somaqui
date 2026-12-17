import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { updateDocumentSchema } from "@/lib/validation";
import { getDocumentDetail, updateDocument } from "@/services/document-task-service";

const DOC_STATUS_PT: Record<string, string> = {
  TO_PROCESS: "Por tratar",
  IN_REVIEW: "Em análise",
  PENDING: "Pendente",
  POSTED: "Lançado",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const doc = await getDocumentDetail(db, ctx, id);
    const format = (new URL(request.url).searchParams.get("format") ?? "json").toLowerCase();
    const safeNum = doc.docNumber.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40) || "documento";

    if (format === "xlsx") {
      const xlsx = await generateExcelBuffer({
        sheetName: "Documento",
        title: `Ficha de Documento — ${doc.docType} ${doc.docNumber}`,
        companyName: doc.companyName,
        companyNif: doc.companyNif,
        periodLabel: doc.periodName,
        columns: [
          { header: "Campo", key: "field", width: 26 },
          { header: "Valor", key: "value", width: 52 },
          { header: "Montante (AOA)", key: "amount", width: 20, align: "right", numFmt: AOA_NUM_FMT },
        ],
        rows: [
          { field: "Tipo de Documento", value: doc.docType },
          { field: "Número do Documento", value: doc.docNumber },
          { field: "Data de Emissão", value: formatDateAO(doc.docDate) },
          { field: "Empresa", value: `${doc.companyName} (NIF ${doc.companyNif})` },
          { field: "Período Contabilístico", value: doc.periodName },
          { field: "Estado", value: DOC_STATUS_PT[doc.status] ?? doc.status },
          { field: "Responsável", value: doc.assignedToName ?? "Não atribuído" },
          { field: "Descrição", value: doc.description },
          { field: "Notas Internas", value: doc.notes || "—" },
        ],
        totalsRow: {
          field: "MONTANTE TOTAL",
          value: doc.currency || "AOA",
          amount: minorToExcelNumber(doc.amountMinor),
        },
      });

      return new NextResponse(new Uint8Array(xlsx), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="somaqui-doc-${safeNum}.xlsx"`,
        },
      });
    }

    if (format === "pdf") {
      const pdf = generatePdfBuffer({
        title: `Comprovativo de Documento — ${doc.docType} ${doc.docNumber}`,
        subtitle: `Registo contabilístico · Escritório ${ctx.workspace.name}`,
        companyName: doc.companyName,
        companyNif: doc.companyNif,
        periodLabel: doc.periodName,
        footerNote: "SOMAQUI · Um produto DISRUPTA · Comprovativo de Documento",
        orientation: "portrait",
        sections: [
          {
            type: "kpis",
            kpis: [
              { label: "Montante", value: formatKz(doc.amountMinor) },
              { label: "Data", value: formatDateAO(doc.docDate) },
              { label: "Estado", value: DOC_STATUS_PT[doc.status] ?? doc.status },
            ],
          },
          {
            type: "heading",
            text: "Identificação do Documento",
          },
          {
            type: "table",
            columns: [
              { header: "Campo", width: 165 },
              { header: "Detalhe", width: 350 },
            ],
            rows: [
              [{ text: "Tipo de Documento", bold: true }, doc.docType],
              [{ text: "N.º do Documento", bold: true }, doc.docNumber],
              [{ text: "Data", bold: true }, formatDateAO(doc.docDate)],
              [{ text: "Empresa", bold: true }, `${doc.companyName} (NIF ${doc.companyNif})`],
              [{ text: "Período Contabilístico", bold: true }, doc.periodName],
              [{ text: "Estado", bold: true }, DOC_STATUS_PT[doc.status] ?? doc.status],
              [{ text: "Responsável", bold: true }, doc.assignedToName ?? "Não atribuído"],
              [{ text: "Descrição", bold: true }, doc.description],
              [{ text: "Notas Internas", bold: true }, doc.notes || "Sem observações"],
              [
                { text: "Montante Total (AOA)", bold: true },
                { text: formatKz(doc.amountMinor), bold: true },
              ],
            ],
          },
          {
            type: "signatures",
            signatures: [
              { role: "Registado / Emitido por", name: ctx.user.name },
              { role: "Validado por (Contabilista)", name: "____________________________" },
            ],
          },
        ],
      });

      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="somaqui-doc-${safeNum}.pdf"`,
        },
      });
    }

    return NextResponse.json({ document: doc });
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
    const body = updateDocumentSchema.parse(await request.json());
    const doc = await updateDocument(db, ctx, id, body);
    return NextResponse.json({ document: doc });
  } catch (err) {
    return handleApiError(err);
  }
}
