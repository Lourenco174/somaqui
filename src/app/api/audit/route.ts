import { NextResponse } from "next/server";
import { assertCompanyAccess, getAccessibleCompanyIds, requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { listAuditLogs } from "@/services/audit";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") ?? undefined;
    const entityType = searchParams.get("entityType") ?? undefined;
    let allowedCompanyIds: string[] | undefined;
    let includeWorkspaceLevel = true;

    if (companyId) {
      await assertCompanyAccess(db, ctx, companyId);
    } else if (!ctx.allCompanies && ctx.role !== "ADMIN") {
      // Utilizadores restritos a empresas específicas nunca podem ler registos de outras empresas
      allowedCompanyIds = await getAccessibleCompanyIds(db, ctx, { includeArchived: true });
      includeWorkspaceLevel = false;
    }

    const logs = await listAuditLogs(db, ctx.workspace.id, {
      companyId,
      allowedCompanyIds,
      includeWorkspaceLevel,
      entityType,
      limit: 120,
    });
    return NextResponse.json({ logs });
  } catch (err) {
    return handleApiError(err);
  }
}
