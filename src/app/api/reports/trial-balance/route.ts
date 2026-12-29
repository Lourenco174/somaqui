import { NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { formatAccountTypePt } from "@/lib/audit-labels";
import { handleApiError, ValidationError } from "@/lib/errors";
import { generateDocxBuffer } from "@/lib/docx-generator";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { docxResponse } from "@/lib/export-response";
import { buildCsv } from "@/lib/format";
import { formatKz, minorToCsvDecimal } from "@/lib/money";
import { generatePdfBuffer, type PdfSection } from "@/lib/pdf-generator";
import { getTrialBalance, parseTrialBalanceMode } from "@/services/report-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) {
      throw new ValidationError("Selecione uma empresa para consultar o Balancete.");
    }

    const format = (searchParams.get("format") ?? "json").toLowerCase();
    const download = searchParams.get("download") === "1";
    const mode = parseTrialBalanceMode(
      searchParams.get("mode") ?? searchParams.get("type") ?? searchParams.get("level")
    );
    const isRazao = mode === "razao";
    const rawYear = searchParams.get("fiscalYear");
    const fiscalYear = rawYear ? Number(rawYear) : undefined;
    const includeAllParam = (searchParams.get("includeAll") ?? "").toLowerCase();
    const includeZeroAccounts = includeAllParam === "1" || includeAllParam === "true";
    const [company, report] = await Promise.all([
      assertCompanyAccess(db, ctx, companyId),
      getTrialBalance(db, ctx, {
        companyId,
        periodId: searchParams.get("periodId") ?? undefined,
        fiscalYear,
        journalId: searchParams.get("journalId") ?? undefined,
        mode,
        includeZeroAccounts,
      }),
    ]);

    const periodLabel =
      report.period?.name ?? (fiscalYear ? `Exercício ${fiscalYear}` : "Todos os períodos");

    if (format === "xlsx") {
      const xlsx = await generateExcelBuffer(
        isRazao
          ? {
              sheetName: "Balancete do Razão",
              title: "Balancete do Razão (PGCA — Contas Principais)",
              subtitle: "Contas principais de 2 dígitos · Valores em Kwanzas (AOA)",
              companyName: company.name,
              companyNif: company.nif,
              periodLabel,
              columns: [
                { header: "Classe", key: "classCode", width: 9, align: "center" },
                { header: "Código", key: "code", width: 12 },
                { header: "Conta do Razão", key: "name", width: 34 },
                { header: "Subcontas", key: "subaccounts", width: 11, align: "center" },
                { header: "Natureza", key: "type", width: 14, align: "center" },
                { header: "Abertura Déb. (AOA)", key: "opD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
                { header: "Abertura Créd. (AOA)", key: "opC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
                { header: "Mov. Débito (AOA)", key: "perD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
                { header: "Mov. Crédito (AOA)", key: "perC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
                { header: "Saldo Devedor (AOA)", key: "clD", width: 18, align: "right", numFmt: AOA_NUM_FMT },
                { header: "Saldo Credor (AOA)", key: "clC", width: 18, align: "right", numFmt: AOA_NUM_FMT },
              ],
              rows: report.rows.map((r) => ({
                classCode: r.classCode,
                code: r.code,
                name: r.name,
                subaccounts: r.subaccountsCount ?? 1,
                type: formatAccountTypePt(r.type),
                opD: minorToExcelNumber(r.openingDebitMinor),
                opC: minorToExcelNumber(r.openingCreditMinor),
                perD: minorToExcelNumber(r.periodDebitMinor),
                perC: minorToExcelNumber(r.periodCreditMinor),
                clD: minorToExcelNumber(r.closingDebitMinor),
                clC: minorToExcelNumber(r.closingCreditMinor),
              })),
              totalsRow: {
                classCode: "",
                code: "TOTAL",
                name: "Totais Gerais do Balancete do Razão (AOA)",
                subaccounts: report.validationSummary.usedAccountsCount,
                type: "",
                opD: minorToExcelNumber(report.totals.openingDebitMinor),
                opC: minorToExcelNumber(report.totals.openingCreditMinor),
                perD: minorToExcelNumber(report.totals.periodDebitMinor),
                perC: minorToExcelNumber(report.totals.periodCreditMinor),
                clD: minorToExcelNumber(report.totals.closingDebitMinor),
                clC: minorToExcelNumber(report.totals.closingCreditMinor),
              },
            }
          : {
              sheetName: "Balancete",
              title: "Balancete Analítico de Verificação (PGCA)",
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
                type: formatAccountTypePt(r.type),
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
            }
      );

      const xlsxFilename = isRazao
        ? `somaqui-balancete-razao-${company.nif}.xlsx`
        : `somaqui-balancete-${company.nif}.xlsx`;

      return new NextResponse(new Uint8Array(xlsx), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${xlsxFilename}"`,
        },
      });
    }

    if (format === "pdf" || format === "docx") {
      const tableColumns = [
        { header: "Código", width: 56 },
        { header: isRazao ? "Conta do Razão" : "Conta", width: 196 },
        { header: "Ab. Débito", width: 85, align: "right" as const },
        { header: "Ab. Crédito", width: 85, align: "right" as const },
        { header: "Mov. Débito", width: 85, align: "right" as const },
        { header: "Mov. Crédito", width: 85, align: "right" as const },
        { header: "Saldo Dev.", width: 85, align: "right" as const },
        { header: "Saldo Cred.", width: 85, align: "right" as const },
      ];

      const sections: PdfSection[] = [
        {
          type: "kpis",
          kpis: isRazao
            ? [
                { label: "Contas do Razão", value: String(report.rows.length) },
                {
                  label: "Subcontas Agregadas",
                  value: String(report.validationSummary.usedAccountsCount),
                },
                { label: "Movimentos Débito", value: formatKz(report.totals.periodDebitMinor) },
                {
                  label: "Equilíbrio",
                  value: report.totals.isReconciled ? "Equilibrado" : "Divergente",
                },
              ]
            : [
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
          columns: tableColumns,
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
      ];

      if (isRazao && report.classSummary.length > 0) {
        sections.push({
          type: "heading",
          text: "Resumo por Classe (PGCA — Classes 1 a 8)",
        });
        sections.push({
          type: "table",
          columns: [
            { header: "Classe", width: 56 },
            { header: "Designação da Classe", width: 196 },
            { header: "Ab. Débito", width: 85, align: "right" },
            { header: "Ab. Crédito", width: 85, align: "right" },
            { header: "Mov. Débito", width: 85, align: "right" },
            { header: "Mov. Crédito", width: 85, align: "right" },
            { header: "Saldo Dev.", width: 85, align: "right" },
            { header: "Saldo Cred.", width: 85, align: "right" },
          ],
          rows: [
            ...report.classSummary.map((c) => [
              `Classe ${c.classCode}`,
              c.classLabel.replace(/^Classe\s+\d+\s+—\s+/, ""),
              c.openingDebitMinor > 0 ? formatKz(c.openingDebitMinor, { showCurrency: false }) : "-",
              c.openingCreditMinor > 0 ? formatKz(c.openingCreditMinor, { showCurrency: false }) : "-",
              c.periodDebitMinor > 0 ? formatKz(c.periodDebitMinor, { showCurrency: false }) : "-",
              c.periodCreditMinor > 0 ? formatKz(c.periodCreditMinor, { showCurrency: false }) : "-",
              c.closingDebitMinor > 0 ? formatKz(c.closingDebitMinor, { showCurrency: false }) : "-",
              c.closingCreditMinor > 0 ? formatKz(c.closingCreditMinor, { showCurrency: false }) : "-",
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
        });
      }

      sections.push({
        type: "signatures",
        signatures: [
          { role: "A Administração / Gerência", name: "____________________________" },
          { role: "O Contabilista Certificado", name: ctx.user.name },
        ],
      });

      const docPayload = {
        title: isRazao
          ? "Balancete do Razão (PGCA)"
          : "Balancete Analítico de Verificação (PGCA)",
        subtitle: isRazao
          ? "Decreto n.º 82/01 · Contas Principais de 2 Dígitos · Valores em Kwanzas (AOA)"
          : "Decreto n.º 82/01 · Valores em Kwanzas (AOA)",
        companyName: company.name,
        companyNif: company.nif,
        periodLabel,
        footerNote: isRazao
          ? "SOMAQUI · Um produto DISRUPTA · Balancete do Razão"
          : "SOMAQUI · Um produto DISRUPTA · Balancete de Verificação",
        orientation: "landscape" as const,
        sections,
      };

      if (format === "docx") {
        const docxFilename = isRazao
          ? `somaqui-balancete-razao-${company.nif}.docx`
          : `somaqui-balancete-${company.nif}.docx`;
        return docxResponse(generateDocxBuffer(docPayload), docxFilename);
      }

      const pdf = generatePdfBuffer(docPayload);

      const pdfFilename = isRazao
        ? `somaqui-balancete-razao-${company.nif}.pdf`
        : `somaqui-balancete-${company.nif}.pdf`;

      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${pdfFilename}"`,
        },
      });
    }

    if (format === "csv") {
      const csv = isRazao
        ? buildCsv(
            [
              "Classe",
              "Código",
              "Conta do Razão",
              "Subcontas",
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
                r.classCode,
                r.code,
                r.name,
                String(r.subaccountsCount ?? 1),
                formatAccountTypePt(r.type),
                minorToCsvDecimal(r.openingDebitMinor),
                minorToCsvDecimal(r.openingCreditMinor),
                minorToCsvDecimal(r.periodDebitMinor),
                minorToCsvDecimal(r.periodCreditMinor),
                minorToCsvDecimal(r.closingDebitMinor),
                minorToCsvDecimal(r.closingCreditMinor),
              ]),
              [
                "",
                "TOTAL",
                "Total Geral do Balancete do Razão",
                String(report.validationSummary.usedAccountsCount),
                "",
                minorToCsvDecimal(report.totals.openingDebitMinor),
                minorToCsvDecimal(report.totals.openingCreditMinor),
                minorToCsvDecimal(report.totals.periodDebitMinor),
                minorToCsvDecimal(report.totals.periodCreditMinor),
                minorToCsvDecimal(report.totals.closingDebitMinor),
                minorToCsvDecimal(report.totals.closingCreditMinor),
              ],
            ]
          )
        : buildCsv(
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
                formatAccountTypePt(r.type),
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

      const csvFilename = isRazao
        ? "somaqui-balancete-razao.csv"
        : "somaqui-balancete.csv";

      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${csvFilename}"`,
        },
      });
    }

    return NextResponse.json(report);
  } catch (err) {
    return handleApiError(err);
  }
}
