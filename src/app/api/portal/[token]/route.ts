import { NextRequest, NextResponse } from "next/server";
import { ensureDbReady, getDb } from "@/db";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  resolveClientPortalByToken,
  uploadDocumentViaClientPortal,
} from "@/services/phase3-differentiation-service";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    await ensureDbReady();
    const db = await getDb();
    const { token } = await context.params;
    const data = await resolveClientPortalByToken(db, token);
    return NextResponse.json({
      officeName: data.officeName,
      company: data.company,
      activePeriod: data.activePeriod,
      simpleHealth: data.simpleHealth,
      upcomingObligations: data.upcomingObligations,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    await ensureDbReady();
    const db = await getDb();
    const { token } = await context.params;
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ValidationError("Seleccione uma fotografia ou PDF do documento.");
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadDocumentViaClientPortal(db, token, {
      filename: file.name,
      mimeType: file.type || "application/pdf",
      buffer: buf,
    });
    return NextResponse.json(
      {
        uploaded: {
          id: uploaded.file.id,
          filename: uploaded.file.filename,
          ocrConfidence: uploaded.file.ocrConfidence,
          ocrStatus: uploaded.file.ocrStatus,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
