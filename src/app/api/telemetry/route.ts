import { NextResponse } from "next/server";
import { z } from "zod";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import {
  getPilotTelemetrySummary,
  recordProductivityEvent,
} from "@/services/telemetry-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const days = Number(searchParams.get("days") ?? "30");
    const companyId = searchParams.get("companyId") ?? undefined;
    const summary = await getPilotTelemetrySummary(db, ctx, {
      days: Number.isFinite(days) ? days : 30,
      companyId,
    });
    return NextResponse.json(summary);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = z
      .object({
        eventType: z.enum(["DRILLDOWN_TRACED", "CLOSE_BLOCKER_RESOLVED"]),
        companyId: z.string().uuid().optional(),
        durationMs: z.number().int().nonnegative().max(3_600_000).optional(),
        itemCount: z.number().int().min(1).max(10000).optional(),
      })
      .parse(await request.json());

    if (body.companyId) {
      await assertCompanyAccess(db, ctx, body.companyId);
    }

    await recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: body.companyId ?? null,
      actorUserId: ctx.user.id,
      eventType: body.eventType,
      durationMs: body.durationMs ?? null,
      itemCount: body.itemCount ?? 1,
    });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
