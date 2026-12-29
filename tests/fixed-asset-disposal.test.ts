import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { accountingPeriods, auditLogs, fixedAssetDisposalEvents, journalEntries } from "@/db/schema";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ConflictError, ForbiddenError, ValidationError, handleApiError } from "@/lib/errors";
import {
  calculateDisposalProRataDepreciation,
  createFixedAsset,
  disposeFixedAsset,
  generateFixedAssetsMapPdf,
  listFixedAssets,
  previewFixedAssetDisposal,
  publishReopenedAssetDepreciation,
  reopenPeriodAndCreateMissingDepreciationDraft,
  reverseFixedAssetDisposal,
  runMonthlyDepreciationDraft,
  updateFixedAsset,
  updateFixedAssetAccountConfig,
} from "@/services/assets-einvoice-service";
import {
  closePeriod,
  createCompany,
  createPeriod,
  listAccounts,
  listJournals,
  listPeriods,
} from "@/services/company-service";
import { getBalanceSheetReport } from "@/services/financial-statements-service";
import {
  createJournalEntry,
  getJournalEntryDetail,
  postJournalEntry,
} from "@/services/ledger-service";
import { getTrialBalance } from "@/services/report-service";
import { buildAndValidateSaftAo } from "@/services/saft-ao-service";
import {
  createWorkspaceUser,
  loginWithEmailPassword,
  registerWorkspaceAndAdmin,
} from "@/services/workspace-service";

async function setupCompanyWith2027Periods(db: AppDb, ctx: AuthContext, nif: string, name: string) {
  const company = await createCompany(db, ctx, {
    name,
    nif,
    province: "Luanda",
    municipality: "Luanda",
    regimeIva: "GERAL",
    regimeImpostoIndustrial: "GERAL",
    provisionFiscalSubaccounts: true,
  });

  const jan = await createPeriod(db, ctx, {
    companyId: company.id,
    name: "Janeiro 2027",
    startDate: "2027-01-01",
    endDate: "2027-01-31",
  });
  const feb = await createPeriod(db, ctx, {
    companyId: company.id,
    name: "Fevereiro 2027",
    startDate: "2027-02-01",
    endDate: "2027-02-28",
  });
  const mar = await createPeriod(db, ctx, {
    companyId: company.id,
    name: "Março 2027",
    startDate: "2027-03-01",
    endDate: "2027-03-31",
  });
  const apr = await createPeriod(db, ctx, {
    companyId: company.id,
    name: "Abril 2027",
    startDate: "2027-04-01",
    endDate: "2027-04-30",
  });

  const js = await listJournals(db, ctx, company.id);
  const journal = js.find((j) => j.code === "DIV") ?? js[0];
  const accs = await listAccounts(db, ctx, company.id);
  const accByCode = new Map(accs.map((a) => [a.code, a.id]));

  // Capital inicial 2.000.000,00 Kz para que o banco suporte aquisições sem descoberto
  const cap = await createJournalEntry(db, ctx, {
    companyId: company.id,
    periodId: jan.id,
    journalId: journal.id,
    entryDate: "2027-01-02",
    description: "Capital social inicial",
    lines: [
      { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 200_000_000, creditMinor: 0 },
      { accountId: accByCode.get("51")!, description: "Capital", debitMinor: 0, creditMinor: 200_000_000 },
    ],
  });
  await postJournalEntry(db, ctx, cap.id);

  // Aquisição IMOB-TESTE-01: Computador portátil 600.000,00 Kz (D 11.5 / C 43.1.1)
  const acq = await createJournalEntry(db, ctx, {
    companyId: company.id,
    periodId: jan.id,
    journalId: journal.id,
    entryDate: "2027-01-05",
    description: "Aquisição IMOB-TESTE-01 — Computador portátil",
    lines: [
      { accountId: accByCode.get("11.5")!, description: "Equipamento administrativo", debitMinor: 60_000_000, creditMinor: 0 },
      { accountId: accByCode.get("43.1.1")!, description: "Pagamento banco", debitMinor: 0, creditMinor: 60_000_000 },
    ],
  });
  await postJournalEntry(db, ctx, acq.id);

  const created = await createFixedAsset(db, ctx, {
    companyId: company.id,
    assetCode: "IMOB-TESTE-01",
    description: "Computador portátil",
    categoryCode: "G-06",
    acquisitionDate: "2027-01-05",
    startUseDate: "2027-01-05",
    acquisitionCostMinor: 60_000_000, // 600.000,00 Kz
  });

  // Confirmar que as contas PGCA 11.5 / 18.1.5 / 73.1.5 foram resolvidas automaticamente
  expect(created.asset.assetAccountId).toBe(accByCode.get("11.5"));
  expect(created.asset.accumDeprAccountId).toBe(accByCode.get("18.1.5"));
  expect(created.asset.deprExpenseAccountId).toBe(accByCode.get("73.1.5"));

  return { company, jan, feb, mar, apr, journal, accByCode, asset: created.asset };
}

