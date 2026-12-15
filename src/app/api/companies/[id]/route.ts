import { NextResponse } from "next/server";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateCompanySchema } from "@/lib/validation";
import { listAuditLogs } from "@/services/audit";
import {
  getCompanyChartMeta,
  listAccounts,
  listEntryTemplates,
  listJournals,
  listPeriods,
  updateCompany,
} from "@/services/company-service";
import { listCounterparties } from "@/services/counterparty-service";
import { listDocuments, listTasks } from "@/services/document-task-service";
import { listJournalEntries } from "@/services/ledger-service";
import { listImportBatches } from "@/services/pgc-service";
import { and, eq } from "drizzle-orm";
import { companies } from "@/db/schema";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    await assertCompanyAccess(db, ctx, id);

    const [
      [company],
      chartMeta,
      importBatches,
      periods,
      accounts,
      journals,
      templates,
      docs,
      companyTasks,
      entries,
      audit,
      counterparties,
    ] = await Promise.all([
      db
        .select()
        .from(companies)
        .where(and(eq(companies.id, id), eq(companies.workspaceId, ctx.workspace.id)))
        .limit(1),
      getCompanyChartMeta(db, ctx, id),
      listImportBatches(db, ctx, id),
      listPeriods(db, ctx, id),
      listAccounts(db, ctx, id),
      listJournals(db, ctx, id),
      listEntryTemplates(db, ctx, id),
      listDocuments(db, ctx, { companyId: id }),
      listTasks(db, ctx, { companyId: id }),
      listJournalEntries(db, ctx, { companyId: id }),
      listAuditLogs(db, ctx.workspace.id, { companyId: id, limit: 40 }),
      listCounterparties(db, ctx, id),
    ]);

    return NextResponse.json({
      company,
      chartMeta,
      importBatches,
      periods,
      accounts,
      journals,
      templates,
      documents: docs,
      tasks: companyTasks,
      entries,
      audit,
      counterparties,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = updateCompanySchema.parse(await request.json());
    const company = await updateCompany(db, ctx, id, body);
    return NextResponse.json({ company });
  } catch (err) {
    return handleApiError(err);
  }
}
