import { and, desc, eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import { auditLogs } from "@/db/schema";

const SENSITIVE_KEYS = new Set([
  "password",
  "passwordHash",
  "password_hash",
  "token",
  "tokenHash",
  "token_hash",
  "secret",
  "authorization",
  "cookie",
]);

function sanitizeForAudit(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForAudit(item));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k)) continue;
      out[k] = sanitizeForAudit(v);
    }
    return out;
  }
  return value;
}

export interface RecordAuditParams {
  workspaceId: string;
  companyId?: string | null;
  actorUserId?: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  before?: unknown;
  after?: unknown;
}

export async function recordAudit(db: AppDb, params: RecordAuditParams): Promise<void> {
  await db.insert(auditLogs).values({
    workspaceId: params.workspaceId,
    companyId: params.companyId ?? null,
    actorUserId: params.actorUserId ?? null,
    actorName: params.actorName,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    summary: params.summary,
    beforeJson: params.before !== undefined ? sanitizeForAudit(params.before) : null,
    afterJson: params.after !== undefined ? sanitizeForAudit(params.after) : null,
  });
}

export async function listAuditLogs(
  db: AppDb,
  workspaceId: string,
  options?: {
    companyId?: string;
    entityType?: string;
    limit?: number;
  }
) {
  const conditions = [eq(auditLogs.workspaceId, workspaceId)];
  if (options?.companyId) {
    conditions.push(eq(auditLogs.companyId, options.companyId));
  }
  if (options?.entityType) {
    conditions.push(eq(auditLogs.entityType, options.entityType));
  }

  return db
    .select()
    .from(auditLogs)
    .where(and(...conditions))
    .orderBy(desc(auditLogs.createdAt))
    .limit(options?.limit ?? 100);
}
