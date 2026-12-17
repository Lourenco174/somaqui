import { and, desc, eq, ilike, inArray, ne, or } from "drizzle-orm";
import type { AppDb } from "@/db";
import { accountingPeriods, companies, documents, tasks, users, workspaceMembers } from "@/db/schema";
import { assertCompanyAccess, getAccessibleCompanyIds, type AuthContext } from "@/lib/auth";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { formatDateAO } from "@/lib/format";
import { formatKz } from "@/lib/money";
import type { DocumentStatus, TaskPriority, TaskStatus } from "@/lib/validation";
import { recordAudit } from "./audit";

function normalizeDocNumber(n: string): string {
  return n.trim().toLowerCase().replace(/\s+/g, "");
}

/**
 * Detecção prudente de possíveis duplicados (nunca elimina automaticamente):
 * 1) Mesma empresa + mesmo tipo + mesmo número normalizado; OU
 * 2) Mesma empresa + mesmo tipo + mesma data + mesmo valor (> 0).
 */
async function detectPossibleDuplicate(
  db: AppDb,
  params: {
    workspaceId: string;
    companyId: string;
    docType: string;
    docNumber: string;
    docDate: string;
    amountMinor: number;
    excludeId?: string;
  }
): Promise<{ duplicateOfDocumentId: string; duplicateReason: string } | null> {
  const conditions = [
    eq(documents.workspaceId, params.workspaceId),
    eq(documents.companyId, params.companyId),
    eq(documents.docType, params.docType),
  ];
  if (params.excludeId) {
    conditions.push(ne(documents.id, params.excludeId));
  }

  const candidates = await db
    .select({
      id: documents.id,
      docType: documents.docType,
      docNumber: documents.docNumber,
      docDate: documents.docDate,
      amountMinor: documents.amountMinor,
    })
    .from(documents)
    .where(and(...conditions));

  const targetNum = normalizeDocNumber(params.docNumber);

  for (const c of candidates) {
    if (normalizeDocNumber(c.docNumber) === targetNum) {
      return {
        duplicateOfDocumentId: c.id,
        duplicateReason: `Possível duplicado: já existe ${c.docType} n.º "${c.docNumber}" (${formatDateAO(c.docDate)}, ${formatKz(c.amountMinor)}) nesta empresa. Reveja antes de lançar.`,
      };
    }
  }

  if (params.amountMinor > 0) {
    for (const c of candidates) {
      if (c.docDate === params.docDate && c.amountMinor === params.amountMinor) {
        return {
          duplicateOfDocumentId: c.id,
          duplicateReason: `Possível duplicado por data e montante: já existe ${c.docType} n.º "${c.docNumber}" em ${formatDateAO(c.docDate)} com o mesmo valor (${formatKz(c.amountMinor)}).`,
        };
      }
    }
  }

  return null;
}

