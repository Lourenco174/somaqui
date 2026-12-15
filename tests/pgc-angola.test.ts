import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { accounts, companyChartMigrations } from "@/db/schema";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ConflictError, ValidationError } from "@/lib/errors";
import {
  getOfficialPgcDataset,
  PGC_DEFAULT_VERSION_CODE,
  validateChartHierarchy,
} from "@/lib/pgc-catalog";
import {
  createAccount,
  createCompany,
  listAccounts,
  listJournals,
  listPeriods,
  updateAccount,
} from "@/services/company-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import {
  exportCompanyChartReport,
  formatChartExportCsv,
  listChartVersions,
  parseChartImportBuffer,
  previewOrApplyAccountImport,
  previewOrApplyCompanyChartMigration,
  rollbackAccountImportBatch,
} from "@/services/pgc-service";
import { getTrialBalance } from "@/services/report-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";
import { eq } from "drizzle-orm";

describe("Fase 1 — PGC Angolano Completo, Versionado, Migração Segura e Importação CSV/XLSX", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório PGC Angola",
      adminName: "Dr. António Contabilista",
      email: "antonio@pgc-teste.ao",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Catálogo oficial PGC (Decreto n.º 82/01 + IVA) tem Classes 1–8 íntegras, zero duplicados e sem confusão 4100/Classe 4", () => {
    const dataset = getOfficialPgcDataset();
    expect(dataset.versionCode).toBe(PGC_DEFAULT_VERSION_CODE);
    expect(dataset.totalAccounts).toBe(796);
    expect(dataset.sourceTextSha256).toMatch(/^[A-F0-9]{64}$/);

    // Todas as classes 1 a 8 presentes e Classe 9 excluída por omissão
    for (const cls of ["1", "2", "3", "4", "5", "6", "7", "8"]) {
      expect(dataset.classCounts[cls]).toBeGreaterThan(0);
    }
    expect(dataset.classCounts["9"]).toBeUndefined();

    // Validação estrutural de hierarquia e unicidade
    const integrity = validateChartHierarchy(dataset.accounts);
    expect(integrity.duplicateCodes).toEqual([]);
    expect(integrity.missingParents).toEqual([]);

    // Correcção do erro do demo: Classe 4 = Meios Monetários (41 = Títulos negociáveis), Classe 6 = Proveitos (62.1.1 = Prestações de serviço)
    const c4 = dataset.accounts.find((a) => a.code === "4");
    expect(c4?.name.toUpperCase()).toContain("MEIOS MONETÁRIOS");
    const c41 = dataset.accounts.find((a) => a.code === "41");
    expect(c41?.classCode).toBe("4");
    expect(c41?.name.toUpperCase()).toContain("TÍTULOS NEGOCIÁVEIS");
    expect(dataset.accounts.find((a) => a.code === "4100")).toBeUndefined();

    const c6 = dataset.accounts.find((a) => a.code === "6");
    expect(c6?.name.toUpperCase()).toContain("PROVEITOS");
    const c6211 = dataset.accounts.find((a) => a.code === "62.1.1");
    expect(c6211?.classCode).toBe("6");
    expect(c6211?.type).toBe("REVENUE");

    // Contas de IVA oficiais (Dec. Pres. 180/19) incluídas
    const ivaAccounts = dataset.accounts.filter((a) => a.isIvaExtension);
    expect(ivaAccounts.length).toBeGreaterThanOrEqual(30);
    expect(dataset.accounts.some((a) => a.code === "34.5")).toBe(true);
    expect(dataset.accounts.some((a) => a.code === "34.6")).toBe(true);
  });

  it("2. Empresa comercial recebe PGC completo versionado; sector excluído (OTHER_CUSTOM) não mistura PGC comercial", async () => {
    const versions = await listChartVersions(db);
    expect(versions.some((v) => v.code === PGC_DEFAULT_VERSION_CODE && v.accountCount === 796)).toBe(
      true
    );

    const commercial = await createCompany(db, adminCtx, {
      name: "Comercial Luanda, Lda.",
      nif: "5402000001",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: true,
    });
    const commAccounts = await listAccounts(db, adminCtx, commercial.id);
    expect(commAccounts.length).toBe(796);
    expect(commAccounts.every((a) => a.isOfficial)).toBe(true);
    expect(commAccounts.every((a) => a.validationStatus === "VALIDATED")).toBe(true);

    // Entidade regulada / Estado (Decreto n.º 82/01 Art. 3.º / DE 179/23) não recebe o PGC comercial
    const regulated = await createCompany(db, adminCtx, {
      name: "Seguradora Exemplo S.A.",
      nif: "5402000002",
      sectorRegime: "OTHER_CUSTOM",
      seedStarterChart: true,
    });
    const regAccounts = await listAccounts(db, adminCtx, regulated.id);
    expect(regAccounts.length).toBe(0);
  });

  it("3. Protege contas oficiais contra alteração silenciosa, permite extensões e bloqueia agregação apenas após validação", async () => {
    const company = await createCompany(db, adminCtx, {
      name: "Indústria Benguela, Lda.",
      nif: "5402000003",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: true,
    });
    const accs = await listAccounts(db, adminCtx, company.id);
    const groupAcc = accs.find((a) => a.code === "43")!; // Depósitos à ordem (agregação)
    const leafBank = accs.find((a) => a.code === "43.1")!;
    const leafRev = accs.find((a) => a.code === "62.1.1")!;
    expect(groupAcc.postingPolicy).toBe("AGGREGATION");
    expect(groupAcc.postingPolicyValidated).toBe(false);

    // Não permite renomear silenciosamente uma conta oficial
    await expect(
      updateAccount(db, adminCtx, leafBank.id, { name: "Conta Renomeada Indevidamente" })
    ).rejects.toThrow(ConflictError);

    // Permite criar extensão/subconta auxiliar sem alterar a conta oficial
    const ext = await createAccount(db, adminCtx, {
      companyId: company.id,
      code: "43.1.101",
      name: "Banco BAI — Conta Operacional AOA",
      parentCode: "43.1",
      type: "ASSET",
      normalBalance: "DEBIT",
      postingPolicy: "POSTABLE",
    });
    expect(ext.isOfficial).toBe(false);
    expect(ext.parentCode).toBe("43.1");

    // Código duplicado (ex.: 43.1.1 já oficial no PGC) é recusado pela restrição de unicidade
    await expect(
      createAccount(db, adminCtx, {
        companyId: company.id,
        code: "43.1.1",
        name: "Tentativa de código oficial duplicado",
        parentCode: "43.1",
        type: "ASSET",
        normalBalance: "DEBIT",
      })
    ).rejects.toThrow();

    const periods = await listPeriods(db, adminCtx, company.id);
    const journals = await listJournals(db, adminCtx, company.id);
    const period = periods[0];
    const journal = journals[0];

    // Antes de validar a política de agregação, não bloqueia silenciosamente
    const preValidationEntry = await createJournalEntry(db, adminCtx, {
      companyId: company.id,
      periodId: period.id,
      journalId: journal.id,
      entryDate: period.startDate,
      description: "Teste antes de validar política de agregação",
      lines: [
        { accountId: groupAcc.id, description: "Débito 43", debitMinor: 10_000_00, creditMinor: 0 },
        { accountId: leafRev.id, description: "Crédito 62.1.1", debitMinor: 0, creditMinor: 10_000_00 },
      ],
    });
    expect(preValidationEntry.id).toBeTruthy();

    // Contabilista valida a política de agregação na conta 43 -> agora lançamento directo é bloqueado!
    await updateAccount(db, adminCtx, groupAcc.id, {
      postingPolicy: "AGGREGATION",
      postingPolicyValidated: true,
      validationStatus: "VALIDATED",
    });

    await expect(
      createJournalEntry(db, adminCtx, {
        companyId: company.id,
        periodId: period.id,
        journalId: journal.id,
        entryDate: period.startDate,
        description: "Tentativa em conta de agregação validada",
        lines: [
          { accountId: groupAcc.id, description: "Débito 43 bloqueado", debitMinor: 5_000_00, creditMinor: 0 },
          { accountId: leafRev.id, description: "Crédito 62.1.1", debitMinor: 0, creditMinor: 5_000_00 },
        ],
      })
    ).rejects.toThrow(ValidationError);

    // Lançamento na subconta movimentável 43.1.1 continua a funcionar perfeitamente
    const validEntry = await createJournalEntry(db, adminCtx, {
      companyId: company.id,
      periodId: period.id,
      journalId: journal.id,
      entryDate: period.startDate,
      description: "Recebimento na subconta 43.1.1",
      lines: [
        { accountId: ext.id, description: "Banco BAI", debitMinor: 25_000_00, creditMinor: 0 },
        { accountId: leafRev.id, description: "Serviços", debitMinor: 0, creditMinor: 25_000_00 },
      ],
    });
    const posted = await postJournalEntry(db, adminCtx, validEntry.id);
    expect(posted.status).toBe("POSTED");
  });

  it("4. Migra empresa com códigos legados (incluindo 4100 errado) para PGC oficial preservando lançamentos e balancete", async () => {
    const legacyCo = await createCompany(db, adminCtx, {
      name: "Empresa Legada Demo-Antigo, Lda.",
      nif: "5402000004",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: false,
    });

    // Inserir manualmente as contas antigas erradas (1300 Clientes + 4100 Prestações de Serviços)
    const [oldClients] = await db
      .insert(accounts)
      .values({
        workspaceId: adminCtx.workspace.id,
        companyId: legacyCo.id,
        code: "1300",
        name: "Clientes",
        type: "ASSET",
        normalBalance: "DEBIT",
        isOfficial: false,
      })
      .returning();
    const [oldRevenue4100] = await db
      .insert(accounts)
      .values({
        workspaceId: adminCtx.workspace.id,
        companyId: legacyCo.id,
        code: "4100",
        name: "Prestações de Serviços",
        type: "REVENUE",
        normalBalance: "CREDIT",
        isOfficial: false,
      })
      .returning();

    const [period] = await listPeriods(db, adminCtx, legacyCo.id);
    const [journal] = await listJournals(db, adminCtx, legacyCo.id);

    const entry = await createJournalEntry(db, adminCtx, {
      companyId: legacyCo.id,
      periodId: period.id,
      journalId: journal.id,
      entryDate: period.startDate,
      description: "Fatura histórica lançada no plano antigo",
      lines: [
        { accountId: oldClients.id, description: "Cliente antigo", debitMinor: 350_000_00, creditMinor: 0 },
        { accountId: oldRevenue4100.id, description: "Serviços 4100", debitMinor: 0, creditMinor: 350_000_00 },
      ],
    });
    await postJournalEntry(db, adminCtx, entry.id);

    // 1. Pré-visualização identifica o mapeamento 4100 -> 62.1.1 e 1300 -> 31.1.2.1
    const previewRes = await previewOrApplyCompanyChartMigration(db, adminCtx, legacyCo.id, {
      mode: "preview",
    });
    expect(previewRes.applied).toBe(false);
    expect(previewRes.preview.requiresExplicitConfirmationForUsedAccounts).toBe(true);
    expect(
      previewRes.preview.mappedLegacyAccounts.find((m) => m.oldCode === "4100")?.targetCode
    ).toBe("62.1.1");
    expect(
      previewRes.preview.mappedLegacyAccounts.find((m) => m.oldCode === "1300")?.targetCode
    ).toBe("31.1.2.1");

    // 2. Aplicação sem confirmação explícita é bloqueada
    await expect(
      previewOrApplyCompanyChartMigration(db, adminCtx, legacyCo.id, {
        mode: "apply",
        confirmRenameInUse: false,
      })
    ).rejects.toThrow(ConflictError);

    // 3. Aplicação com confirmação explícita migra preservando 100% das linhas
    const appliedRes = await previewOrApplyCompanyChartMigration(db, adminCtx, legacyCo.id, {
      mode: "apply",
      confirmRenameInUse: true,
    });
    expect(appliedRes.applied).toBe(true);
    if (!appliedRes.applied) throw new Error("Esperava migração aplicada");
    expect(appliedRes.result.remappedLinesCount).toBe(2);

    // 4. Balancete após migração mostra 62.1.1 (Classe 6) e 31.1.2.1 (Classe 3), reconciliado e validado
    const tb = await getTrialBalance(db, adminCtx, {
      companyId: legacyCo.id,
      periodId: period.id,
    });
    expect(tb.totals.isReconciled).toBe(true);
    expect(tb.chartVersion?.code).toBe(PGC_DEFAULT_VERSION_CODE);
    expect(tb.validationSummary.pendingValidationCount).toBe(0);
    expect(tb.validationSummary.allUsedAccountsValidated).toBe(true);
    expect(tb.validationSummary.complianceDisclaimer).toBeNull();
    expect(tb.rows.some((r) => r.code === "4100")).toBe(false);
    expect(tb.rows.find((r) => r.code === "62.1.1")?.closingCreditMinor).toBe(350_000_00);
    expect(tb.rows.find((r) => r.code === "31.1.2.1")?.closingDebitMinor).toBe(350_000_00);

    const migRows = await db
      .select()
      .from(companyChartMigrations)
      .where(eq(companyChartMigrations.companyId, legacyCo.id));
    expect(migRows.length).toBe(1);
    expect(migRows[0].toVersionCode).toBe(PGC_DEFAULT_VERSION_CODE);
  });

  it("5. Importa plano próprio CSV e XLSX com pré-visualização, conflitos, rollback e exportação", async () => {
    const company = await createCompany(db, adminCtx, {
      name: "Consultoria Lobito, Lda.",
      nif: "5402000005",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: true,
    });

    // CSV com 2 subcontas novas e 1 colisão com conta oficial PGC (43.1)
    const csvContent = [
      "codigo;designacao;tipo;saldo;conta_pai;movimentavel;notas",
      "43.1;Tentativa Sobrescrever Oficial;ACTIVO;DEVEDOR;43;SIM;Nao deve alterar",
      "43.1.10;Banco BFA Conta Kz;ACTIVO;DEVEDOR;43.1;SIM;Conta operacional BFA",
      "75.2.99;Subscricoes Software Contabilidade;CUSTO;DEVEDOR;75.2;SIM;Extensao interna",
    ].join("\n");

    const parsedCsv = await parseChartImportBuffer(Buffer.from(csvContent, "utf-8"), "extensoes.csv");
    expect(parsedCsv.parseErrors).toEqual([]);
    expect(parsedCsv.rows.length).toBe(3);

    // Em modo 'fail', colisão com conta oficial bloqueia
    const failPreview = await previewOrApplyAccountImport(db, adminCtx, company.id, {
      fileName: "extensoes.csv",
      rows: parsedCsv.rows,
      mode: "preview",
      conflictMode: "fail",
    });
    expect(failPreview.preview.errorCount).toBe(1);

    // Em modo 'skip', ignora conta oficial 43.1 e cria as 2 extensões
    const appliedCsv = await previewOrApplyAccountImport(db, adminCtx, company.id, {
      fileName: "extensoes.csv",
      rows: parsedCsv.rows,
      mode: "apply",
      conflictMode: "skip",
    });
    expect(appliedCsv.applied).toBe(true);
    expect(appliedCsv.preview.toCreateCount).toBe(2);
    expect(appliedCsv.preview.skippedCount).toBe(1);

    const accsAfterCsv = await listAccounts(db, adminCtx, company.id);
    expect(accsAfterCsv.find((a) => a.code === "43.1")?.name).not.toContain("Tentativa");
    expect(accsAfterCsv.find((a) => a.code === "43.1.10")?.isOfficial).toBe(false);

    // Rollback remove as 2 contas criadas porque ainda não têm lançamentos
    if (!appliedCsv.applied) throw new Error("Esperava importação CSV aplicada");
    const reverted = await rollbackAccountImportBatch(
      db,
      adminCtx,
      company.id,
      appliedCsv.batch.id
    );
    expect(reverted.status).toBe("ROLLED_BACK");
    const accsAfterRollback = await listAccounts(db, adminCtx, company.id);
    expect(accsAfterRollback.find((a) => a.code === "43.1.10")).toBeUndefined();

    // Testar importação XLSX real com ExcelJS
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Plano");
    ws.addRow(["codigo", "designacao", "tipo", "saldo", "conta_pai", "movimentavel"]);
    ws.addRow(["43.1.20", "Banco Millenium Atlântico AOA", "ACTIVO", "DEVEDOR", "43.1", "SIM"]);
    const xlsxBuf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);

    const parsedXlsx = await parseChartImportBuffer(xlsxBuf, "bancos.xlsx");
    expect(parsedXlsx.rows.length).toBe(1);
    const appliedXlsx = await previewOrApplyAccountImport(db, adminCtx, company.id, {
      fileName: "bancos.xlsx",
      rows: parsedXlsx.rows,
      mode: "apply",
      conflictMode: "skip",
    });
    expect(appliedXlsx.applied).toBe(true);

    // Se a conta importada já receber um lançamento, o rollback é recusado para proteger integridade
    const accsNow = await listAccounts(db, adminCtx, company.id);
    const bma = accsNow.find((a) => a.code === "43.1.20")!;
    const rev = accsNow.find((a) => a.code === "62.1.1")!;
    const [period] = await listPeriods(db, adminCtx, company.id);
    const [journal] = await listJournals(db, adminCtx, company.id);
    await createJournalEntry(db, adminCtx, {
      companyId: company.id,
      periodId: period.id,
      journalId: journal.id,
      entryDate: period.startDate,
      description: "Movimento em conta importada XLSX",
      lines: [
        { accountId: bma.id, description: "BMA", debitMinor: 15_000_00, creditMinor: 0 },
        { accountId: rev.id, description: "Serviços", debitMinor: 0, creditMinor: 15_000_00 },
      ],
    });
    if (!appliedXlsx.applied) throw new Error("Esperava importação XLSX aplicada");
    await expect(
      rollbackAccountImportBatch(db, adminCtx, company.id, appliedXlsx.batch.id)
    ).rejects.toThrow(ConflictError);

    // Relatório exportável do plano inclui versão, contagem e formato CSV
    const exportReport = await exportCompanyChartReport(db, adminCtx, company.id);
    expect(exportReport.chartVersion?.code).toBe(PGC_DEFAULT_VERSION_CODE);
    expect(exportReport.officialAccounts).toBe(796);
    expect(exportReport.extensionAccounts).toBe(1);
    const csvOut = formatChartExportCsv(exportReport);
    expect(csvOut).toContain("43.1.20;Banco Millenium Atlântico AOA");
    expect(csvOut).toContain("62.1.1;");
  });
});
