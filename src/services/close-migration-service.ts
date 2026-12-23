import crypto from "crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  bankStatementImports,
  bankStatementLines,
  clientReminders,
  closeChecklistTemplates,
  companies,
  documentImportBatches,
  documents,
  journalEntries,
  journals,
  periodCloseChecks,
  tasks,
  users,
  workspaceMembers,
} from "@/db/schema";
import {
  assertActiveLicense,
  assertCompanyAccess,
  assertRole,
  getAccessibleCompanyIds,
  type AuthContext,
} from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { parseMoneyToMinor } from "@/lib/money";
import { pickDefaultPeriod } from "@/lib/periods";
import { recordAudit } from "./audit";
import { parseTabularFile } from "./automation-service";
import { closePeriod, createCompany } from "./company-service";
import { createJournalEntry, deleteDraftEntry } from "./ledger-service";
import { getTrialBalance } from "./report-service";
import { recordProductivityEvent } from "./telemetry-service";

const DEFAULT_CHECKLIST_ITEMS = [
  {
    code: "DOCS_PROCESSED",
    title: "Todos os documentos do período tratados/publicados",
    description: "Sem documentos em estado 'Por tratar', 'Em análise' ou 'Pendente'.",
    checkKind: "AUTO_NO_PENDING_DOCS",
    isBlocking: true,
    sortOrder: 10,
  },
  {
    code: "DUPLICATES_REVIEWED",
    title: "Possíveis duplicados revistos pelo técnico/contabilista",
    description: "Nenhum documento sinalizado como duplicado aguarda confirmação humana.",
    checkKind: "AUTO_NO_UNREVIEWED_DUPLICATES",
    isBlocking: true,
    sortOrder: 20,
  },
  {
    code: "ENTRIES_POSTED",
    title: "Todos os lançamentos do período aprovados e publicados",
    description: "Sem rascunhos (DRAFT) ou lançamentos pendentes de revisão (SUBMITTED).",
    checkKind: "AUTO_NO_DRAFT_ENTRIES",
    isBlocking: true,
    sortOrder: 30,
  },
  {
    code: "TASKS_CLOSED",
    title: "Tarefas operacionais do período concluídas",
    description: "Sem tarefas abertas associadas ao período de fecho.",
    checkKind: "AUTO_NO_OPEN_TASKS",
    isBlocking: true,
    sortOrder: 40,
  },
  {
    code: "TRIAL_BALANCE_OK",
    title: "Balancete em equilíbrio aritmético (Débitos = Créditos)",
    description: "Verificação automática da soma integral de débitos e créditos.",
    checkKind: "AUTO_TRIAL_BALANCE_RECONCILED",
    isBlocking: true,
    sortOrder: 50,
  },
  {
    code: "BANK_RECON_UNMATCHED",
    title: "Movimentos bancários de extractos reconciliados",
    description: "Sem linhas de extractos bancários em estado «Sem correspondência» ou «Divergência».",
    checkKind: "AUTO_NO_UNMATCHED_BANK_LINES",
    isBlocking: true,
    sortOrder: 55,
  },
  {
    code: "BANK_RECON_CHECK",
    title: "Conferência de extractos bancários concluída",
    description: "Confirmação manual do responsável após revisão dos extractos.",
    checkKind: "MANUAL_CONFIRMATION",
    isBlocking: false,
    sortOrder: 60,
  },
] as const;

export async function ensureDefaultCloseChecklist(db: AppDb, workspaceId: string) {
  const existing = await db
    .select()
    .from(closeChecklistTemplates)
    .where(eq(closeChecklistTemplates.workspaceId, workspaceId))
    .orderBy(asc(closeChecklistTemplates.sortOrder));

  if (existing.length > 0) return existing;

  for (const item of DEFAULT_CHECKLIST_ITEMS) {
    await db
      .insert(closeChecklistTemplates)
      .values({ workspaceId, ...item })
      .onConflictDoNothing();
  }

  return db
    .select()
    .from(closeChecklistTemplates)
    .where(eq(closeChecklistTemplates.workspaceId, workspaceId))
    .orderBy(asc(closeChecklistTemplates.sortOrder));
}

/**
 * Painel de fecho mensal multiempresa: avalia cada empresa da carteira com responsável,
 * prazo, checklist configurável, bloqueadores reais e lembretes ao cliente.
 */
