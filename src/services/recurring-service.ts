import { and, desc, eq, inArray } from "drizzle-orm";
import type { AppDb } from "@/db";
import { accountingPeriods, accounts, journals, recurringEntryTemplates } from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { createJournalEntry } from "./ledger-service";

export interface RecurringLineSpec {
  accountId: string;
  description: string;
  debitMinor: number;
  creditMinor: number;
}

export async function listRecurringTemplates(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  return db
    .select()
    .from(recurringEntryTemplates)
    .where(
      and(
        eq(recurringEntryTemplates.workspaceId, ctx.workspace.id),
        eq(recurringEntryTemplates.companyId, companyId)
      )
    )
    .orderBy(desc(recurringEntryTemplates.createdAt));
}

export async function createRecurringTemplate(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    journalId: string;
    name: string;
    category?: string;
    frequency?: "MONTHLY" | "QUARTERLY" | "ANNUAL";
    dayOfMonth?: number;
    startDate: string;
    endDate?: string | null;
    totalInstallments?: number | null;
    lines: RecurringLineSpec[];
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar modelos de lançamentos recorrentes");
  await assertCompanyAccess(db, ctx, input.companyId);

  if (!input.lines || input.lines.length < 2) {
    throw new ValidationError("Um modelo recorrente precisa de pelo menos 2 linhas equilibradas.");
  }
  const sumD = input.lines.reduce((s, l) => s + l.debitMinor, 0);
  const sumC = input.lines.reduce((s, l) => s + l.creditMinor, 0);
  if (sumD <= 0 || sumD !== sumC) {
    throw new ValidationError("As linhas do modelo recorrente devem estar equilibradas e ter valor positivo.");
  }

  // Garantir que o diário e todas as contas pertencem estritamente à mesma empresa e escritório
  const [journal] = await db
    .select({ id: journals.id })
    .from(journals)
    .where(
      and(
        eq(journals.id, input.journalId),
        eq(journals.companyId, input.companyId),
        eq(journals.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!journal) {
    throw new ValidationError("O diário seleccionado não pertence a esta empresa.");
  }

  const uniqueAccIds = [...new Set(input.lines.map((l) => l.accountId))];
  const accRows = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.workspaceId, ctx.workspace.id),
        eq(accounts.companyId, input.companyId),
        inArray(accounts.id, uniqueAccIds)
      )
    );
  if (accRows.length !== uniqueAccIds.length) {
    throw new ValidationError("Uma ou mais contas do modelo recorrente não pertencem a esta empresa.");
  }

  const [tpl] = await db
    .insert(recurringEntryTemplates)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      journalId: input.journalId,
      name: input.name.trim(),
      category: input.category ?? "RECORRENTE",
      frequency: input.frequency ?? "MONTHLY",
      dayOfMonth: Math.min(28, Math.max(1, input.dayOfMonth ?? 1)),
      startDate: input.startDate,
      endDate: input.endDate ?? null,
      totalInstallments: input.totalInstallments ?? null,
      linesJson: input.lines,
      isActive: true,
      createdBy: ctx.user.id,
    })
    .returning();
  return tpl;
}

/**
 * Gera rascunhos contabilísticos auditáveis (DRAFT) para todos os modelos recorrentes /
 * acréscimos / diferimentos elegíveis num período aberto (idempotente por período).
 */
export async function runRecurringTemplatesForPeriod(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "executar lançamentos recorrentes");
  await assertCompanyAccess(db, ctx, params.companyId);

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, params.periodId),
        eq(accountingPeriods.companyId, params.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!period) throw new NotFoundError("Período não encontrado.");
  if (period.status === "CLOSED") throw new ConflictError("Período fechado.");

  const templates = await db
    .select()
    .from(recurringEntryTemplates)
    .where(
      and(
        eq(recurringEntryTemplates.workspaceId, ctx.workspace.id),
        eq(recurringEntryTemplates.companyId, params.companyId),
        eq(recurringEntryTemplates.isActive, true)
      )
    );

  const generated: Array<{ templateId: string; templateName: string; entryId: string; entryNumber: number }> = [];
  const skipped: Array<{ templateId: string; templateName: string; reason: string }> = [];

  for (const tpl of templates) {
    if (tpl.lastRunPeriodId === params.periodId) {
      skipped.push({ templateId: tpl.id, templateName: tpl.name, reason: "Já gerado neste período." });
      continue;
    }
    if (tpl.startDate > period.endDate) {
      skipped.push({ templateId: tpl.id, templateName: tpl.name, reason: "Data de início posterior ao período." });
      continue;
    }
    if (tpl.endDate && tpl.endDate < period.startDate) {
      skipped.push({ templateId: tpl.id, templateName: tpl.name, reason: "Recorrência já terminada." });
      continue;
    }
    if (tpl.totalInstallments && tpl.executedCount >= tpl.totalInstallments) {
      skipped.push({ templateId: tpl.id, templateName: tpl.name, reason: "Todas as parcelas já foram geradas." });
      continue;
    }

    const lines = (tpl.linesJson as RecurringLineSpec[]) ?? [];
    if (lines.length < 2) continue;

    const entryDate = `${period.startDate.slice(0, 8)}${String(tpl.dayOfMonth).padStart(2, "0")}`;
    const safeDate =
      entryDate >= period.startDate && entryDate <= period.endDate ? entryDate : period.endDate;

    const entry = await createJournalEntry(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      journalId: tpl.journalId,
      entryDate: safeDate,
      description: `[${tpl.category}] ${tpl.name} (${period.name}${tpl.totalInstallments ? ` · parcela ${tpl.executedCount + 1}/${tpl.totalInstallments}` : ""})`,
      lines,
    });

    await db
      .update(recurringEntryTemplates)
      .set({
        lastRunPeriodId: params.periodId,
        executedCount: tpl.executedCount + 1,
      })
      .where(eq(recurringEntryTemplates.id, tpl.id));

    generated.push({
      templateId: tpl.id,
      templateName: tpl.name,
      entryId: entry.id,
      entryNumber: entry.entryNumber,
    });
  }

  return { generated, skipped };
}
