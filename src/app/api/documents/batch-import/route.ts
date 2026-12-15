import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  listBatchErrorRows,
  listDocumentBatches,
  previewOrImportDocumentBatch,
  reprocessDocumentBatchErrorRow,
} from "@/services/automation-service";

const MAX_BYTES = 10 * 1024 * 1024;

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const batchId = searchParams.get("batchId");
    if (batchId) {
      const errorRows = await listBatchErrorRows(db, ctx, batchId);
      return NextResponse.json({ errorRows });
    }
    const companyId = searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Informe companyId.");
    const batches = await listDocumentBatches(db, ctx, companyId);
    return NextResponse.json({ batches });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const contentType = request.headers.get("content-type") ?? "";
    let companyId = "";
    let periodId = "";
    let fileName = "lote-documentos.csv";
    let mode: "preview" | "apply" = "preview";
    let buffer: Buffer;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      companyId = String(form.get("companyId") ?? "").trim();
      periodId = String(form.get("periodId") ?? "").trim();
      mode = String(form.get("mode") ?? "preview") === "apply" ? "apply" : "preview";
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) {
        throw new ValidationError("Envie um ficheiro CSV ou XLSX válido.");
      }
      if (file.size > MAX_BYTES) {
        throw new ValidationError("O ficheiro excede o limite máximo de 10 MB.");
      }
      fileName = file.name || fileName;
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      const body = z
        .object({
          companyId: z.string().uuid(),
          periodId: z.string().uuid(),
          fileName: z.string().default("lote-documentos.csv"),
          csvText: z.string().min(1),
          mode: z.enum(["preview", "apply"]).default("preview"),
        })
        .parse(await request.json());
      companyId = body.companyId;
      periodId = body.periodId;
      fileName = body.fileName;
      mode = body.mode;
      buffer = Buffer.from(body.csvText, "utf-8");
    }

    const res = await previewOrImportDocumentBatch(db, ctx, {
      companyId,
      periodId,
      fileName,
      buffer,
      mode,
    });
    return NextResponse.json(res, { status: res.applied ? 201 : 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = z
      .object({
        rowId: z.string().uuid(),
        docType: z.string().trim().min(2),
        docNumber: z.string().trim().min(1),
        docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        description: z.string().trim().min(2),
        amountMinor: z.number().int().nonnegative(),
        notes: z.string().optional(),
      })
      .parse(await request.json());
    const res = await reprocessDocumentBatchErrorRow(db, ctx, body);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