describe("Abate (Baixa) de Activos Fixos — PGCA / DP 207/15 / SAF-T AO", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Abate Activos Test",
      adminName: "Dr. Carlos Contabilista",
      email: "carlos@abate-test.ao",
      password: "PasswordForte2027!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Caso base IMOB-TESTE-01: abate sem venda em Março/2027 com amortização Jan–Mar, VNC zero, Balancete, Balanço e SAF-T equilibrados", async () => {
    const s = await setupCompanyWith2027Periods(db, adminCtx, "5409100001", "Luanda Tech Base, Lda.");

    // Amortização Janeiro e Fevereiro (publicar os rascunhos)
    const dJan = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.jan.id });
    expect(dJan.totalDepreciationMinor).toBe(1_666_500); // 16.665,00 Kz
    await postJournalEntry(db, adminCtx, dJan.journalEntryId!);

    const dFeb = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.feb.id });
    expect(dFeb.totalDepreciationMinor).toBe(1_666_500); // 16.665,00 Kz
    await postJournalEntry(db, adminCtx, dFeb.journalEntryId!);

    // Abate em 31/03/2027 sem venda (Obsolescência)
    const disposed = await disposeFixedAsset(db, adminCtx, {
      assetId: s.asset.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
      reasonDetail: "Obsolescência tecnológica",
      disposalProceedsMinor: 0,
    });

    // Amortização Jan–Mar = 3 × 16.665,00 = 49.995,00 Kz
    expect(disposed.proRataDepreciationMinor).toBe(1_666_500);
    expect(disposed.totalAccumulatedDeprMinor).toBe(4_999_500);
    expect(disposed.netBookValueMinor).toBe(55_000_500); // VNC no abate = 550.005,00 Kz
    expect(disposed.gainLossMinor).toBe(-55_000_500);
    expect(disposed.resultKind).toBe("MENOS_VALIA");
    expect(disposed.asset.status).toBe("DISPOSED");
    expect(disposed.accountsUsed.assetAccountCode).toBe("11.5");
    expect(disposed.accountsUsed.accumDeprAccountCode).toBe("18.1.5");
    expect(disposed.accountsUsed.deprExpenseAccountCode).toBe("73.1.5");
    expect(disposed.accountsUsed.resultAccountCode).toBe("78.3.3");

    // Verificar lançamento de abate publicado e equilibrado
    const entryDetail = await getJournalEntryDetail(db, adminCtx, disposed.journalEntry.id);
    expect(entryDetail.status).toBe("POSTED");
    expect(entryDetail.totalDebitMinor).toBe(60_000_000);
    expect(entryDetail.totalCreditMinor).toBe(60_000_000);
    const byCode = new Map(entryDetail.lines.map((l) => [l.accountCode, l]));
    expect(byCode.get("18.1.5")?.debitMinor).toBe(4_999_500);
    expect(byCode.get("78.3.3")?.debitMinor).toBe(55_000_500);
    expect(byCode.get("11.5")?.creditMinor).toBe(60_000_000);

    // Após o abate, listagem apresenta valor líquido zero
    const listed = await listFixedAssets(db, adminCtx, s.company.id);
    const item = listed.assets.find((a) => a.id === s.asset.id)!;
    expect(item.status).toBe("DISPOSED");
    expect(item.netBookValueMinor).toBe(0);
    expect(item.disposalDate).toBe("2027-03-31");
    expect(listed.summary.disposedCount).toBe(1);
    expect(listed.summary.activeCostMinor).toBe(0);
    expect(listed.summary.activeNetBookValueMinor).toBe(0);

    // Após o abate, amortização mensal em Abril não deve incluir o bem
    await expect(
      runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.apr.id })
    ).rejects.toThrow(ValidationError);

    // Bem abatido não pode ser editado nem abatido de novo (409)
    await expect(
      updateFixedAsset(db, adminCtx, s.asset.id, { description: "Tentativa de edição" })
    ).rejects.toThrow(ConflictError);
    await expect(
      disposeFixedAsset(db, adminCtx, {
        assetId: s.asset.id,
        disposalDate: "2027-03-31",
        reason: "OBSOLESCENCE",
      })
    ).rejects.toThrow(ConflictError);

    // Balancete equilibrado e contas 11.5 e 18.1.5 zeradas no final de Março
    const tb = await getTrialBalance(db, adminCtx, { companyId: s.company.id, periodId: s.mar.id });
    expect(tb.totals.isReconciled).toBe(true);
    expect(tb.totals.periodDebitMinor).toBe(tb.totals.periodCreditMinor);
    expect(tb.totals.closingDebitMinor).toBe(tb.totals.closingCreditMinor);
    const row115 = tb.rows.find((r) => r.code === "11.5");
    const row1815 = tb.rows.find((r) => r.code === "18.1.5");
    expect((row115?.closingDebitMinor ?? 0) - (row115?.closingCreditMinor ?? 0)).toBe(0);
    expect((row1815?.closingCreditMinor ?? 0) - (row1815?.closingDebitMinor ?? 0)).toBe(0);

    // Balanço Patrimonial equilibrado e sem saldo em Imobilizações Corpóreas
    const bs = await getBalanceSheetReport(db, adminCtx, { companyId: s.company.id, periodId: s.mar.id });
    expect(bs.summary.isBalanced).toBe(true);
    const imobLine = bs.lines.find((l) => l.code === "ANC.1");
    expect(imobLine?.currentMinor ?? 0).toBe(0);

    // SAF-T (AO) válido, equilibrado e com o lançamento de abate
    const saft = await buildAndValidateSaftAo(db, adminCtx, {
      companyId: s.company.id,
      fiscalYear: 2027,
      startDate: "2027-01-01",
      endDate: "2027-03-31",
      mode: "validate",
    });
    expect(saft.ok).toBe(true);
    expect(saft.summary.isBalanced).toBe(true);
    expect(saft.xml).toContain("Abate de IMOB-TESTE-01 — Obsolescência");
    expect(saft.xml).toContain("<AccountID>11.5</AccountID>");
    expect(saft.xml).toContain("<AccountID>18.1.5</AccountID>");

    // Auditoria e histórico de abate
    const logs = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, s.asset.id), eq(auditLogs.action, "FIXED_ASSET_DISPOSED")));
    expect(logs.length).toBe(1);
    expect(logs[0].actorName).toBe("Dr. Carlos Contabilista");

    const events = await db
      .select()
      .from(fixedAssetDisposalEvents)
      .where(eq(fixedAssetDisposalEvents.assetId, s.asset.id));
    expect(events.length).toBe(1);
    expect(events[0].eventType).toBe("DISPOSED");
    expect(events[0].reason).toBe("OBSOLESCENCE");

    // Exportação PDF gera ficheiro válido
    const pdf = await generateFixedAssetsMapPdf(db, adminCtx, s.company.id);
    expect(pdf.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
  });

  it("2. Cálculo proporcional a meio do mês (15/03/2027 = 15/31 de 16.665,00 Kz)", () => {
    const proRata = calculateDisposalProRataDepreciation({
      acquisitionCostMinor: 60_000_000,
      residualValueMinor: 0,
      accumulatedDeprMinor: 3_333_000, // Jan + Fev
      accountingRateBps: 3333,
      fiscalMaxRateBps: 3333,
      startUseDate: "2027-01-05",
      disposalDate: "2027-03-15",
    });
    expect(proRata.daysInMonth).toBe(31);
    expect(proRata.elapsedDays).toBe(15);
    expect(proRata.amountMinor).toBe(Math.round((1_666_500 * 15) / 31)); // 806.371 (8.063,71 Kz)
  });

  it("3. Abate com venda de 200.000,00 Kz (menos-valia em 78.3.1), mais-valia (68.3.1), sinistro (79.4) e validação de Outro", async () => {
    const s = await setupCompanyWith2027Periods(db, adminCtx, "5409100002", "Luanda Tech Venda, Lda.");

    const dJan = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.jan.id });
    await postJournalEntry(db, adminCtx, dJan.journalEntryId!);
    const dFeb = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.feb.id });
    await postJournalEntry(db, adminCtx, dFeb.journalEntryId!);

    // Motivo OTHER sem descrição deve falhar
    await expect(
      disposeFixedAsset(db, adminCtx, {
        assetId: s.asset.id,
        disposalDate: "2027-03-31",
        reason: "OTHER",
        reasonDetail: "",
      })
    ).rejects.toThrow(ValidationError);

    // Abate com venda de 200.000,00 Kz recebida em Bancos (43.1.1)
    const disposed = await disposeFixedAsset(db, adminCtx, {
      assetId: s.asset.id,
      disposalDate: "2027-03-31",
      reason: "SALE",
      disposalProceedsMinor: 20_000_000, // 200.000,00 Kz
      proceedsAccountKind: "BANK",
    });

    expect(disposed.totalAccumulatedDeprMinor).toBe(4_999_500); // 49.995,00 Kz
    expect(disposed.netBookValueMinor).toBe(55_000_500); // 550.005,00 Kz
    expect(disposed.gainLossMinor).toBe(-35_000_500); // menos-valia 350.005,00 Kz
    expect(disposed.resultKind).toBe("MENOS_VALIA");
    expect(disposed.accountsUsed.proceedsAccountCode).toBe("43.1.1");
    expect(disposed.accountsUsed.resultAccountCode).toBe("78.3.1");

    const entry = await getJournalEntryDetail(db, adminCtx, disposed.journalEntry.id);
    expect(entry.totalDebitMinor).toBe(entry.totalCreditMinor);
    expect(entry.totalDebitMinor).toBe(60_000_000);
    const byCode = new Map(entry.lines.map((l) => [l.accountCode, l]));
    expect(byCode.get("43.1.1")?.debitMinor).toBe(20_000_000);
    expect(byCode.get("18.1.5")?.debitMinor).toBe(4_999_500);
    expect(byCode.get("78.3.1")?.debitMinor).toBe(35_000_500);
    expect(byCode.get("11.5")?.creditMinor).toBe(60_000_000);

    // Balancete e Balanço equilibrados
    const tb = await getTrialBalance(db, adminCtx, { companyId: s.company.id, periodId: s.mar.id });
    expect(tb.totals.isReconciled).toBe(true);
    expect(tb.totals.closingDebitMinor).toBe(tb.totals.closingCreditMinor);
    const bs = await getBalanceSheetReport(db, adminCtx, { companyId: s.company.id, periodId: s.mar.id });
    expect(bs.summary.isBalanced).toBe(true);

    // Segundo bem vendido acima do VNC -> mais-valia em 68.3.1
    const gainAsset = await createFixedAsset(db, adminCtx, {
      companyId: s.company.id,
      assetCode: "IMOB-GAIN-01",
      description: "Monitor 4K",
      categoryCode: "G-06",
      acquisitionDate: "2027-01-05",
      startUseDate: "2027-01-05",
      acquisitionCostMinor: 10_000_000, // 100.000 Kz
    });
    const dJanGain = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.jan.id });
    await postJournalEntry(db, adminCtx, dJanGain.journalEntryId!);
    const dFebGain = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.feb.id });
    await postJournalEntry(db, adminCtx, dFebGain.journalEntryId!);

    const gainDisposed = await disposeFixedAsset(db, adminCtx, {
      assetId: gainAsset.asset.id,
      disposalDate: "2027-03-31",
      reason: "SALE",
      disposalProceedsMinor: 12_000_000, // 120.000 Kz > VNC
      proceedsAccountKind: "CASH",
    });
    expect(gainDisposed.resultKind).toBe("MAIS_VALIA");
    expect(gainDisposed.gainLossMinor).toBeGreaterThan(0);
    expect(gainDisposed.accountsUsed.proceedsAccountCode).toBe("45.1.1");
    expect(gainDisposed.accountsUsed.resultAccountCode).toBe("68.3.1");

    // Terceiro bem com motivo Sinistro -> perda em 79.4
    const casualtyAsset = await createFixedAsset(db, adminCtx, {
      companyId: s.company.id,
      assetCode: "IMOB-SIN-01",
      description: "Impressora destruída em sinistro",
      categoryCode: "G-06",
      acquisitionDate: "2027-01-05",
      startUseDate: "2027-01-05",
      acquisitionCostMinor: 5_000_000,
    });
    const dJanCas = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.jan.id });
    await postJournalEntry(db, adminCtx, dJanCas.journalEntryId!);
    const dFebCas = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.feb.id });
    await postJournalEntry(db, adminCtx, dFebCas.journalEntryId!);

    const casualtyDisposed = await disposeFixedAsset(db, adminCtx, {
      assetId: casualtyAsset.asset.id,
      disposalDate: "2027-03-31",
      reason: "CASUALTY",
      disposalProceedsMinor: 0,
    });
    expect(casualtyDisposed.accountsUsed.resultAccountCode).toBe("79.4");
  });

  it("4. Abate num período fechado retorna 409 (ConflictError) e não cria lançamento", async () => {
    const s = await setupCompanyWith2027Periods(db, adminCtx, "5409100003", "Luanda Tech Fechado, Lda.");

    await closePeriod(db, adminCtx, s.mar.id);

    const beforeEntries = await db
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.companyId, s.company.id));

    let caught: unknown = null;
    try {
      await disposeFixedAsset(db, adminCtx, {
        assetId: s.asset.id,
        disposalDate: "2027-03-20",
        reason: "OBSOLESCENCE",
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConflictError);
    expect(handleApiError(caught).status).toBe(409);

    const afterEntries = await db
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.companyId, s.company.id));
    expect(afterEntries.length).toBe(beforeEntries.length);

    const listed = await listFixedAssets(db, adminCtx, s.company.id);
    expect(listed.assets[0].status).toBe("ACTIVE");
  });

  it("5. Reversão de abate preserva histórico, cria estornos publicados, restaura o bem e mantém Balanço equilibrado", async () => {
    const s = await setupCompanyWith2027Periods(db, adminCtx, "5409100004", "Luanda Tech Estorno, Lda.");

    // Personalizar conta de recebimento Clientes para confirmar configuração PGCA
    const cfg = await updateFixedAssetAccountConfig(db, adminCtx, s.company.id, {
      clientsAccountCode: "31.1.2.1",
    });
    expect(cfg.effectiveAccountConfig.clientsAccountCode.code).toBe("31.1.2.1");

    // Executar e publicar amortizações de Janeiro e Fevereiro antes de abater
    const dJan = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.jan.id });
    await postJournalEntry(db, adminCtx, dJan.journalEntryId!);
    const dFeb = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.feb.id });
    await postJournalEntry(db, adminCtx, dFeb.journalEntryId!);

    const disposed = await disposeFixedAsset(db, adminCtx, {
      assetId: s.asset.id,
      disposalDate: "2027-03-31",
      reason: "SALE",
      disposalProceedsMinor: 20_000_000,
      proceedsAccountKind: "CLIENTS",
    });
    expect(disposed.accountsUsed.proceedsAccountCode).toBe("31.1.2.1");

    // Reverter com motivo obrigatório
    await expect(
      reverseFixedAssetDisposal(db, adminCtx, { assetId: s.asset.id, reason: "ok" })
    ).rejects.toThrow(ValidationError);

    const reversed = await reverseFixedAssetDisposal(db, adminCtx, {
      assetId: s.asset.id,
      reason: "Erro administrativo na baixa do computador portátil",
    });
    expect(reversed.asset.status).toBe("ACTIVE");
    expect(reversed.asset.accumulatedDeprMinor).toBe(3_333_000); // Jan + Fev mantidos; só pro-rata de Março estornada
    expect(reversed.reversalJournalEntryId).toBeTruthy();
    expect(reversed.deprReversalEntryId).toBeTruthy();

    // Histórico preserva os dois eventos (DISPOSED + REVERSED)
    const events = await db
      .select()
      .from(fixedAssetDisposalEvents)
      .where(eq(fixedAssetDisposalEvents.assetId, s.asset.id));
    expect(events.map((e) => e.eventType).sort()).toEqual(["DISPOSED", "REVERSED"]);

    // Balancete e Balanço permanecem equilibrados e 11.5 volta a 600.000,00 Kz
    const tb = await getTrialBalance(db, adminCtx, { companyId: s.company.id, periodId: s.mar.id });
    expect(tb.totals.isReconciled).toBe(true);
    expect(tb.totals.closingDebitMinor).toBe(tb.totals.closingCreditMinor);
    const row115 = tb.rows.find((r) => r.code === "11.5");
    expect((row115?.closingDebitMinor ?? 0) - (row115?.closingCreditMinor ?? 0)).toBe(60_000_000);

    const bs = await getBalanceSheetReport(db, adminCtx, { companyId: s.company.id, periodId: s.mar.id });
    expect(bs.summary.isBalanced).toBe(true);
  });

  it("6. Regra estrita de meses em falta (IMOB-TESTE-01): bloqueia rascunho/mês em falta (HTTP 422 + missingMonths), e após publicar Jan+Fev calcula 49.995,00 Kz e VNC 550.005,00 Kz", async () => {
    const s = await setupCompanyWith2027Periods(db, adminCtx, "5409100005", "Luanda Tech BlockMissing, Lda.");

    // Executar amortização de Janeiro DEIXANDO EM RASCUNHO (não publicar) e NÃO executar Fevereiro
    const dJan = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.jan.id });
    expect(dJan.totalDepreciationMinor).toBe(1_666_500);
    const janDraftBefore = await getJournalEntryDetail(db, adminCtx, dJan.journalEntryId!);
    expect(janDraftBefore.status).toBe("DRAFT");

    // Pré-visualização de abate em 31/03/2027 sem venda deve BLOQUEAR
    const prevBlocked = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: s.asset.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
      disposalProceedsMinor: 0,
    });
    expect(prevBlocked.canDispose).toBe(false);
    expect(prevBlocked.missingMonths.map((m) => `${m.yearMonth}:${m.kind}`)).toEqual([
      "2027-01:DRAFT",
      "2027-02:MISSING",
    ]);
    expect(prevBlocked.blockers.some((b) => b.includes("Fevereiro de 2027"))).toBe(true);
    expect(prevBlocked.blockers.some((b) => b.includes("rascunho"))).toBe(true);

    // Servidor recusa com HTTP 422 e devolve missingMonths no JSON
    let blockedErr: unknown = null;
    try {
      await disposeFixedAsset(db, adminCtx, {
        assetId: s.asset.id,
        disposalDate: "2027-03-31",
        reason: "OBSOLESCENCE",
        disposalProceedsMinor: 0,
      });
    } catch (e) {
      blockedErr = e;
    }
    expect(blockedErr).toBeInstanceOf(ValidationError);
    const blockedRes = handleApiError(blockedErr);
    expect(blockedRes.status).toBe(422);
    const blockedBody = await blockedRes.json();
    expect(Array.isArray(blockedBody.missingMonths)).toBe(true);
    expect(blockedBody.missingMonths.map((m: { yearMonth: string }) => m.yearMonth)).toEqual([
      "2027-01",
      "2027-02",
    ]);

    // Publicar Janeiro, deixar Fevereiro em falta -> continua bloqueado (422) mesmo se Março já existir
    await postJournalEntry(db, adminCtx, dJan.journalEntryId!);
    const dMar = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.mar.id });
    await postJournalEntry(db, adminCtx, dMar.journalEntryId!);
    const prevGap = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: s.asset.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
    });
    expect(prevGap.canDispose).toBe(false);
    expect(prevGap.missingMonths.map((m) => m.yearMonth)).toEqual(["2027-02"]);
    await expect(
      disposeFixedAsset(db, adminCtx, {
        assetId: s.asset.id,
        disposalDate: "2027-03-31",
        reason: "OBSOLESCENCE",
      })
    ).rejects.toThrow(ValidationError);

    // Agora executar e publicar Fevereiro -> pré-visualização e lançamento idênticos (49.995,00 / VNC 550.005,00)
    const dFeb = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.feb.id });
    await postJournalEntry(db, adminCtx, dFeb.journalEntryId!);

    const previewOk = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: s.asset.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
      disposalProceedsMinor: 0,
    });
    expect(previewOk.canDispose).toBe(true);
    expect(previewOk.missingMonths).toEqual([]);
    expect(previewOk.totalAccumulatedDeprMinor).toBe(4_999_500);
    expect(previewOk.netBookValueMinor).toBe(55_000_500);
    expect(previewOk.gainLossMinor).toBe(-55_000_500);
    expect(previewOk.entryDescription).toBe("Abate de IMOB-TESTE-01 — Obsolescência");

    const disposed = await disposeFixedAsset(db, adminCtx, {
      assetId: s.asset.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
      disposalProceedsMinor: 0,
    });
    expect(disposed.totalAccumulatedDeprMinor).toBe(previewOk.totalAccumulatedDeprMinor);
    expect(disposed.netBookValueMinor).toBe(previewOk.netBookValueMinor);
    expect(disposed.gainLossMinor).toBe(previewOk.gainLossMinor);
    expect(disposed.journalEntry.description).toBe("Abate de IMOB-TESTE-01 — Obsolescência");

    // Verificar lançamento de abate equilibrado e contas 11.5 / 18.1.5 zeradas
    const dispDetail = await getJournalEntryDetail(db, adminCtx, disposed.journalEntry.id);
    expect(dispDetail.totalDebitMinor).toBe(60_000_000);
    expect(dispDetail.totalCreditMinor).toBe(60_000_000);
    const byCode = new Map(dispDetail.lines.map((l) => [l.accountCode, l]));
    expect(byCode.get("18.1.5")?.debitMinor).toBe(4_999_500);
    expect(byCode.get("78.3.3")?.debitMinor).toBe(55_000_500);
    expect(byCode.get("11.5")?.creditMinor).toBe(60_000_000);

    const tb = await getTrialBalance(db, adminCtx, { companyId: s.company.id, periodId: s.mar.id });
    expect(tb.totals.isReconciled).toBe(true);
    const row115 = tb.rows.find((r) => r.code === "11.5");
    const row1815 = tb.rows.find((r) => r.code === "18.1.5");
    expect((row115?.closingDebitMinor ?? 0) - (row115?.closingCreditMinor ?? 0)).toBe(0);
    expect((row1815?.closingCreditMinor ?? 0) - (row1815?.closingDebitMinor ?? 0)).toBe(0);

    // Variante: período anterior em falta fechado (Fevereiro) -> HTTP 409 com lista de missingMonths
    const s2 = await setupCompanyWith2027Periods(db, adminCtx, "5409100006", "Luanda Tech Fev Fechado, Lda.");
    await closePeriod(db, adminCtx, s2.feb.id, {
      overrideBlockers: true,
      overrideReason: "Teste mês em falta fechado",
    });
    const prevClosedPrior = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: s2.asset.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
    });
    expect(prevClosedPrior.canDispose).toBe(false);
    expect(prevClosedPrior.blockers.some((b) => b.includes("Fevereiro de 2027"))).toBe(true);
    let closedPriorErr: unknown = null;
    try {
      await disposeFixedAsset(db, adminCtx, {
        assetId: s2.asset.id,
        disposalDate: "2027-03-31",
        reason: "OBSOLESCENCE",
      });
    } catch (e) {
      closedPriorErr = e;
    }
    expect(closedPriorErr).toBeInstanceOf(ConflictError);
    const closedPriorRes = handleApiError(closedPriorErr);
    expect(closedPriorRes.status).toBe(409);
    const closedPriorBody = await closedPriorRes.json();
    expect(closedPriorBody.missingMonths.map((m: { yearMonth: string }) => m.yearMonth)).toContain(
      "2027-02"
    );
  });

  it("7. Casos A–E completos: venda IMOB-TESTE-02, reversão com estorno, período fechado Dez 2026 (409), pós-abate e balancete equilibrado", async () => {
    const company = await createCompany(db, adminCtx, {
      name: "Luanda Tech Casos A-E, Lda.",
      nif: "5409100007",
      province: "Luanda",
      municipality: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      provisionFiscalSubaccounts: true,
    });
    const js = await listJournals(db, adminCtx, company.id);
    const journal = js.find((j) => j.code === "DIV") ?? js[0];
    const accs = await listAccounts(db, adminCtx, company.id);
    const accByCode = new Map(accs.map((a) => [a.code, a.id]));

    // Garantir Dezembro 2026 (e fechar para Caso C)
    const dec2026 = await createPeriod(db, adminCtx, {
      companyId: company.id,
      name: "Dezembro 2026",
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    }).catch(async () => {
      const { listPeriods } = await import("@/services/company-service");
      return (await listPeriods(db, adminCtx, company.id)).find((p) => p.startDate === "2026-12-01")!;
    });

    // Criar os 12 meses de 2027 abertos
    const months2027 = [
      ["Janeiro 2027", "2027-01-01", "2027-01-31"],
      ["Fevereiro 2027", "2027-02-01", "2027-02-28"],
      ["Março 2027", "2027-03-01", "2027-03-31"],
      ["Abril 2027", "2027-04-01", "2027-04-30"],
      ["Maio 2027", "2027-05-01", "2027-05-31"],
      ["Junho 2027", "2027-06-01", "2027-06-30"],
      ["Julho 2027", "2027-07-01", "2027-07-31"],
      ["Agosto 2027", "2027-08-01", "2027-08-31"],
      ["Setembro 2027", "2027-09-01", "2027-09-30"],
      ["Outubro 2027", "2027-10-01", "2027-10-31"],
      ["Novembro 2027", "2027-11-01", "2027-11-30"],
      ["Dezembro 2027", "2027-12-01", "2027-12-31"],
    ];
    const p2027 = [];
    for (const [name, startDate, endDate] of months2027) {
      p2027.push(await createPeriod(db, adminCtx, { companyId: company.id, name, startDate, endDate }));
    }

    // Capital e aquisição de IMOB-TESTE-02 (300.000,00 Kz) + bem 2026 para Caso C
    const cap = await createJournalEntry(db, adminCtx, {
      companyId: company.id,
      periodId: dec2026.id,
      journalId: journal.id,
      entryDate: "2026-12-05",
      description: "Capital inicial",
      lines: [
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 100_000_000, creditMinor: 0 },
        { accountId: accByCode.get("51")!, description: "Capital", debitMinor: 0, creditMinor: 100_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, cap.id);

    const acq2026 = await createJournalEntry(db, adminCtx, {
      companyId: company.id,
      periodId: dec2026.id,
      journalId: journal.id,
      entryDate: "2026-12-10",
      description: "Aquisição bem Dez 2026",
      lines: [
        { accountId: accByCode.get("11.5")!, description: "Equipamento", debitMinor: 10_000_000, creditMinor: 0 },
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 0, creditMinor: 10_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, acq2026.id);
    const asset2026 = (
      await createFixedAsset(db, adminCtx, {
        companyId: company.id,
        assetCode: "IMOB-DEC26-01",
        description: "Impressora 2026",
        categoryCode: "G-06",
        acquisitionDate: "2026-12-10",
        startUseDate: "2026-12-10",
        acquisitionCostMinor: 10_000_000,
      })
    ).asset;

    await closePeriod(db, adminCtx, dec2026.id, {
      overrideBlockers: true,
      overrideReason: "Fechar Dezembro 2026 para Caso C",
    });

    // CASO C: período fechado (Dezembro 2026) -> preview bloqueia e API retorna 409 sem criar lançamento
    const entriesBeforeC = (
      await db.select().from(journalEntries).where(eq(journalEntries.companyId, company.id))
    ).length;
    const prevC = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: asset2026.id,
      disposalDate: "2026-12-20",
      reason: "OBSOLESCENCE",
    });
    expect(prevC.canDispose).toBe(false);
    let errC: unknown = null;
    try {
      await disposeFixedAsset(db, adminCtx, {
        assetId: asset2026.id,
        disposalDate: "2026-12-20",
        reason: "OBSOLESCENCE",
      });
    } catch (e) {
      errC = e;
    }
    expect(errC).toBeInstanceOf(ConflictError);
    expect(handleApiError(errC).status).toBe(409);
    const entriesAfterC = (
      await db.select().from(journalEntries).where(eq(journalEntries.companyId, company.id))
    ).length;
    expect(entriesAfterC).toBe(entriesBeforeC);

    // CASO A: IMOB-TESTE-02 (300.000,00 Kz, G-06, 05/01/2027), amortizar todos os 11 meses (Jan-Nov) sem meses em falta
    const acq2 = await createJournalEntry(db, adminCtx, {
      companyId: company.id,
      periodId: p2027[0].id,
      journalId: journal.id,
      entryDate: "2027-01-05",
      description: "Aquisição IMOB-TESTE-02",
      lines: [
        { accountId: accByCode.get("11.5")!, description: "Equipamento", debitMinor: 30_000_000, creditMinor: 0 },
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 0, creditMinor: 30_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, acq2.id);
    const asset2 = (
      await createFixedAsset(db, adminCtx, {
        companyId: company.id,
        assetCode: "IMOB-TESTE-02",
        description: "Portátil de teste com venda",
        categoryCode: "G-06",
        acquisitionDate: "2027-01-05",
        startUseDate: "2027-01-05",
        acquisitionCostMinor: 30_000_000, // 300.000,00 Kz
      })
    ).asset;

    // Amortizar e publicar os 11 meses anteriores (Jan-Nov 2027) antes do abate em 31/12/2027
    for (let i = 0; i < 11; i++) {
      const dm = await runMonthlyDepreciationDraft(db, adminCtx, {
        companyId: company.id,
        periodId: p2027[i].id,
      });
      await postJournalEntry(db, adminCtx, dm.journalEntryId!);
    }

    // Abater IMOB-TESTE-02 em 31/12/2027 com venda de 200.000,00 Kz (12 meses × 8.332,50 = 99.990,00; VNC = 200.010,00; menos-valia = -10,00)
    const disposedA = await disposeFixedAsset(db, adminCtx, {
      assetId: asset2.id,
      disposalDate: "2027-12-31",
      reason: "SALE",
      disposalProceedsMinor: 20_000_000, // 200.000,00 Kz
      proceedsAccountKind: "BANK",
    });
    expect(disposedA.totalAccumulatedDeprMinor).toBe(9_999_000); // 99.990,00 Kz
    expect(disposedA.netBookValueMinor).toBe(20_001_000); // 200.010,00 Kz
    expect(disposedA.gainLossMinor).toBe(-1_000); // -10,00 Kz
    const detailA = await getJournalEntryDetail(db, adminCtx, disposedA.journalEntry.id);
    expect(detailA.totalDebitMinor).toBe(30_000_000);
    expect(detailA.totalCreditMinor).toBe(30_000_000);
    const mapA = new Map(detailA.lines.map((l) => [l.accountCode, l]));
    expect(mapA.get("43.1.1")?.debitMinor).toBe(20_000_000);
    expect(mapA.get("18.1.5")?.debitMinor).toBe(9_999_000);
    expect(mapA.get("78.3.1")?.debitMinor).toBe(1_000);
    expect(mapA.get("11.5")?.creditMinor).toBe(30_000_000);

    // CASO D: amortização mensal após abate não inclui IMOB-TESTE-02
    const jan2028 = await createPeriod(db, adminCtx, {
      companyId: company.id,
      name: "Janeiro 2028",
      startDate: "2028-01-01",
      endDate: "2028-01-31",
    });
    const deprJan28 = await runMonthlyDepreciationDraft(db, adminCtx, {
      companyId: company.id,
      periodId: jan2028.id,
    });
    // Apenas o bem IMOB-DEC26-01 (100.000 Kz) entra; IMOB-TESTE-02 (300.000 Kz) NÃO entra!
    expect(deprJan28.processedAssets).toBe(1);
    expect(deprJan28.totalDepreciationMinor).toBe(Math.round(Math.round((10_000_000 * 3333) / 10_000) / 12));

    // CASO E (pós-A): balancete de Dezembro 2027 equilibrado
    const tbAfterA = await getTrialBalance(db, adminCtx, {
      companyId: company.id,
      periodId: p2027[11].id,
    });
    expect(tbAfterA.totals.isReconciled).toBe(true);
    expect(tbAfterA.totals.closingDebitMinor).toBe(tbAfterA.totals.closingCreditMinor);

    // CASO B: reverter abate do IMOB-TESTE-02
    const reversedB = await reverseFixedAssetDisposal(db, adminCtx, {
      assetId: asset2.id,
      reason: "Teste de reversão do Caso B",
    });
    expect(reversedB.asset.status).toBe("ACTIVE");
    expect(reversedB.reversalJournalEntryId).toBeTruthy();
    expect(reversedB.reversedDeprMinor).toBe(833_250); // pro-rata de Dezembro 2027 estornada
    expect(reversedB.asset.accumulatedDeprMinor).toBe(9_165_750); // 11 meses (Jan-Nov) preservados

    const eventsB = await db
      .select()
      .from(fixedAssetDisposalEvents)
      .where(eq(fixedAssetDisposalEvents.assetId, asset2.id));
    expect(eventsB.map((e) => e.eventType).sort()).toEqual(["DISPOSED", "REVERSED"]);

    // CASO E (pós-B): balancete de Dezembro 2027 continua com Débito === Crédito
    const tbAfterB = await getTrialBalance(db, adminCtx, {
      companyId: company.id,
      periodId: p2027[11].id,
    });
    expect(tbAfterB.totals.isReconciled).toBe(true);
    expect(tbAfterB.totals.closingDebitMinor).toBe(tbAfterB.totals.closingCreditMinor);
  });

  it("8. Critérios 1, 2, 3, 4, 6 e 9: IMOB-TESTE-03 (G-08, 300.000 Kz) bloqueado sem Jan/Fev (422), 7.500/VNC 292.500 após publicar, sem 'Venda: Venda' e guarda de lacuna na reversão", async () => {
    const s = await setupCompanyWith2027Periods(db, adminCtx, "5409100008", "Luanda Tech G08 Strict, Lda.");

    const asset3 = (
      await createFixedAsset(db, adminCtx, {
        companyId: s.company.id,
        assetCode: "IMOB-TESTE-03",
        description: "Equipamento de escritório",
        categoryCode: "G-08", // 10%/ano -> 2.500,00 Kz/mês em 300.000,00 Kz
        acquisitionDate: "2027-01-05",
        startUseDate: "2027-01-05",
        acquisitionCostMinor: 30_000_000,
      })
    ).asset;

    // 1) Sem Jan e Fev -> preview bloqueia com mensagem exacta e botões (periodId presente)
    const prevMissing = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: asset3.id,
      disposalDate: "2027-03-31",
      reason: "SALE",
      reasonDetail: "Venda a cliente (teste QA)",
      disposalProceedsMinor: 20_000_000,
      proceedsAccountKind: "BANK",
    });
    expect(prevMissing.canDispose).toBe(false);
    expect(prevMissing.blockers).toContain(
      "Faltam amortizações de Janeiro de 2027 e Fevereiro de 2027 para este bem. Execute-as antes de abater."
    );
    expect(prevMissing.missingMonths.map((m) => m.periodId)).toEqual([s.jan.id, s.feb.id]);

    // 2) Servidor recusa com HTTP 422 e lista missingMonths
    let err422: unknown = null;
    try {
      await disposeFixedAsset(db, adminCtx, {
        assetId: asset3.id,
        disposalDate: "2027-03-31",
        reason: "SALE",
        reasonDetail: "Venda a cliente (teste QA)",
        disposalProceedsMinor: 20_000_000,
        proceedsAccountKind: "BANK",
      });
    } catch (e) {
      err422 = e;
    }
    const res422 = handleApiError(err422);
    expect(res422.status).toBe(422);
    const json422 = await res422.json();
    expect(json422.missingMonths.map((m: { yearMonth: string }) => m.yearMonth)).toEqual([
      "2027-01",
      "2027-02",
    ]);

    // 3) Executar e publicar Jan e Fev -> pré-visualização mostra meses incluídos e 7.500,00 Kz / VNC 292.500,00 Kz
    const dJan = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.jan.id });
    await postJournalEntry(db, adminCtx, dJan.journalEntryId!);
    const dFeb = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.feb.id });
    await postJournalEntry(db, adminCtx, dFeb.journalEntryId!);

    const prevOk = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: asset3.id,
      disposalDate: "2027-03-31",
      reason: "SALE",
      reasonDetail: "Venda a cliente (teste QA)",
      disposalProceedsMinor: 20_000_000,
      proceedsAccountKind: "BANK",
    });
    expect(prevOk.canDispose).toBe(true);
    expect(prevOk.totalAccumulatedDeprMinor).toBe(750_000); // 7.500,00 Kz
    expect(prevOk.netBookValueMinor).toBe(29_250_000); // 292.500,00 Kz
    expect(prevOk.gainLossMinor).toBe(-9_250_000); // -92.500,00 Kz
    expect(prevOk.entryDescription).toBe("Abate de IMOB-TESTE-03 — Venda a cliente (teste QA)");
    expect(prevOk.entryDescription).not.toContain("Venda: Venda");
    expect(prevOk.monthsBreakdown.map((m) => m.yearMonth)).toEqual(["2027-01", "2027-02", "2027-03"]);

    // 4) Confirmar abate -> paridade exacta + descrições simplificadas + equilíbrio D=C
    const disposed = await disposeFixedAsset(db, adminCtx, {
      assetId: asset3.id,
      disposalDate: "2027-03-31",
      reason: "SALE",
      reasonDetail: "Venda a cliente (teste QA)",
      disposalProceedsMinor: 20_000_000,
      proceedsAccountKind: "BANK",
    });
    expect(disposed.totalAccumulatedDeprMinor).toBe(prevOk.totalAccumulatedDeprMinor);
    expect(disposed.netBookValueMinor).toBe(prevOk.netBookValueMinor);
    expect(disposed.gainLossMinor).toBe(prevOk.gainLossMinor);
    expect(disposed.journalEntry.description).toBe("Abate de IMOB-TESTE-03 — Venda a cliente (teste QA)");

    const detail = await getJournalEntryDetail(db, adminCtx, disposed.journalEntry.id);
    expect(detail.totalDebitMinor).toBe(30_000_000);
    expect(detail.totalCreditMinor).toBe(30_000_000);
    const lossLine = detail.lines.find((l) => l.accountCode === "78.3.1");
    expect(lossLine?.description).toBe("Menos-valia na venda — IMOB-TESTE-03");

    // 5) Guarda de lacuna na reversão: se Abril (fechado) já tiver amortização publicada na empresa, bloqueia reversão (422)
    const dApr = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: s.company.id, periodId: s.apr.id });
    await postJournalEntry(db, adminCtx, dApr.journalEntryId!);
    await closePeriod(db, adminCtx, s.apr.id, {
      overrideBlockers: true,
      overrideReason: "Fechar Abril para testar guarda de lacuna na reversão",
    });
    let revErr: unknown = null;
    try {
      await reverseFixedAssetDisposal(db, adminCtx, {
        assetId: asset3.id,
        reason: "Tentativa que criaria lacuna em Abril fechado",
      });
    } catch (e) {
      revErr = e;
    }
    expect(revErr).toBeInstanceOf(ValidationError);
    expect(handleApiError(revErr).status).toBe(422);
  });

  it("9. IMOB-TESTE-04 (Passos 1–7, Critérios 1–6): mês fechado em falta (Dez 2026), bloqueio 409, permissões, motivo >=10 chars, reabertura auditada, publicação, fecho e abate (4.000/VNC 116.000)", async () => {
    const company = await createCompany(db, adminCtx, {
      name: "EMPRESA TESTE",
      nif: "5001531328",
      province: "Luanda",
      municipality: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      provisionFiscalSubaccounts: true,
    });
    const js = await listJournals(db, adminCtx, company.id);
    const journal = js.find((j) => j.code === "DIV") ?? js[0];
    const accs = await listAccounts(db, adminCtx, company.id);
    const accByCode = new Map(accs.map((a) => [a.code, a.id]));

    const existingPeriods = await listPeriods(db, adminCtx, company.id);
    const dec2026 =
      existingPeriods.find((p) => p.startDate === "2026-12-01") ??
      (await createPeriod(db, adminCtx, {
        companyId: company.id,
        name: "Dezembro 2026",
        startDate: "2026-12-01",
        endDate: "2026-12-31",
      }));
    const jan2027 = await createPeriod(db, adminCtx, {
      companyId: company.id,
      name: "Janeiro 2027",
      startDate: "2027-01-01",
      endDate: "2027-01-31",
    });
    const feb2027 = await createPeriod(db, adminCtx, {
      companyId: company.id,
      name: "Fevereiro 2027",
      startDate: "2027-02-01",
      endDate: "2027-02-28",
    });
    const mar2027 = await createPeriod(db, adminCtx, {
      companyId: company.id,
      name: "Março 2027",
      startDate: "2027-03-01",
      endDate: "2027-03-31",
    });

    // Criar utilizador sem permissão de fecho/reabertura (TECHNICIAN)
    await createWorkspaceUser(db, adminCtx, {
      name: "Técnico Sem Permissão",
      email: "tecnico-imob04@somaqui.test",
      password: "PasswordForte2026!",
      role: "TECHNICIAN",
      allCompanies: true,
    });
    const techLogin = await loginWithEmailPassword(db, {
      email: "tecnico-imob04@somaqui.test",
      password: "PasswordForte2026!",
    });
    const techCtx = (await resolveAuthContextFromToken(db, techLogin.session.rawToken))!;

    // Capital e aquisição de IMOB-TESTE-04 (Mobiliário, G-08 10% = 1.000,00 Kz/mês, 120.000,00 Kz em 01/12/2026)
    const cap = await createJournalEntry(db, adminCtx, {
      companyId: company.id,
      periodId: dec2026.id,
      journalId: journal.id,
      entryDate: "2026-12-01",
      description: "Capital inicial",
      lines: [
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 50_000_000, creditMinor: 0 },
        { accountId: accByCode.get("51")!, description: "Capital", debitMinor: 0, creditMinor: 50_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, cap.id);

    const acq = await createJournalEntry(db, adminCtx, {
      companyId: company.id,
      periodId: dec2026.id,
      journalId: journal.id,
      entryDate: "2026-12-01",
      description: "Aquisição Mobiliário IMOB-TESTE-04",
      lines: [
        { accountId: accByCode.get("11.5")!, description: "Mobiliário", debitMinor: 12_000_000, creditMinor: 0 },
        { accountId: accByCode.get("43.1.1")!, description: "Banco", debitMinor: 0, creditMinor: 12_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, acq.id);

    const asset4 = (
      await createFixedAsset(db, adminCtx, {
        companyId: company.id,
        assetCode: "IMOB-TESTE-04",
        description: "Mobiliário",
        categoryCode: "G-08", // 10%/ano -> 1.000,00 Kz/mês
        acquisitionDate: "2026-12-01",
        startUseDate: "2026-12-01",
        acquisitionCostMinor: 12_000_000, // 120.000,00 Kz
      })
    ).asset;

    // Fechar Dezembro 2026 SEM amortização de Dezembro
    await closePeriod(db, adminCtx, dec2026.id, {
      overrideBlockers: true,
      overrideReason: "Fecho inicial de Dezembro 2026 sem amortização do bem",
    });

    // Publicar Janeiro e Fevereiro de 2027 (1.000,00 Kz cada)
    const dJan = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: company.id, periodId: jan2027.id });
    await postJournalEntry(db, adminCtx, dJan.journalEntryId!);
    const dFeb = await runMonthlyDepreciationDraft(db, adminCtx, { companyId: company.id, periodId: feb2027.id });
    await postJournalEntry(db, adminCtx, dFeb.journalEntryId!);

    const decEntriesBefore = (
      await db.select().from(journalEntries).where(eq(journalEntries.periodId, dec2026.id))
    ).length;

    // PASSO 1: abrir abate em 31/03/2027 -> aviso exacto + botão de reabertura para utilizador com permissão
    const prevStep1 = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: asset4.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
    });
    expect(prevStep1.canDispose).toBe(false);
    expect(prevStep1.canReopenPeriod).toBe(true);
    expect(prevStep1.blockers).toContain(
      "A amortização de Dezembro de 2026 está em falta e o período está fechado. Para abater, é preciso reabrir o período Dezembro de 2026 com motivo."
    );
    expect(prevStep1.missingMonths).toEqual([
      expect.objectContaining({
        yearMonth: "2026-12",
        label: "Dezembro de 2026",
        periodId: dec2026.id,
        periodStatus: "CLOSED",
        kind: "MISSING",
      }),
    ]);

    // Critério 1 / Regra 5: API recusa abate com HTTP 409 e missingMonths, sem criar lançamento em Dez 2026
    let err409: unknown = null;
    try {
      await disposeFixedAsset(db, adminCtx, {
        assetId: asset4.id,
        disposalDate: "2027-03-31",
        reason: "OBSOLESCENCE",
      });
    } catch (e) {
      err409 = e;
    }
    expect(err409).toBeInstanceOf(ConflictError);
    const res409 = handleApiError(err409);
    expect(res409.status).toBe(409);
    const json409 = await res409.json();
    expect(json409.missingMonths.map((m: { yearMonth: string }) => m.yearMonth)).toEqual(["2026-12"]);
    expect(
      (await db.select().from(journalEntries).where(eq(journalEntries.periodId, dec2026.id))).length
    ).toBe(decEntriesBefore);

    // PASSO 6: utilizador sem permissão vê apenas o aviso, sem permissão de reabrir nem contornar API
    const prevTech = await previewFixedAssetDisposal(db, techCtx, {
      assetId: asset4.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
    });
    expect(prevTech.canDispose).toBe(false);
    expect(prevTech.canReopenPeriod).toBe(false);
    expect(prevTech.blockers.some((b) => b.includes("Dezembro de 2026"))).toBe(true);

    await expect(
      reopenPeriodAndCreateMissingDepreciationDraft(db, techCtx, {
        assetId: asset4.id,
        periodId: dec2026.id,
        reason: "Tentativa não autorizada por técnico",
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      disposeFixedAsset(db, techCtx, {
        assetId: asset4.id,
        disposalDate: "2027-03-31",
        reason: "OBSOLESCENCE",
      })
    ).rejects.toThrow(ForbiddenError);

    // PASSO 7: reabertura sem motivo ou com < 10 caracteres é recusada (422) e período fica CLOSED
    await expect(
      reopenPeriodAndCreateMissingDepreciationDraft(db, adminCtx, {
        assetId: asset4.id,
        periodId: dec2026.id,
        reason: "",
      })
    ).rejects.toThrow(ValidationError);
    await expect(
      reopenPeriodAndCreateMissingDepreciationDraft(db, adminCtx, {
        assetId: asset4.id,
        periodId: dec2026.id,
        reason: "Curto 123", // 9 caracteres
      })
    ).rejects.toThrow(ValidationError);

    const [decStillClosed] = await db
      .select()
      .from(accountingPeriods)
      .where(eq(accountingPeriods.id, dec2026.id));
    expect(decStillClosed.status).toBe("CLOSED");

    // PASSO 2: reabrir Dezembro 2026 com motivo válido (>= 10 caracteres)
    const reopenReason = "Regularização de amortização em falta de IMOB-TESTE-04 antes do abate";
    const reopened = await reopenPeriodAndCreateMissingDepreciationDraft(db, adminCtx, {
      assetId: asset4.id,
      periodId: dec2026.id,
      reason: reopenReason,
    });
    expect(reopened.period.status).toBe("OPEN");
    expect(reopened.draftEntry.status).toBe("DRAFT");
    expect(reopened.draftEntry.totalDebitMinor).toBe(100_000); // 1.000,00 Kz
    expect(reopened.draftEntry.totalCreditMinor).toBe(100_000);
    expect(reopened.draftEntry.description).toBe(
      "Amortização de correcção — Dezembro 2026 — IMOB-TESTE-04"
    );

    // Confirmar registo de auditoria com utilizador, data/hora, período, motivo e bem
    const reopenLogs = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, dec2026.id), eq(auditLogs.action, "PERIOD_REOPENED")));
    expect(reopenLogs.length).toBeGreaterThanOrEqual(1);
    const latestReopenLog = reopenLogs[reopenLogs.length - 1];
    expect(latestReopenLog.actorName).toBe("Dr. Carlos Contabilista");
    expect(latestReopenLog.summary).toContain("Dezembro 2026");
    expect(latestReopenLog.summary).toContain("IMOB-TESTE-04");
    expect(latestReopenLog.summary).toContain(reopenReason);

    // Antes de publicar a amortização de correcção, o abate continua bloqueado!
    const prevWhileDraft = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: asset4.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
    });
    expect(prevWhileDraft.canDispose).toBe(false);
    expect(prevWhileDraft.blockers.some((b) => b.includes("rascunho"))).toBe(true);

    // Testar também opção reclosePeriod = false (mantém período aberto com aviso)
    const pubOpen = await publishReopenedAssetDepreciation(db, adminCtx, {
      entryId: reopened.draftEntry.id,
      periodId: dec2026.id,
      reclosePeriod: false,
      assetId: asset4.id,
    });
    expect(pubOpen.postedEntry.status).toBe("POSTED");
    expect(pubOpen.periodClosed).toBe(false);
    expect(pubOpen.periodWarning).toContain("permanece aberto");

    // PASSO 4: voltar a fechar Dezembro 2026 e confirmar estado CLOSED
    await closePeriod(db, adminCtx, dec2026.id);
    const [decClosedAgain] = await db
      .select()
      .from(accountingPeriods)
      .where(eq(accountingPeriods.id, dec2026.id));
    expect(decClosedAgain.status).toBe("CLOSED");

    // PASSO 5: confirmar abate a 31/03/2027 -> amort. acum. 4.000,00 / VNC 116.000,00 / menos-valia 116.000,00
    const prevStep5 = await previewFixedAssetDisposal(db, adminCtx, {
      assetId: asset4.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
      disposalProceedsMinor: 0,
    });
    expect(prevStep5.canDispose).toBe(true);
    expect(prevStep5.totalAccumulatedDeprMinor).toBe(400_000); // 4.000,00 Kz
    expect(prevStep5.netBookValueMinor).toBe(11_600_000); // 116.000,00 Kz
    expect(prevStep5.gainLossMinor).toBe(-11_600_000); // -116.000,00 Kz

    const disposedStep5 = await disposeFixedAsset(db, adminCtx, {
      assetId: asset4.id,
      disposalDate: "2027-03-31",
      reason: "OBSOLESCENCE",
      disposalProceedsMinor: 0,
    });
    expect(disposedStep5.totalAccumulatedDeprMinor).toBe(400_000);
    expect(disposedStep5.netBookValueMinor).toBe(11_600_000);
    expect(disposedStep5.gainLossMinor).toBe(-11_600_000);

    // Verificar equilíbrio (Critério 6) e lançamentos originais intactos (Critério 5)
    const dispDetail = await getJournalEntryDetail(db, adminCtx, disposedStep5.journalEntry.id);
    expect(dispDetail.totalDebitMinor).toBe(12_000_000);
    expect(dispDetail.totalCreditMinor).toBe(12_000_000);
    const tbMar = await getTrialBalance(db, adminCtx, { companyId: company.id, periodId: mar2027.id });
    expect(tbMar.totals.isReconciled).toBe(true);
    expect(tbMar.totals.closingDebitMinor).toBe(tbMar.totals.closingCreditMinor);

    // Verificar que reclosePeriod: true fecha automaticamente o período após publicar (variante rápida)
    const asset5 = (
      await createFixedAsset(db, adminCtx, {
        companyId: company.id,
        assetCode: "IMOB-AUTO-RECLOSE",
        description: "Cadeira executiva",
        categoryCode: "G-08",
        acquisitionDate: "2026-12-01",
        startUseDate: "2026-12-01",
        acquisitionCostMinor: 6_000_000,
      })
    ).asset;
    const reopen2 = await reopenPeriodAndCreateMissingDepreciationDraft(db, adminCtx, {
      assetId: asset5.id,
      periodId: dec2026.id,
      reason: "Teste de publicação com fecho automático imediato",
    });
    const pubAutoClose = await publishReopenedAssetDepreciation(db, adminCtx, {
      entryId: reopen2.draftEntry.id,
      periodId: dec2026.id,
      reclosePeriod: true,
      assetId: asset5.id,
    });
    expect(pubAutoClose.postedEntry.status).toBe("POSTED");
    expect(pubAutoClose.periodClosed).toBe(true);
    expect(pubAutoClose.period.status).toBe("CLOSED");
  });
});