export async function getMonthlyClosePortfolio(db: AppDb, ctx: AuthContext) {
  const accessibleIds = await getAccessibleCompanyIds(db, ctx);
  const templates = await ensureDefaultCloseChecklist(db, ctx.workspace.id);
  const activeTemplates = templates.filter((t) => t.isActive);

  if (accessibleIds.length === 0) {
    return { templates, portfolio: [], summary: { total: 0, closed: 0, ready: 0, blocked: 0 } };
  }

  const [
    compRows,
    periodRows,
    docRows,
    taskRows,
    entryRows,
    bankImportRows,
    bankLineRows,
    manualChecks,
    reminderRows,
    userRows,
  ] = await Promise.all([
    db
      .select()
      .from(companies)
      .where(
        and(
          eq(companies.workspaceId, ctx.workspace.id),
          eq(companies.status, "ACTIVE"),
          inArray(companies.id, accessibleIds)
        )
      )
      .orderBy(asc(companies.name)),
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.workspaceId, ctx.workspace.id),
          inArray(accountingPeriods.companyId, accessibleIds)
        )
      )
      .orderBy(desc(accountingPeriods.startDate)),
    db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, ctx.workspace.id),
          inArray(documents.companyId, accessibleIds)
        )
      ),
    db
      .select()
      .from(tasks)
      .where(
        and(eq(tasks.workspaceId, ctx.workspace.id), inArray(tasks.companyId, accessibleIds))
      ),
    db
      .select()
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          inArray(journalEntries.companyId, accessibleIds)
        )
      ),
    db
      .select({
        id: bankStatementImports.id,
        companyId: bankStatementImports.companyId,
        periodId: bankStatementImports.periodId,
      })
      .from(bankStatementImports)
      .where(
        and(
          eq(bankStatementImports.workspaceId, ctx.workspace.id),
          inArray(bankStatementImports.companyId, accessibleIds)
        )
      ),
    db
      .select({
        id: bankStatementLines.id,
        importId: bankStatementLines.importId,
        matchStatus: bankStatementLines.matchStatus,
      })
      .from(bankStatementLines)
      .where(
        and(
          eq(bankStatementLines.workspaceId, ctx.workspace.id),
          inArray(bankStatementLines.companyId, accessibleIds),
          inArray(bankStatementLines.matchStatus, ["UNMATCHED", "DISCREPANCY"])
        )
      ),
    db
      .select()
      .from(periodCloseChecks)
      .where(
        and(
          eq(periodCloseChecks.workspaceId, ctx.workspace.id),
          inArray(periodCloseChecks.companyId, accessibleIds)
        )
      ),
    db
      .select()
      .from(clientReminders)
      .where(
        and(
          eq(clientReminders.workspaceId, ctx.workspace.id),
          inArray(clientReminders.companyId, accessibleIds)
        )
      )
      .orderBy(desc(clientReminders.createdAt))
      .limit(100),
    db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, ctx.workspace.id)),
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u]));

  const portfolio = [];
  for (const c of compRows) {
    const cPeriods = periodRows.filter((p) => p.companyId === c.id);
    const activePeriod = pickDefaultPeriod(cPeriods);
    if (!activePeriod) continue;

    const pDocs = docRows.filter((d) => d.companyId === c.id && d.periodId === activePeriod.id);
    const pTasks = taskRows.filter(
      (t) => t.companyId === c.id && (!t.periodId || t.periodId === activePeriod.id)
    );
    const pEntries = entryRows.filter(
      (e) => e.companyId === c.id && e.periodId === activePeriod.id
    );
    const pImportIds = new Set(
      bankImportRows
        .filter((b) => b.companyId === c.id && b.periodId === activePeriod.id)
        .map((b) => b.id)
    );
    const unmatchedBankLines = bankLineRows.filter((l) => pImportIds.has(l.importId)).length;
    const pManual = manualChecks.filter((m) => m.periodId === activePeriod.id);
    const manualMap = new Map(pManual.map((m) => [m.templateId, m]));

    const pendingDocs = pDocs.filter((d) => d.status !== "POSTED").length;
    const unreviewedDups = pDocs.filter(
      (d) => Boolean(d.duplicateOfDocumentId) && !d.duplicateReviewedAt
    ).length;
    const unpostedEntries = pEntries.filter(
      (e) => e.status === "DRAFT" || e.status === "SUBMITTED"
    ).length;
    const openTasks = pTasks.filter((t) => t.status !== "DONE").length;
    const tb = await getTrialBalance(db, ctx, { companyId: c.id, periodId: activePeriod.id });

    const checks = activeTemplates.map((tpl) => {
      let passed = false;
      let detail = "";
      if (tpl.checkKind === "AUTO_NO_PENDING_DOCS") {
        passed = pendingDocs === 0;
        detail = passed ? "0 pendentes" : `${pendingDocs} documento(s) por tratar`;
      } else if (tpl.checkKind === "AUTO_NO_UNREVIEWED_DUPLICATES") {
        passed = unreviewedDups === 0;
        detail = passed ? "0 duplicados por rever" : `${unreviewedDups} possível(eis) duplicado(s)`;
      } else if (tpl.checkKind === "AUTO_NO_DRAFT_ENTRIES") {
        passed = unpostedEntries === 0;
        detail = passed ? "Todos publicados" : `${unpostedEntries} rascunho/revisão`;
      } else if (tpl.checkKind === "AUTO_NO_OPEN_TASKS") {
        passed = openTasks === 0;
        detail = passed ? "Todas concluídas" : `${openTasks} tarefa(s) em aberto`;
      } else if (tpl.checkKind === "AUTO_NO_UNMATCHED_BANK_LINES") {
        passed = unmatchedBankLines === 0;
        detail = passed
          ? "0 pendências bancárias"
          : `${unmatchedBankLines} movimento(s) bancário(s) por reconciliar`;
      } else if (tpl.checkKind === "AUTO_TRIAL_BALANCE_RECONCILED") {
        passed = tb.totals.isReconciled;
        detail = passed ? "Débitos = Créditos" : "Balancete desequilibrado";
      } else {
        const mc = manualMap.get(tpl.id);
        passed = Boolean(mc?.isCompleted);
        detail = passed ? "Confirmado manualmente" : "Aguarda confirmação";
      }

      return {
        templateId: tpl.id,
        code: tpl.code,
        title: tpl.title,
        checkKind: tpl.checkKind,
        isBlocking: tpl.isBlocking,
        passed,
        detail,
      };
    });

    const blockers = checks.filter((ch) => ch.isBlocking && !ch.passed);
    const closeState: "CLOSED" | "READY" | "BLOCKED" =
      activePeriod.status === "CLOSED"
        ? "CLOSED"
        : blockers.length === 0
        ? "READY"
        : "BLOCKED";

    const responsible = c.responsibleUserId ? userMap.get(c.responsibleUserId) ?? null : null;
    const cReminders = reminderRows.filter((r) => r.companyId === c.id).slice(0, 3);
    const closedPeriods = cPeriods
      .filter((p) => p.status === "CLOSED")
      .slice(0, 12)
      .map((p) => ({
        id: p.id,
        name: p.name,
        startDate: p.startDate,
        endDate: p.endDate,
        status: p.status,
        closedAt: p.closedAt,
      }));

    portfolio.push({
      companyId: c.id,
      companyName: c.name,
      nif: c.nif,
      contactEmail: c.contactEmail,
      responsibleName: responsible?.name ?? "Sem responsável atribuído",
      closeDeadlineDay: c.closeDeadlineDay,
      period: activePeriod,
      closedPeriods,
      closeState,
      canClose: activePeriod.status === "OPEN" && blockers.length === 0,
      blockersCount: blockers.length,
      blockers: blockers.map((b) => `${b.title} (${b.detail})`),
      checks,
      counts: { pendingDocs, unreviewedDups, unpostedEntries, openTasks, unmatchedBankLines },
      reminders: cReminders,
    });
  }

  return {
    templates,
    portfolio,
    summary: {
      total: portfolio.length,
      closed: portfolio.filter((p) => p.closeState === "CLOSED").length,
      ready: portfolio.filter((p) => p.closeState === "READY").length,
      blocked: portfolio.filter((p) => p.closeState === "BLOCKED").length,
    },
  };
}

