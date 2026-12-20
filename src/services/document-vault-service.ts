import crypto from "crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { AppDb } from "@/db";
import { companies, documentFiles, documents, journalEntries } from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { formatKz } from "@/lib/money";
import {
  postVaultFileToAccounting,
  type PostVaultFileResult,
} from "./accountant-autopilot-service";
import { recordAudit } from "./audit";
import {
  extractInvoiceMetadataAsync,
  parseInvoiceFieldsFromText,
  type ExtractedInvoiceFields,
} from "./document-vault-ocr";

export type { ExtractedInvoiceFields };

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain",
  "text/csv",
  "application/xml",
  "text/xml",
]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB por ficheiro

function getVaultKey(): Buffer {
  const raw =
    process.env.SOMAQUI_VAULT_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    "somaqui-dev-vault-key-change-in-production";
  return crypto.createHash("sha256").update(raw).digest();
}

export function encryptBufferAes256Gcm(plain: Buffer): {
  ivHex: string;
  tagHex: string;
  ciphertextBase64: string;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getVaultKey(), iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ivHex: iv.toString("hex"),
    tagHex: tag.toString("hex"),
    ciphertextBase64: enc.toString("base64"),
  };
}

export function decryptBufferAes256Gcm(
  ciphertextBase64: string,
  ivHex: string,
  tagHex: string
): Buffer {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getVaultKey(),
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextBase64, "base64")),
    decipher.final(),
  ]);
}

/**
 * Gera URL assinada de curta duração (HMAC-SHA256) vinculada a (fileId, workspaceId, companyId, exp).
 * Nunca expõe links públicos permanentes nem permite acesso cruzado entre escritórios.
 */
export function createSignedFileToken(params: {
  fileId: string;
  workspaceId: string;
  companyId: string;
  ttlSeconds?: number;
}): { exp: number; sig: string; signedUrl: string } {
  const exp = Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 900); // 15 min
  const payload = `${params.fileId}:${params.workspaceId}:${params.companyId}:${exp}`;
  const sig = crypto.createHmac("sha256", getVaultKey()).update(payload).digest("hex");
  return {
    exp,
    sig,
    signedUrl: `/api/documents/files/${params.fileId}/signed?exp=${exp}&sig=${sig}`,
  };
}

