import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { counterparties, workspaceMembers, workspaces } from "@/db/schema";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import {
  adminDeleteClientWorkspace,
  adminProvisionClientWorkspace,
  adminUpdateClientLicense,
} from "@/services/admin-license-service";
import { recordTaxWithholdingItem } from "@/services/angola-fiscal-engine";
import { listAuditLogs } from "@/services/audit";
import { bootstrapOwnerAccount, createOwnerBootstrapToken } from "@/services/bootstrap-service";
import {
  getMonthlyClosePortfolio,
  listMigrationBatches,
  prepareClientReminder,
  previewOrApplyLegacyMigration,
} from "@/services/close-migration-service";
import {
  createCompany,
  createEntryTemplate,
  listAccounts,
  listJournals,
  listPeriods,
} from "@/services/company-service";
import { createDocument, createTask } from "@/services/document-task-service";
import { createJournalEntry } from "@/services/ledger-service";
import { createRecurringTemplate } from "@/services/recurring-service";
import { getDashboardOverview, getTrialBalance } from "@/services/report-service";
import { getPilotTelemetrySummary, recordProductivityEvent } from "@/services/telemetry-service";
import {
  createWorkspaceUser,
  loginWithEmailPassword,
  updateWorkspaceMember,
} from "@/services/workspace-service";