export async function toggleManualCloseCheck(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; periodId: string; templateId: string; isCompleted: boolean; notes?: string }
) {
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  const [existing] = await db
    .select()
    .from(periodCloseChecks)
    .where(
      and(
        eq(periodCloseChecks.periodId, input.periodId),
        eq(periodCloseChecks.templateId, input.templateId),
        eq(periodCloseChecks.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(periodCloseChecks)
      .set({
        isCompleted: input.isCompleted,
        notes: input.notes ?? existing.notes,
        completedBy: input.isCompleted ? ctx.user.id : null,
        completedAt: input.isCompleted ? new Date() : null,
      })
      .where(eq(periodCloseChecks.id, existing.id))
      .returning();
    if (input.isCompleted) {
      await recordProductivityEvent(db, {
        workspaceId: ctx.workspace.id,
        companyId: input.companyId,
        actorUserId: ctx.user.id,
        eventType: "CLOSE_BLOCKER_RESOLVED",
      });
    }
    return updated;
  }

  const [created] = await db
    .insert(periodCloseChecks)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      templateId: input.templateId,
      isCompleted: input.isCompleted,
      notes: input.notes ?? "",
      completedBy: input.isCompleted ? ctx.user.id : null,
      completedAt: input.isCompleted ? new Date() : null,
    })
    .returning();

  return created;
}