export async function listDocuments(
  db: AppDb,
  ctx: AuthContext,
  filters?: {
    companyId?: string;
    periodId?: string;
    status?: DocumentStatus | "ALL";
    search?: string;
    onlyDuplicates?: boolean;
  }
) {
  let companyIds: string[];
  if (filters?.companyId) {
    await assertCompanyAccess(db, ctx, filters.companyId);
    companyIds = [filters.companyId];
  } else {
    companyIds = await getAccessibleCompanyIds(db, ctx);
  }
  if (companyIds.length === 0) return [];

  const conditions = [
    eq(documents.workspaceId, ctx.workspace.id),
    inArray(documents.companyId, companyIds),
  ];
  if (filters?.periodId) {
    conditions.push(eq(documents.periodId, filters.periodId));
  }
  if (filters?.status && filters.status !== "ALL") {
    conditions.push(eq(documents.status, filters.status));
  }
  if (filters?.search?.trim()) {
    const pattern = `%${filters.search.trim()}%`;
    conditions.push(
      or(
        ilike(documents.docNumber, pattern),
        ilike(documents.description, pattern),
        ilike(documents.docType, pattern)
      )!
    );
  }

  const rows = await db
    .select({
      id: documents.id,
      workspaceId: documents.workspaceId,
      companyId: documents.companyId,
      companyName: companies.name,
      companyNif: companies.nif,
      periodId: documents.periodId,
      periodName: accountingPeriods.name,
      docType: documents.docType,
      docNumber: documents.docNumber,
      docDate: documents.docDate,
      description: documents.description,
      amountMinor: documents.amountMinor,
      currency: documents.currency,
      status: documents.status,
      assignedToUserId: documents.assignedToUserId,
      assignedToName: users.name,
      notes: documents.notes,
      duplicateOfDocumentId: documents.duplicateOfDocumentId,
      duplicateReason: documents.duplicateReason,
      duplicateReviewedAt: documents.duplicateReviewedAt,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .innerJoin(companies, eq(documents.companyId, companies.id))
    .innerJoin(accountingPeriods, eq(documents.periodId, accountingPeriods.id))
    .leftJoin(users, eq(documents.assignedToUserId, users.id))
    .where(and(...conditions))
    .orderBy(desc(documents.docDate), desc(documents.createdAt));

  if (filters?.onlyDuplicates) {
    return rows.filter((r) => Boolean(r.duplicateOfDocumentId) && !r.duplicateReviewedAt);
  }
  return rows;
}

export async function getDocumentDetail(
  db: AppDb,
  ctx: AuthContext,
  documentId: string
) {
  const [row] = await db
    .select({
      id: documents.id,
      workspaceId: documents.workspaceId,
      companyId: documents.companyId,
      companyName: companies.name,
      companyNif: companies.nif,
      periodId: documents.periodId,
      periodName: accountingPeriods.name,
      docType: documents.docType,
      docNumber: documents.docNumber,
      docDate: documents.docDate,
      description: documents.description,
      amountMinor: documents.amountMinor,
      currency: documents.currency,
      status: documents.status,
      assignedToUserId: documents.assignedToUserId,
      assignedToName: users.name,
      notes: documents.notes,
      duplicateOfDocumentId: documents.duplicateOfDocumentId,
      duplicateReason: documents.duplicateReason,
      duplicateReviewedAt: documents.duplicateReviewedAt,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .innerJoin(companies, eq(documents.companyId, companies.id))
    .innerJoin(accountingPeriods, eq(documents.periodId, accountingPeriods.id))
    .leftJoin(users, eq(documents.assignedToUserId, users.id))
    .where(and(eq(documents.id, documentId), eq(documents.workspaceId, ctx.workspace.id)))
    .limit(1);

  if (!row) {
    throw new NotFoundError("Documento não encontrado.");
  }
  await assertCompanyAccess(db, ctx, row.companyId);
  return row;
}

export async function createDocument(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    docType: string;
    docNumber: string;
    docDate: string;
    description: string;
    amountMinor: number;
    status?: DocumentStatus;
    assignedToUserId?: string | null;
    notes?: string;
  }
) {
  const company = await assertCompanyAccess(db, ctx, input.companyId);

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, input.periodId),
        eq(accountingPeriods.companyId, company.id),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!period) {
    throw new ValidationError("O período seleccionado não pertence a esta empresa.");
  }

  if (input.assignedToUserId) {
    const [member] = await db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.assignedToUserId)
        )
      )
      .limit(1);
    if (!member) {
      throw new ValidationError("O utilizador atribuído não pertence a este escritório.");
    }
  }

  const dup = await detectPossibleDuplicate(db, {
    workspaceId: ctx.workspace.id,
    companyId: company.id,
    docType: input.docType.trim(),
    docNumber: input.docNumber.trim(),
    docDate: input.docDate,
    amountMinor: input.amountMinor,
  });

  const [doc] = await db
    .insert(documents)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      periodId: period.id,
      docType: input.docType.trim(),
      docNumber: input.docNumber.trim(),
      docDate: input.docDate,
      description: input.description.trim(),
      amountMinor: input.amountMinor,
      currency: company.defaultCurrency,
      status: input.status ?? "TO_PROCESS",
      assignedToUserId: input.assignedToUserId ?? ctx.user.id,
      notes: input.notes?.trim() ?? "",
      duplicateOfDocumentId: dup?.duplicateOfDocumentId ?? null,
      duplicateReason: dup?.duplicateReason ?? null,
      createdBy: ctx.user.id,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: company.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "DOCUMENT_CREATED",
    entityType: "document",
    entityId: doc.id,
    summary: `Documento ${doc.docType} n.º ${doc.docNumber} (${formatKz(doc.amountMinor)}) registado em ${company.name}${dup ? " [alerta de possível duplicado]" : ""}.`,
    after: doc,
  });

  return doc;
}

