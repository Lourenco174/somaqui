import { and, asc, desc, eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  einvoiceBatches,
  einvoiceSeries,
  fixedAssetDepreciations,
  fixedAssets,
  inventoryItems,
  journals,
} from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { recordAudit } from "./audit";
import { createJournalEntry } from "./ledger-service";
import {
  applyBps,
  getActiveTaxRuleSet,
  type FixedAssetsRuleSet,
} from "./tax-rules-service";

// ============================================================================
// 1. ACTIVOS FIXOS / IMOBILIZADO (Decreto Presidencial n.º 207/15)
// ============================================================================

export async function listFixedAssetCategories(db: AppDb, caeCode?: string) {
  const ruleSet = await getActiveTaxRuleSet<FixedAssetsRuleSet>(db, "FIXED_ASSETS");
  const cae2 = (caeCode ?? "").trim().slice(0, 2);
  const categories = ruleSet.rules.categories.map((c) => {
    const prefixes = c.caePrefix.split(",").map((p) => p.trim());
    const matchesCae = !cae2 || prefixes.includes("*") || prefixes.includes(cae2);
    return { ...c, matchesCae };
  });
  return {
    versionLabel: ruleSet.versionLabel,
    legalReference: ruleSet.legalReference,
    categories,
  };
}

export async function createFixedAsset(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    assetCode: string;
    description: string;
    caeCode?: string;
    categoryCode: string;
    assetAccountId?: string | null;
    accumDeprAccountId?: string | null;
    deprExpenseAccountId?: string | null;
    acquisitionDate: string;
    startUseDate: string;
    acquisitionCostMinor: number;
    residualValueMinor?: number;
    accountingRateBps?: number;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "registar activo fixo");
  await assertCompanyAccess(db, ctx, input.companyId);
  if (input.acquisitionCostMinor <= 0) {
    throw new ValidationError("O custo de aquisição do bem deve ser positivo.");
  }

  const ruleSet = await getActiveTaxRuleSet<FixedAssetsRuleSet>(db, "FIXED_ASSETS", input.acquisitionDate);
  const cat =
    ruleSet.rules.categories.find((c) => c.code === input.categoryCode) ??
    ruleSet.rules.categories[0];

  const fiscalMaxRateBps = cat.maxRateBps;
  const accountingRateBps = input.accountingRateBps ?? fiscalMaxRateBps;

  const [asset] = await db
    .insert(fixedAssets)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      assetCode: input.assetCode.trim().toUpperCase(),
      description: input.description.trim(),
      caeCode: input.caeCode?.trim() ?? "",
      categoryCode: cat.code,
      assetAccountId: input.assetAccountId ?? null,
      accumDeprAccountId: input.accumDeprAccountId ?? null,
      deprExpenseAccountId: input.deprExpenseAccountId ?? null,
      acquisitionDate: input.acquisitionDate,
      startUseDate: input.startUseDate,
      acquisitionCostMinor: input.acquisitionCostMinor,
      residualValueMinor: input.residualValueMinor ?? 0,
      accountingRateBps,
      fiscalMaxRateBps,
      accumulatedDeprMinor: 0,
      status: "ACTIVE",
      createdBy: ctx.user.id,
    })
    .returning();

  const fiscalWarning =
    accountingRateBps > fiscalMaxRateBps
      ? `Alerta fiscal (DP 207/15): taxa contabilística (${(accountingRateBps / 100).toFixed(2)}%) excede o limite fiscal máximo (${(fiscalMaxRateBps / 100).toFixed(2)}%). O excedente será acrescido automaticamente no Imposto Industrial.`
      : null;

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "FIXED_ASSET_CREATED",
    entityType: "fixed_asset",
    entityId: asset.id,
    summary: `Activo fixo ${asset.assetCode} — ${asset.description} (${formatKz(asset.acquisitionCostMinor)}) registado.`,
    after: { assetCode: asset.assetCode, accountingRateBps, fiscalMaxRateBps },
  });

  return { asset, fiscalWarning };
}