/**
 * Fecha período respeitando explicitamente os bloqueadores configurados na checklist
 * do escritório e confirmando o contexto empresa + período para evitar enganos em carteira multiempresa.
 */
export async function closePeriodGuarded(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; periodId: string; confirmCompanyId: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "fechar períodos contabilísticos");
  assertActiveLicense(ctx);

  if (input.companyId !== input.confirmCompanyId) {
    throw new ValidationError(
      "Confirmação de contexto falhou: a empresa seleccionada não coincide com a confirmação explícita."
    );
  }

  const portfolioData = await getMonthlyClosePortfolio(db, ctx);
  const item = portfolioData.portfolio.find(
    (p) => p.companyId === input.companyId && p.period.id === input.periodId
  );

  if (item && item.blockersCount > 0) {
    throw new ConflictError(
      `Fecho bloqueado pela checklist do escritório (${item.blockersCount} bloqueio(s)): ${item.blockers.join(" · ")}`
    );
  }

  return closePeriod(db, ctx, input.periodId);
}

/**
 * Prepara rascunho de mensagem/lembrete de pendências ao cliente (exige confirmação humana antes de marcar enviado).
 */
export async function prepareClientReminder(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; periodId?: string; recipientEmail?: string; customNote?: string }
) {
  assertActiveLicense(ctx);
  const company = await assertCompanyAccess(db, ctx, input.companyId);
  if (input.periodId) {
    const [p] = await db
      .select({ id: accountingPeriods.id })
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, input.periodId),
          eq(accountingPeriods.companyId, company.id),
          eq(accountingPeriods.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1);
    if (!p) throw new ValidationError("O período indicado não pertence a esta empresa.");
  }
  const portfolioData = await getMonthlyClosePortfolio(db, ctx);
  const entry = portfolioData.portfolio.find((p) => p.companyId === company.id);

  const pendingItems = entry?.blockers ?? ["Envio de documentos contabilísticos em falta."];
  const periodLabel = entry?.period.name ?? "Período actual";
  const subject = `[${company.name}] Pendências para fecho mensal — ${periodLabel}`;
  const bodyLines = [
    `Estimado(a) cliente (${company.name}),`,
    ``,
    `Para concluirmos o fecho contabilístico referente a ${periodLabel}, necessitamos de regularizar os seguintes pontos:`,
    ...pendingItems.map((p, idx) => `${idx + 1}. ${p}`),
    ...(input.customNote?.trim() ? [``, `Nota adicional: ${input.customNote.trim()}`] : []),
    ``,
    `Com os melhores cumprimentos,`,
    `${ctx.workspace.name}`,
  ];

  const [rem] = await db
    .insert(clientReminders)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      periodId: input.periodId ?? entry?.period.id ?? null,
      recipientEmail: input.recipientEmail?.trim() || entry?.contactEmail || "",
      subject,
      messageBody: bodyLines.join("\n"),
      pendingItemsJson: pendingItems,
      status: "DRAFT_PREPARED",
      createdBy: ctx.user.id,
    })
    .returning();

  return rem;
}

