import { NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { listAuditLogs } from "@/services/audit";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") ?? undefined;
    const entityType = searchParams.get("entityType") ?? undefined;
    if (companyId) {
      await assertCompanyAccess(db, ctx, companyId);
    }
    const logs = await listAuditLogs(db, ctx.workspace.id, {
      companyId,
      entityType,
      limit: 120,
    });
    return NextResponse.json({ logs });
  } catch (err) {
    return handleApiError(err);
  }
}
