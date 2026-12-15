import { and, asc, eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import { accounts, counterparties } from "@/db/schema";
import {
  assertActiveLicense,
  assertCompanyAccess,
  assertRole,
  type AuthContext,
} from "@/lib/auth";
import { validateAngolanNif } from "@/lib/angola-tax";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { recordAudit } from "./audit";

export async function listCounterparties(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  kind?: "CUSTOMER" | "SUPPLIER" | "BOTH" | "ALL"
) {
  await assertCompanyAccess(db, ctx, companyId);

  const rows = await db
    .select({
      id: counterparties.id,
      companyId: counterparties.companyId,
      kind: counterparties.kind,
      code: counterparties.code,
      name: counterparties.name,
      nif: counterparties.nif,
      accountId: counterparties.accountId,
      accountCode: accounts.code,
      accountName: accounts.name,
      taxResidency: counterparties.taxResidency,
      countryCode: counterparties.countryCode,
      address: counterparties.address,
      city: counterparties.city,
      province: counterparties.province,
      postalCode: counterparties.postalCode,
      phone: counterparties.phone,
      email: counterparties.email,
      withholdingRegime: counterparties.withholdingRegime,
      vatWithholdingRegime: counterparties.vatWithholdingRegime,
      selfBilling: counterparties.selfBilling,
      isActive: counterparties.isActive,
      notes: counterparties.notes,
      createdAt: counterparties.createdAt,
    })
    .from(counterparties)
    .leftJoin(accounts, eq(counterparties.accountId, accounts.id))
    .where(
      and(
        eq(counterparties.workspaceId, ctx.workspace.id),
        eq(counterparties.companyId, companyId)
      )
    )
    .orderBy(asc(counterparties.code));

  if (!kind || kind === "ALL") return rows;
  if (kind === "CUSTOMER") {
    return rows.filter((r) => r.kind === "CUSTOMER" || r.kind === "BOTH");
  }
  if (kind === "SUPPLIER") {
    return rows.filter((r) => r.kind === "SUPPLIER" || r.kind === "BOTH");
  }
  return rows.filter((r) => r.kind === kind);
}

async function assertValidCounterpartyAccount(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  accountId: string | null | undefined,
  kind: "CUSTOMER" | "SUPPLIER" | "BOTH"
) {
  if (!accountId) return null;
  const [acc] = await db
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      isActive: accounts.isActive,
      postingPolicy: accounts.postingPolicy,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.id, accountId),
        eq(accounts.companyId, companyId),
        eq(accounts.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!acc) {
    throw new ValidationError("A subconta contabilística indicada não pertence a esta empresa.");
  }
  if (!acc.isActive) {
    throw new ValidationError(`A subconta ${acc.code} está inactiva.`);
  }
  if (acc.postingPolicy === "AGGREGATION") {
    throw new ValidationError(
      `A conta ${acc.code} (${acc.name}) é uma conta de agregação. Associe uma subconta movimentável (ex.: 31.1.2.1 para clientes ou 32.1.2.1 para fornecedores).`
    );
  }
  if (kind === "CUSTOMER" && !acc.code.startsWith("31")) {
    throw new ValidationError(
      `Clientes devem estar associados a uma subconta da conta 31 (Clientes). Conta indicada: ${acc.code}.`
    );
  }
  if (kind === "SUPPLIER" && !acc.code.startsWith("32")) {
    throw new ValidationError(
      `Fornecedores devem estar associados a uma subconta da conta 32 (Fornecedores). Conta indicada: ${acc.code}.`
    );
  }
  if (kind === "BOTH" && !acc.code.startsWith("31") && !acc.code.startsWith("32")) {
    throw new ValidationError(
      `Terceiros mistos devem estar ligados a uma subconta 31.x ou 32.x. Conta indicada: ${acc.code}.`
    );
  }
  return acc;
}