describe("Isolamento Multi-Tenant Estrito & Escritório Activo", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let ownerToken: string;
  let ownerCtx: AuthContext;
  let restrictedCtx: AuthContext;
  let otherWorkspaceCtx: AuthContext;
  let otherWorkspaceUserId: string;

  let companyAId: string;
  let companyBId: string;
  let periodAId: string;
  let periodBId: string;
  let journalAId: string;
  let journalBId: string;
  let accADebitId: string;
  let accACreditId: string;
  let accBDebitId: string;
  let docBId: string;
  let counterpartyBId: string;

  beforeAll(async () => {
    const iso = await createIsolatedTestDb();
    db = iso.db;
    closeDb = iso.close;

    const bootToken = await createOwnerBootstrapToken(db);
    const boot = await bootstrapOwnerAccount(db, {
      bootstrapToken: bootToken.rawToken,
      workspaceName: "Escritório Principal Luanda",
      adminName: "Lourenço Admin",
      email: "owner.iso@somaqui.ao",
      password: "OwnerStrongPassword#2026!",
    });
    ownerToken = boot.session.rawToken;
    ownerCtx = (await resolveAuthContextFromToken(db, ownerToken, { demoModeEnabled: false }))!;

    // Criar Empresa A e Empresa B no mesmo escritório
    const compA = await createCompany(db, ownerCtx, {
      name: "Empresa Alfa, Lda.",
      nif: "5401999001",
      defaultCurrency: "AOA",
      seedStarterChart: true,
    });
    const compB = await createCompany(db, ownerCtx, {
      name: "Empresa Beta, Lda.",
      nif: "5401999002",
      defaultCurrency: "AOA",
      seedStarterChart: true,
    });
    companyAId = compA.id;
    companyBId = compB.id;

    const [periodsA, periodsB, journalsA, journalsB, accountsA, accountsB] = await Promise.all([
      listPeriods(db, ownerCtx, companyAId),
      listPeriods(db, ownerCtx, companyBId),
      listJournals(db, ownerCtx, companyAId),
      listJournals(db, ownerCtx, companyBId),
      listAccounts(db, ownerCtx, companyAId),
      listAccounts(db, ownerCtx, companyBId),
    ]);

    periodAId = periodsA[0].id;
    periodBId = periodsB[0].id;
    journalAId = journalsA[0].id;
    journalBId = journalsB[0].id;

    const postableA = accountsA.filter((a) => a.isActive && a.postingPolicy !== "AGGREGATION");
    const postableB = accountsB.filter((a) => a.isActive && a.postingPolicy !== "AGGREGATION");
    accADebitId = postableA[0].id;
    accACreditId = postableA[1].id;
    accBDebitId = postableB[0].id;

    // Documento e contraparte pertencentes exclusivamente à Empresa B
    const docB = await createDocument(db, ownerCtx, {
      companyId: companyBId,
      periodId: periodBId,
      docType: "Fatura",
      docNumber: "FT-BETA-001",
      docDate: periodsB[0].startDate,
      description: "Serviços confidenciais Empresa Beta",
      amountMinor: 500000,
    });
    docBId = docB.id;

    const [cpB] = await db
      .insert(counterparties)
      .values({
        workspaceId: ownerCtx.workspace.id,
        companyId: companyBId,
        code: "FORN-BETA-01",
        name: "Fornecedor Secreto Beta",
        kind: "SUPPLIER",
        nif: "5402000111",
      })
      .returning();
    counterpartyBId = cpB.id;

    // Criar utilizador restrito APENAS à Empresa A (allCompanies = false)
    await createWorkspaceUser(db, ownerCtx, {
      name: "Técnico Apenas Alfa",
      email: "tecnico.alfa@somaqui.ao",
      password: "TechStrongPassword#2026!",
      role: "ACCOUNTANT",
      allCompanies: false,
      companyIds: [companyAId],
    });
    const loginRes = await loginWithEmailPassword(db, {
      email: "tecnico.alfa@somaqui.ao",
      password: "TechStrongPassword#2026!",
    });
    restrictedCtx = (await resolveAuthContextFromToken(db, loginRes.session.rawToken, {
      demoModeEnabled: false,
    }))!;

    // Provisionar um segundo escritório (cliente externo) para testar isolamento entre escritórios
    const provisioned = await adminProvisionClientWorkspace(db, ownerCtx, {
      workspaceName: "Escritório Cliente Externo",
      nif: "5403888111",
      ownerName: "Gestor Externo",
      ownerEmail: "gestor.externo@cliente.ao",
      initialPassword: "ClientStrongPassword#2026!",
      planType: "MONTHLY",
      months: 2,
      createInitialCompany: true,
    });
    otherWorkspaceUserId = provisioned.user.id;
    const otherLogin = await loginWithEmailPassword(db, {
      email: "gestor.externo@cliente.ao",
      password: "ClientStrongPassword#2026!",
    });
    otherWorkspaceCtx = (await resolveAuthContextFromToken(db, otherLogin.session.rawToken, {
      demoModeEnabled: false,
    }))!;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Bloqueia usar e-mail do Super-Admin ao criar escritório de cliente e oculta clientes/expirados no selector pessoal", async () => {
    // Impede poluir o selector do Super-Admin com workspaces de clientes
    await expect(
      adminProvisionClientWorkspace(db, ownerCtx, {
        workspaceName: "Escritório Teste Acidental",
        nif: "5404999111",
        ownerName: "Lourenço",
        ownerEmail: "owner.iso@somaqui.ao",
        initialPassword: "StrongPassword#2026!",
        planType: "TRIAL_7D",
      })
    ).rejects.toThrow(ValidationError);

    // Mesmo se uma BD legada tiver associado o Super-Admin como membro de um workspace cliente,
    // o selector pessoal (ctx.workspaces) NÃO deve misturar escritórios de clientes nem suspensos!
    const strayClient = await adminProvisionClientWorkspace(db, ownerCtx, {
      workspaceName: "Cliente Licenciado Isolado",
      nif: "5404999222",
      ownerName: "Cliente Dois",
      ownerEmail: "cliente.dois@teste.ao",
      initialPassword: "StrongPassword#2026!",
      planType: "TRIAL_7D",
    });

    await db.insert(workspaceMembers).values({
      workspaceId: strayClient.workspace.id,
      userId: ownerCtx.user.id,
      role: "ADMIN",
      allCompanies: true,
    });

    const refreshedOwnerCtx = (await resolveAuthContextFromToken(db, ownerToken, {
      demoModeEnabled: false,
    }))!;
    expect(refreshedOwnerCtx.workspaces.map((w) => w.id)).toEqual([ownerCtx.workspace.id]);

    // Super-Admin consegue eliminar definitivamente o escritório de cliente criado por engano
    const delResult = await adminDeleteClientWorkspace(db, ownerCtx, strayClient.workspace.id);
    expect(delResult.deletedId).toBe(strayClient.workspace.id);

    const [stillExists] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, strayClient.workspace.id))
      .limit(1);
    expect(stillExists).toBeUndefined();

    // E recusa eliminar o próprio escritório activo da sessão
    await expect(
      adminDeleteClientWorkspace(db, ownerCtx, ownerCtx.workspace.id)
    ).rejects.toThrow(ConflictError);

    // Se um cliente for suspenso, é gerido sem vazar no selector do Super-Admin
    const suspendedClient = await adminProvisionClientWorkspace(db, ownerCtx, {
      workspaceName: "Cliente Para Suspender",
      nif: "5404999333",
      ownerName: "Cliente Tres",
      ownerEmail: "cliente.tres@teste.ao",
      initialPassword: "StrongPassword#2026!",
      planType: "TRIAL_7D",
    });
    await adminUpdateClientLicense(db, ownerCtx, suspendedClient.workspace.id, {
      status: "SUSPENDED",
    });
    await adminDeleteClientWorkspace(db, ownerCtx, suspendedClient.workspace.id);
  });

  it("2. Utilizador restrito à Empresa A nunca vê logs de auditoria, dashboard, telemetria ou migrações da Empresa B", async () => {
    await recordProductivityEvent(db, {
      workspaceId: ownerCtx.workspace.id,
      companyId: companyAId,
      actorUserId: ownerCtx.user.id,
      eventType: "DRILLDOWN_TRACED",
      itemCount: 1,
    });
    await recordProductivityEvent(db, {
      workspaceId: ownerCtx.workspace.id,
      companyId: companyBId,
      actorUserId: ownerCtx.user.id,
      eventType: "SAFT_AO_EXPORTED",
      itemCount: 99,
    });

    // 2a) Audit logs filtrados estritamente às empresas autorizadas
    const logsForRestricted = await listAuditLogs(db, restrictedCtx.workspace.id, {
      allowedCompanyIds: [companyAId],
      includeWorkspaceLevel: false,
      limit: 100,
    });
    expect(logsForRestricted.some((l) => l.companyId === companyBId)).toBe(false);
    expect(logsForRestricted.some((l) => l.companyId === null)).toBe(false);

    // 2b) Dashboard Overview não vaza empresas nem actividade recente da Empresa B
    const dash = await getDashboardOverview(db, restrictedCtx);
    expect(dash.companiesCloseStatus.map((c) => c.companyId)).toEqual([companyAId]);
    expect(dash.recentActivity.some((a) => a.companyId === companyBId)).toBe(false);

    // 2c) Telemetria não vaza eventos da Empresa B
    const telemetry = await getPilotTelemetrySummary(db, restrictedCtx, { days: 30 });
    expect(telemetry.metrics.saftExportsCount).toBe(0);
    expect(telemetry.sample.companiesObserved).toBeLessThanOrEqual(1);
    await expect(
      getPilotTelemetrySummary(db, restrictedCtx, { companyId: companyBId, days: 30 })
    ).rejects.toThrow(ForbiddenError);

    // 2d) Fecho mensal e migrações apenas mostram Empresa A
    const portfolio = await getMonthlyClosePortfolio(db, restrictedCtx);
    expect(portfolio.portfolio.every((i) => i.companyId === companyAId)).toBe(true);

    const migBatches = await listMigrationBatches(db, restrictedCtx);
    expect(migBatches.every((b) => b.companyId === companyAId)).toBe(true);

    // 2e) Relatório da Empresa B bloqueado para utilizador restrito
    await expect(
      getTrialBalance(db, restrictedCtx, { companyId: companyBId, periodId: periodBId })
    ).rejects.toThrow(ForbiddenError);
  });

  it("3. Bloqueia referências cruzadas (FK injection) entre Empresa A e Empresa B mesmo para ADMIN do escritório", async () => {
    // 3a) Lançamento na Empresa A com counterpartyId da Empresa B
    await expect(
      createJournalEntry(db, ownerCtx, {
        companyId: companyAId,
        periodId: periodAId,
        journalId: journalAId,
        entryDate: new Date().toISOString().slice(0, 10),
        description: "Tentativa cruzada contraparte",
        counterpartyId: counterpartyBId,
        lines: [
          { accountId: accADebitId, description: "Linha D", debitMinor: 10000, creditMinor: 0 },
          { accountId: accACreditId, description: "Linha C", debitMinor: 0, creditMinor: 10000 },
        ],
      })
    ).rejects.toThrow(ValidationError);

    // 3b) Lançamento na Empresa A com line.sourceDocumentId da Empresa B
    await expect(
      createJournalEntry(db, ownerCtx, {
        companyId: companyAId,
        periodId: periodAId,
        journalId: journalAId,
        entryDate: new Date().toISOString().slice(0, 10),
        description: "Tentativa cruzada sourceDocumentId",
        lines: [
          {
            accountId: accADebitId,
            description: "Linha D",
            debitMinor: 10000,
            creditMinor: 0,
            sourceDocumentId: docBId,
          },
          { accountId: accACreditId, description: "Linha C", debitMinor: 0, creditMinor: 10000 },
        ],
      })
    ).rejects.toThrow(ValidationError);

    // 3c) Tarefa na Empresa A com periodId ou documentId da Empresa B
    await expect(
      createTask(db, ownerCtx, {
        companyId: companyAId,
        periodId: periodBId,
        title: "Tarefa cruzada período",
      })
    ).rejects.toThrow(ValidationError);

    await expect(
      createTask(db, ownerCtx, {
        companyId: companyAId,
        documentId: docBId,
        title: "Tarefa cruzada documento",
      })
    ).rejects.toThrow(ValidationError);

    // 3d) Modelo recorrente na Empresa A com diário ou conta da Empresa B
    await expect(
      createRecurringTemplate(db, ownerCtx, {
        companyId: companyAId,
        journalId: journalBId,
        name: "Recorrente cruzado diário",
        startDate: "2026-01-01",
        lines: [
          { accountId: accADebitId, description: "D", debitMinor: 5000, creditMinor: 0 },
          { accountId: accACreditId, description: "C", debitMinor: 0, creditMinor: 5000 },
        ],
      })
    ).rejects.toThrow(ValidationError);

    await expect(
      createRecurringTemplate(db, ownerCtx, {
        companyId: companyAId,
        journalId: journalAId,
        name: "Recorrente cruzado conta",
        startDate: "2026-01-01",
        lines: [
          { accountId: accBDebitId, description: "D", debitMinor: 5000, creditMinor: 0 },
          { accountId: accACreditId, description: "C", debitMinor: 0, creditMinor: 5000 },
        ],
      })
    ).rejects.toThrow(ValidationError);

    // 3e) Modelo rápido de lançamento na Empresa A com diário/conta da Empresa B
    await expect(
      createEntryTemplate(db, ownerCtx, {
        companyId: companyAId,
        journalId: journalBId,
        name: "Template cruzado",
        description: "Desc",
        lines: [
          { accountId: accADebitId, description: "D", side: "DEBIT" },
          { accountId: accACreditId, description: "C", side: "CREDIT" },
        ],
      })
    ).rejects.toThrow(ValidationError);

    // 3f) Retenção na fonte na Empresa A com periodId ou documentId da Empresa B
    await expect(
      recordTaxWithholdingItem(db, ownerCtx, {
        companyId: companyAId,
        periodId: periodBId,
        taxType: "II_6_5",
        regime: "RESIDENT",
        counterpartyName: "Prestador",
        counterpartyNif: "5409000111",
        documentNumber: "FT-99",
        documentDate: "2026-06-01",
        grossMinor: 100000,
      })
    ).rejects.toThrow(ValidationError);

    // 3g) Lembrete de cliente na Empresa A com periodId da Empresa B
    await expect(
      prepareClientReminder(db, ownerCtx, {
        companyId: companyAId,
        periodId: periodBId,
        recipientEmail: "cliente@alfa.ao",
      })
    ).rejects.toThrow(ValidationError);

    // 3h) Migração na Empresa A com periodId ou journalId da Empresa B
    await expect(
      previewOrApplyLegacyMigration(db, ownerCtx, {
        companyId: companyAId,
        periodId: periodBId,
        journalId: journalAId,
        importKind: "OPENING_BALANCES",
        fileName: "saldos.csv",
        buffer: Buffer.from("conta,debito,credito\n43.1.1,1000,0\n51.1,0,1000", "utf8"),
        mode: "preview",
      })
    ).rejects.toThrow(NotFoundError);

    // 3i) Atribuir tarefa a utilizador de OUTRO escritório é bloqueado
    await expect(
      createTask(db, ownerCtx, {
        companyId: companyAId,
        title: "Tarefa para utilizador externo",
        assignedToUserId: otherWorkspaceUserId,
      })
    ).rejects.toThrow(ValidationError);
  });

  it("4. Desactivar utilizador partilhado num escritório não desactiva a sua conta global noutro escritório", async () => {
    const [insertedMembership] = await db
      .insert(workspaceMembers)
      .values({
        workspaceId: ownerCtx.workspace.id,
        userId: otherWorkspaceUserId,
        role: "TECHNICIAN",
        allCompanies: false,
      })
      .returning();

    await updateWorkspaceMember(db, ownerCtx, insertedMembership.id, {
      isActive: false,
    });

    // O vínculo no escritório principal foi removido
    const [removedMembership] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, ownerCtx.workspace.id),
          eq(workspaceMembers.userId, otherWorkspaceUserId)
        )
      )
      .limit(1);
    expect(removedMembership).toBeUndefined();

    // Mas o gestor externo continua plenamente activo no seu próprio escritório!
    const stillCanLogin = await loginWithEmailPassword(db, {
      email: "gestor.externo@cliente.ao",
      password: "ClientStrongPassword#2026!",
    });
    expect(stillCanLogin.workspaceId).toBe(otherWorkspaceCtx.workspace.id);
  });
});
