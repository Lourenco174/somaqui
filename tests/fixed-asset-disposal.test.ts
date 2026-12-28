import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { auditLogs, fixedAssetDisposalEvents, journalEntries } from "@/db/schema";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ConflictError, ValidationError, handleApiError } from "@/lib/errors";
import {
  calculateDisposalProRataDepreciation,
  createFixedAsset,
  disposeFixedAsset,
  generateFixedAssetsMapPdf,
  listFixedAssets,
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
} from "@/services/company-service";
import { getBalanceSheetReport } from "@/services/financial-statements-service";
import {
  createJournalEntry,
  getJournalEntryDetail,
  postJournalEntry,
} from "@/services/ledger-service";
import { getTrialBalance } from "@/services/report-service";
import { buildAndValidateSaftAo } from "@/services/saft-ao-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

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
    expect(saft.xml).toContain("[ABATE_ACTIVO]");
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
    expect(reversed.asset.accumulatedDeprMinor).toBe(0); // pro-rata de Março foi estornada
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
});
