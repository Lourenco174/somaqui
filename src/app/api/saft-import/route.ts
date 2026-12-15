import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  importSaftAccountingMigration,
  importSaftBillingToDraftEntries,
  listSaftImportBatches,
} from "@/services/saft-importer-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Indique companyId.");
    const batches = await listSaftImportBatches(db, ctx, companyId);
    return NextResponse.json({ batches });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const contentType = req.headers.get("content-type") ?? "";
    let companyId = "";
    let periodId = "";
    let filename = "saft-faturacao.xml";
    let xmlText = "";
    let applyImport = false;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      companyId = String(form.get("companyId") ?? "");
      periodId = String(form.get("periodId") ?? "");
      applyImport = String(form.get("apply") ?? "false") === "true";
      const file = form.get("file");
      if (!(file instanceof File)) throw new ValidationError("Seleccione o ficheiro XML SAF-T.");
      filename = file.name;
      xmlText = await file.text();
    } else {
      const body = await req.json();
      companyId = String(body.companyId ?? "");
      periodId = String(body.periodId ?? "");
      filename = String(body.filename ?? "saft-faturacao.xml");
      xmlText = String(body.xmlText ?? "");
      applyImport = Boolean(body.apply);
    }

    if (!companyId || !periodId || !xmlText.trim()) {
      throw new ValidationError("Indique empresa, período e conteúdo XML SAF-T.");
    }

    const isAccountingSaft =
      xmlText.includes("<GeneralLedgerEntries") && !xmlText.includes("<SalesInvoices");

    const result = isAccountingSaft
      ? await importSaftAccountingMigration(db, ctx, {
          companyId,
          periodId,
          filename,
          xmlText,
          applyImport,
        })
      : await importSaftBillingToDraftEntries(db, ctx, {
          companyId,
          periodId,
          filename,
          xmlText,
          applyImport,
        });
    return NextResponse.json(result, { status: applyImport ? 201 : 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