export async function listFixedAssets(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const [assets, deprs] = await Promise.all([
    db
      .select()
      .from(fixedAssets)
      .where(and(eq(fixedAssets.workspaceId, ctx.workspace.id), eq(fixedAssets.companyId, companyId)))
      .orderBy(asc(fixedAssets.assetCode)),
    db
      .select()
      .from(fixedAssetDepreciations)
      .where(
        and(
          eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
          eq(fixedAssetDepreciations.companyId, companyId)
        )
      )
      .orderBy(desc(fixedAssetDepreciations.createdAt)),
  ]);

  return {
    assets: assets.map((a) => ({
      ...a,
      netBookValueMinor: Math.max(0, a.acquisitionCostMinor - a.accumulatedDeprMinor),
      exceedsFiscalLimit: a.accountingRateBps > a.fiscalMaxRateBps,
    })),
    depreciations: deprs,
  };
}

/**
 * Executa amortização mensal automática de todos os bens activos e cria rascunho contabilístico 73.x -> 18.x
 */
export async function runMonthlyDepreciationDraft(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "executar amortizações mensais");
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

  const activeAssets = await db
    .select()
    .from(fixedAssets)
    .where(
      and(
        eq(fixedAssets.workspaceId, ctx.workspace.id),
        eq(fixedAssets.companyId, params.companyId),
        eq(fixedAssets.status, "ACTIVE")
      )
    );

  const existingDeprs = await db
    .select()
    .from(fixedAssetDepreciations)
    .where(
      and(
        eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
        eq(fixedAssetDepreciations.companyId, params.companyId),
        eq(fixedAssetDepreciations.periodId, params.periodId)
      )
    );
  const alreadyDone = new Set(existingDeprs.map((d) => d.assetId));

  const coAccounts = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, params.companyId)));
  const defaultExp = coAccounts.find(
    (a) => a.isActive && a.postingPolicy !== "AGGREGATION" && a.code.startsWith("73.1")
  );
  const defaultAccum = coAccounts.find(
    (a) => a.isActive && a.postingPolicy !== "AGGREGATION" && a.code.startsWith("18.1")
  );
  const [journal] = await db
    .select()
    .from(journals)
    .where(and(eq(journals.companyId, params.companyId), eq(journals.workspaceId, ctx.workspace.id)))
    .orderBy(asc(journals.code))
    .limit(1);

  const batchItems: Array<{
    asset: (typeof activeAssets)[number];
    amountMinor: number;
    fiscalAllowedMinor: number;
    excessMinor: number;
  }> = [];

  for (const a of activeAssets) {
    if (alreadyDone.has(a.id)) continue;
    if (a.startUseDate > period.endDate) continue;
    const depreciableBase = Math.max(0, a.acquisitionCostMinor - a.residualValueMinor);
    const remaining = Math.max(0, depreciableBase - a.accumulatedDeprMinor);
    if (remaining <= 0) continue;

    const monthlyAccounting = Math.min(remaining, Math.round(applyBps(depreciableBase, a.accountingRateBps) / 12));
    const monthlyFiscal = Math.min(remaining, Math.round(applyBps(depreciableBase, a.fiscalMaxRateBps) / 12));
    const excessMinor = Math.max(0, monthlyAccounting - monthlyFiscal);

    if (monthlyAccounting > 0) {
      batchItems.push({
        asset: a,
        amountMinor: monthlyAccounting,
        fiscalAllowedMinor: monthlyFiscal,
        excessMinor,
      });
    }
  }

  if (batchItems.length === 0) {
    throw new ValidationError("Não existem bens elegíveis por amortizar neste período.");
  }

  let journalEntryId: string | null = null;
  if (journal && defaultExp && defaultAccum) {
    const entryLines = batchItems.flatMap((item) => [
      {
        accountId: item.asset.deprExpenseAccountId ?? defaultExp.id,
        description: `Amortização mensal ${item.asset.assetCode} — ${item.asset.description}`,
        debitMinor: item.amountMinor,
        creditMinor: 0,
      },
      {
        accountId: item.asset.accumDeprAccountId ?? defaultAccum.id,
        description: `Amortização acumulada ${item.asset.assetCode}`,
        debitMinor: 0,
        creditMinor: item.amountMinor,
      },
    ]);

    const draft = await createJournalEntry(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      journalId: journal.id,
      entryDate: period.endDate,
      description: `[AMORTIZACOES] Reintegrações e amortizações mensais — ${period.name} (DP 207/15)`,
      lines: entryLines,
    });
    journalEntryId = draft.id;
  }

  for (const item of batchItems) {
    await db.insert(fixedAssetDepreciations).values({
      workspaceId: ctx.workspace.id,
      companyId: params.companyId,
      assetId: item.asset.id,
      periodId: params.periodId,
      amountMinor: item.amountMinor,
      fiscalAllowedMinor: item.fiscalAllowedMinor,
      excessNonDeductibleMinor: item.excessMinor,
      journalEntryId,
    });

    const newAccum = item.asset.accumulatedDeprMinor + item.amountMinor;
    const depreciableBase = Math.max(0, item.asset.acquisitionCostMinor - item.asset.residualValueMinor);
    await db
      .update(fixedAssets)
      .set({
        accumulatedDeprMinor: newAccum,
        status: newAccum >= depreciableBase ? "FULLY_DEPRECIATED" : "ACTIVE",
      })
      .where(eq(fixedAssets.id, item.asset.id));
  }

  return {
    processedAssets: batchItems.length,
    totalDepreciationMinor: batchItems.reduce((s, i) => s + i.amountMinor, 0),
    totalExcessNonDeductibleMinor: batchItems.reduce((s, i) => s + i.excessMinor, 0),
    journalEntryId,
  };
}

