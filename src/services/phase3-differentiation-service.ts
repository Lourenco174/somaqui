import crypto from "crypto";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  clientPortalLinks,
  companies,
  documentFiles,
  fiscalObligations,
  payrollRuns,
  users,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { assertCompanyAccess, assertRole, getAccessibleCompanyIds, type AuthContext } from "@/lib/auth";
import { ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { generateDocxBuffer } from "@/lib/docx-generator";
import { formatKz } from "@/lib/money";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { pickDefaultPeriod } from "@/lib/periods";
import { getVatPeriodSummary } from "./angola-fiscal-engine";
import { recordAudit } from "./audit";
import { uploadDocumentFileToPrivateVault } from "./document-vault-service";
import { getBalanceSheetReport, getIncomeStatementReport } from "./financial-statements-service";

function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function lastBusinessDayOfMonth(year: number, month1To12: number): string {
  const dt = new Date(Date.UTC(year, month1To12, 0)); // último dia do mês
  while (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) {
    dt.setUTCDate(dt.getUTCDate() - 1);
  }
  return dt.toISOString().slice(0, 10);
}

// ============================================================================
// 1. PORTAL DO CLIENTE + WHATSAPP (EXPERIÊNCIA ZERO-FRICÇÃO)
// ============================================================================

export async function createClientPortalLink(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    label?: string;
    whatsappPhone?: string;
    validDays?: number;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "criar link seguro do Portal do Cliente");
  await assertCompanyAccess(db, ctx, input.companyId);

  const rawToken = crypto.randomBytes(24).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + Math.min(365, Math.max(1, input.validDays ?? 90)) * 86400 * 1000);

  const [link] = await db
    .insert(clientPortalLinks)
    .values({
      workspaceId: ctx.workspace.id,
      companyId: input.companyId,
      tokenHash,
      label: input.label?.trim() || "Portal do Empresário",
      whatsappPhone: (input.whatsappPhone ?? "").replace(/[^\d+]/g, ""),
      expiresAt,
      isActive: true,
      createdBy: ctx.user.id,
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "CLIENT_PORTAL_LINK_CREATED",
    entityType: "client_portal_link",
    entityId: link.id,
    summary: `Link seguro do Portal do Cliente emitido (${link.label}, válido até ${expiresAt.toISOString().slice(0, 10)}).`,
    after: { linkId: link.id, expiresAt },
  });

  const portalPath = `/portal/${rawToken}`;
  const cleanPhone = link.whatsappPhone.replace(/^\+/, "");
  const appBase =
    process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") || "https://somaqui.online";
  const waText = encodeURIComponent(
    `Olá! Aceda ao Portal do Empresário Somaqui para consultar o saldo real de caixa, previsão de impostos e enviar facturas por foto: ${appBase}${portalPath}`
  );
  const whatsappShareUrl = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${waText}`
    : `https://wa.me/?text=${waText}`;

  return { link, rawToken, portalPath, whatsappShareUrl };
}

export async function listClientPortalLinks(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  return db
    .select({
      id: clientPortalLinks.id,
      label: clientPortalLinks.label,
      whatsappPhone: clientPortalLinks.whatsappPhone,
      expiresAt: clientPortalLinks.expiresAt,
      isActive: clientPortalLinks.isActive,
      lastAccessedAt: clientPortalLinks.lastAccessedAt,
      createdAt: clientPortalLinks.createdAt,
    })
    .from(clientPortalLinks)
    .where(
      and(
        eq(clientPortalLinks.workspaceId, ctx.workspace.id),
        eq(clientPortalLinks.companyId, companyId)
      )
    )
    .orderBy(desc(clientPortalLinks.createdAt));
}

