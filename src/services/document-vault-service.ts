import crypto from "crypto";
import { and, desc, eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import { companies, documentFiles, documents } from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { formatKz } from "@/lib/money";
import { recordAudit } from "./audit";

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

export interface ExtractedInvoiceFields {
  supplierNif: { value: string | null; confidence: number };
  supplierName: { value: string | null; confidence: number };
  invoiceNumber: { value: string | null; confidence: number };
  series: { value: string | null; confidence: number };
  issueDate: { value: string | null; confidence: number };
  baseMinor: { value: number | null; confidence: number };
  vatRatePct: { value: number | null; confidence: number };
  vatMinor: { value: number | null; confidence: number };
  totalMinor: { value: number | null; confidence: number };
  suggestedWithholding: string | null;
  arithmeticMismatch: boolean;
  arithmeticNote: string;
  overallConfidence: number;
  extractionMethod: "QR_AGT" | "TEXT_PARSER" | "FILENAME_HEURISTIC";
  fieldsNeedingReview: string[];
}

function parseKzNumberToMinor(raw: string): number | null {
  const clean = raw.replace(/\s+/g, "").replace(/\.(?=\d{3}(?:[,.]|$))/g, "").replace(",", ".");
  const n = Number(clean);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/**
 * Extrai campos estruturados de facturas angolanas a partir de QR Code (formato AGT/AT),
 * texto embebido em PDF/TXT ou nome de ficheiro. Nunca inventa valores ausentes:
 * campos não detectados retornam `null` com aviso explícito de revisão.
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

  // 1. Tenta QR Code estruturado A:NIF*B:NIF_CLI*...*F:AAAAMMDD*G:DOC*N:IVA*O:TOTAL
  const qrMatch = rawText.match(/A:([0-9A-Z]{9,14})\*[^\r\n]{10,400}/);
  let supplierNif: string | null = null;
  let supplierName: string | null = null;
  let invoiceNumber: string | null = null;
  let series: string | null = null;
  let issueDate: string | null = null;
  let baseMinor: number | null = null;
  let vatMinor: number | null = null;
  let totalMinor: number | null = null;
  let vatRatePct: number | null = null;
  let method: "QR_AGT" | "TEXT_PARSER" | "FILENAME_HEURISTIC" = "FILENAME_HEURISTIC";

  if (qrMatch) {
    method = "QR_AGT";
    const pairs = Object.fromEntries(
      qrMatch[0]
        .split("*")
        .map((seg) => {
          const idx = seg.indexOf(":");
          return idx > 0 ? [seg.slice(0, idx), seg.slice(idx + 1)] : ["", ""];
        })
        .filter(([k]) => Boolean(k))
    );
    supplierNif = pairs.A ?? null;
    invoiceNumber = pairs.G ?? null;
    if (invoiceNumber) {
      series = invoiceNumber.split("/")[0]?.trim() ?? null;
    }
    if (pairs.F && /^\d{8}$/.test(pairs.F)) {
      issueDate = `${pairs.F.slice(0, 4)}-${pairs.F.slice(4, 6)}-${pairs.F.slice(6, 8)}`;
    }
    if (pairs.N) vatMinor = parseKzNumberToMinor(pairs.N);
    if (pairs.O) totalMinor = parseKzNumberToMinor(pairs.O);
    if (totalMinor !== null && vatMinor !== null) {
      baseMinor = Math.max(0, totalMinor - vatMinor);
    }
  } else {
    // 2. Extracção textual determinística (PDF text stream ou ficheiro texto)
    const searchable = `${rawText.slice(0, 60_000)}\n${filename}`;
    const nifM = searchable.match(/(?:NIF|CONTRIBUINTE)[^0-9A-Z]{0,8}(5\d{9}|\d{9}[A-Z]{2}\d{3})/i);
    if (nifM) {
      supplierNif = nifM[1].toUpperCase();
      method = "TEXT_PARSER";
    }
    const supM = searchable.match(/(?:FORNECEDOR|EMITENTE|RAZAO SOCIAL|DENOMINACAO)[:\s]+([A-Za-zÀ-ÿ0-9.,&\-\s]{3,70})/i);
    if (supM) {
      supplierName = supM[1].trim().split(/[\r\n]/)[0].trim();
      method = "TEXT_PARSER";
    }
    const docM = searchable.match(/\b((?:FT|FR|FA|NC|ND|VD|REC)\s?[A-Z0-9]{0,6}\/?\d{1,8})\b/i);
    if (docM) {
      invoiceNumber = docM[1].trim().toUpperCase();
      series = invoiceNumber.split("/")[0]?.trim() ?? null;
      method = "TEXT_PARSER";
    }
    const dateIso = searchable.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    const datePt = searchable.match(/\b(\d{2})\/(\d{2})\/(20\d{2})\b/);
    if (dateIso) issueDate = dateIso[1];
    else if (datePt) issueDate = `${datePt[3]}-${datePt[2]}-${datePt[1]}`;

    const baseM = searchable.match(/(?:BASE\s*TRIBUT[AÁ]VEL|SUBTOTAL|VALOR\s*L[IÍ]QUIDO|INCID[EÊ]NCIA)[:\s]*([0-9.,\s]+)(?:\s*(?:KZ|AOA))?/i);
    const vatM = searchable.match(/(?:IVA\s*(?:\(?(14|7|5|1|0)%\)?)?)[:\s]+([0-9.,\s]+)(?:\s*(?:KZ|AOA))?/i);
    const totM = searchable.match(/(?:TOTAL\s*(?:A\s*PAGAR|GERAL|FACTURA|DOCUMENTO)?)[:\s]+([0-9.,\s]+)(?:\s*(?:KZ|AOA))?/i);

    if (baseM) baseMinor = parseKzNumberToMinor(baseM[1]);
    if (vatM) {
      if (vatM[1]) vatRatePct = Number(vatM[1]);
      vatMinor = parseKzNumberToMinor(vatM[2]);
    }
    if (totM) totalMinor = parseKzNumberToMinor(totM[1]);
    if (baseMinor !== null || vatMinor !== null || totalMinor !== null) {
      method = "TEXT_PARSER";
    }
  }

  if (vatRatePct === null && baseMinor && baseMinor > 0 && vatMinor !== null) {
    const inferred = Math.round((vatMinor / baseMinor) * 100);
    if ([0, 1, 5, 7, 14].includes(inferred)) vatRatePct = inferred;
  }

  let arithmeticMismatch = false;
  let arithmeticNote = "Sem divergência aritmética detectada.";
  if (baseMinor !== null && vatMinor !== null && totalMinor !== null) {
    const diff = Math.abs(baseMinor + vatMinor - totalMinor);
    if (diff > 100) {
      arithmeticMismatch = true;
      arithmeticNote = `Divergência aritmética: Base (${formatKz(baseMinor)}) + IVA (${formatKz(vatMinor)}) = ${formatKz(baseMinor + vatMinor)}, diferente do Total (${formatKz(totalMinor)}).`;
    }
  }

  const isServiceHint = /SERVI[CÇ]O|CONSULTORIA|HONOR[AÁ]RIO|MANUTEN[CÇ][AÃ]O|AUDITORIA/i.test(
    rawText.slice(0, 15_000) + " " + filename
  );
  const suggestedWithholding =
    isServiceHint && (baseMinor ?? totalMinor ?? 0) >= 2_000_000
      ? "Possível retenção II 6,5% (serviço ≥ 20.000 Kz) — confirme enquadramento legal."
      : null;

  const baseConf = method === "QR_AGT" ? 96 : method === "TEXT_PARSER" ? 82 : 35;
  const fieldConf = (v: unknown) => (v !== null && v !== "" ? baseConf : 0);

  const fieldsNeedingReview: string[] = [];
  if (!supplierNif) fieldsNeedingReview.push("NIF do fornecedor");
  if (!invoiceNumber) fieldsNeedingReview.push("N.º da factura");
  if (!issueDate) fieldsNeedingReview.push("Data de emissão");
  if (totalMinor === null) fieldsNeedingReview.push("Valor total");
  if (arithmeticMismatch) fieldsNeedingReview.push("Divergência aritmética Base+IVA≠Total");

  const populatedCount = [supplierNif, invoiceNumber, issueDate, totalMinor].filter(
    (v) => v !== null
  ).length;
  const overallConfidence = Math.round((populatedCount / 4) * baseConf);

  return {
    supplierNif: { value: supplierNif, confidence: fieldConf(supplierNif) },
    supplierName: { value: supplierName, confidence: fieldConf(supplierName) },
    invoiceNumber: { value: invoiceNumber, confidence: fieldConf(invoiceNumber) },
    series: { value: series, confidence: fieldConf(series) },
    issueDate: { value: issueDate, confidence: fieldConf(issueDate) },
    baseMinor: { value: baseMinor, confidence: fieldConf(baseMinor) },
    vatRatePct: { value: vatRatePct, confidence: fieldConf(vatRatePct) },
    vatMinor: { value: vatMinor, confidence: fieldConf(vatMinor) },
    totalMinor: { value: totalMinor, confidence: fieldConf(totalMinor) },
    suggestedWithholding,
    arithmeticMismatch,
    arithmeticNote,
    overallConfidence,
    extractionMethod: method,
    fieldsNeedingReview,
  };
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
    filename: string;
    mimeType: string;
    buffer: Buffer;
    ingestionChannel?: "WEB_UPLOAD" | "EMAIL_INBOX" | "WHATSAPP" | "CLIENT_PORTAL";
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "carregar ficheiros para o arquivo digital");
  await assertCompanyAccess(db, ctx, input.companyId);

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
  const extracted = extractInvoiceMetadataFromBuffer(input.buffer, input.filename, mime);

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

  return {
    file: {
      id: saved.id,
      companyId: saved.companyId,
      documentId: saved.documentId,
      filename: saved.filename,
      mimeType: saved.mimeType,
      sizeBytes: saved.sizeBytes,
      sha256: saved.sha256,
      ingestionChannel: saved.ingestionChannel,
      ocrStatus: saved.ocrStatus,
      ocrConfidence: saved.ocrConfidence,
      ocrExtracted: extracted,
      semanticDuplicateOfId: saved.semanticDuplicateOfId,
      semanticDuplicateReason: saved.semanticDuplicateReason,
      signedUrl: signed.signedUrl,
      createdAt: saved.createdAt,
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

  return {
    inboxEmail,
    files: rows.map((r) => ({
      ...r,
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