export async function updateDocument(
  db: AppDb,
  ctx: AuthContext,
  documentId: string,
  input: {
    docType?: string;
    docNumber?: string;
    docDate?: string;
    description?: string;
    amountMinor?: number;
    status?: DocumentStatus;
    assignedToUserId?: string | null;
    notes?: string;
    confirmNotDuplicate?: boolean;
  }
) {
  const [existing] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.workspaceId, ctx.workspace.id)))
    .limit(1);

  if (!existing) throw new NotFoundError("Documento não encontrado.");
  await assertCompanyAccess(db, ctx, existing.companyId);

  const nextType = input.docType?.trim() ?? existing.docType;
  const nextNum = input.docNumber?.trim() ?? existing.docNumber;
  const nextDate = input.docDate ?? existing.docDate;
  const nextAmount = input.amountMinor ?? existing.amountMinor;

  let dupUpdate: Partial<typeof documents.$inferInsert> = {};
  if (input.confirmNotDuplicate) {
    dupUpdate = {
      duplicateReviewedBy: ctx.user.id,
      duplicateReviewedAt: new Date(),
    };
  } else if (
    input.docType !== undefined ||
    input.docNumber !== undefined ||
    input.docDate !== undefined ||
    input.amountMinor !== undefined
  ) {
    if (input.assignedToUserId) {
    const [member] = await db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.assignedToUserId)
        )
      )
      .limit(1);
    if (!member) {
      throw new ValidationError("O utilizador atribuído não pertence a este escritório.");
    }
  }

  const dup = await detectPossibleDuplicate(db, {
      workspaceId: ctx.workspace.id,
      companyId: existing.companyId,
      docType: nextType,
      docNumber: nextNum,
      docDate: nextDate,
      amountMinor: nextAmount,
      excludeId: existing.id,
    });
    dupUpdate = {
      duplicateOfDocumentId: dup?.duplicateOfDocumentId ?? null,
      duplicateReason: dup?.duplicateReason ?? null,
      duplicateReviewedBy: null,
      duplicateReviewedAt: null,
    };
  }

  if (input.assignedToUserId) {
    const [member] = await db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.assignedToUserId)
        )
      )
      .limit(1);
    if (!member) {
      throw new ValidationError("O utilizador atribuído não pertence a este escritório.");
    }
  }

  const [updated] = await db
    .update(documents)
    .set({
      docType: nextType,
      docNumber: nextNum,
      docDate: nextDate,
      description: input.description?.trim() ?? existing.description,
      amountMinor: nextAmount,
      status: input.status ?? existing.status,
      ...(input.assignedToUserId !== undefined
        ? { assignedToUserId: input.assignedToUserId }
        : {}),
      ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
      ...dupUpdate,
      updatedAt: new Date(),
    })
    .where(eq(documents.id, existing.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: existing.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: input.confirmNotDuplicate ? "DOCUMENT_DUPLICATE_REVIEWED" : "DOCUMENT_UPDATED",
    entityType: "document",
    entityId: updated.id,
    summary: input.confirmNotDuplicate
      ? `Revisão humana confirmou que o documento ${updated.docType} n.º ${updated.docNumber} não é duplicado.`
      : `Documento ${updated.docType} n.º ${updated.docNumber} actualizado (estado: ${updated.status}).`,
    before: existing,
    after: updated,
  });

  return updated;
}

// ============================================================================
// TAREFAS DE FECHO E ROTINA
// ============================================================================

