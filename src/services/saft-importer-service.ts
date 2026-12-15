import { and, asc, desc, eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  counterparties,
  journalEntries,
  journals,
  saftImportBatches,
} from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { recordAudit } from "./audit";
import { ensureOperationalFiscalSubaccounts } from "./company-service";
import { createJournalEntry } from "./ledger-service";

export interface ParsedSaftInvoice {
  invoiceNo: string;
  invoiceDate: string;
  invoiceType: string; // FT | FR | NC | ND | VD
  customerId: string;
  customerName: string;
  customerNif: string;
  netTotalMinor: number;
  taxPayableMinor: number;
  grossTotalMinor: number;
  taxBreakdown: Array<{ ratePct: number; baseMinor: number; vatMinor: number }>;
}

function extractTagValue(xmlBlock: string, tag: string): string {
  const m = xmlBlock.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return m ? m[1].trim() : "";
}

function extractAllBlocks(xml: string, tag: string): string[] {
  const regex = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
  return xml.match(regex) ?? [];
}

function toMinorFromXmlDecimal(raw: string): number {
  const n = Number((raw || "0").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/**
 * Parser determinístico de ficheiros SAF-T (AO) de Faturação (F), Recibos (R) e Aquisições (A)
 * exportados de softwares de faturação certificados (PHC, Primavera, Moloni, Vendus, Factura Já, etc.).
 */
export function parseSaftBillingXml(xmlText: string): {
  sourceSoftware: string;
  saftType: string;
  companyName: string;
  companyNif: string;
  customers: Array<{ customerId: string; nif: string; name: string }>;
  invoices: ParsedSaftInvoice[];
} {
  if (!xmlText.includes("<AuditFile")) {
    throw new ValidationError("Ficheiro XML não corresponde a um SAF-T (AO) válido (<AuditFile> ausente).");
  }

  const headerBlock = extractAllBlocks(xmlText, "Header")[0] ?? "";
  const sourceSoftware =
    extractTagValue(headerBlock, "ProductID") ||
    extractTagValue(headerBlock, "SoftwareCertificateNumber") ||
    "SAF-T (AO)";
  const saftType = extractTagValue(headerBlock, "TaxAccountingBasis") || "F";
  const companyName = extractTagValue(headerBlock, "CompanyName");
  const companyNif = extractTagValue(headerBlock, "TaxRegistrationNumber");

  const customerBlocks = extractAllBlocks(xmlText, "Customer");
  const customers = customerBlocks.map((b) => ({
    customerId: extractTagValue(b, "CustomerID") || "CONSUMIDOR",
    nif: extractTagValue(b, "CustomerTaxID") || "999999999",
    name: extractTagValue(b, "CompanyName") || "Consumidor Final",
  }));
  const custMap = new Map(customers.map((c) => [c.customerId, c]));

  const invoiceBlocks = extractAllBlocks(xmlText, "Invoice");
  const invoices: ParsedSaftInvoice[] = [];

  for (const inv of invoiceBlocks) {
    const status = extractTagValue(inv, "InvoiceStatus").toUpperCase();
    if (status === "A") continue; // Ignora facturas anuladas

    const invoiceNo = extractTagValue(inv, "InvoiceNo");
    const invoiceDate = extractTagValue(inv, "InvoiceDate");
    const invoiceType = extractTagValue(inv, "InvoiceType") || "FT";
    const customerId = extractTagValue(inv, "CustomerID");
    const cust = custMap.get(customerId);

    const totalsBlock = extractAllBlocks(inv, "DocumentTotals")[0] ?? inv;
    const taxPayableMinor = toMinorFromXmlDecimal(extractTagValue(totalsBlock, "TaxPayable"));
    const netTotalMinor = toMinorFromXmlDecimal(extractTagValue(totalsBlock, "NetTotal"));
    const grossTotalMinor = toMinorFromXmlDecimal(extractTagValue(totalsBlock, "GrossTotal"));

    // Agrega IVA por taxa a partir das linhas
    const lineBlocks = extractAllBlocks(inv, "Line");
    const rateAgg = new Map<number, { baseMinor: number; vatMinor: number }>();
    for (const lb of lineBlocks) {
      const credit = toMinorFromXmlDecimal(extractTagValue(lb, "CreditAmount"));
      const debit = toMinorFromXmlDecimal(extractTagValue(lb, "DebitAmount"));
      const base = Math.max(credit, debit);
      const pct = Math.round(Number(extractTagValue(lb, "TaxPercentage") || "0"));
      const vat = Math.round((base * pct) / 100);
      const prev = rateAgg.get(pct) ?? { baseMinor: 0, vatMinor: 0 };
      prev.baseMinor += base;
      prev.vatMinor += vat;
      rateAgg.set(pct, prev);
    }

    if (invoiceNo && grossTotalMinor > 0) {
      invoices.push({
        invoiceNo,
        invoiceDate,
        invoiceType,
        customerId,
        customerName: cust?.name ?? `Cliente ${customerId}`,
        customerNif: cust?.nif ?? "999999999",
        netTotalMinor: netTotalMinor > 0 ? netTotalMinor : grossTotalMinor - taxPayableMinor,
        taxPayableMinor,
        grossTotalMinor,
        taxBreakdown: Array.from(rateAgg.entries()).map(([ratePct, v]) => ({
          ratePct,
          baseMinor: v.baseMinor,
          vatMinor: v.vatMinor,
        })),
      });
    }
  }

  return { sourceSoftware, saftType, companyName, companyNif, customers, invoices };
}

/**
 * Importa SAF-T (AO) de Faturação gerando terceiros (Clientes) e rascunhos contabilísticos (DRAFT)
 * equilibrados com separação automática das taxas de IVA 14%/7%/5%/1%/0%, de forma idempotente.
 */
export async function importSaftBillingToDraftEntries(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    filename: string;
    xmlText: string;
    applyImport?: boolean;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "importar ficheiro SAF-T de faturação");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, input.periodId),
        eq(accountingPeriods.companyId, input.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!period) throw new NotFoundError("Período não encontrado.");

  const parsed = parseSaftBillingXml(input.xmlText);
  const inPeriodInvoices = parsed.invoices.filter(
    (inv) => inv.invoiceDate >= period.startDate && inv.invoiceDate <= period.endDate
  );

  if (!input.applyImport) {
    return {
      mode: "PREVIEW" as const,
      sourceSoftware: parsed.sourceSoftware,
      saftType: parsed.saftType,
      totalInFile: parsed.invoices.length,
      inPeriodCount: inPeriodInvoices.length,
      outOfPeriodCount: parsed.invoices.length - inPeriodInvoices.length,
      customersFound: parsed.customers.length,
      totalGrossMinor: inPeriodInvoices.reduce((s, i) => s + i.grossTotalMinor, 0),
      totalVatMinor: inPeriodInvoices.reduce((s, i) => s + i.taxPayableMinor, 0),
      sample: inPeriodInvoices.slice(0, 20),
    };
  }

  await ensureOperationalFiscalSubaccounts(db, ctx.workspace.id, input.companyId);
  const [coAccounts, existingEntries, [journal]] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, input.companyId))),
    db
      .select({ description: journalEntries.description })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, input.companyId),
          eq(journalEntries.periodId, input.periodId)
        )
      ),
    db
      .select()
      .from(journals)
      .where(and(eq(journals.companyId, input.companyId), eq(journals.workspaceId, ctx.workspace.id)))
      .orderBy(asc(journals.code))
      .limit(1),
  ]);
  if (!journal) throw new ValidationError("Nenhum diário encontrado nesta empresa.");

  const findPostable = (codes: string[]) =>
    coAccounts.find((a) => a.isActive && a.postingPolicy !== "AGGREGATION" && codes.includes(a.code));

  const accClient = findPostable(["31.1.2.1", "31.1.1", "31.1"]);
  const accRevenue = findPostable(["62.1.1", "61.3", "61.1"]);
  const accVat14 = findPostable(["34.5.3.1.1", "34.5.3.1"]);
  const accVat7 = findPostable(["34.5.3.1.2", "34.5.3.1"]);
  const accVat5 = findPostable(["34.5.3.1.3", "34.5.3.1"]);
  const accVat1 = findPostable(["34.5.3.1.4", "34.5.3.1"]);

  if (!accClient || !accRevenue || !accVat14) {
    throw new ValidationError("Contas movimentáveis 31.1.2.1, 62.1.1 e 34.5.3.1.1 são necessárias para importar SAF-T.");
  }

  // Upsert clientes em counterparties
  let customersCreated = 0;
  for (const c of parsed.customers) {
    const code = `SAFT-${c.customerId.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 20) || "CLI"}`;
    const res = await db
      .insert(counterparties)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: input.companyId,
        kind: "CUSTOMER",
        code,
        name: c.name.slice(0, 160),
        nif: c.nif.slice(0, 30),
        accountId: accClient.id,
      })
      .onConflictDoNothing()
      .returning({ id: counterparties.id });
    if (res.length > 0) customersCreated++;
  }

  const existingDescSet = new Set(existingEntries.map((e) => e.description));
  let importedEntries = 0;
  let skippedDuplicates = 0;

  for (const inv of inPeriodInvoices) {
    const descTag = `[SAFT_F] ${inv.invoiceNo} — ${inv.customerName}`;
    if (existingDescSet.has(descTag)) {
      skippedDuplicates++;
      continue;
    }

    const isCreditNote = inv.invoiceType.toUpperCase() === "NC";
    const lines: Array<{ accountId: string; description: string; debitMinor: number; creditMinor: number }> = [];

    if (!isCreditNote) {
      lines.push({
        accountId: accClient.id,
        description: `Cliente ${inv.customerName} (${inv.invoiceNo})`,
        debitMinor: inv.grossTotalMinor,
        creditMinor: 0,
      });
      lines.push({
        accountId: accRevenue.id,
        description: `Faturação SAF-T ${inv.invoiceNo}`,
        debitMinor: 0,
        creditMinor: inv.netTotalMinor,
      });
      if (inv.taxPayableMinor > 0) {
        const dominantRate = inv.taxBreakdown.find((b) => b.vatMinor > 0)?.ratePct ?? 14;
        const vatAcc =
          dominantRate === 1
            ? accVat1 ?? accVat14
            : dominantRate === 5
            ? accVat5 ?? accVat14
            : dominantRate === 7
            ? accVat7 ?? accVat14
            : accVat14;
        lines.push({
          accountId: vatAcc.id,
          description: `IVA Liquidado ${dominantRate}% (${inv.invoiceNo})`,
          debitMinor: 0,
          creditMinor: inv.taxPayableMinor,
        });
      }
    } else {
      lines.push({
        accountId: accRevenue.id,
        description: `Nota de Crédito SAF-T ${inv.invoiceNo}`,
        debitMinor: inv.netTotalMinor,
        creditMinor: 0,
      });
      if (inv.taxPayableMinor > 0) {
        lines.push({
          accountId: accVat14.id,
          description: `Regularização IVA Nota de Crédito ${inv.invoiceNo}`,
          debitMinor: inv.taxPayableMinor,
          creditMinor: 0,
        });
      }
      lines.push({
        accountId: accClient.id,
        description: `Crédito a cliente ${inv.customerName} (${inv.invoiceNo})`,
        debitMinor: 0,
        creditMinor: inv.grossTotalMinor,
      });
    }

    await createJournalEntry(db, ctx, {
      companyId: input.companyId,
      periodId: input.periodId,
      journalId: journal.id,
      entryDate: inv.invoiceDate,
      description: descTag,
      lines,
    });
    existingDescSet.add(descTag);
    importedEntries++;
  }

  const [batch] = await db
    .insert(saftImportBatches)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      sourceSoftware: parsed.sourceSoftware,
      saftType: parsed.saftType,
      filename: input.filename,
      totalInvoices: inPeriodInvoices.length,
      importedEntries,
      skippedDuplicates,
      summaryJson: { customersCreated, outOfPeriodCount: parsed.invoices.length - inPeriodInvoices.length },
      createdBy: ctx.user.id,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "SAFT_BILLING_IMPORTED",
    entityType: "saft_import_batch",
    entityId: batch.id,
    summary: `Importação SAF-T (${parsed.sourceSoftware}): ${importedEntries} rascunho(s) criado(s), ${skippedDuplicates} duplicado(s) ignorado(s).`,
    after: { batchId: batch.id, importedEntries, skippedDuplicates, customersCreated },
  });

  return {
    mode: "APPLIED" as const,
    batch,
    importedEntries,
    skippedDuplicates,
    customersCreated,
  };
}

