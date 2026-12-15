import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { ensureDbReady, getDb } from "@/db";
import { clientPortalLinks, companies, workspaces } from "@/db/schema";
import type { AuthContext } from "@/lib/auth";
import { ForbiddenError, handleApiError, NotFoundError, ValidationError } from "@/lib/errors";
import { uploadDocumentFileToPrivateVault } from "@/services/document-vault-service";

/**
 * Webhook autenticado para integração WhatsApp Business (envio de fotos/PDFs de recibos
 * directamente para o cofre encriptado da empresa associada ao número de WhatsApp autorizado).
 */
export async function POST(req: NextRequest) {
  try {
    const expected = process.env.SOMAQUI_WHATSAPP_WEBHOOK_SECRET?.trim();
    if (!expected) {
      throw new ForbiddenError(
        "Webhook WhatsApp Business não configurado (defina SOMAQUI_WHATSAPP_WEBHOOK_SECRET)."
      );
    }
    const provided = req.headers.get("x-somaqui-whatsapp-secret")?.trim() || "";
    const a = Buffer.from(expected, "utf-8");
    const b = Buffer.from(provided, "utf-8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new ForbiddenError("Assinatura do webhook WhatsApp inválida.");
    }

    await ensureDbReady();
    const db = await getDb();
    const body = await req.json();
    const phone = String(body.fromPhone ?? "").replace(/[^\d+]/g, "");
    const contentBase64 = String(body.contentBase64 ?? "");
    const filename = String(body.filename ?? `whatsapp-recibo-${Date.now()}.jpg`);
    const mimeType = String(body.mimeType ?? "image/jpeg");

    if (!phone || !contentBase64) {
      throw new ValidationError("Indique fromPhone e contentBase64 do documento.");
    }

    const [portalLink] = await db
      .select()
      .from(clientPortalLinks)
      .where(and(eq(clientPortalLinks.whatsappPhone, phone), eq(clientPortalLinks.isActive, true)))
      .limit(1);
    if (!portalLink) {
      throw new NotFoundError(`Número WhatsApp ${phone} não associado a nenhum Portal do Cliente activo.`);
    }

    const [[company], [workspace]] = await Promise.all([
      db.select().from(companies).where(eq(companies.id, portalLink.companyId)).limit(1),
      db.select().from(workspaces).where(eq(workspaces.id, portalLink.workspaceId)).limit(1),
    ]);
    if (!company || !workspace) throw new NotFoundError("Empresa ou escritório não encontrados.");

    const waCtx: AuthContext = {
      user: {
        id: portalLink.createdBy ?? "00000000-0000-0000-0000-000000000000",
        name: `WhatsApp Cliente (${phone})`,
        email: company.contactEmail || "whatsapp@somaqui.ao",
        isPlatformAdmin: false,
      },
      workspace: {
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        defaultCurrency: workspace.defaultCurrency,
        isDemo: workspace.isDemo,
      },
      role: "TECHNICIAN",
      allCompanies: false,
      allowedCompanyIds: [company.id],
      workspaces: [],
      license: null,
      sessionId: `wa-${Date.now()}`,
    };

    const uploaded = await uploadDocumentFileToPrivateVault(db, waCtx, {
      companyId: company.id,
      filename,
      mimeType,
      buffer: Buffer.from(contentBase64, "base64"),
      ingestionChannel: "WHATSAPP",
    });

    return NextResponse.json(
      {
        ok: true,
        companyName: company.name,
        file: {
          id: uploaded.file.id,
          filename: uploaded.file.filename,
          ocrConfidence: uploaded.file.ocrConfidence,
          semanticDuplicateReason: uploaded.file.semanticDuplicateReason,
        },
        replyMessage: `Recebido no Somaqui (${company.name}): "${uploaded.file.filename}" arquivado em segurança para o seu contabilista.`,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
