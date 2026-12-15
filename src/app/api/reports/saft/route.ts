import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { buildAndValidateSaftAo } from "@/services/saft-ao-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) {
      throw new ValidationError("Seleccione uma empresa para gerar o ficheiro SAF-T (AO).");
    }

    const mode = (searchParams.get("mode") ?? "validate").toLowerCase() === "download" ? "download" : "validate";
    const basisParam = (searchParams.get("basis") ?? "C").toUpperCase();
    const taxAccountingBasis: "C" | "I" = basisParam === "I" ? "I" : "C";
    const fiscalYearRaw = searchParams.get("fiscalYear");
    const fiscalYear = fiscalYearRaw ? Number(fiscalYearRaw) : undefined;

    const res = await buildAndValidateSaftAo(db, ctx, {
      companyId,
      periodId: searchParams.get("periodId") ?? undefined,
      fiscalYear: fiscalYear && Number.isFinite(fiscalYear) ? fiscalYear : undefined,
      startDate: searchParams.get("startDate") ?? undefined,
      endDate: searchParams.get("endDate") ?? undefined,
      taxAccountingBasis,
      mode,
    });

    if (mode === "download") {
      if (!res.ok) {
        return NextResponse.json(
          {
            error: `Exportação SAF-T (AO) bloqueada por ${res.errors.length} erro(s) estrutural(ais).`,
            errors: res.errors,
            warnings: res.warnings,
            truncations: res.truncations,
            summary: res.summary,
          },
          { status: 422 }
        );
      }

      return new NextResponse(res.xml, {
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="${res.fileName}"`,
        },
      });
    }

    return NextResponse.json({
      ok: res.ok,
      schemaVersion: res.schemaVersion,
      namespace: res.namespace,
      taxAccountingBasis: res.taxAccountingBasis,
      fileName: res.fileName,
      errors: res.errors,
      warnings: res.warnings,
      truncations: res.truncations,
      taxExemptionCodes: res.taxExemptionCodes,
      summary: res.summary,
      complianceNote: res.complianceNote,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