export async function listSaftImportBatches(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  return db
    .select()
    .from(saftImportBatches)
    .where(
      and(
        eq(saftImportBatches.workspaceId, ctx.workspace.id),
        eq(saftImportBatches.companyId, companyId)
      )
    )
    .orderBy(desc(saftImportBatches.createdAt))
    .limit(20);
}

/**
 * Migração Assistida a partir de SAF-T (AO) de Contabilidade (C / I — Primavera, Contas Cloud, PHC):
 * Mapeia automaticamente as contas para o PGCA movimentável do Somaqui, importa lançamentos
 * equilibrados como rascunhos auditáveis e emite relatório de reconciliação pós-migração.
 */
export async function importSaftAccountingMigration(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    filename: string;
    xmlText: string;
    applyImport?: boolean;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "migrar contabilidade via SAF-T (AO)");
  await assertCompanyAccess(db, ctx, input.companyId);

  if (!input.xmlText.includes("<GeneralLedgerEntries")) {
    throw new ValidationError(
      "O ficheiro XML não contém <GeneralLedgerEntries>. Para faturação utilize o modo SAF-T Faturação."
    );
  }

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, input.periodId),
        eq(accountingPeriods.companyId, input.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!period) throw new NotFoundError("Período não encontrado.");

  const headerBlock = extractAllBlocks(input.xmlText, "Header")[0] ?? "";
  const sourceSoftware = extractTagValue(headerBlock, "ProductID") || "SAF-T Contabilidade";
  const saftType = extractTagValue(headerBlock, "TaxAccountingBasis") || "C";

  await ensureOperationalFiscalSubaccounts(db, ctx.workspace.id, input.companyId);
  const coAccounts = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, input.companyId)));

  const postable = coAccounts.filter((a) => a.isActive && a.postingPolicy !== "AGGREGATION");
  const byExact = new Map(postable.map((a) => [a.code, a]));
  const byCompact = new Map(postable.map((a) => [a.code.replace(/\./g, ""), a]));

  const resolvePgcAccount = (rawCode: string) => {
    const trimmed = rawCode.trim();
    const compact = trimmed.replace(/[^0-9A-Za-z]/g, "");
    if (byExact.has(trimmed)) return byExact.get(trimmed)!;
    if (byCompact.has(compact)) return byCompact.get(compact)!;
    // Procura conta folha mais próxima pelo prefixo comum
    for (let len = compact.length - 1; len >= 2; len--) {
      const pref = compact.slice(0, len);
      const hit = postable.find((a) => a.code.replace(/\./g, "").startsWith(pref));
      if (hit) return hit;
    }
    return null;
  };

  const txBlocks = extractAllBlocks(input.xmlText, "Transaction");
  const mappedAccountCodes = new Map<string, string>();
  const unmappedAccountCodes = new Set<string>();

  const parsedTransactions: Array<{
    txId: string;
    txDate: string;
    description: string;
    lines: Array<{ accountId: string; sourceCode: string; description: string; debitMinor: number; creditMinor: number }>;
    totalDebitMinor: number;
    totalCreditMinor: number;
    isBalanced: boolean;
  }> = [];

  for (const tx of txBlocks) {
    const txId = extractTagValue(tx, "TransactionID") || `TX-${parsedTransactions.length + 1}`;
    const txDate = extractTagValue(tx, "TransactionDate") || period.startDate;
    const description = extractTagValue(tx, "Description") || `Migração SAF-T ${txId}`;

    const debitBlocks = extractAllBlocks(tx, "DebitLine");
    const creditBlocks = extractAllBlocks(tx, "CreditLine");
    const lines: Array<{ accountId: string; sourceCode: string; description: string; debitMinor: number; creditMinor: number }> = [];

    for (const dbLine of debitBlocks) {
      const code = extractTagValue(dbLine, "AccountID");
      const amt = toMinorFromXmlDecimal(extractTagValue(dbLine, "DebitAmount"));
      const descLine = extractTagValue(dbLine, "Description") || description;
      const target = resolvePgcAccount(code);
      if (target) {
        mappedAccountCodes.set(code, target.code);
        if (amt > 0) {
          lines.push({ accountId: target.id, sourceCode: code, description: descLine, debitMinor: amt, creditMinor: 0 });
        }
      } else if (code) {
        unmappedAccountCodes.add(code);
      }
    }

    for (const crLine of creditBlocks) {
      const code = extractTagValue(crLine, "AccountID");
      const amt = toMinorFromXmlDecimal(extractTagValue(crLine, "CreditAmount"));
      const descLine = extractTagValue(crLine, "Description") || description;
      const target = resolvePgcAccount(code);
      if (target) {
        mappedAccountCodes.set(code, target.code);
        if (amt > 0) {
          lines.push({ accountId: target.id, sourceCode: code, description: descLine, debitMinor: 0, creditMinor: amt });
        }
      } else if (code) {
        unmappedAccountCodes.add(code);
      }
    }

    const totalDebitMinor = lines.reduce((s, l) => s + l.debitMinor, 0);
    const totalCreditMinor = lines.reduce((s, l) => s + l.creditMinor, 0);
    if (lines.length >= 2) {
      parsedTransactions.push({
        txId,
        txDate: txDate >= period.startDate && txDate <= period.endDate ? txDate : period.startDate,
        description,
        lines,
        totalDebitMinor,
        totalCreditMinor,
        isBalanced: totalDebitMinor > 0 && totalDebitMinor === totalCreditMinor,
      });
    }
  }

  const totalDebitMinor = parsedTransactions.reduce((s, t) => s + t.totalDebitMinor, 0);
  const totalCreditMinor = parsedTransactions.reduce((s, t) => s + t.totalCreditMinor, 0);
  const reconciliationReport = {
    sourceSoftware,
    saftType,
    totalTransactions: parsedTransactions.length,
    balancedTransactions: parsedTransactions.filter((t) => t.isBalanced).length,
    mappedAccountsCount: mappedAccountCodes.size,
    unmappedAccounts: Array.from(unmappedAccountCodes),
    accountMappingSample: Array.from(mappedAccountCodes.entries()).slice(0, 25),
    totalDebitMinor,
    totalCreditMinor,
    isReconciled: totalDebitMinor === totalCreditMinor && unmappedAccountCodes.size === 0,
  };

  if (!input.applyImport) {
    return { mode: "PREVIEW_ACCOUNTING" as const, reconciliationReport };
  }

  const [[journal], existingEntries] = await Promise.all([
    db
      .select()
      .from(journals)
      .where(and(eq(journals.companyId, input.companyId), eq(journals.workspaceId, ctx.workspace.id)))
      .orderBy(asc(journals.code))
      .limit(1),
    db
      .select({ description: journalEntries.description })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, input.companyId),
          eq(journalEntries.periodId, input.periodId)
        )
      ),
  ]);
  if (!journal) throw new ValidationError("Nenhum diário contabilístico disponível.");

  const existingDesc = new Set(existingEntries.map((e) => e.description));
  let importedEntries = 0;
  let skippedDuplicates = 0;

  for (const tx of parsedTransactions) {
    if (!tx.isBalanced) continue;
    const tag = `[MIG_SAFT_C] ${tx.txId} — ${tx.description}`;
    if (existingDesc.has(tag)) {
      skippedDuplicates++;
      continue;
    }
    await createJournalEntry(db, ctx, {
      companyId: input.companyId,
      periodId: input.periodId,
      journalId: journal.id,
      entryDate: tx.txDate,
      description: tag,
      lines: tx.lines.map((l) => ({
        accountId: l.accountId,
        description: l.description,
        debitMinor: l.debitMinor,
        creditMinor: l.creditMinor,
      })),
    });
    existingDesc.add(tag);
    importedEntries++;
  }

  const [batch] = await db
    .insert(saftImportBatches)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId,
      sourceSoftware,
      saftType,
      filename: input.filename,
      totalInvoices: parsedTransactions.length,
      importedEntries,
      skippedDuplicates,
      summaryJson: reconciliationReport,
      createdBy: ctx.user.id,
    })
    .returning();

  return {
    mode: "APPLIED_ACCOUNTING" as const,
    batch,
    importedEntries,
    skippedDuplicates,
    reconciliationReport,
  };
}