export async function disposeFixedAsset(
  db: AppDb,
  ctx: AuthContext,
  input: { assetId: string; disposalDate: string; disposalProceedsMinor: number }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "registar alienação ou abate de activo fixo");
  const [asset] = await db
    .select()
    .from(fixedAssets)
    .where(and(eq(fixedAssets.id, input.assetId), eq(fixedAssets.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!asset) throw new NotFoundError("Activo fixo não encontrado.");
  await assertCompanyAccess(db, ctx, asset.companyId);

  const netBookValueMinor = Math.max(0, asset.acquisitionCostMinor - asset.accumulatedDeprMinor);
  const gainLossMinor = input.disposalProceedsMinor - netBookValueMinor;

  const [updated] = await db
    .update(fixedAssets)
    .set({
      status: "DISPOSED",
      disposalDate: input.disposalDate,
      disposalProceedsMinor: input.disposalProceedsMinor,
      gainLossMinor,
    })
    .where(eq(fixedAssets.id, asset.id))
    .returning();

  return {
    asset: updated,
    netBookValueMinor,
    gainLossMinor,
    resultKind: gainLossMinor >= 0 ? "MAIS_VALIA" : "MENOS_VALIA",
  };
}

export async function generateFixedAssetsMapPdf(db: AppDb, ctx: AuthContext, companyId: string) {
  const [[company], { assets }] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
    listFixedAssets(db, ctx, companyId),
  ]);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  return generatePdfBuffer({
    title: "Mapa de Reintegrações e Amortizações (DP n.º 207/15)",
    subtitle: "Activos fixos tangíveis e intangíveis · Controlo de limites fiscais por CAE",
    companyName: company.name,
    companyNif: company.nif,
    orientation: "landscape",
    sections: [
      {
        type: "table",
        columns: [
          { header: "Código", width: 58 },
          { header: "Descrição do Bem", width: 175 },
          { header: "Cat.", width: 42 },
          { header: "Início Uso", width: 65 },
          { header: "Custo Aquisição", width: 92, align: "right" },
          { header: "Taxa Cont.", width: 56, align: "right" },
          { header: "Lim. Fiscal", width: 56, align: "right" },
          { header: "Amort. Acum.", width: 92, align: "right" },
          { header: "Valor Líquido", width: 92, align: "right" },
          { header: "Estado", width: 34, align: "center" },
        ],
        rows: assets.map((a) => [
          a.assetCode,
          a.description,
          a.categoryCode,
          a.startUseDate,
          formatKz(a.acquisitionCostMinor),
          `${(a.accountingRateBps / 100).toFixed(2)}%`,
          `${(a.fiscalMaxRateBps / 100).toFixed(2)}%`,
          formatKz(a.accumulatedDeprMinor),
          { text: formatKz(a.netBookValueMinor), bold: true },
          a.status === "ACTIVE" ? "ACT" : a.status === "DISPOSED" ? "ALI" : "TOT",
        ]),
      },
    ],
  });
}