export async function resolveClientPortalByToken(db: AppDb, rawToken: string) {
  const tokenHash = hashToken(rawToken.trim());
  const [link] = await db
    .select()
    .from(clientPortalLinks)
    .where(and(eq(clientPortalLinks.tokenHash, tokenHash), eq(clientPortalLinks.isActive, true)))
    .limit(1);

  if (!link) throw new NotFoundError("Link do Portal do Cliente inválido ou revogado.");
  if (new Date(link.expiresAt).getTime() < Date.now()) {
    throw new ForbiddenError("Este link do Portal do Cliente expirou. Peça um novo ao seu contabilista.");
  }

  await db
    .update(clientPortalLinks)
    .set({ lastAccessedAt: new Date() })
    .where(eq(clientPortalLinks.id, link.id));

  const [[company], [workspace], periods] = await Promise.all([
    db
      .select()
      .from(companies)
      .where(
        and(
          eq(companies.id, link.companyId),
          eq(companies.workspaceId, link.workspaceId),
          eq(companies.status, "ACTIVE")
        )
      )
      .limit(1),
    db.select().from(workspaces).where(eq(workspaces.id, link.workspaceId)).limit(1),
    db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.companyId, link.companyId),
          eq(accountingPeriods.workspaceId, link.workspaceId)
        )
      )
      .orderBy(desc(accountingPeriods.startDate)),
  ]);
  if (!company || !workspace) throw new NotFoundError("Empresa não encontrada ou inactiva.");

  // Contexto interno somente-leitura estritamente isolado a ESTA empresa
  const portalCtx: AuthContext = {
    user: {
      id: link.createdBy ?? "00000000-0000-0000-0000-000000000000",
      name: `Portal Cliente (${company.name})`,
      email: company.contactEmail || "portal@somaqui.ao",
      isPlatformAdmin: false,
    },
    workspace: {
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      defaultCurrency: workspace.defaultCurrency,
      isDemo: workspace.isDemo,
    },
    role: "TECHNICIAN",
    allCompanies: false,
    allowedCompanyIds: [company.id],
    workspaces: [],
    license: null,
    sessionId: link.id,
  };

  const activePeriod = pickDefaultPeriod(periods);
  const [bs, dr, vat, recentPayroll, upcomingObligations, uploadedFileRows] = await Promise.all([
    getBalanceSheetReport(db, portalCtx, { companyId: company.id, periodId: activePeriod?.id }),
    getIncomeStatementReport(db, portalCtx, { companyId: company.id, periodId: activePeriod?.id }),
    activePeriod
      ? getVatPeriodSummary(db, portalCtx, { companyId: company.id, periodId: activePeriod.id })
      : Promise.resolve(null),
    activePeriod
      ? db
          .select()
          .from(payrollRuns)
          .where(
            and(
              eq(payrollRuns.workspaceId, workspace.id),
              eq(payrollRuns.companyId, company.id),
              eq(payrollRuns.periodId, activePeriod.id)
            )
          )
          .orderBy(desc(payrollRuns.createdAt))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    db
      .select()
      .from(fiscalObligations)
      .where(
        and(
          eq(fiscalObligations.workspaceId, workspace.id),
          eq(fiscalObligations.companyId, company.id),
          gte(fiscalObligations.dueDate, new Date().toISOString().slice(0, 10))
        )
      )
      .orderBy(asc(fiscalObligations.dueDate))
      .limit(8),
    db
      .select({
        id: documentFiles.id,
        filename: documentFiles.filename,
        mimeType: documentFiles.mimeType,
        sizeBytes: documentFiles.sizeBytes,
        documentId: documentFiles.documentId,
        ingestionChannel: documentFiles.ingestionChannel,
        ocrStatus: documentFiles.ocrStatus,
        ocrConfidence: documentFiles.ocrConfidence,
        ocrExtractedJson: documentFiles.ocrExtractedJson,
        createdAt: documentFiles.createdAt,
      })
      .from(documentFiles)
      .where(
        and(
          eq(documentFiles.workspaceId, workspace.id),
          eq(documentFiles.companyId, company.id)
        )
      )
      .orderBy(desc(documentFiles.createdAt))
      .limit(12),
  ]);

  const recentUploads = uploadedFileRows.map((f) => {
    const ext = (f.ocrExtractedJson ?? {}) as {
      supplierName?: { value?: string | null };
      invoiceNumber?: { value?: string | null };
      totalMinor?: { value?: number | null };
    };
    return {
      id: f.id,
      filename: f.filename,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      ingestionChannel: f.ingestionChannel,
      ocrStatus: f.ocrStatus,
      ocrConfidence: f.ocrConfidence,
      isLinkedToAccounting: Boolean(f.documentId),
      extractedSupplier: ext.supplierName?.value ?? null,
      extractedInvoiceNumber: ext.invoiceNumber?.value ?? null,
      extractedTotalMinor:
        typeof ext.totalMinor?.value === "number" ? ext.totalMinor.value : null,
      createdAt: f.createdAt,
    };
  });

  const processedCount = recentUploads.filter((u) => u.isLinkedToAccounting).length;

  return {
    link,
    portalCtx,
    officeName: workspace.name,
    officeContact: {
      name: workspace.name,
      phone: workspace.phone,
      email: workspace.contactEmail,
      accountantName: company.accountantName,
      ocpcaNumber: company.ocpcaNumber,
    },
    linkMeta: {
      label: link.label,
      expiresAt: link.expiresAt,
      whatsappPhone: link.whatsappPhone,
    },
    company: {
      id: company.id,
      name: company.name,
      nif: company.nif,
      regimeIva: company.regimeIva,
      province: company.province,
    },
    activePeriod: activePeriod ? { id: activePeriod.id, name: activePeriod.name } : null,
    simpleHealth: {
      saldoCaixaBancosMinor: bs.summary.disponibilidadesMinor,
      quemDeveClientesMinor: bs.summary.contasReceberMinor,
      oQueTemPagarMinor: bs.summary.contasPagarMinor,
      faturacaoPeriodoMinor: dr.summary.volumeNegociosMinor,
      resultadoLiquidoMinor: dr.summary.resultadoLiquidoMinor,
      previsaoIvaPagarMinor: vat?.modelo7.totalEntregarEstadoMinor ?? 0,
      previsaoIrtMinor: recentPayroll?.totalIrtMinor ?? 0,
      previsaoInssMinor:
        (recentPayroll?.totalInssEmployeeMinor ?? 0) + (recentPayroll?.totalInssEmployerMinor ?? 0),
    },
    upcomingObligations,
    recentUploads,
    documentStats: {
      totalUploaded: recentUploads.length,
      processedCount,
      pendingCount: recentUploads.length - processedCount,
    },
  };
}