export async function confirmClientReminderSent(
  db: AppDb,
  ctx: AuthContext,
  reminderId: string
) {
  assertActiveLicense(ctx);
  const [rem] = await db
    .select()
    .from(clientReminders)
    .where(
      and(
        eq(clientReminders.id, reminderId),
        eq(clientReminders.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!rem) throw new NotFoundError("Lembrete não encontrado.");
  await assertCompanyAccess(db, ctx, rem.companyId);

  const [updated] = await db
    .update(clientReminders)
    .set({
      status: "CONFIRMED_SENT",
      confirmedBy: ctx.user.id,
      confirmedAt: new Date(),
    })
    .where(eq(clientReminders.id, rem.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: rem.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "CLIENT_REMINDER_CONFIRMED",
    entityType: "client_reminder",
    entityId: rem.id,
    summary: `Lembrete de pendências confirmado manualmente por ${ctx.user.name} para ${rem.recipientEmail || "cliente"}.`,
  });

  return updated;
}

// ============================================================================
// FASE 3E — MIGRAÇÃO ASSISTIDA DE SISTEMAS ANTERIORES (CSV/XLSX + ROLLBACK)
// ============================================================================

function normH(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function getCol(row: Record<string, string>, keys: string[]): string {
  for (const [k, v] of Object.entries(row)) {
    const nk = normH(k);
    if (keys.some((c) => nk === c || nk.includes(c))) return v.trim();
  }
  return "";
}

export async function previewOrApplyLegacyMigration(
  db: AppDb,
  ctx: AuthContext,
  input: {
    importKind: "COMPANIES_MIGRATION" | "OPENING_BALANCES" | "HISTORICAL_ENTRIES";
    companyId?: string;
    periodId?: string;
    journalId?: string;
    fileName: string;
    buffer: Buffer;
    mode: "preview" | "apply";
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "executar migração de sistemas anteriores");
  assertActiveLicense(ctx);

  const { headers, rows } = await parseTabularFile(input.buffer, input.fileName);

  if (input.importKind === "COMPANIES_MIGRATION") {
    const rejections: Array<{ rowNumber: number; message: string }> = [];
    const valid: Array<{
      name: string;
      nif: string;
      address: string;
      city: string;
      province: string;
      phone: string;
      contactEmail: string;
    }> = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const name = getCol(r, ["denominacao", "nome", "empresa", "name"]);
      const nif = getCol(r, ["nif", "tax_id", "contribuinte"]);
      if (!name || name.length < 2 || !nif || nif.length < 5) {
        rejections.push({ rowNumber: i + 2, message: "Denominação ou NIF inválido/em falta." });
        continue;
      }
      valid.push({
        name,
        nif,
        address: getCol(r, ["endereco", "morada", "address"]),
        city: getCol(r, ["cidade", "city"]) || "Luanda",
        province: getCol(r, ["provincia", "province"]) || "Luanda",
        phone: getCol(r, ["telefone", "phone"]),
        contactEmail: getCol(r, ["email", "contacto"]),
      });
    }

    if (input.mode === "preview") {
      return {
        applied: false as const,
        headers,
        totalRows: rows.length,
        validCount: valid.length,
        rejections,
        disclaimer:
          "Importador genérico CSV/XLSX de migração. Não afirma compatibilidade directa certificada com Primavera, Conta Cloud ou terceiros sem validação do ficheiro exportado.",
      };
    }

    const createdIds: string[] = [];
    for (const c of valid) {
      const created = await createCompany(db, ctx, {
        ...c,
        sectorRegime: "COMMERCIAL_PGC",
        seedStarterChart: true,
      });
      createdIds.push(created.id);
    }

    const [batch] = await db
      .insert(documentImportBatches)
      .values({
        workspaceId: ctx.workspace.id,
        fileName: input.fileName,
        importKind: "COMPANIES_MIGRATION",
        status: rejections.length > 0 ? "PARTIAL" : "PROCESSED",
        totalRows: rows.length,
        validRows: valid.length,
        processedRows: createdIds.length,
        errorRows: rejections.length,
        createdIdsJson: createdIds,
        summaryJson: { createdCompanies: createdIds.length, rejections: rejections.length },
        createdBy: ctx.user.id,
      })
      .returning();

    return { applied: true as const, batch, createdCount: createdIds.length, rejections };
  }

  // OPENING_BALANCES ou HISTORICAL_ENTRIES exigem companyId + periodId + journalId
  if (!input.companyId || !input.periodId || !input.journalId) {
    throw new ValidationError("Seleccione a empresa, período e diário para importar saldos/movimentos.");
  }
  await assertCompanyAccess(db, ctx, input.companyId);

  const [compAccounts, [period], [journal]] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(
        and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, input.companyId))
      ),
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, input.periodId),
          eq(accountingPeriods.companyId, input.companyId),
          eq(accountingPeriods.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1),
    db
      .select()
      .from(journals)
      .where(
        and(
          eq(journals.id, input.journalId),
          eq(journals.companyId, input.companyId),
          eq(journals.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1),
  ]);

  if (!period || !journal) throw new NotFoundError("Período ou diário inválido.");
  const accByCode = new Map(compAccounts.map((a) => [a.code, a]));

  const rejections: Array<{ rowNumber: number; message: string }> = [];
  const grouped = new Map<
    string,
    {
      entryDate: string;
      description: string;
      lines: Array<{ accountId: string; code: string; description: string; debitMinor: number; creditMinor: number }>;
    }
  >();

  let totalDebitMinor = 0;
  let totalCreditMinor = 0;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNumber = i + 2;
    const code = getCol(r, ["conta", "codigo", "account", "account_code"]);
    const acc = accByCode.get(code);
    if (!acc) {
      rejections.push({ rowNumber, message: `Conta PGC "${code}" não encontrada na empresa.` });
      continue;
    }
    if (!acc.isActive) {
      rejections.push({
        rowNumber,
        message: `Conta "${code}" (${acc.name}) está inactiva e não pode receber lançamentos.`,
      });
      continue;
    }
    if (acc.postingPolicy === "AGGREGATION") {
      rejections.push({
        rowNumber,
        message: `Conta "${code}" (${acc.name}) é uma conta de agregação (integradora) e não aceita lançamentos directos. Use uma subconta movimentável (ex.: 43.1.1, 45.1.1, 51).`,
      });
      continue;
    }

    const rawDeb = getCol(r, ["debito", "debit", "saldo_devedor"]);
    const rawCred = getCol(r, ["credito", "credit", "saldo_credor"]);
    let debitMinor = 0;
    let creditMinor = 0;
    try {
      debitMinor = rawDeb ? parseMoneyToMinor(rawDeb) : 0;
      creditMinor = rawCred ? parseMoneyToMinor(rawCred) : 0;
    } catch {
      rejections.push({ rowNumber, message: `Valor inválido na linha ${rowNumber}.` });
      continue;
    }

    if ((debitMinor > 0 && creditMinor > 0) || (debitMinor === 0 && creditMinor === 0)) {
      rejections.push({
        rowNumber,
        message: "Cada linha deve ter montante positivo em Débito OU Crédito.",
      });
      continue;
    }

    const groupKey =
      input.importKind === "OPENING_BALANCES"
        ? "ABERTURA"
        : getCol(r, ["lote", "lancamento", "entry_ref", "referencia"]) || `MOV-${rowNumber}`;
    const entryDate =
      getCol(r, ["data", "date"]).match(/^\d{4}-\d{2}-\d{2}$/)?.[0] ?? period.startDate;
    const descText =
      getCol(r, ["descricao", "description", "historico"]) ||
      (input.importKind === "OPENING_BALANCES"
        ? `Saldo de abertura — ${acc.code} ${acc.name}`
        : `Movimento migrado — ${acc.code}`);

    const g = grouped.get(groupKey) ?? {
      entryDate,
      description:
        input.importKind === "OPENING_BALANCES"
          ? `Saldos de Abertura (${period.name} · ${input.fileName})`
          : descText,
      lines: [],
    };
    g.lines.push({ accountId: acc.id, code: acc.code, description: descText, debitMinor, creditMinor });
    grouped.set(groupKey, g);
    totalDebitMinor += debitMinor;
    totalCreditMinor += creditMinor;
  }

  // Validar partidas dobradas em cada grupo
  for (const [gk, g] of grouped.entries()) {
    const dSum = g.lines.reduce((s, l) => s + l.debitMinor, 0);
    const cSum = g.lines.reduce((s, l) => s + l.creditMinor, 0);
    if (dSum !== cSum) {
      rejections.push({
        rowNumber: 0,
        message: `Grupo "${gk}" desequilibrado: Débitos (${dSum / 100}) != Créditos (${cSum / 100}).`,
      });
    }
  }

  const isReconciled = totalDebitMinor === totalCreditMinor && totalDebitMinor > 0;
  if (input.mode === "preview") {
    return {
      applied: false as const,
      headers,
      totalRows: rows.length,
      entriesToCreate: grouped.size,
      totalDebitMinor,
      totalCreditMinor,
      isReconciled,
      rejections,
      disclaimer:
        "Os movimentos importados são criados como RASCUNHO (DRAFT) para revisão final sem sobrescrever dados existentes.",
    };
  }

  if (rejections.length > 0 || !isReconciled) {
    throw new ValidationError(
      `Migração bloqueada: existem ${rejections.length} rejeição(ões) ou desequilíbrio de partidas dobradas.`,
      { rejections: rejections.slice(0, 20) }
    );
  }

  const createdEntryIds: string[] = [];
  for (const g of grouped.values()) {
    const entry = await createJournalEntry(db, ctx, {
      companyId: input.companyId,
      periodId: input.periodId,
      journalId: input.journalId,
      entryDate: g.entryDate,
      description: g.description,
      lines: g.lines.map((l) => ({
        accountId: l.accountId,
        description: l.description,
        debitMinor: l.debitMinor,
        creditMinor: l.creditMinor,
      })),
    });
    createdEntryIds.push(entry.id);
  }

  const [batch] = await db
    .insert(documentImportBatches)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      fileName: input.fileName,
      importKind: input.importKind,
      status: "PROCESSED",
      totalRows: rows.length,
      validRows: rows.length,
      processedRows: createdEntryIds.length,
      errorRows: 0,
      createdIdsJson: createdEntryIds,
      summaryJson: {
        createdEntries: createdEntryIds.length,
        totalDebitMinor,
        totalCreditMinor,
        batchChecksum: crypto
          .createHash("sha256")
          .update(input.buffer)
          .digest("hex")
          .slice(0, 16),
      },
      createdBy: ctx.user.id,
    })
    .returning();

  await recordProductivityEvent(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    eventType: "MIGRATION_COMPLETED",
    itemCount: createdEntryIds.length,
    metadata: { importKind: input.importKind },
  });

  return { applied: true as const, batch, createdEntryIds, totalDebitMinor, totalCreditMinor };
}

