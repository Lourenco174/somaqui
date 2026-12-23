import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { industrialTaxFilings, taxLossCarryforwards } from "@/db/schema";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { pdfResponse, safeFileToken, xlsxResponse } from "@/lib/export-response";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer, type PdfSection } from "@/lib/pdf-generator";
import {
  addTaxLossCarryforward,
  calculateAndSaveIndustrialTax,
  getIndustrialTaxWithholdingCreditSuggestion,
} from "@/services/angola-fiscal-engine";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const fiscalYear = Number(req.nextUrl.searchParams.get("fiscalYear") ?? new Date().getFullYear());
    const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
    const download = req.nextUrl.searchParams.get("download") === "1";
    if (!companyId) throw new ValidationError("Indique companyId.");
    const company = await assertCompanyAccess(db, ctx, companyId);

    const [filing, carryforwards, withholdingCredit] = await Promise.all([
      db
        .select()
        .from(industrialTaxFilings)
        .where(
          and(
            eq(industrialTaxFilings.workspaceId, ctx.workspace.id),
            eq(industrialTaxFilings.companyId, companyId),
            eq(industrialTaxFilings.fiscalYear, fiscalYear)
          )
        )
        .limit(1)
        .then((r) => r[0] ?? null),
      db
        .select()
        .from(taxLossCarryforwards)
        .where(
          and(
            eq(taxLossCarryforwards.workspaceId, ctx.workspace.id),
            eq(taxLossCarryforwards.companyId, companyId)
          )
        )
        .orderBy(asc(taxLossCarryforwards.originYear)),
      getIndustrialTaxWithholdingCreditSuggestion(db, ctx, { companyId, fiscalYear }),
    ]);

    if (format === "xlsx" || format === "pdf") {
      const isPreliminary = !filing;
      const accountingResultMinor = filing?.accountingResultMinor ?? 0;
      const additionsMinor = filing?.additionsMinor ?? 0;
      const deductionsMinor = filing?.deductionsMinor ?? 0;
      const priorLossesAppliedMinor = filing?.priorLossesAppliedMinor ?? 0;
      const taxableProfitMinor = filing?.taxableProfitMinor ?? 0;
      const taxRateBps = filing?.taxRateBps ?? 2500;
      const collectedTaxMinor = filing?.collectedTaxMinor ?? 0;
      const autonomousTaxMinor = filing?.autonomousTaxMinor ?? 0;
      const provisionalPaidMinor = filing?.provisionalPaidMinor ?? 0;
      const withholdingsCreditMinor =
        filing?.withholdingsCreditMinor ?? withholdingCredit.suggestedWithholdingsCreditMinor;
      const payableOrRefundableMinor =
        filing?.payableOrRefundableMinor ?? -withholdingsCreditMinor;

      const lines = [
        { code: "L01", label: "Resultado Contabilístico (Antes de Imposto)", minor: accountingResultMinor },
        { code: "L02", label: "(+) Acréscimos Fiscais (multas, excessos, etc.)", minor: additionsMinor },
        { code: "L03", label: "(-) Deduções Fiscais", minor: deductionsMinor },
        { code: "L04", label: "(-) Prejuízos Fiscais Anteriores Deduzidos", minor: priorLossesAppliedMinor },
        { code: "L05", label: "(=) Matéria Colectável / Lucro Tributável", minor: taxableProfitMinor },
        {
          code: "L06",
          label: `Colecta de Imposto Industrial (${(taxRateBps / 100).toFixed(1)}%)`,
          minor: collectedTaxMinor,
        },
        { code: "L07", label: "(+) Tributações Autónomas (2% / 4%)", minor: autonomousTaxMinor },
        { code: "L08", label: "(-) Pagamentos Provisórios Efectuados (2%)", minor: provisionalPaidMinor },
        {
          code: "L09",
          label: "(-) Crédito de Retenções na Fonte 6,5% (Conta 34.1.1)",
          minor: withholdingsCreditMinor,
        },
      ];

      const token = safeFileToken(company.nif);
      const statusSubtitle = isPreliminary
        ? `Pré-visualização preliminar (Modelo 1 ainda não gravado) · Exercício ${fiscalYear}`
        : `Apuramento Modelo 1 gravado · Exercício ${fiscalYear} · Regime ${filing.regime}`;

      if (format === "xlsx") {
        const xlsx = await generateExcelBuffer({
          sheetName: `Modelo 1 ${fiscalYear}`,
          title: `Imposto Industrial — Modelo 1 (Exercício ${fiscalYear})`,
          subtitle: `${statusSubtitle} · Valores em Kwanzas (AOA)`,
          companyName: company.name,
          companyNif: company.nif,
          periodLabel: `Exercício ${fiscalYear}`,
          columns: [
            { header: "Linha", key: "code", width: 12, align: "center" },
            { header: "Rubrica / Campo Fiscal", key: "label", width: 56 },
            { header: "Valor (AOA)", key: "amount", width: 22, align: "right", numFmt: AOA_NUM_FMT },
          ],
          rows: [
            ...lines.map((l) => ({
              code: l.code,
              label: l.label,
              amount: minorToExcelNumber(l.minor),
            })),
            ...(carryforwards.length > 0
              ? [
                  { code: "—", label: "PREJUÍZOS FISCAIS REPORTÁVEIS (5 ANOS)", amount: null },
                  ...carryforwards.map((c) => ({
                    code: String(c.originYear),
                    label: `Prejuízo ${c.originYear} (caduca em ${c.expiresYear} · original ${formatKz(
                      c.originalLossMinor
                    )})`,
                    amount: minorToExcelNumber(c.remainingMinor),
                  })),
                ]
              : []),
          ],
          totalsRow: {
            code: "L10",
            label: "Imposto Industrial a Pagar / (A Recuperar)",
            amount: minorToExcelNumber(payableOrRefundableMinor),
          },
        });
        return xlsxResponse(xlsx, `somaqui-imposto-industrial-mod1-${token}-${fiscalYear}.xlsx`);
      }

      const sections: PdfSection[] = [
        {
          type: "kpis",
          kpis: [
            { label: "Lucro Tributável", value: formatKz(taxableProfitMinor) },
            { label: `Colecta (${(taxRateBps / 100).toFixed(1)}%)`, value: formatKz(collectedTaxMinor) },
            { label: "Tributações Autónomas", value: formatKz(autonomousTaxMinor) },
            { label: "A Pagar / (Recuperar)", value: formatKz(payableOrRefundableMinor, { signed: true }) },
          ],
        },
        ...(isPreliminary
          ? [
              {
                type: "notice" as const,
                text: `AVISO: O Modelo 1 de ${fiscalYear} ainda não foi calculado e guardado. Os valores abaixo reflectem o saldo sugerido de retenções 6,5% (Conta 34.1.1). Clique em "Calcular Modelo 1 / Simplificado" no sistema para consolidar os valores.`,
              },
            ]
          : []),
        {
          type: "heading",
          text: `Apuramento do Imposto Industrial — Exercício ${fiscalYear}`,
        },
        {
          type: "table",
          columns: [
            { header: "Linha", width: 55, align: "center" },
            { header: "Rubrica / Campo Fiscal", width: 350 },
            { header: "Valor (Kz)", width: 110, align: "right" },
          ],
          rows: [
            ...lines.map((l) => [
              l.code,
              l.label,
              formatKz(l.minor, { showCurrency: false, signed: l.minor < 0 }),
            ]),
            [
              { text: "L10", bold: true },
              { text: "Imposto Industrial a Pagar / (A Recuperar)", bold: true },
              {
                text: formatKz(payableOrRefundableMinor, {
                  showCurrency: false,
                  signed: payableOrRefundableMinor < 0,
                }),
                bold: true,
              },
            ],
          ],
        },
        ...(carryforwards.length > 0
          ? [
              {
                type: "heading" as const,
                text: "Prejuízos Fiscais Reportáveis (Regime 5 Anos)",
              },
              {
                type: "table" as const,
                columns: [
                  { header: "Origem", width: 75, align: "center" as const },
                  { header: "Caducidade", width: 85, align: "center" as const },
                  { header: "Prejuízo Original (Kz)", width: 175, align: "right" as const },
                  { header: "Saldo Remanescente (Kz)", width: 180, align: "right" as const },
                ],
                rows: carryforwards.map((c) => [
                  String(c.originYear),
                  String(c.expiresYear),
                  formatKz(c.originalLossMinor, { showCurrency: false }),
                  { text: formatKz(c.remainingMinor, { showCurrency: false }), bold: true },
                ]),
              },
            ]
          : []),
        {
          type: "signatures",
          signatures: [
            { role: "A Administração / Gerência", name: company.name, credential: `NIF ${company.nif}` },
            { role: "O Contabilista Certificado", name: ctx.user.name },
          ],
        },
      ];

      const pdf = generatePdfBuffer({
        title: `Imposto Industrial — Modelo 1 (${fiscalYear})`,
        subtitle: statusSubtitle,
        companyName: company.name,
        companyNif: company.nif,
        periodLabel: `Exercício ${fiscalYear}`,
        footerNote: "SOMAQUI · Um produto DISRUPTA · Imposto Industrial (Modelo 1)",
        orientation: "portrait",
        sections,
      });

      return pdfResponse(pdf, `somaqui-imposto-industrial-mod1-${token}-${fiscalYear}.pdf`, !download);
    }

    return NextResponse.json({
      filing,
      carryforwards,
      fiscalYear,
      suggestedWithholdingsCreditMinor: withholdingCredit.suggestedWithholdingsCreditMinor,
      withholdingCreditAccounts: withholdingCredit.accounts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "add_loss") {
      const loss = await addTaxLossCarryforward(db, ctx, {
        companyId: String(body.companyId),
        originYear: Number(body.originYear),
        originalLossMinor: Number(body.originalLossMinor),
        notes: body.notes,
      });
      return NextResponse.json({ loss }, { status: 201 });
    }

    const result = await calculateAndSaveIndustrialTax(db, ctx, {
      companyId: String(body.companyId),
      fiscalYear: Number(body.fiscalYear ?? new Date().getFullYear()),
      adjustments: body.adjustments ?? {},
      createDraftEntryInPeriodId: body.createDraftEntryInPeriodId ?? null,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
