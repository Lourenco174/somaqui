import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { documentSchema, type DocumentStatus } from "@/lib/validation";
import { createDocument, listDocuments } from "@/services/document-task-service";

const DOC_STATUS_PT: Record<string, string> = {
  TO_PROCESS: "Por tratar",
  IN_REVIEW: "Em análise",
  PENDING: "Pendente",
  POSTED: "Lançado",
};

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") ?? undefined;
    const periodId = searchParams.get("periodId") ?? undefined;
    const status = (searchParams.get("status") ?? "ALL") as DocumentStatus | "ALL";
    const docType = searchParams.get("docType") ?? "ALL";
    const search = searchParams.get("search") ?? undefined;
    const onlyDuplicates = searchParams.get("duplicates") === "true";
    const format = (searchParams.get("format") ?? "json").toLowerCase();

    let docs = await listDocuments(db, ctx, {
      companyId,
      periodId,
      status,
      search,
      onlyDuplicates,
    });
    if (docType && docType !== "ALL") {
      docs = docs.filter((d) => d.docType === docType);
    }

    if (format === "pdf" || format === "xlsx") {
      const totalMinor = docs.reduce((s, d) => s + Number(d.amountMinor ?? 0), 0);
      const uniqueCompanies = [...new Set(docs.map((d) => d.companyName))];
      const singleCompanyName = uniqueCompanies.length === 1 ? uniqueCompanies[0] : ctx.workspace.name;
      const singleCompanyNif = uniqueCompanies.length === 1 ? docs[0]?.companyNif : undefined;
      const uniquePeriods = [...new Set(docs.map((d) => d.periodName))];
      const periodLabel = uniquePeriods.length === 1 ? uniquePeriods[0] : "Vários períodos";

      if (format === "xlsx") {
        const xlsx = await generateExcelBuffer({
          sheetName: "Documentos",
          title: "Mapa de Documentos Contabilísticos",
          subtitle: `${docs.length} documento(s) · Valores em Kwanzas (AOA)`,
          companyName: singleCompanyName,
          companyNif: singleCompanyNif,
          periodLabel,
          columns: [
            { header: "Data", key: "docDate", width: 13, align: "center" },
            { header: "Tipo", key: "docType", width: 15 },
            { header: "N.º Documento", key: "docNumber", width: 18 },
            { header: "Empresa", key: "companyName", width: 26 },
            { header: "NIF", key: "companyNif", width: 15 },
            { header: "Período", key: "periodName", width: 16 },
            { header: "Descrição", key: "description", width: 34 },
            { header: "Estado", key: "status", width: 14, align: "center" },
            { header: "Responsável", key: "assignedTo", width: 18 },
            { header: "Montante (AOA)", key: "amount", width: 18, align: "right", numFmt: AOA_NUM_FMT },
            { header: "Notas", key: "notes", width: 24 },
          ],
          rows: docs.map((d) => ({
            docDate: formatDateAO(d.docDate),
            docType: d.docType,
            docNumber: d.docNumber,
            companyName: d.companyName,
            companyNif: d.companyNif,
            periodName: d.periodName,
            description: d.description,
            status: DOC_STATUS_PT[d.status] ?? d.status,
            assignedTo: d.assignedToName ?? "",
            amount: minorToExcelNumber(d.amountMinor),
            notes: d.notes ?? "",
          })),
          totalsRow: {
            docDate: "TOTAL",
            docType: `${docs.length} reg.`,
            amount: minorToExcelNumber(totalMinor),
          },
        });

        return new NextResponse(new Uint8Array(xlsx), {
          headers: {
            "Content-Type":
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="somaqui-documentos.xlsx"`,
          },
        });
      }

      const pdf = generatePdfBuffer({
        title: "Mapa de Documentos Contabilísticos",
        subtitle: `Carteira ${ctx.workspace.name} · Valores em Kwanzas (AOA)`,
        companyName: singleCompanyName,
        companyNif: singleCompanyNif,
        periodLabel,
        footerNote: "SOMAQUI · Um produto DISRUPTA · Mapa de Documentos",
        orientation: "landscape",
        sections: [
          {
            type: "kpis",
            kpis: [
              { label: "Total de Documentos", value: String(docs.length) },
              {
                label: "Por Tratar / Pendentes",
                value: String(docs.filter((d) => d.status !== "POSTED").length),
              },
              {
                label: "Lançados",
                value: String(docs.filter((d) => d.status === "POSTED").length),
              },
              { label: "Montante Total", value: formatKz(totalMinor) },
            ],
          },
          {
            type: "table",
            columns: [
              { header: "Data", width: 66, align: "center" },
              { header: "Tipo", width: 64 },
              { header: "N.º Doc.", width: 88 },
              { header: "Empresa", width: 120 },
              { header: "Período", width: 72 },
              { header: "Descrição", width: 184 },
              { header: "Estado", width: 72, align: "center" },
              { header: "Montante (Kz)", width: 96, align: "right" },
            ],
            rows: [
              ...docs.map((d) => [
                formatDateAO(d.docDate),
                d.docType,
                d.docNumber,
                d.companyName,
                d.periodName,
                d.description,
                DOC_STATUS_PT[d.status] ?? d.status,
                formatKz(d.amountMinor, { showCurrency: false }),
              ]),
              [
                { text: "TOTAL", bold: true },
                { text: `${docs.length} doc(s)`, bold: true },
                "",
                "",
                "",
                { text: "Total Geral do Mapa de Documentos", bold: true },
                "",
                { text: formatKz(totalMinor, { showCurrency: false }), bold: true },
              ],
            ],
          },
          {
            type: "signatures",
            signatures: [
              { role: "Emitido por", name: ctx.user.name },
              { role: "Conferido por (Contabilista)", name: "____________________________" },
            ],
          },
        ],
      });

      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="somaqui-documentos.pdf"`,
        },
      });
    }

    return NextResponse.json({ documents: docs });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = documentSchema.parse(await request.json());
    const doc = await createDocument(db, ctx, body);
    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