export async function rollbackLegacyMigrationBatch(
  db: AppDb,
  ctx: AuthContext,
  batchId: string
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "reverter um lote de migração");
  const [batch] = await db
    .select()
    .from(documentImportBatches)
    .where(
      and(
        eq(documentImportBatches.id, batchId),
        eq(documentImportBatches.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!batch) throw new NotFoundError("Lote de migração não encontrado.");
  if (batch.companyId) {
    await assertCompanyAccess(db, ctx, batch.companyId);
  }
  if (batch.status === "ROLLED_BACK") {
    throw new ConflictError("Este lote já foi revertido.");
  }

  const ids = Array.isArray(batch.createdIdsJson) ? (batch.createdIdsJson as string[]) : [];
  if (batch.importKind === "OPENING_BALANCES" || batch.importKind === "HISTORICAL_ENTRIES") {
    for (const entryId of ids) {
      await deleteDraftEntry(db, ctx, entryId);
    }
  } else {
    throw new ConflictError(
      "Reversão automática suportada para lotes de lançamentos em rascunho (saldos de abertura / movimentos)."
    );
  }

  const [updated] = await db
    .update(documentImportBatches)
    .set({ status: "ROLLED_BACK", rolledBackAt: new Date() })
    .where(eq(documentImportBatches.id, batch.id))
    .returning();

  return updated;
}

export async function listMigrationBatches(db: AppDb, ctx: AuthContext) {
  const conditions = [
    eq(documentImportBatches.workspaceId, ctx.workspace.id),
    inArray(documentImportBatches.importKind, [
      "COMPANIES_MIGRATION",
      "OPENING_BALANCES",
      "HISTORICAL_ENTRIES",
    ]),
  ];

  if (!ctx.allCompanies && ctx.role !== "ADMIN") {
    const accessibleIds = await getAccessibleCompanyIds(db, ctx);
    if (accessibleIds.length === 0) return [];
    conditions.push(inArray(documentImportBatches.companyId, accessibleIds));
  }

  return db
    .select()
    .from(documentImportBatches)
    .where(and(...conditions))
    .orderBy(desc(documentImportBatches.createdAt))
    .limit(20);
}
