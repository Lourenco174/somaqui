import { and, desc, eq, gte, inArray } from "drizzle-orm";
import type { AppDb } from "@/db";
import { productivityEvents } from "@/db/schema";
import { assertCompanyAccess, getAccessibleCompanyIds, type AuthContext } from "@/lib/auth";

export type ProductivityEventType =
  | "DOC_BATCH_IMPORTED"
  | "SUGGESTION_GENERATED"
  | "SUGGESTION_ACCEPTED"
  | "SUGGESTION_EDITED"
  | "SUGGESTION_REJECTED"
  | "BANK_RECONCILED"
  | "DRILLDOWN_TRACED"
  | "CLOSE_BLOCKER_RESOLVED"
  | "ENTRY_REVERSED"
  | "DUPLICATE_CAUGHT"
  | "MIGRATION_COMPLETED"
  | "SAFT_AO_EXPORTED"
  | "OCR_AUTO_ENTRY_CREATED";

const ALLOWED_META_KEYS = new Set([
  "riskLevel",
  "matchStatus",
  "importKind",
  "errorCount",
  "duplicateCount",
  "matchedCount",
  "unmatchedCount",
  "discrepancyCount",
  "decision",
  "basis",
  "extractionMethod",
  "classificationSource",
  "autoPosted",
]);

function sanitizeTelemetryMeta(raw?: Record<string, unknown>): Record<string, unknown> {
  if (!raw) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!ALLOWED_META_KEYS.has(k)) continue;
    if (typeof v === "number" || typeof v === "boolean") clean[k] = v;
    else if (typeof v === "string") clean[k] = v.slice(0, 48);
  }
  return clean;
}

/**
 * Regista telemetria de produtividade estritamente sem dados sensíveis, NIFs,
 * descrições comerciais ou valores financeiros — apenas contadores e durações para pilotos.
 */
export async function recordProductivityEvent(
  db: AppDb,
  params: {
    workspaceId: string;
    companyId?: string | null;
    actorUserId?: string | null;
    eventType: ProductivityEventType;
    durationMs?: number | null;
    itemCount?: number;
    outcome?: "SUCCESS" | "PARTIAL" | "ERROR" | "REJECTED";
    metadata?: Record<string, unknown>;
  }
) {
  await db.insert(productivityEvents).values({
    workspaceId: params.workspaceId,
    companyId: params.companyId ?? null,
    actorUserId: params.actorUserId ?? null,
    eventType: params.eventType,
    durationMs:
      params.durationMs !== undefined && params.durationMs !== null
        ? Math.max(0, Math.round(params.durationMs))
        : null,
    itemCount: Math.max(0, Math.round(params.itemCount ?? 1)),
    outcome: params.outcome ?? "SUCCESS",
    metadataJson: sanitizeTelemetryMeta(params.metadata),
  });
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round(nums.reduce((s, n) => s + n, 0) / nums.length);
}

/**
 * Gera relatório de telemetria real observada no escritório/piloto (sem fabricar poupanças).
 */
export async function getPilotTelemetrySummary(
  db: AppDb,
  ctx: AuthContext,
  opts?: { days?: number; companyId?: string }
) {
  const days = Math.min(Math.max(opts?.days ?? 30, 1), 365);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const conditions = [
    eq(productivityEvents.workspaceId, ctx.workspace.id),
    gte(productivityEvents.createdAt, since),
  ];

  if (opts?.companyId) {
    await assertCompanyAccess(db, ctx, opts.companyId);
    conditions.push(eq(productivityEvents.companyId, opts.companyId));
  } else if (!ctx.allCompanies && ctx.role !== "ADMIN") {
    const accessibleIds = await getAccessibleCompanyIds(db, ctx);
    if (accessibleIds.length === 0) {
      return {
        windowDays: days,
        sinceIso: since.toISOString(),
        sample: { totalEvents: 0, companiesObserved: 0, activeUsersObserved: 0 },
        metrics: {
          batchImportAvgMs: null,
          batchDocumentsProcessed: 0,
          bankReconciliationAvgMs: null,
          bankLinesProcessed: 0,
          drilldownAvgMs: null,
          closeBlockersResolved: 0,
          suggestionsReviewed: 0,
          suggestionAcceptanceRatePct: null,
          suggestionRejectionRatePct: null,
          duplicatesCaught: 0,
          reversalsRecorded: 0,
          saftExportsCount: 0,
        },
        methodologyNote:
          "Métricas calculadas exclusivamente a partir de eventos operacionais medidos nas empresas autorizadas.",
      };
    }
    conditions.push(inArray(productivityEvents.companyId, accessibleIds));
  }

  const events = await db
    .select()
    .from(productivityEvents)
    .where(and(...conditions))
    .orderBy(desc(productivityEvents.createdAt))
    .limit(5000);

  const byType = new Map<string, typeof events>();
  const companyIds = new Set<string>();
  const actorIds = new Set<string>();

  for (const e of events) {
    const arr = byType.get(e.eventType) ?? [];
    arr.push(e);
    byType.set(e.eventType, arr);
    if (e.companyId) companyIds.add(e.companyId);
    if (e.actorUserId) actorIds.add(e.actorUserId);
  }

  const durationsOf = (t: ProductivityEventType) =>
    (byType.get(t) ?? [])
      .map((e) => e.durationMs)
      .filter((d): d is number => typeof d === "number" && d >= 0);

  const sumItems = (t: ProductivityEventType) =>
    (byType.get(t) ?? []).reduce((s, e) => s + (e.itemCount ?? 0), 0);

  const accepted = sumItems("SUGGESTION_ACCEPTED");
  const edited = sumItems("SUGGESTION_EDITED");
  const rejected = sumItems("SUGGESTION_REJECTED");
  const totalReviewedSuggestions = accepted + edited + rejected;

  return {
    windowDays: days,
    sinceIso: since.toISOString(),
    sample: {
      totalEvents: events.length,
      companiesObserved: companyIds.size,
      activeUsersObserved: actorIds.size,
    },
    metrics: {
      batchImportAvgMs: avg(durationsOf("DOC_BATCH_IMPORTED")),
      batchDocumentsProcessed: sumItems("DOC_BATCH_IMPORTED"),
      bankReconciliationAvgMs: avg(durationsOf("BANK_RECONCILED")),
      bankLinesProcessed: sumItems("BANK_RECONCILED"),
      drilldownAvgMs: avg(durationsOf("DRILLDOWN_TRACED")),
      closeBlockersResolved: sumItems("CLOSE_BLOCKER_RESOLVED"),
      suggestionsReviewed: totalReviewedSuggestions,
      suggestionAcceptanceRatePct:
        totalReviewedSuggestions > 0
          ? Math.round(((accepted + edited) / totalReviewedSuggestions) * 1000) / 10
          : null,
      suggestionRejectionRatePct:
        totalReviewedSuggestions > 0
          ? Math.round((rejected / totalReviewedSuggestions) * 1000) / 10
          : null,
      duplicatesCaught: sumItems("DUPLICATE_CAUGHT"),
      reversalsRecorded: sumItems("ENTRY_REVERSED"),
      saftExportsCount: (byType.get("SAFT_AO_EXPORTED") ?? []).length,
    },
    methodologyNote:
      "Métricas calculadas exclusivamente a partir de eventos operacionais medidos neste escritório, sem dados sensíveis de clientes. Qualquer comparação de ganho de tempo exige linha de base antes/depois documentada em piloto comparável.",
  };
}