// ============================================================================
// 2. PRONTIDÃO FATURAÇÃO ELETRÓNICA 2026–2027 (DE 683/25 / DP 71/25)
// ============================================================================

export async function getEInvoiceReadiness(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  const [[company], series, batches] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
    db
      .select()
      .from(einvoiceSeries)
      .where(and(eq(einvoiceSeries.workspaceId, ctx.workspace.id), eq(einvoiceSeries.companyId, companyId)))
      .orderBy(asc(einvoiceSeries.seriesCode)),
    db
      .select()
      .from(einvoiceBatches)
      .where(and(eq(einvoiceBatches.workspaceId, ctx.workspace.id), eq(einvoiceBatches.companyId, companyId)))
      .orderBy(desc(einvoiceBatches.createdAt))
      .limit(20),
  ]);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  const now = Date.now();
  const mandateDate = new Date("2027-01-01T00:00:00Z").getTime();
  const daysUntil2027Mandate = Math.max(0, Math.ceil((mandateDate - now) / (1000 * 60 * 60 * 24)));

  const seriesWithAlerts = series.map((s) => {
    const daysSinceLast = s.lastCommunicatedAt
      ? Math.floor((now - new Date(s.lastCommunicatedAt).getTime()) / (1000 * 60 * 60 * 24))
      : null;
    const near60DayExpiry = daysSinceLast !== null && daysSinceLast >= 45;
    return { ...s, daysSinceLastCommunicated: daysSinceLast, near60DayExpiry };
  });

  return {
    legalBasis: "Decreto Presidencial n.º 71/25 e Decreto Executivo n.º 683/25 (Faturação Eletrónica Angola)",
    maxInvoicesPerBatch: 30,
    daysUntil2027Mandate,
    hasValidAgtCertification: company.softwareValidationNumber !== "0" && company.softwareValidationNumber.includes("/AGT/"),
    certificationNotice:
      company.softwareValidationNumber === "0"
        ? "Conector JSON + JWS pronto em modo técnico de preparação. Submissão em produção requer certificado digital e homologação AGT (SoftwareValidationNumber oficial)."
        : `SoftwareValidationNumber registado: ${company.softwareValidationNumber}.`,
    series: seriesWithAlerts,
    batches,
  };
}

export async function createEInvoiceSeries(
  db: AppDb,
  ctx: AuthContext,
  input: { companyId: string; seriesCode: string; docType: string; agtSeriesRef?: string; environment?: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "configurar séries de faturação eletrónica");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [row] = await db
    .insert(einvoiceSeries)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      seriesCode: input.seriesCode.trim().toUpperCase(),
      docType: input.docType.trim().toUpperCase(),
      agtSeriesRef: input.agtSeriesRef?.trim() ?? "",
      environment: input.environment === "PRODUCAO" ? "PRODUCAO" : "HOMOLOGACAO",
    })
    .returning();
  return row;
}

export async function prepareEInvoiceBatch(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId?: string | null;
    seriesCode: string;
    invoices: Array<{
      number: string;
      issueDate: string;
      customerNif: string;
      customerName: string;
      netMinor: number;
      vatMinor: number;
      grossMinor: number;
    }>;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "preparar lote de faturação eletrónica");
  await assertCompanyAccess(db, ctx, input.companyId);

  if (input.invoices.length === 0) {
    throw new ValidationError("Indique pelo menos 1 factura para o lote.");
  }
  if (input.invoices.length > 30) {
    throw new ValidationError(
      "O Decreto Executivo n.º 683/25 limita os lotes de faturação eletrónica a um máximo de 30 faturas por envio."
    );
  }

  const [company] = await db.select().from(companies).where(eq(companies.id, input.companyId)).limit(1);
  const batchRef = `EINV-${input.seriesCode}-${Date.now()}`;
  const payloadJson = {
    schemaVersion: "AGT-EFATURA-1.0",
    taxRegistrationNumber: company?.nif ?? "",
    softwareValidationNumber: company?.softwareValidationNumber ?? "0",
    submissionGUID: batchRef,
    submissionTimeStamp: new Date().toISOString(),
    numberOfEntries: input.invoices.length,
    documents: input.invoices.map((inv) => ({
      documentNo: inv.number,
      documentDate: inv.issueDate,
      customerTaxID: inv.customerNif,
      customerName: inv.customerName,
      netTotal: (inv.netMinor / 100).toFixed(2),
      taxPayable: (inv.vatMinor / 100).toFixed(2),
      grossTotal: (inv.grossMinor / 100).toFixed(2),
    })),
  };

  const jwsHeaderJson = {
    alg: "RS256",
    typ: "JOSE+JSON",
    kid: company?.softwareValidationNumber === "0" ? "PENDING_AGT_CERT" : company?.softwareValidationNumber,
  };

  const [batch] = await db
    .insert(einvoiceBatches)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      periodId: input.periodId ?? null,
      batchRef,
      invoiceCount: input.invoices.length,
      payloadJson,
      jwsHeaderJson,
      jwsSignatureStatus: "UNSIGNED_AWAITING_CERT",
      submissionStatus: "PREPARED",
      createdBy: ctx.user.id,
    })
    .returning();

  return batch;
}