export async function createCounterparty(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    kind: "CUSTOMER" | "SUPPLIER" | "BOTH";
    code: string;
    name: string;
    nif: string;
    accountId?: string | null;
    taxResidency?: "RESIDENT" | "PERMANENT_ESTABLISHMENT" | "NON_RESIDENT";
    countryCode?: string;
    address?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    phone?: string;
    email?: string;
    withholdingRegime?: "STANDARD" | "EXEMPT" | "NON_RESIDENT_6_5" | "SELF_BILLING";
    vatWithholdingRegime?: "NONE" | "CAPTIVE_50" | "CAPTIVE_100";
    selfBilling?: boolean;
    notes?: string;
  }
) {
  assertActiveLicense(ctx);
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "registar clientes ou fornecedores");
  await assertCompanyAccess(db, ctx, input.companyId);

  const taxResidency = input.taxResidency ?? "RESIDENT";
  const countryCode = (input.countryCode ?? "AO").trim().toUpperCase();
  const nifCheck = validateAngolanNif(input.nif, {
    allowForeign: taxResidency === "NON_RESIDENT" || countryCode !== "AO",
    countryCode,
  });
  if (!nifCheck.valid) {
    throw new ValidationError(nifCheck.error ?? "NIF do terceiro inválido.");
  }

  let resolvedAccountId = input.accountId ?? null;
  if (resolvedAccountId) {
    await assertValidCounterpartyAccount(db, ctx, input.companyId, resolvedAccountId, input.kind);
  } else {
    // Associa automaticamente a subconta PGCA movimentável por omissão (31.1.2.1 ou 32.1.2.1)
    const defaultCode =
      input.kind === "SUPPLIER"
        ? taxResidency === "NON_RESIDENT"
          ? "32.1.2.2"
          : "32.1.2.1"
        : taxResidency === "NON_RESIDENT"
        ? "31.1.2.2"
        : "31.1.2.1";
    const [defaultAcc] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.workspaceId, ctx.workspace.id),
          eq(accounts.companyId, input.companyId),
          eq(accounts.code, defaultCode),
          eq(accounts.isActive, true)
        )
      )
      .limit(1);
    resolvedAccountId = defaultAcc?.id ?? null;
  }

  const [created] = await db
    .insert(counterparties)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      kind: input.kind,
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      nif: nifCheck.normalized,
      accountId: resolvedAccountId,
      taxResidency,
      countryCode,
      address: input.address?.trim() ?? "",
      city: input.city?.trim() ?? "",
      province: input.province?.trim() ?? "",
      postalCode: input.postalCode?.trim() ?? "",
      phone: input.phone?.trim() ?? "",
      email: input.email?.trim() ?? "",
      withholdingRegime: input.withholdingRegime ?? "STANDARD",
      vatWithholdingRegime: input.vatWithholdingRegime ?? "NONE",
      selfBilling: input.selfBilling ?? false,
      notes: input.notes?.trim() ?? "",
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "COUNTERPARTY_CREATED",
    entityType: "counterparty",
    entityId: created.id,
    summary: `Terceiro ${created.code} (${created.kind}) — ${created.name} (NIF ${created.nif}) registado.`,
    after: created,
  });

  return created;
}

export async function updateCounterparty(
  db: AppDb,
  ctx: AuthContext,
  id: string,
  input: {
    kind?: "CUSTOMER" | "SUPPLIER" | "BOTH";
    name?: string;
    nif?: string;
    accountId?: string | null;
    taxResidency?: "RESIDENT" | "PERMANENT_ESTABLISHMENT" | "NON_RESIDENT";
    countryCode?: string;
    address?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    phone?: string;
    email?: string;
    withholdingRegime?: "STANDARD" | "EXEMPT" | "NON_RESIDENT_6_5" | "SELF_BILLING";
    vatWithholdingRegime?: "NONE" | "CAPTIVE_50" | "CAPTIVE_100";
    selfBilling?: boolean;
    isActive?: boolean;
    notes?: string;
  }
) {
  assertActiveLicense(ctx);
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "alterar cadastro de terceiros");

  const [existing] = await db
    .select()
    .from(counterparties)
    .where(and(eq(counterparties.id, id), eq(counterparties.workspaceId, ctx.workspace.id)))
    .limit(1);

  if (!existing) throw new NotFoundError("Terceiro não encontrado.");
  await assertCompanyAccess(db, ctx, existing.companyId);

  const nextKind = (input.kind ?? existing.kind) as "CUSTOMER" | "SUPPLIER" | "BOTH";
  const nextResidency = (input.taxResidency ?? existing.taxResidency) as
    | "RESIDENT"
    | "PERMANENT_ESTABLISHMENT"
    | "NON_RESIDENT";
  const nextCountry = (input.countryCode ?? existing.countryCode).trim().toUpperCase();

  let normalizedNif = existing.nif;
  if (input.nif !== undefined) {
    const check = validateAngolanNif(input.nif, {
      allowForeign: nextResidency === "NON_RESIDENT" || nextCountry !== "AO",
      countryCode: nextCountry,
    });
    if (!check.valid) throw new ValidationError(check.error ?? "NIF do terceiro inválido.");
    normalizedNif = check.normalized;
  }

  if (input.accountId !== undefined && input.accountId !== null) {
    await assertValidCounterpartyAccount(db, ctx, existing.companyId, input.accountId, nextKind);
  }

  const [updated] = await db
    .update(counterparties)
    .set({
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.nif !== undefined ? { nif: normalizedNif } : {}),
      ...(input.accountId !== undefined ? { accountId: input.accountId } : {}),
      ...(input.taxResidency !== undefined ? { taxResidency: input.taxResidency } : {}),
      ...(input.countryCode !== undefined ? { countryCode: nextCountry } : {}),
      ...(input.address !== undefined ? { address: input.address.trim() } : {}),
      ...(input.city !== undefined ? { city: input.city.trim() } : {}),
      ...(input.province !== undefined ? { province: input.province.trim() } : {}),
      ...(input.postalCode !== undefined ? { postalCode: input.postalCode.trim() } : {}),
      ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
      ...(input.email !== undefined ? { email: input.email.trim() } : {}),
      ...(input.withholdingRegime !== undefined ? { withholdingRegime: input.withholdingRegime } : {}),
      ...(input.vatWithholdingRegime !== undefined
        ? { vatWithholdingRegime: input.vatWithholdingRegime }
        : {}),
      ...(input.selfBilling !== undefined ? { selfBilling: input.selfBilling } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
      updatedAt: new Date(),
    })
    .where(eq(counterparties.id, existing.id))
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: existing.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "COUNTERPARTY_UPDATED",
    entityType: "counterparty",
    entityId: updated.id,
    summary: `Terceiro ${updated.code} — ${updated.name} actualizado.`,
    before: existing,
    after: updated,
  });

  return updated;
}