export async function uploadDocumentViaClientPortal(
  db: AppDb,
  rawToken: string,
  input: { filename: string; mimeType: string; buffer: Buffer }
) {
  const resolved = await resolveClientPortalByToken(db, rawToken);
  return uploadDocumentFileToPrivateVault(db, resolved.portalCtx, {
    companyId: resolved.company.id,
    filename: input.filename,
    mimeType: input.mimeType,
    buffer: input.buffer,
    ingestionChannel: "CLIENT_PORTAL",
  });
}

// ============================================================================
// 2. CALENDÁRIO FISCAL ANGOLANO VIVO & CRM DE OBRIGAÇÕES + RENTABILIDADE
// ============================================================================

export async function generateAngolaFiscalCalendarForCompany(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; fiscalYear: number }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "gerar calendário fiscal angolano");
  await assertCompanyAccess(db, ctx, params.companyId);

  const [company] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, params.companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);
  if (!company) throw new NotFoundError("Empresa não encontrada.");

  const y = params.fiscalYear;
  const rows: Array<{
    code: string;
    title: string;
    legalBasis: string;
    refMonth: number | null;
    dueDate: string;
    slaHours: number;
  }> = [];

  // Obrigações mensais (meses 1..12)
  for (let m = 1; m <= 12; m++) {
    const nextYear = m === 12 ? y + 1 : y;
    const nextMonth = m === 12 ? 1 : m + 1;
    const mm = String(m).padStart(2, "0");
    const lastBizNext = lastBusinessDayOfMonth(nextYear, nextMonth);
    const inssDue = `${nextYear}-${String(nextMonth).padStart(2, "0")}-10`;

    if (company.regimeIva === "GERAL" || company.regimeIva === "SIMPLIFICADO" || company.regimeIva === "CAIXA") {
      rows.push({
        code: "DP_IVA_MENSAL",
        title: `DP IVA Modelo 7 (${mm}/${y})`,
        legalBasis: "CIVA — último dia útil do mês seguinte",
        refMonth: m,
        dueDate: lastBizNext,
        slaHours: 2,
      });
    }
    rows.push({
      code: "INSS_MENSAL",
      title: `Folha e Pagamento INSS 3%+8% (${mm}/${y})`,
      legalBasis: "Decreto Presidencial n.º 227/18 — até dia 10",
      refMonth: m,
      dueDate: inssDue,
      slaHours: 1,
    });
    rows.push({
      code: "IRT_RETENCOES_MENSAL",
      title: `IRT Mensal & Retenções 6,5% / IP / Selo (${mm}/${y})`,
      legalBasis: "CIRT / CII / CIS — até final do mês seguinte",
      refMonth: m,
      dueDate: lastBizNext,
      slaHours: 2,
    });
  }

  // Obrigações anuais oficiais Angola
  rows.push(
    {
      code: "SAFT_INVENTARIOS",
      title: `Comunicação Ficheiro de Inventários / Inexistência (${y - 1})`,
      legalBasis: "Circular n.º 05/GACA/GJ/DSF/AGT/2026 — 15 de Fevereiro",
      refMonth: null,
      dueDate: `${y}-02-15`,
      slaHours: 2,
    },
    {
      code: "MODELO_2_IRT",
      title: `Declaração Anual Modelo 2 IRT (${y - 1})`,
      legalBasis: "Código do IRT — até fim de Fevereiro",
      refMonth: null,
      dueDate: `${y}-02-28`,
      slaHours: 3,
    },
    {
      code: "IS_IP_ANUAL",
      title: `Declaração Anual Discriminativa Imposto de Selo & Imposto Predial (${y - 1})`,
      legalBasis: "CIS / CIP — até 31 de Março",
      refMonth: null,
      dueDate: `${y}-03-31`,
      slaHours: 2,
    },
    {
      code: "SAFT_CONTABILIDADE",
      title: `Submissão SAF-T (AO) Contabilidade (${y - 1})`,
      legalBasis: "Decreto Presidencial n.º 312/18 — até 10 de Abril",
      refMonth: null,
      dueDate: `${y}-04-10`,
      slaHours: 3,
    },
    company.regimeImpostoIndustrial === "SIMPLIFICADO"
      ? {
          code: "II_SIMPLIFICADO",
          title: `Declaração Anual Imposto Industrial Simplificado (${y - 1})`,
          legalBasis: "Código do Imposto Industrial — até 30 de Abril",
          refMonth: null,
          dueDate: `${y}-04-30`,
          slaHours: 4,
        }
      : {
          code: "II_MODELO_1",
          title: `Declaração Modelo 1 Imposto Industrial (${y - 1})`,
          legalBasis: "Código do Imposto Industrial — até 31 de Maio",
          refMonth: null,
          dueDate: `${y}-05-31`,
          slaHours: 6,
        },
    {
      code: "II_PROVISORIO_2PCT",
      title: `Liquidação Pagamento Provisório 2% Imposto Industrial (${y})`,
      legalBasis: "CII (1.º semestre) — Julho/Agosto",
      refMonth: null,
      dueDate: `${y}-08-31`,
      slaHours: 2,
    }
  );

  let inserted = 0;
  for (const r of rows) {
    const res = await db
      .insert(fiscalObligations)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: company.id,
        obligationCode: r.code,
        title: r.title,
        legalBasis: r.legalBasis,
        fiscalYear: y,
        referenceMonth: r.refMonth,
        dueDate: r.dueDate,
        assignedUserId: company.responsibleUserId ?? ctx.user.id,
        status: "PENDING",
        slaHoursBudget: r.slaHours,
      })
      .onConflictDoNothing()
      .returning({ id: fiscalObligations.id });
    if (res.length > 0) inserted++;
  }

  return { insertedCount: inserted, totalTemplates: rows.length, fiscalYear: y };
}