// ============================================================================
// 3. FICHEIRO DE INVENTÁRIOS (Circular n.º 05/GACA/GJ/DSF/AGT/2026 — 15 Fev)
// ============================================================================

export async function upsertInventoryItem(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    fiscalYear: number;
    productCode: string;
    description: string;
    category: "M" | "P" | "A" | "S" | "T";
    unitOfMeasure: string;
    quantity: number;
    unitCostMinor: number;
    accountCode?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "registar item de inventário");
  await assertCompanyAccess(db, ctx, input.companyId);

  const quantityMilli = Math.round(input.quantity * 1000);
  const totalValueMinor = Math.round((quantityMilli * input.unitCostMinor) / 1000);

  const [existing] = await db
    .select()
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.companyId, input.companyId),
        eq(inventoryItems.fiscalYear, input.fiscalYear),
        eq(inventoryItems.productCode, input.productCode.trim().toUpperCase())
      )
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(inventoryItems)
      .set({
        description: input.description.trim(),
        category: input.category,
        unitOfMeasure: input.unitOfMeasure.trim().toUpperCase(),
        quantityMilli,
        unitCostMinor: input.unitCostMinor,
        totalValueMinor,
        accountCode: input.accountCode?.trim() || "26.1",
      })
      .where(eq(inventoryItems.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(inventoryItems)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      fiscalYear: input.fiscalYear,
      productCode: input.productCode.trim().toUpperCase(),
      description: input.description.trim(),
      category: input.category,
      unitOfMeasure: input.unitOfMeasure.trim().toUpperCase(),
      quantityMilli,
      unitCostMinor: input.unitCostMinor,
      totalValueMinor,
      accountCode: input.accountCode?.trim() || "26.1",
    })
    .returning();
  return created;
}