export function verifySignedFileToken(params: {
  fileId: string;
  workspaceId: string;
  companyId: string;
  exp: number;
  sig: string;
}): boolean {
  if (!Number.isFinite(params.exp) || params.exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const payload = `${params.fileId}:${params.workspaceId}:${params.companyId}:${params.exp}`;
  const expected = crypto.createHmac("sha256", getVaultKey()).update(payload).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(params.sig.replace(/[^0-9a-f]/gi, ""), "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Extracção síncrona rápida para textos/QR já em memória (compatibilidade com testes unitários).
 * Para ficheiros binários reais (PNG/JPG/PDF), `uploadDocumentFileToPrivateVault` usa `extractInvoiceMetadataAsync`.
 */
export function extractInvoiceMetadataFromBuffer(
  buffer: Buffer,
  filename: string,
  mimeType: string
): ExtractedInvoiceFields {
  const rawText =
    mimeType === "text/plain" || mimeType === "text/csv" || mimeType.includes("xml")
      ? buffer.toString("utf-8")
      : buffer.toString("latin1");
  return parseInvoiceFieldsFromText(rawText, filename, "FILENAME_HEURISTIC");
}

function normalizeTokens(str: string): string[] {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

/**
 * Detecção SEMÂNTICA de duplicados: mesmo fornecedor (ou NIF) + valor igual/quase igual (±0,5%)
 * + data próxima (±7 dias), mesmo quando a grafia do número de factura é diferente!
 */
export async function detectSemanticDuplicateDocument(
  db: AppDb,
  workspaceId: string,
  companyId: string,
  candidate: {
    supplierName?: string | null;
    supplierNif?: string | null;
    invoiceNumber?: string | null;
    issueDate?: string | null;
    totalMinor?: number | null;
  }
): Promise<{ duplicateOfId: string; reason: string } | null> {
  if (!candidate.totalMinor || candidate.totalMinor <= 0) return null;

  const existing = await db
    .select()
    .from(documents)
    .where(and(eq(documents.workspaceId, workspaceId), eq(documents.companyId, companyId)))
    .orderBy(desc(documents.createdAt))
    .limit(400);

  const candTokens = new Set(normalizeTokens(candidate.supplierName ?? ""));
  const candDocCompact = (candidate.invoiceNumber ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const candDateMs = candidate.issueDate ? Date.parse(`${candidate.issueDate}T00:00:00Z`) : null;

  for (const doc of existing) {
    // 1. Mesmo número compactado (ex.: "FT 2026/001" vs "FT2026-001") e mesmo valor
    const docCompact = (doc.docNumber ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    const amountClose =
      Math.abs(doc.amountMinor - candidate.totalMinor) <= Math.max(100, Math.round(candidate.totalMinor * 0.005));

    if (candDocCompact && docCompact && candDocCompact === docCompact && amountClose) {
      return {
        duplicateOfId: doc.id,
        reason: `Possível duplicado (grafia equivalente): n.º "${doc.docNumber}" com valor ${formatKz(doc.amountMinor)} em ${doc.docDate}.`,
      };
    }

    // 2. Semântico: mesmo valor (±0.5%) + data dentro de ±7 dias + fornecedor/descrição semelhante
    if (!amountClose) continue;
    if (candDateMs && doc.docDate) {
      const docMs = Date.parse(`${doc.docDate}T00:00:00Z`);
      const daysDiff = Math.abs(candDateMs - docMs) / (1000 * 60 * 60 * 24);
      if (daysDiff > 7) continue;

      const docTokens = normalizeTokens(doc.description);
      const overlap = docTokens.filter((t) => candTokens.has(t)).length;
      const nifMentioned =
        candidate.supplierNif && doc.description.toUpperCase().includes(candidate.supplierNif.toUpperCase());

      if (overlap >= 1 || nifMentioned) {
        return {
          duplicateOfId: doc.id,
          reason: `Duplicado semântico provável: mesmo valor (${formatKz(doc.amountMinor)}), data próxima (${doc.docDate}, Δ ${Math.round(daysDiff)} dia(s)) e entidade coincidente com "${doc.docNumber || doc.description}".`,
        };
      }
    }
  }
  return null;
}

export async function uploadDocumentFileToPrivateVault(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    documentId?: string | null;
    periodId?: string | null;
    filename: string;
    mimeType: string;
    buffer: Buffer;
    ingestionChannel?: "WEB_UPLOAD" | "EMAIL_INBOX" | "WHATSAPP" | "CLIENT_PORTAL";
    clientQrHint?: string | null;
    autoCreateEntry?: boolean;
    autoPostHighConfidence?: boolean;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "carregar ficheiros para o arquivo digital");
  const company = await assertCompanyAccess(db, ctx, input.companyId);

  if (input.documentId) {
    const [doc] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.id, input.documentId),
          eq(documents.companyId, input.companyId),
          eq(documents.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1);
    if (!doc) {
      throw new ValidationError("O documento associado não pertence a esta empresa.");
    }
  }

  if (input.buffer.length === 0) throw new ValidationError("Ficheiro vazio.");
  if (input.buffer.length > MAX_UPLOAD_BYTES) {
    throw new ValidationError("Ficheiro excede o limite de 10 MB.");
  }
  const mime = input.mimeType || "application/octet-stream";
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw new ValidationError(
      `Tipo de ficheiro não permitido (${mime}). Use PDF, JPG, PNG, WEBP, CSV, TXT ou XML.`
    );
  }

  const sha256 = crypto.createHash("sha256").update(input.buffer).digest("hex");
  const encrypted = encryptBufferAes256Gcm(input.buffer);
  const extracted = await extractInvoiceMetadataAsync(input.buffer, input.filename, mime, {
    ownCompanyNif: company.nif,
    clientQrHint: input.clientQrHint ?? null,
  });

  const semanticDup = await detectSemanticDuplicateDocument(db, ctx.workspace.id, input.companyId, {
    supplierName: extracted.supplierName.value,
    supplierNif: extracted.supplierNif.value,
    invoiceNumber: extracted.invoiceNumber.value,
    issueDate: extracted.issueDate.value,
    totalMinor: extracted.totalMinor.value,
  });

  const storageKey = `vault/${ctx.workspace.id}/${input.companyId}/${Date.now()}-${sha256.slice(0, 12)}`;

  const [saved] = await db
    .insert(documentFiles)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      documentId: input.documentId ?? null,
      storageDriver: "ENCRYPTED_VAULT",
      storageKey,
      filename: input.filename.slice(0, 180),
      mimeType: mime,
      sizeBytes: input.buffer.length,
      sha256,
      encryptionIv: encrypted.ivHex,
      encryptionTag: encrypted.tagHex,
      contentEncryptedBase64: encrypted.ciphertextBase64,
      ingestionChannel: input.ingestionChannel ?? "WEB_UPLOAD",
      ocrStatus:
        extracted.fieldsNeedingReview.length > 0 || extracted.arithmeticMismatch
          ? "NEEDS_REVIEW"
          : "EXTRACTED",
      ocrExtractedJson: extracted,
      ocrConfidence: extracted.overallConfidence,
      semanticDuplicateOfId: semanticDup?.duplicateOfId ?? null,
      semanticDuplicateReason: semanticDup?.reason ?? "",
      uploadedBy: ctx.user.id,
    })
    .returning();

  const signed = createSignedFileToken({
    fileId: saved.id,
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
  });

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "DOCUMENT_FILE_ARCHIVED_PRIVATE",
    entityType: "document_file",
    entityId: saved.id,
    summary: `Ficheiro "${saved.filename}" arquivado com encriptação AES-256-GCM (confiança OCR ${saved.ocrConfidence}%${semanticDup ? ", possível duplicado semântico" : ""}).`,
    after: { filename: saved.filename, sha256: saved.sha256, ocrConfidence: saved.ocrConfidence },
  });

  // Lançamento automático imediato após leitura bem-sucedida de OCR/QR (quando solicitado)
  let autoEntry: PostVaultFileResult | null = null;
  let autoEntrySkippedReason: string | null = null;
  let finalDocId = saved.documentId;
  let finalOcrStatus = saved.ocrStatus;

  if (input.autoCreateEntry && !saved.documentId) {
    if (semanticDup) {
      autoEntrySkippedReason = "Possível duplicado detectado — reveja antes de lançar.";
    } else if (extracted.arithmeticMismatch) {
      autoEntrySkippedReason = "Divergência aritmética Base+IVA≠Total — corrija antes de lançar.";
    } else if (extracted.overallConfidence < 70 || !extracted.totalMinor.value || extracted.totalMinor.value <= 0) {
      autoEntrySkippedReason = "Leitura OCR/QR incompleta (< 70% ou sem valor total) — reveja os campos.";
    } else {
      try {
        const shouldAutoPost =
          Boolean(input.autoPostHighConfidence) &&
          extracted.overallConfidence >= 90 &&
          (ctx.role === "ADMIN" || ctx.role === "ACCOUNTANT");
        autoEntry = await postVaultFileToAccounting(db, ctx, {
          fileId: saved.id,
          periodId: input.periodId ?? undefined,
          autoPost: shouldAutoPost,
        });
        finalDocId = autoEntry.documentId;
        finalOcrStatus = shouldAutoPost ? "POSTED" : "EXTRACTED";
      } catch (err) {
        autoEntrySkippedReason =
          err instanceof Error ? err.message : "Não foi possível gerar o lançamento automaticamente.";
      }
    }
  }

  return {
    file: {
      id: saved.id,
      companyId: saved.companyId,
      documentId: finalDocId,
      filename: saved.filename,
      mimeType: saved.mimeType,
      sizeBytes: saved.sizeBytes,
      sha256: saved.sha256,
      ingestionChannel: saved.ingestionChannel,
      ocrStatus: finalOcrStatus,
      ocrConfidence: saved.ocrConfidence,
      ocrExtracted: extracted,
      ocrExtractedJson: extracted,
      semanticDuplicateOfId: saved.semanticDuplicateOfId,
      semanticDuplicateReason: saved.semanticDuplicateReason,
      signedUrl: signed.signedUrl,
      createdAt: saved.createdAt,
      linkedEntry: autoEntry
        ? {
            id: autoEntry.entryId,
            entryNumber: autoEntry.entryNumber,
            status: autoEntry.status,
          }
        : null,
      autoEntry,
      autoEntrySkippedReason,
    },
  };
}

