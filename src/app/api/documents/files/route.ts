import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  listPrivateDocumentFiles,
  reprocessVaultFileOcr,
  updateVaultFileExtractedFields,
  uploadDocumentFileToPrivateVault,
} from "@/services/document-vault-service";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Indique companyId.");
    const data = await listPrivateDocumentFiles(db, ctx, companyId);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const form = await req.formData();
    const companyId = String(form.get("companyId") ?? "");
    const documentId = form.get("documentId") ? String(form.get("documentId")) : null;
    const periodId = form.get("periodId") ? String(form.get("periodId")) : null;
    const autoCreateEntry = String(form.get("autoCreateEntry") ?? "") === "true";
    const autoPostHighConfidence = String(form.get("autoPostHighConfidence") ?? "") === "true";

    let clientQrHints: string[] = [];
    const rawHints = form.get("clientQrHints");
    if (typeof rawHints === "string" && rawHints.trim()) {
      try {
        const parsed = JSON.parse(rawHints);
        if (Array.isArray(parsed)) {
          clientQrHints = parsed.map((v) => (typeof v === "string" ? v : ""));
        }
      } catch {
        // ignora JSON inválido
      }
    }

    if (!companyId) throw new ValidationError("Indique a empresa de destino.");

    const uploadedFiles = form.getAll("files").filter((f): f is File => f instanceof File);
    const singleFile = form.get("file");
    if (singleFile instanceof File) uploadedFiles.push(singleFile);

    if (uploadedFiles.length === 0) {
      throw new ValidationError("Seleccione pelo menos um ficheiro (PDF ou imagem).");
    }

    const results = [];
    const errors = [];
    for (let i = 0; i < uploadedFiles.length; i++) {
      const f = uploadedFiles[i];
      try {
        const buf = Buffer.from(await f.arrayBuffer());
        const res = await uploadDocumentFileToPrivateVault(db, ctx, {
          companyId,
          documentId,
          periodId,
          filename: f.name,
          mimeType: f.type || "application/pdf",
          buffer: buf,
          ingestionChannel: "WEB_UPLOAD",
          clientQrHint: clientQrHints[i] || null,
          autoCreateEntry,
          autoPostHighConfidence,
        });
        results.push(res.file);
      } catch (e: any) {
        errors.push({ filename: f.name, error: e.message ?? "Falha ao processar ficheiro." });
      }
    }

    return NextResponse.json({ files: results, errors }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body?.action === "reprocess") {
      const parsed = z.object({ fileId: z.string().uuid() }).parse(body);
      const data = await reprocessVaultFileOcr(db, ctx, parsed.fileId);
      return NextResponse.json(data);
    }

    if (body?.action === "update_fields") {
      const parsed = z
        .object({
          fileId: z.string().uuid(),
          fields: z.object({
            supplierName: z.string().nullable().optional(),
            supplierNif: z.string().nullable().optional(),
            invoiceNumber: z.string().nullable().optional(),
            issueDate: z.string().nullable().optional(),
            baseMinor: z.number().int().min(0).nullable().optional(),
            vatRatePct: z.number().min(0).max(100).nullable().optional(),
            vatMinor: z.number().int().min(0).nullable().optional(),
            totalMinor: z.number().int().min(0).nullable().optional(),
          }),
        })
        .parse(body);
      const data = await updateVaultFileExtractedFields(db, ctx, parsed);
      return NextResponse.json(data);
    }

    throw new ValidationError("Acção inválida.");
  } catch (err) {
    return handleApiError(err);
  }
}