export async function listTasks(
  db: AppDb,
  ctx: AuthContext,
  filters?: {
    companyId?: string;
    periodId?: string;
    status?: TaskStatus | "ALL";
    assignedToUserId?: string;
  }
) {
  let companyIds: string[];
  if (filters?.companyId) {
    await assertCompanyAccess(db, ctx, filters.companyId);
    companyIds = [filters.companyId];
  } else {
    companyIds = await getAccessibleCompanyIds(db, ctx);
  }
  if (companyIds.length === 0) return [];

  const conditions = [
    eq(tasks.workspaceId, ctx.workspace.id),
    inArray(tasks.companyId, companyIds),
  ];
  if (filters?.periodId) conditions.push(eq(tasks.periodId, filters.periodId));
  if (filters?.status && filters.status !== "ALL") conditions.push(eq(tasks.status, filters.status));
  if (filters?.assignedToUserId) {
    conditions.push(eq(tasks.assignedToUserId, filters.assignedToUserId));
  }

  return db
    .select({
      id: tasks.id,
      workspaceId: tasks.workspaceId,
      companyId: tasks.companyId,
      companyName: companies.name,
      periodId: tasks.periodId,
      periodName: accountingPeriods.name,
      documentId: tasks.documentId,
      title: tasks.title,
      description: tasks.description,
      dueDate: tasks.dueDate,
      status: tasks.status,
      priority: tasks.priority,
      assignedToUserId: tasks.assignedToUserId,
      assignedToName: users.name,
      createdAt: tasks.createdAt,
    })
    .from(tasks)
    .innerJoin(companies, eq(tasks.companyId, companies.id))
    .leftJoin(accountingPeriods, eq(tasks.periodId, accountingPeriods.id))
    .leftJoin(users, eq(tasks.assignedToUserId, users.id))
    .where(and(...conditions))
    .orderBy(desc(tasks.createdAt));
}

export async function createTask(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId?: string | null;
    documentId?: string | null;
    title: string;
    description?: string;
    dueDate?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
    assignedToUserId?: string | null;
  }
) {
  await assertCompanyAccess(db, ctx, input.companyId);

  if (input.periodId) {
    const [period] = await db
      .select({ id: accountingPeriods.id })
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, input.periodId),
          eq(accountingPeriods.companyId, input.companyId),
          eq(accountingPeriods.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1);
    if (!period) {
      throw new ValidationError("O período seleccionado não pertence a esta empresa.");
    }
  }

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
      throw new ValidationError("O documento indicado não pertence a esta empresa.");
    }
  }

  if (input.assignedToUserId) {
    const [member] = await db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.assignedToUserId)
        )
      )
      .limit(1);
    if (!member) {
      throw new ValidationError("O utilizador atribuído não pertence a este escritório.");
    }
  }

  const [task] = await db
    .insert(tasks)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId ?? null,
      documentId: input.documentId ?? null,
      title: input.title.trim(),
      description: input.description?.trim() ?? "",
      dueDate: input.dueDate ?? null,
      status: input.status ?? "TODO",
      priority: input.priority ?? "MEDIUM",
      assignedToUserId: input.assignedToUserId ?? ctx.user.id,
      createdBy: ctx.user.id,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "TASK_CREATED",
    entityType: "task",
    entityId: task.id,
    summary: `Tarefa "${task.title}" criada${task.dueDate ? ` (prazo ${formatDateAO(task.dueDate)})` : ""}.`,
    after: task,
  });

  return task;
}

export async function updateTask(
  db: AppDb,
  ctx: AuthContext,
  taskId: string,
  input: {
    title?: string;
    description?: string;
    dueDate?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
    assignedToUserId?: string | null;
  }
) {
  const [existing] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, ctx.workspace.id)))
    .limit(1);

  if (!existing) throw new NotFoundError("Tarefa não encontrada.");
  await assertCompanyAccess(db, ctx, existing.companyId);

  if (input.assignedToUserId) {
    const [member] = await db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.assignedToUserId)
        )
      )
      .limit(1);
    if (!member) {
      throw new ValidationError("O utilizador atribuído não pertence a este escritório.");
    }
  }

  const [updated] = await db
    .update(tasks)
    .set({
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.assignedToUserId !== undefined
        ? { assignedToUserId: input.assignedToUserId }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(tasks.id, existing.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: existing.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "TASK_UPDATED",
    entityType: "task",
    entityId: updated.id,
    summary: `Tarefa "${updated.title}" actualizada (estado: ${updated.status}).`,
    before: existing,
    after: updated,
  });

  return updated;
}