export async function exportInventoryReport(
  db: AppDb,
  ctx: AuthContext,
  params: {
    companyId: string;
    fiscalYear: number;
    format: "json" | "xml" | "csv" | "no_inventory_pdf" | "pdf" | "xlsx";
  }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const [[company], items] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1),
    db
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.workspaceId, ctx.workspace.id),
          eq(inventoryItems.companyId, params.companyId),
          eq(inventoryItems.fiscalYear, params.fiscalYear)
        )
      )
      .orderBy(asc(inventoryItems.productCode)),
  ]);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  const totalValueMinor = items.reduce((s, i) => s + i.totalValueMinor, 0);

  if (params.format === "xlsx") {
    const xlsx = await generateExcelBuffer({
      sheetName: `Inventário ${params.fiscalYear}`,
      title: `Mapa de Inventários / Existências — Exercício ${params.fiscalYear}`,
      subtitle: "Circular n.º 05/GACA/GJ/DSF/AGT/2026 (Prazo: 15 de Fevereiro) · Valores em Kwanzas (AOA)",
      companyName: company.name,
      companyNif: company.nif,
      periodLabel: `Exercício ${params.fiscalYear}`,
      columns: [
        { header: "Categoria", key: "category", width: 12, align: "center" },
        { header: "Código", key: "productCode", width: 18 },
        { header: "Descrição do Artigo", key: "description", width: 38 },
        { header: "Conta PGCA", key: "accountCode", width: 14, align: "center" },
        { header: "Unidade", key: "unit", width: 11, align: "center" },
        { header: "Quantidade", key: "quantity", width: 15, align: "right", numFmt: "#,##0.000" },
        { header: "Custo Unitário (AOA)", key: "unitCost", width: 20, align: "right", numFmt: AOA_NUM_FMT },
        { header: "Valor Total (AOA)", key: "total", width: 20, align: "right", numFmt: AOA_NUM_FMT },
      ],
      rows: items.map((i) => ({
        category: i.category,
        productCode: i.productCode,
        description: i.description,
        accountCode: i.accountCode || "26.1",
        unit: i.unitOfMeasure,
        quantity: Number((i.quantityMilli / 1000).toFixed(3)),
        unitCost: minorToExcelNumber(i.unitCostMinor),
        total: minorToExcelNumber(i.totalValueMinor),
      })),
      totalsRow: {
        category: "TOTAL",
        productCode: `${items.length} art.`,
        total: minorToExcelNumber(totalValueMinor),
      },
    });
    return {
      buffer: xlsx,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `somaqui-inventario-${company.nif}-${params.fiscalYear}.xlsx`,
    };
  }

  if (params.format === "pdf") {
    const pdf = generatePdfBuffer({
      title: `Mapa de Inventários / Existências — Exercício ${params.fiscalYear}`,
      subtitle: "Nos termos da Circular n.º 05/GACA/GJ/DSF/AGT/2026 (Prazo: 15 de Fevereiro) · Valores em Kwanzas (AOA)",
      companyName: company.name,
      companyNif: company.nif,
      periodLabel: `Exercício ${params.fiscalYear}`,
      footerNote: "SOMAQUI · Um produto DISRUPTA · Mapa de Inventários (AGT)",
      orientation: "landscape",
      sections: [
        {
          type: "kpis",
          kpis: [
            { label: "Total de Artigos", value: String(items.length) },
            { label: "Valor Total de Existências", value: formatKz(totalValueMinor) },
            { label: "Estado", value: items.length === 0 ? "Sem existências" : "Inventário valorizado" },
          ],
        },
        {
          type: "table",
          columns: [
            { header: "Cat.", width: 42, align: "center" },
            { header: "Código", width: 88 },
            { header: "Descrição", width: 242 },
            { header: "Conta", width: 58, align: "center" },
            { header: "Un.", width: 42, align: "center" },
            { header: "Qtd.", width: 80, align: "right" },
            { header: "Custo Unit. (Kz)", width: 100, align: "right" },
            { header: "Valor Total (Kz)", width: 110, align: "right" },
          ],
          rows: [
            ...items.map((i) => [
              i.category,
              i.productCode,
              i.description,
              i.accountCode || "26.1",
              i.unitOfMeasure,
              (i.quantityMilli / 1000).toFixed(3),
              formatKz(i.unitCostMinor, { showCurrency: false }),
              formatKz(i.totalValueMinor, { showCurrency: false }),
            ]),
            [
              { text: "TOTAL", bold: true },
              { text: `${items.length} artigo(s)`, bold: true },
              "",
              "",
              "",
              "",
              "",
              { text: formatKz(totalValueMinor, { showCurrency: false }), bold: true },
            ],
          ],
        },
        {
          type: "signatures",
          signatures: [
            { role: "A Administração / Gerência", name: company.name, credential: `NIF ${company.nif}` },
            {
              role: "O Contabilista Responsável",
              name: company.accountantName || "—",
              credential: company.ocpcaNumber ? `OCPCA ${company.ocpcaNumber}` : "",
            },
          ],
        },
      ],
    });
    return {
      buffer: pdf,
      contentType: "application/pdf",
      filename: `somaqui-inventario-${company.nif}-${params.fiscalYear}.pdf`,
    };
  }

  if (params.format === "no_inventory_pdf") {
    const pdf = generatePdfBuffer({
      title: `Declaração de Inexistência de Existências — Exercício ${params.fiscalYear}`,
      subtitle: "Nos termos da Circular n.º 05/GACA/GJ/DSF/AGT/2026 (Prazo: 15 de Fevereiro)",
      companyName: company.name,
      companyNif: company.nif,
      sections: [
        {
          type: "paragraph",
          text: `A entidade ${company.name}, portadora do Número de Identificação Fiscal (NIF) ${company.nif}, com sede em ${[company.address, company.municipality || company.city, company.province].filter(Boolean).join(", ") || "Angola"}, declara para os devidos efeitos fiscais junto da Administração Geral Tributária (AGT) que, à data de 31 de Dezembro de ${params.fiscalYear}, não dispunha de quaisquer existências / inventários (mercadorias, matérias-primas ou produtos) em armazém, exercendo actividade exclusivamente de prestação de serviços.`,
        },
        {
          type: "notice",
          text:
            items.length > 0
              ? `ATENÇÃO: Existem ${items.length} artigo(s) registado(s) no inventário de ${params.fiscalYear} (total ${formatKz(totalValueMinor)}). Verifique antes de submeter declaração de inexistência.`
              : "Confirmado no sistema: 0 artigos de existências registados para este exercício.",
        },
        {
          type: "signatures",
          signatures: [
            { role: "A Administração / Gerência", name: company.name, credential: `NIF ${company.nif}` },
            {
              role: "O Contabilista Responsável",
              name: company.accountantName || "—",
              credential: company.ocpcaNumber ? `OCPCA ${company.ocpcaNumber}` : "",
            },
          ],
        },
      ],
    });
    return {
      buffer: pdf,
      contentType: "application/pdf",
      filename: `declaracao-inexistencia-existencias-${company.nif}-${params.fiscalYear}.pdf`,
    };
  }

  if (params.format === "csv") {
    const header = "ProductCategory;ProductCode;ProductDescription;ProductNumberCode;ClosingStockQuantity;UnitOfMeasure;UnitCost;TotalValue\n";
    const rows = items
      .map(
        (i) =>
          `${i.category};${i.productCode};"${i.description.replace(/"/g, '""')}";${i.productCode};${(i.quantityMilli / 1000).toFixed(3)};${i.unitOfMeasure};${(i.unitCostMinor / 100).toFixed(2)};${(i.totalValueMinor / 100).toFixed(2)}`
      )
      .join("\n");
    return {
      buffer: Buffer.from("\uFEFF" + header + rows, "utf-8"),
      contentType: "text/csv; charset=utf-8",
      filename: `inventario-agt-${company.nif}-${params.fiscalYear}.csv`,
    };
  }

  if (params.format === "xml") {
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<StockFile xmlns="urn:AGT:Inventory:AO_1.0">',
      "  <StockHeader>",
      '    <FileVersion>1.0_AO_2026</FileVersion>',
      `    <TaxRegistrationNumber>${esc(company.nif)}</TaxRegistrationNumber>`,
      `    <FiscalYear>${params.fiscalYear}</FiscalYear>`,
      `    <EndDate>${params.fiscalYear}-12-31</EndDate>`,
      `    <NoStock>${items.length === 0 ? "true" : "false"}</NoStock>`,
      "  </StockHeader>",
      ...items.map(
        (i) =>
          `  <Stock>\n    <ProductCategory>${esc(i.category)}</ProductCategory>\n    <ProductCode>${esc(i.productCode)}</ProductCode>\n    <ProductDescription>${esc(i.description)}</ProductDescription>\n    <ClosingStockQuantity>${(i.quantityMilli / 1000).toFixed(3)}</ClosingStockQuantity>\n    <UnitOfMeasure>${esc(i.unitOfMeasure)}</UnitOfMeasure>\n    <UnitCost>${(i.unitCostMinor / 100).toFixed(2)}</UnitCost>\n    <TotalValue>${(i.totalValueMinor / 100).toFixed(2)}</TotalValue>\n  </Stock>`
      ),
      "</StockFile>",
    ].join("\n");
    return {
      buffer: Buffer.from(lines, "utf-8"),
      contentType: "application/xml; charset=utf-8",
      filename: `inventario-agt-${company.nif}-${params.fiscalYear}.xml`,
    };
  }

  return {
    data: {
      legalBasis: "Circular n.º 05/GACA/GJ/DSF/AGT/2026 (Prazo: 15 de Fevereiro)",
      company: { id: company.id, name: company.name, nif: company.nif },
      fiscalYear: params.fiscalYear,
      itemCount: items.length,
      totalValueMinor,
      hasNoInventory: items.length === 0,
      items,
    },
  };
}