export async function getOfficeFiscalCalendarAndProfitability(
  db: AppDb,
  ctx: AuthContext,
  filters: { companyId?: string; fiscalYear?: number }
) {
  const allowedIds = await getAccessibleCompanyIds(db, ctx);
  if (allowedIds.length === 0) return { obligations: [], profitability: [] };

  const targetIds = filters.companyId
    ? allowedIds.includes(filters.companyId)
      ? [filters.companyId]
      : []
    : allowedIds;
  if (targetIds.length === 0) return { obligations: [], profitability: [] };

  const [obRows, coRows, userRows] = await Promise.all([
    db
      .select()
      .from(fiscalObligations)
      .where(
        and(
          eq(fiscalObligations.workspaceId, ctx.workspace.id),
          inArray(fiscalObligations.companyId, targetIds),
          ...(filters.fiscalYear ? [eq(fiscalObligations.fiscalYear, filters.fiscalYear)] : [])
        )
      )
      .orderBy(asc(fiscalObligations.dueDate)),
    db
      .select()
      .from(companies)
      .where(and(eq(companies.workspaceId, ctx.workspace.id), inArray(companies.id, targetIds))),
    db
      .select({ id: users.id, name: users.name })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, ctx.workspace.id)),
  ]);

  const coMap = new Map(coRows.map((c) => [c.id, c]));
  const userMap = new Map(userRows.map((u) => [u.id, u.name]));
  const today = new Date().toISOString().slice(0, 10);

  const obligations = obRows.map((o) => {
    const effectiveDue = o.extendedDueDate || o.dueDate;
    const isOverdue = o.status !== "SUBMITTED" && effectiveDue < today;
    return {
      ...o,
      effectiveDueDate: effectiveDue,
      isOverdue,
      companyName: coMap.get(o.companyId)?.name ?? "",
      assignedUserName: o.assignedUserId ? userMap.get(o.assignedUserId) ?? "" : "",
    };
  });

  // Painel de rentabilidade por empresa para o sócio do escritório
  const profitability = coRows.map((c) => {
    const coObs = obRows.filter((o) => o.companyId === c.id);
    const totalMinutes = coObs.reduce((s, o) => s + o.timeSpentMinutes, 0);
    const totalHours = Math.round((totalMinutes / 60) * 100) / 100;
    const completed = coObs.filter((o) => o.status === "SUBMITTED").length;
    const annualFeeEstimateMinor = c.monthlyRetainerMinor * 12;
    const effectiveHourlyRateMinor =
      totalMinutes > 0 ? Math.round((annualFeeEstimateMinor * 60) / totalMinutes) : null;
    return {
      companyId: c.id,
      companyName: c.name,
      nif: c.nif,
      monthlyRetainerMinor: c.monthlyRetainerMinor,
      totalObligations: coObs.length,
      completedObligations: completed,
      timeSpentMinutes: totalMinutes,
      totalHours,
      effectiveHourlyRateMinor,
    };
  });

  return { obligations, profitability };
}

