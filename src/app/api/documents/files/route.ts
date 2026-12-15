import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  listPrivateDocumentFiles,
  uploadDocumentFileToPrivateVault,
} from "@/services/document-vault-service";

export const maxDuration = 30;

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
    if (!companyId) throw new ValidationError("Indique a empresa de destino.");

    const uploadedFiles = form.getAll("files").filter((f): f is File => f instanceof File);
    const singleFile = form.get("file");
    if (singleFile instanceof File) uploadedFiles.push(singleFile);

    if (uploadedFiles.length === 0) {
      throw new ValidationError("Seleccione pelo menos um ficheiro (PDF ou imagem).");
    }

    const results = [];
    const errors = [];
    for (const f of uploadedFiles) {
      try {
        const buf = Buffer.from(await f.arrayBuffer());
        const res = await uploadDocumentFileToPrivateVault(db, ctx, {
          companyId,
          documentId,
          filename: f.name,
          mimeType: f.type || "application/pdf",
          buffer: buf,
          ingestionChannel: "WEB_UPLOAD",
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
