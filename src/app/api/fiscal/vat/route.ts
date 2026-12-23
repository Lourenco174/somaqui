import { NextRequest, NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { pdfResponse, safeFileToken, xlsxResponse } from "@/lib/export-response";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import {
  generateVatSettlementDraft,
  getVatPeriodSummary,
  reconcileAgtVatPrefill,
} from "@/services/angola-fiscal-engine";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const periodId = req.nextUrl.searchParams.get("periodId");
    const proRataPct = req.nextUrl.searchParams.get("proRataPct");
    const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
    const download = req.nextUrl.searchParams.get("download") === "1";
    if (!companyId || !periodId) {
      throw new ValidationError("Indique companyId e periodId.");
    }
    const summary = await getVatPeriodSummary(db, ctx, {
      companyId,
      periodId,
      proRataTaxablePct: proRataPct ? Number(proRataPct) : undefined,
    });

    if (format === "xlsx" || format === "pdf") {
      const company = await assertCompanyAccess(db, ctx, companyId);
      const m = summary.modelo7;
      const lines: Array<{ field: string; label: string; minor: number }> = [
        { field: "Campo 01", label: "Vendas e prestações de serviços (base tributável)", minor: m.campo01VendasServicosBaseMinor },
        { field: "34.5.3", label: "IVA liquidado (operações a jusante)", minor: m.ivaLiquidado3453Minor },
        { field: "34.5.1", label: "IVA suportado (total)", minor: m.ivaSuportado3451Minor },
        { field: "34.5.2", label: "IVA dedutível (antes de pro-rata)", minor: m.ivaDedutivel3452Minor },
        { field: "Pro-rata", label: "IVA dedutível após pro-rata", minor: m.ivaDedutivelAposProRataMinor },
        { field: "Pro-rata", label: "IVA não dedutível (pro-rata)", minor: m.ivaNaoDedutivelProRataMinor },
        { field: "34.5.4", label: "Regularizações de IVA", minor: m.ivaRegularizacoes3454Minor },
        { field: "34.5.6.2", label: "IVA cativo a pagar", minor: m.ivaCativoPagar34562Minor },
        { field: "34.5.7.2", label: "IVA cativo a recuperar", minor: m.ivaCativoRecuperar34572Minor },
        { field: "34.5.6.1", label: "IVA a pagar (apuramento)", minor: m.ivaAPagar34561Minor },
        { field: "34.5.7.1", label: "IVA a recuperar (apuramento)", minor: m.ivaARecuperar34571Minor },
      ];
      const periodLabel = `${summary.period.name} (${formatDateAO(summary.period.startDate)} a ${formatDateAO(
        summary.period.endDate
      )})`;
      const token = safeFileToken(`${company.nif}-${summary.period.name}`);

      if (format === "xlsx") {
        const xlsx = await generateExcelBuffer({
          sheetName: "DP IVA Modelo 7",
          title: "Declaração Periódica de IVA — Modelo 7 (Mapa de Apuramento)",
          subtitle: `${summary.legalReference} · Regras ${summary.ruleVersion}`,
          companyName: company.name,
          companyNif: company.nif,
          periodLabel,
          columns: [
            { header: "Campo / Conta", key: "field", width: 16 },
            { header: "Descrição", key: "label", width: 58 },
            { header: "Valor (AOA)", key: "amount", width: 20, align: "right", numFmt: AOA_NUM_FMT },
          ],
          rows: lines.map((l) => ({
            field: l.field,
            label: l.label,
            amount: minorToExcelNumber(l.minor),
          })),
          totalsRow: {
            field: "TOTAL",
            label: "Total a entregar ao Estado (IVA a pagar + IVA cativo)",
            amount: minorToExcelNumber(m.totalEntregarEstadoMinor),
          },
        });
        return xlsxResponse(xlsx, `somaqui-dp-iva-${token}.xlsx`);
      }

      const pdf = generatePdfBuffer({
        title: "Declaração Periódica de IVA — Modelo 7",
        subtitle: `Mapa de apuramento · ${summary.legalReference}`,
        companyName: company.name,
        companyNif: company.nif,
        periodLabel,
        footerNote: "SOMAQUI · Um produto DISRUPTA · DP IVA (Modelo 7)",
        orientation: "portrait",
        sections: [
          {
            type: "kpis",
            kpis: [
              { label: "IVA a Pagar", value: formatKz(m.ivaAPagar34561Minor) },
              { label: "IVA a Recuperar", value: formatKz(m.ivaARecuperar34571Minor) },
              { label: "Total a Entregar", value: formatKz(m.totalEntregarEstadoMinor) },
            ],
          },
          {
            type: "table",
            columns: [
              { header: "Campo / Conta", width: 80 },
              { header: "Descrição", width: 335 },
              { header: "Valor (Kz)", width: 100, align: "right" },
            ],
            rows: [
              ...lines.map((l) => [l.field, l.label, formatKz(l.minor, { showCurrency: false })]),
              [
                { text: "TOTAL", bold: true },
                { text: "Total a entregar ao Estado", bold: true },
                { text: formatKz(m.totalEntregarEstadoMinor, { showCurrency: false }), bold: true },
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
      return pdfResponse(pdf, `somaqui-dp-iva-${token}.pdf`, !download);
    }

    return NextResponse.json(summary);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "generate_settlement_draft") {
      const result = await generateVatSettlementDraft(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
        proRataTaxablePct: body.proRataTaxablePct !== undefined ? Number(body.proRataTaxablePct) : undefined,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.action === "reconcile_agt_prefill") {
      const result = await reconcileAgtVatPrefill(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
        sourceFilename: String(body.sourceFilename ?? "dp-iva-agt.csv"),
        agtLines: Array.isArray(body.agtLines) ? body.agtLines : [],
      });
      return NextResponse.json(result, { status: 201 });
    }

    throw new ValidationError("Acção inválida em /api/fiscal/vat.");
  } catch (err) {
    return handleApiError(err);
  }
}