export async function updateFiscalObligation(
  db: AppDb,
  ctx: AuthContext,
  input: {
    obligationId: string;
    status?: "PENDING" | "IN_PROGRESS" | "SUBMITTED";
    addMinutes?: number;
    extendedDueDate?: string | null;
    extensionNote?: string;
    assignedUserId?: string | null;
  }
) {
  const [ob] = await db
    .select()
    .from(fiscalObligations)
    .where(
      and(
        eq(fiscalObligations.id, input.obligationId),
        eq(fiscalObligations.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!ob) throw new NotFoundError("Obrigação fiscal não encontrada.");
  await assertCompanyAccess(db, ctx, ob.companyId);

  const [updated] = await db
    .update(fiscalObligations)
    .set({
      ...(input.status ? { status: input.status, completedAt: input.status === "SUBMITTED" ? new Date() : null } : {}),
      ...(input.addMinutes ? { timeSpentMinutes: ob.timeSpentMinutes + Math.max(0, input.addMinutes) } : {}),
      ...(input.extendedDueDate !== undefined ? { extendedDueDate: input.extendedDueDate } : {}),
      ...(input.extensionNote !== undefined ? { extensionNote: input.extensionNote.trim() } : {}),
      ...(input.assignedUserId !== undefined ? { assignedUserId: input.assignedUserId } : {}),
    })
    .where(eq(fiscalObligations.id, ob.id))
    .returning();
  return updated;
}

// ============================================================================
// 3. RELATÓRIO EXECUTIVO CONSULTIVO EM 1 CLIQUE (PDF + KPIs + 3 RECOMENDAÇÕES)
// ============================================================================

export async function generateExecutiveAdvisoryReport(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId?: string; format?: "json" | "pdf" | "docx" }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const [bs, dr] = await Promise.all([
    getBalanceSheetReport(db, ctx, { companyId: params.companyId, periodId: params.periodId }),
    getIncomeStatementReport(db, ctx, { companyId: params.companyId, periodId: params.periodId }),
  ]);

  const vn = dr.summary.volumeNegociosMinor;
  const ebitda = dr.summary.ebitdaMinor;
  const rl = dr.summary.resultadoLiquidoMinor;
  const margemLiquidaPct = vn > 0 ? Math.round((rl / vn) * 10000) / 100 : 0;
  const margemEbitdaPct = vn > 0 ? Math.round((ebitda / vn) * 10000) / 100 : 0;
  const liquidezCorrente = bs.summary.currentRatio;
  const pesoImpostosPct =
    vn > 0 ? Math.round((dr.summary.impostoLucroMinor / vn) * 10000) / 100 : 0;

  // PMR e PMP em dias (base 30 dias no período mensal ou 365 no anual)
  const periodDays = Math.max(
    1,
    Math.round(
      (Date.parse(`${bs.endDate}T00:00:00Z`) - Date.parse(`${bs.startDate}T00:00:00Z`)) / 86400000
    ) + 1
  );
  const pmrDays = vn > 0 ? Math.round((bs.summary.contasReceberMinor / vn) * periodDays) : null;
  const comprasCustos = Math.max(1, vn - dr.summary.ebitdaMinor);
  const pmpDays = Math.round((bs.summary.contasPagarMinor / comprasCustos) * periodDays);

  // 3 Recomendações práticas geradas a partir dos rácios reais
  const recommendations: string[] = [];
  if (liquidezCorrente !== null && liquidezCorrente < 1.2) {
    recommendations.push(
      `Reforçar liquidez de curto prazo (rácio actual ${liquidezCorrente.toFixed(2)} < 1,20): acelerar cobranças de clientes (${formatKz(bs.summary.contasReceberMinor)}) ou renegociar prazos de pagamento.`
    );
  } else {
    recommendations.push(
      `Posição de tesouraria confortável (${formatKz(bs.summary.disponibilidadesMinor)} em caixa/bancos): avalie constituir reserva fiscal mensal separada para IVA, IRT e Imposto Industrial.`
    );
  }
  if (pmrDays !== null && pmrDays > 45) {
    recommendations.push(
      `Prazo Médio de Recebimento elevado (${pmrDays} dias): implementar cobrança proactiva aos 15 e 30 dias e validar IVA cativo retido por clientes.`
    );
  } else {
    recommendations.push(
      `Ciclo de recebimentos sob controlo (${pmrDays ?? 0} dias): manter política de facturação imediata e conciliação semanal dos extractos bancários.`
    );
  }
  if (margemLiquidaPct < 10) {
    recommendations.push(
      `Margem líquida pressionada (${margemLiquidaPct.toFixed(1)}%): rever estrutura de fornecimentos e serviços externos e eliminar despesas sem documento sujeitas a tributação autónoma (2%/4%).`
    );
  } else {
    recommendations.push(
      `Rentabilidade operacional sólida (EBITDA ${formatKz(ebitda)} · Margem Líquida ${margemLiquidaPct.toFixed(1)}%): planear atempadamente o pagamento provisório de 2% e eventuais benefícios fiscais AIPEX.`
    );
  }

  const payload = {
    officeName: ctx.workspace.name,
    company: { id: bs.company.id, name: bs.company.name, nif: bs.company.nif },
    periodLabel: bs.periodLabel,
    kpis: {
      volumeNegociosMinor: vn,
      ebitdaMinor: ebitda,
      margemEbitdaPct,
      resultadoLiquidoMinor: rl,
      margemLiquidaPct,
      liquidezCorrente,
      pmrDays,
      pmpDays,
      pesoImpostosPct,
      tesourariaMinor: bs.summary.disponibilidadesMinor,
      contasReceberMinor: bs.summary.contasReceberMinor,
      contasPagarMinor: bs.summary.contasPagarMinor,
    },
    recommendations: recommendations.slice(0, 3),
  };

  if (params.format === "pdf" || params.format === "docx") {
    const docPayload = {
      title: `Relatório Executivo Consultivo — ${bs.periodLabel}`,
      subtitle: `Preparado por ${ctx.workspace.name} · Gestão Financeira e Fiscal para Decisão`,
      companyName: bs.company.name,
      companyNif: bs.company.nif,
      periodLabel: bs.periodLabel,
      sections: [
        {
          type: "heading" as const,
          text: "1. Indicadores-Chave de Desempenho (KPIs)",
        },
        {
          type: "kpis" as const,
          kpis: [
            { label: "Volume de Negócios", value: formatKz(vn) },
            { label: "EBITDA", value: formatKz(ebitda), hint: `Margem ${margemEbitdaPct.toFixed(1)}%` },
            { label: "Resultado Líquido", value: formatKz(rl), hint: `Margem ${margemLiquidaPct.toFixed(1)}%` },
            { label: "Tesouraria (Caixa/Bancos)", value: formatKz(bs.summary.disponibilidadesMinor) },
          ],
        },
        {
          type: "kpis" as const,
          kpis: [
            { label: "Liquidez Corrente", value: liquidezCorrente !== null ? liquidezCorrente.toFixed(2) : "N/A" },
            { label: "PMR (Recebimento)", value: pmrDays !== null ? `${pmrDays} dias` : "N/A" },
            { label: "PMP (Pagamento)", value: `${pmpDays} dias` },
            { label: "Peso Impostos / VN", value: `${pesoImpostosPct.toFixed(1)}%` },
          ],
        },
        {
          type: "heading" as const,
          text: "2. 3 Recomendações Práticas do Escritório",
        },
        ...recommendations.slice(0, 3).map((rec, idx) => ({
          type: "paragraph" as const,
          text: `${idx + 1}. ${rec}`,
        })),
        {
          type: "signatures" as const,
          signatures: [
            { role: "Direcção / Sócio do Escritório", name: ctx.workspace.name },
            { role: "Gerência da Empresa", name: bs.company.name, credential: `NIF ${bs.company.nif}` },
          ],
        },
      ],
    };
    if (params.format === "docx") {
      return { docx: generateDocxBuffer(docPayload), filename: `relatorio-executivo-${bs.company.nif}.docx` };
    }
    return { pdf: generatePdfBuffer(docPayload), filename: `relatorio-executivo-${bs.company.nif}.pdf` };
  }

  return payload;
}