export async function reprocessVaultFileOcr(
  db: AppDb,
  ctx: AuthContext,
  fileId: string
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "reprocessar OCR/QR de ficheiros");
  const [row] = await db
    .select()
    .from(documentFiles)
    .where(and(eq(documentFiles.id, fileId), eq(documentFiles.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!row) throw new NotFoundError("Ficheiro não encontrado.");
  const company = await assertCompanyAccess(db, ctx, row.companyId);

  const plain = decryptBufferAes256Gcm(
    row.contentEncryptedBase64,
    row.encryptionIv,
    row.encryptionTag
  );
  const extracted = await extractInvoiceMetadataAsync(plain, row.filename, row.mimeType, {
    ownCompanyNif: company.nif,
  });

  const semanticDup = await detectSemanticDuplicateDocument(db, ctx.workspace.id, row.companyId, {
    supplierName: extracted.supplierName.value,
    supplierNif: extracted.supplierNif.value,
    invoiceNumber: extracted.invoiceNumber.value,
    issueDate: extracted.issueDate.value,
    totalMinor: extracted.totalMinor.value,
  });

  const nextOcrStatus = row.documentId
    ? row.ocrStatus
    : extracted.fieldsNeedingReview.length > 0 || extracted.arithmeticMismatch
    ? "NEEDS_REVIEW"
    : "EXTRACTED";

  const [updated] = await db
    .update(documentFiles)
    .set({
      ocrStatus: nextOcrStatus,
      ocrExtractedJson: extracted,
      ocrConfidence: extracted.overallConfidence,
      semanticDuplicateOfId: semanticDup?.duplicateOfId ?? null,
      semanticDuplicateReason: semanticDup?.reason ?? "",
    })
    .where(eq(documentFiles.id, row.id))
    .returning();

  return {
    file: {
      id: updated.id,
      companyId: updated.companyId,
      documentId: updated.documentId,
      filename: updated.filename,
      mimeType: updated.mimeType,
      sizeBytes: updated.sizeBytes,
      sha256: updated.sha256,
      ingestionChannel: updated.ingestionChannel,
      ocrStatus: updated.ocrStatus,
      ocrConfidence: updated.ocrConfidence,
      ocrExtracted: extracted,
      ocrExtractedJson: extracted,
      semanticDuplicateOfId: updated.semanticDuplicateOfId,
      semanticDuplicateReason: updated.semanticDuplicateReason,
      signedUrl: createSignedFileToken({
        fileId: updated.id,
        workspaceId: ctx.workspace.id,
        companyId: updated.companyId,
      }).signedUrl,
      createdAt: updated.createdAt,
    },
  };
}

export async function updateVaultFileExtractedFields(
  db: AppDb,
  ctx: AuthContext,
  input: {
    fileId: string;
    fields: {
      supplierName?: string | null;
      supplierNif?: string | null;
      invoiceNumber?: string | null;
      issueDate?: string | null;
      baseMinor?: number | null;
      vatRatePct?: number | null;
      vatMinor?: number | null;
      totalMinor?: number | null;
    };
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "corrigir campos extraídos por OCR/QR");
  const [row] = await db
    .select()
    .from(documentFiles)
    .where(and(eq(documentFiles.id, input.fileId), eq(documentFiles.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!row) throw new NotFoundError("Ficheiro não encontrado.");
  await assertCompanyAccess(db, ctx, row.companyId);

  const prev = (row.ocrExtractedJson ?? {}) as ExtractedInvoiceFields;
  const f = input.fields;

  const setField = <T,>(next: T | undefined, current: { value: T | null; confidence: number } | undefined) => {
    if (next === undefined) return current ?? { value: null, confidence: 0 };
    if (next === null || (typeof next === "string" && !next.trim())) {
      return { value: null, confidence: 0 };
    }
    return {
      value: (typeof next === "string" ? next.trim() : next) as T,
      confidence: 100,
    };
  };

  const supplierName = setField(f.supplierName, prev.supplierName);
  const supplierNif = setField(
    f.supplierNif !== undefined ? (f.supplierNif ? f.supplierNif.toUpperCase() : null) : undefined,
    prev.supplierNif
  );
  const invoiceNumber = setField(
    f.invoiceNumber !== undefined ? (f.invoiceNumber ? f.invoiceNumber.toUpperCase() : null) : undefined,
    prev.invoiceNumber
  );
  const issueDate = setField(f.issueDate, prev.issueDate);
  const vatRatePct = setField(f.vatRatePct, prev.vatRatePct);

  let baseMinor = setField(f.baseMinor, prev.baseMinor);
  let vatMinor = setField(f.vatMinor, prev.vatMinor);
  let totalMinor = setField(f.totalMinor, prev.totalMinor);

  if (baseMinor.value === null && totalMinor.value !== null && vatMinor.value !== null && totalMinor.value >= vatMinor.value) {
    baseMinor = { value: totalMinor.value - vatMinor.value, confidence: 100 };
  } else if (totalMinor.value === null && baseMinor.value !== null && vatMinor.value !== null) {
    totalMinor = { value: baseMinor.value + vatMinor.value, confidence: 100 };
  }

  let arithmeticMismatch = false;
  let arithmeticNote = "Sem divergência aritmética detectada.";
  if (baseMinor.value !== null && vatMinor.value !== null && totalMinor.value !== null) {
    const diff = Math.abs(baseMinor.value + vatMinor.value - totalMinor.value);
    if (diff > 100) {
      arithmeticMismatch = true;
      arithmeticNote = `Divergência aritmética: Base (${formatKz(baseMinor.value)}) + IVA (${formatKz(
        vatMinor.value
      )}) = ${formatKz(baseMinor.value + vatMinor.value)}, diferente do Total (${formatKz(totalMinor.value)}).`;
    }
  }

  const fieldsNeedingReview: string[] = [];
  if (!supplierNif.value) fieldsNeedingReview.push("NIF do fornecedor");
  if (!invoiceNumber.value) fieldsNeedingReview.push("N.º da factura");
  if (!issueDate.value) fieldsNeedingReview.push("Data de emissão");
  if (totalMinor.value === null) fieldsNeedingReview.push("Valor total");
  if (arithmeticMismatch) fieldsNeedingReview.push("Divergência aritmética Base+IVA≠Total");

  const populated = [supplierNif.value, invoiceNumber.value, issueDate.value, totalMinor.value].filter(
    (v) => v !== null
  ).length;
  const overallConfidence = Math.round((populated / 4) * 100);

  const merged: ExtractedInvoiceFields = {
    ...prev,
    supplierName,
    supplierNif,
    invoiceNumber,
    issueDate,
    baseMinor,
    vatRatePct,
    vatMinor,
    totalMinor,
    arithmeticMismatch,
    arithmeticNote,
    overallConfidence,
    fieldsNeedingReview,
  };

  const nextStatus = row.documentId
    ? row.ocrStatus
    : fieldsNeedingReview.length > 0 || arithmeticMismatch
    ? "NEEDS_REVIEW"
    : "EXTRACTED";

  const [updated] = await db
    .update(documentFiles)
    .set({
      ocrStatus: nextStatus,
      ocrExtractedJson: merged,
      ocrConfidence: overallConfidence,
    })
    .where(eq(documentFiles.id, row.id))
    .returning();

  return {
    file: {
      id: updated.id,
      companyId: updated.companyId,
      documentId: updated.documentId,
      filename: updated.filename,
      mimeType: updated.mimeType,
      sizeBytes: updated.sizeBytes,
      sha256: updated.sha256,
      ingestionChannel: updated.ingestionChannel,
      ocrStatus: updated.ocrStatus,
      ocrConfidence: updated.ocrConfidence,
      ocrExtracted: merged,
      ocrExtractedJson: merged,
      semanticDuplicateOfId: updated.semanticDuplicateOfId,
      semanticDuplicateReason: updated.semanticDuplicateReason,
      signedUrl: createSignedFileToken({
        fileId: updated.id,
        workspaceId: ctx.workspace.id,
        companyId: updated.companyId,
      }).signedUrl,
      createdAt: updated.createdAt,
    },
  };
}

export async function listPrivateDocumentFiles(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const [company] = await db
    .select({ id: companies.id, nif: companies.nif, inboxEmailAlias: companies.inboxEmailAlias })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);

  const rows = await db
    .select({
      id: documentFiles.id,
      companyId: documentFiles.companyId,
      documentId: documentFiles.documentId,
      filename: documentFiles.filename,
      mimeType: documentFiles.mimeType,
      sizeBytes: documentFiles.sizeBytes,
      sha256: documentFiles.sha256,
      ingestionChannel: documentFiles.ingestionChannel,
      ocrStatus: documentFiles.ocrStatus,
      ocrConfidence: documentFiles.ocrConfidence,
      ocrExtractedJson: documentFiles.ocrExtractedJson,
      semanticDuplicateOfId: documentFiles.semanticDuplicateOfId,
      semanticDuplicateReason: documentFiles.semanticDuplicateReason,
      createdAt: documentFiles.createdAt,
    })
    .from(documentFiles)
    .where(and(eq(documentFiles.workspaceId, ctx.workspace.id), eq(documentFiles.companyId, companyId)))
    .orderBy(desc(documentFiles.createdAt))
    .limit(100);

  const inboxEmail =
    company?.inboxEmailAlias?.trim() ||
    (company ? `empresa-${company.nif.toLowerCase()}@inbox.somaqui.ao` : "");

  const docIds = rows.map((r) => r.documentId).filter((id): id is string => Boolean(id));
  const entryByDocId = new Map<string, { id: string; entryNumber: number; status: string }>();
  if (docIds.length > 0) {
    const linkedEntries = await db
      .select({
        id: journalEntries.id,
        sourceDocumentId: journalEntries.sourceDocumentId,
        entryNumber: journalEntries.entryNumber,
        status: journalEntries.status,
      })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, companyId),
          inArray(journalEntries.sourceDocumentId, docIds)
        )
      );
    for (const e of linkedEntries) {
      if (e.sourceDocumentId && !entryByDocId.has(e.sourceDocumentId)) {
        entryByDocId.set(e.sourceDocumentId, {
          id: e.id,
          entryNumber: e.entryNumber,
          status: e.status,
        });
      }
    }
  }

  return {
    inboxEmail,
    files: rows.map((r) => ({
      ...r,
      linkedEntry: r.documentId ? entryByDocId.get(r.documentId) ?? null : null,
      signedUrl: createSignedFileToken({
        fileId: r.id,
        workspaceId: ctx.workspace.id,
        companyId: r.companyId,
      }).signedUrl,
    })),
  };
}

export async function readDecryptedPrivateFile(
  db: AppDb,
  ctx: AuthContext,
  params: { fileId: string; exp: number; sig: string }
) {
  const [row] = await db
    .select()
    .from(documentFiles)
    .where(and(eq(documentFiles.id, params.fileId), eq(documentFiles.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!row) throw new NotFoundError("Ficheiro não encontrado ou sem permissão.");
  await assertCompanyAccess(db, ctx, row.companyId);

  const valid = verifySignedFileToken({
    fileId: row.id,
    workspaceId: ctx.workspace.id,
    companyId: row.companyId,
    exp: params.exp,
    sig: params.sig,
  });
  if (!valid) {
    throw new ForbiddenError("Link assinado inválido ou expirado. Recarregue a página para obter um novo link.");
  }

  const buffer = decryptBufferAes256Gcm(
    row.contentEncryptedBase64,
    row.encryptionIv,
    row.encryptionTag
  );

  return {
    filename: row.filename,
    mimeType: row.mimeType,
    buffer,
  };
}
