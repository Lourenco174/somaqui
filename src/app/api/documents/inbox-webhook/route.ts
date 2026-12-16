import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { ensureDbReady, getDb } from "@/db";
import { companies, workspaces } from "@/db/schema";
import type { AuthContext } from "@/lib/auth";
import { ConflictError, ForbiddenError, handleApiError, NotFoundError, ValidationError } from "@/lib/errors";
import { uploadDocumentFileToPrivateVault } from "@/services/document-vault-service";

function verifyWebhookSecret(req: NextRequest, envKey: string): void {
  const expected = process.env[envKey]?.trim();
  if (!expected) {
    throw new ForbiddenError(
      `Webhook não configurado neste ambiente (${envKey} ausente nas variáveis de ambiente).`
    );
  }
  const provided =
    req.headers.get("x-somaqui-webhook-secret")?.trim() ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";
  const a = Buffer.from(expected, "utf-8");
  const b = Buffer.from(provided, "utf-8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new ForbiddenError("Assinatura / segredo de webhook inválido.");
  }
}

/**
 * Webhook autenticado de entrada de documentos por e-mail único da empresa
 * (ex.: empresa-5401234567@inbox.somaqui.ao).
 * Recebe anexos em base64 (compatível com Postmark, SendGrid, Resend, Mailgun) e arquiva
 * com encriptação AES-256-GCM + extracção OCR/QR + detecção semântica de duplicados.
 */
export async function POST(req: NextRequest) {
  try {
    verifyWebhookSecret(req, "SOMAQUI_INBOX_WEBHOOK_SECRET");
    await ensureDbReady();
    const db = await getDb();
    const body = await req.json();

    const toAddress = String(body.to ?? body.recipient ?? "").trim().toLowerCase();
    if (!toAddress) throw new ValidationError("Destinatário de e-mail ausente.");

    const nifMatch = toAddress.match(/empresa-([a-z0-9]+)@/i);
    const extractedNif = nifMatch?.[1]?.toUpperCase() ?? "";

    // 1. Preferir correspondência exacta por inboxEmailAlias (única por empresa activa)
    let matches = await db
      .select()
      .from(companies)
      .where(and(eq(companies.inboxEmailAlias, toAddress), eq(companies.status, "ACTIVE")));

    // 2. Fallback por NIF apenas se não houver ambiguidade entre escritórios distintos
    if (matches.length === 0 && extractedNif) {
      matches = await db
        .select()
        .from(companies)
        .where(
          and(
            eq(companies.nif, extractedNif),
            eq(companies.status, "ACTIVE"),
            eq(companies.isDemo, false)
          )
        );
      if (matches.length === 0) {
        matches = await db
          .select()
          .from(companies)
          .where(and(eq(companies.nif, extractedNif), eq(companies.status, "ACTIVE")));
      }
    }

    if (matches.length === 0) {
      throw new NotFoundError(`Nenhuma empresa activa associada ao endereço ${toAddress}.`);
    }
    if (matches.length > 1) {
      throw new ConflictError(
        `Endereço ${toAddress} corresponde a múltiplas empresas. Configure um inboxEmailAlias único na ficha da empresa para garantir o isolamento multi-tenant.`
      );
    }
    const company = matches[0];
    const [workspace] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, company.workspaceId))
      .limit(1);
    if (!workspace) throw new NotFoundError("Escritório não encontrado.");

    const attachments: Array<{ filename: string; mimeType?: string; contentBase64: string }> =
      Array.isArray(body.attachments) ? body.attachments : [];
    if (attachments.length === 0) {
      throw new ValidationError("O e-mail recebido não contém anexos para arquivar.");
    }

    const systemCtx: AuthContext = {
      user: {
        id: company.createdBy ?? "00000000-0000-0000-0000-000000000000",
        name: `Inbox E-mail (${String(body.from ?? "externo").slice(0, 60)})`,
        email: String(body.from ?? "inbox@somaqui.ao"),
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
      sessionId: `inbox-${Date.now()}`,
    };

    const ingested = [];
    for (const att of attachments.slice(0, 20)) {
      const buf = Buffer.from(att.contentBase64, "base64");
      const res = await uploadDocumentFileToPrivateVault(db, systemCtx, {
        companyId: company.id,
        filename: att.filename || "anexo-email.pdf",
        mimeType: att.mimeType || "application/pdf",
        buffer: buf,
        ingestionChannel: "EMAIL_INBOX",
      });
      ingested.push({
        id: res.file.id,
        filename: res.file.filename,
        ocrConfidence: res.file.ocrConfidence,
        semanticDuplicateOfId: res.file.semanticDuplicateOfId,
      });
    }

    return NextResponse.json(
      { ok: true, companyId: company.id, ingestedCount: ingested.length, ingested },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
