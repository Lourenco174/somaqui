import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  listMigrationBatches,
  previewOrApplyLegacyMigration,
  rollbackLegacyMigrationBatch,
} from "@/services/close-migration-service";

export async function GET() {
  try {
    const { db, ctx } = await requireSession();
    const batches = await listMigrationBatches(db, ctx);
    return NextResponse.json({ batches });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const form = await request.formData();
    const importKind = z
      .enum(["COMPANIES_MIGRATION", "OPENING_BALANCES", "HISTORICAL_ENTRIES"])
      .parse(String(form.get("importKind") ?? ""));
    const mode = String(form.get("mode") ?? "preview") === "apply" ? "apply" : "preview";
    const companyId = String(form.get("companyId") ?? "").trim() || undefined;
    const periodId = String(form.get("periodId") ?? "").trim() || undefined;
    const journalId = String(form.get("journalId") ?? "").trim() || undefined;
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError("Envie um ficheiro CSV ou XLSX para migração.");
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const res = await previewOrApplyLegacyMigration(db, ctx, {
      importKind,
      companyId,
      periodId,
      journalId,
      fileName: file.name || "migracao.csv",
      buffer,
      mode,
    });
    return NextResponse.json(res, { status: res.applied ? 201 : 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const batchId = new URL(request.url).searchParams.get("batchId");
    if (!batchId) throw new ValidationError("Informe batchId.");
    const batch = await rollbackLegacyMigrationBatch(db, ctx, batchId);
    return NextResponse.json({ batch });
  } catch (err) {
    return handleApiError(err);
  }
}
