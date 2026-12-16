import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
import {
  buildAdminActivationWhatsAppText,
  buildAdminLicenseUpdatedWhatsAppText,
  buildAdminPasswordResetWhatsAppText,
  buildWhatsAppHref,
} from "@/lib/admin-license-helpers";
import {
  adminProvisionClientWorkspace,
  adminResetClientUserPassword,
  adminUpdateClientCompany,
  adminUpdateClientLicense,
  adminUpdateClientUser,
  listAdminPortalOverview,
} from "@/services/admin-license-service";
import { resetPasswordWithToken } from "@/services/password-reset-service";
import {
  createRuleFromPostedEntry,
  generateSuggestionsForPeriod,
  listBatchErrorRows,
  previewOrImportDocumentBatch,
  reprocessDocumentBatchErrorRow,
  reviewSuggestionsBatch,
} from "@/services/automation-service";
import {
  acceptWorkspaceInvitation,
  bootstrapOwnerAccount,
  createOwnerBootstrapToken,
} from "@/services/bootstrap-service";
import {
  closePeriodGuarded,
  confirmClientReminderSent,
  getMonthlyClosePortfolio,
  prepareClientReminder,
  previewOrApplyLegacyMigration,
  rollbackLegacyMigrationBatch,
} from "@/services/close-migration-service";
import {
  createCompany,
  listAccounts,
  listJournals,
  listPeriods,
} from "@/services/company-service";
import {
  createJournalEntry,
  postJournalEntry,
  reverseJournalEntry,
} from "@/services/ledger-service";
import {
  getReviewExceptions,
  importAndReconcileBankStatement,
  resolveBankStatementLine,
} from "@/services/reconciliation-service";
import { buildAndValidateSaftAo } from "@/services/saft-ao-service";
import { getPilotTelemetrySummary } from "@/services/telemetry-service";
import { createWorkspaceUser, loginWithEmailPassword } from "@/services/workspace-service";

describe("Portal Super-Admin, Licenças (7d/Mensal/Anual), SAF-T (AO), Fase 3 e Fase 4 (Carga + Telemetria)", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let platformAdminCtx: AuthContext;
  let clientAdminCtx: AuthContext;
  let clientTechCtx: AuthContext;
  let clientWorkspaceId: string;
  let clientCompanyId: string;
  let clientPeriodId: string;
  let clientJournalId: string;
  let bankAccountId: string;
  let clientsAccountId: string;
  let revAccountId: string;
  let expAccountId: string;

  beforeAll(async () => {
    const iso = await createIsolatedTestDb();
    db = iso.db;
    closeDb = iso.close;

    // Proprietário da plataforma inicializa via bootstrap único (recebe isPlatformAdmin = true)
    const token = await createOwnerBootstrapToken(db);
    const boot = await bootstrapOwnerAccount(db, {
      bootstrapToken: token.rawToken,
      workspaceName: "Somaqui Plataforma HQ",
      adminName: "Lourenço Proprietário",
      email: "owner@somaqui-hq.ao",
      password: "OwnerStrongPassword#2026!",
    });
    platformAdminCtx = (await resolveAuthContextFromToken(db, boot.session.rawToken, {
      demoModeEnabled: false,
    }))!;
    expect(platformAdminCtx.user.isPlatformAdmin).toBe(true);
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Portal Admin emite licença Teste 7 Dias, cria cliente/empresa/utilizador por e-mail e impõe limites + suspensão no servidor", async () => {
    const provisioned = await adminProvisionClientWorkspace(db, platformAdminCtx, {
      workspaceName: "Escritório Benguela Contas, Lda.",
      commercialName: "Benguela Contas",
      nif: "5401239876",
      address: "Avenida 4 de Fevereiro, n.º 120",
      city: "Benguela",
      province: "Benguela",
      phone: "+244 923 111 222",
      contactEmail: "geral@benguelacontas.ao",
      ownerName: "Mariana Directora",
      ownerEmail: "mariana@benguelacontas.ao",
      planType: "TRIAL_7D",
      maxCompanies: 2,
      maxUsers: 5,
      priceMinor: 0,
      createInitialCompany: true,
      companySectorRegime: "COMMERCIAL_PGC",
    });

    clientWorkspaceId = provisioned.workspace.id;
    clientCompanyId = provisioned.initialCompany!.id;
    expect(provisioned.license.planType).toBe("TRIAL_7D");
    expect(provisioned.license.effectiveStatus).toBe("TRIAL");
    expect(provisioned.license.daysRemaining).toBe(7);
    expect(provisioned.license.licenseKey).toMatch(/^SMQ-7D-/);

    // Utilizador cliente activa a conta pelo link de e-mail com palavra-passe forte
    const accepted = await acceptWorkspaceInvitation(db, {
      token: provisioned.activationToken,
      password: "MarianaPassword#2026!",
    });
    clientAdminCtx = (await resolveAuthContextFromToken(db, accepted.session.rawToken, {
      demoModeEnabled: false,
    }))!;
    expect(clientAdminCtx.user.isPlatformAdmin).toBe(false);
    expect(clientAdminCtx.license?.planType).toBe("TRIAL_7D");

    // Utilizador não-platform-admin NÃO pode aceder ao Portal Admin
    await expect(listAdminPortalOverview(db, clientAdminCtx)).rejects.toThrow(ForbiddenError);

    // Platform Admin consegue ver o overview completo
    const overview = await listAdminPortalOverview(db, platformAdminCtx);
    expect(overview.kpis.trial7dCount).toBe(1);
    expect(overview.clients.some((c) => c.workspace.id === clientWorkspaceId)).toBe(true);

    // Upgrade para MENSAL (+30 dias) e depois ANUAL (+365 dias)
    const monthly = await adminUpdateClientLicense(db, platformAdminCtx, clientWorkspaceId, {
      planType: "MONTHLY",
      priceMinor: 45_000_00,
    });
    expect(monthly.planType).toBe("MONTHLY");
    expect(monthly.effectiveStatus).toBe("ACTIVE");
    expect(monthly.daysRemaining).toBeGreaterThanOrEqual(30);

    const annual = await adminUpdateClientLicense(db, platformAdminCtx, clientWorkspaceId, {
      planType: "ANNUAL",
      priceMinor: 450_000_00,
    });
    expect(annual.planType).toBe("ANNUAL");
    expect(annual.daysRemaining).toBeGreaterThanOrEqual(365);

    // Suspender licença -> bloqueia criação de empresa no servidor!
    await adminUpdateClientLicense(db, platformAdminCtx, clientWorkspaceId, {
      status: "SUSPENDED",
    });
    const suspendedCtx = (await resolveAuthContextFromToken(db, accepted.session.rawToken, {
      demoModeEnabled: false,
    }))!;
    await expect(
      createCompany(db, suspendedCtx, {
        name: "Empresa Bloqueada Suspensa",
        nif: "5409998881",
      })
    ).rejects.toThrow(ForbiddenError);

    // Reactivar licença -> volta a permitir operações
    await adminUpdateClientLicense(db, platformAdminCtx, clientWorkspaceId, {
      status: "ACTIVE",
    });
    clientAdminCtx = (await resolveAuthContextFromToken(db, accepted.session.rawToken, {
      demoModeEnabled: false,
    }))!;

    // Criar técnico no escritório do cliente para testar RBAC
    await createWorkspaceUser(db, clientAdminCtx, {
      name: "Pedro Técnico",
      email: "pedro@benguelacontas.ao",
      password: "PedroPassword#2026!",
      role: "TECHNICIAN",
      allCompanies: true,
    });
    const techLogin = await loginWithEmailPassword(
      db,
      { email: "pedro@benguelacontas.ao", password: "PedroPassword#2026!" },
      { demoModeEnabled: false }
    );
    clientTechCtx = (await resolveAuthContextFromToken(db, techLogin.session.rawToken, {
      demoModeEnabled: false,
    }))!;

    const [per] = await listPeriods(db, clientAdminCtx, clientCompanyId);
    const [jr] = await listJournals(db, clientAdminCtx, clientCompanyId);
    const accs = await listAccounts(db, clientAdminCtx, clientCompanyId);
    clientPeriodId = per.id;
    clientJournalId = jr.id;
    bankAccountId = accs.find((a) => a.code === "43.1.1")!.id;
    clientsAccountId = accs.find((a) => a.code === "31.1.2.1")!.id;
    revAccountId = accs.find((a) => a.code === "62.1.1")!.id;
    expAccountId = accs.find((a) => a.code === "75.2.19")!.id;
  });

  it("2. Exporta ficheiro SAF-T (AO) v1.01_01 XML válido, equilibrado e com DebitLine antes de CreditLine", async () => {
    const [period] = await listPeriods(db, clientAdminCtx, clientCompanyId);

    const e1 = await createJournalEntry(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      journalId: clientJournalId,
      entryDate: period.startDate,
      description: "Prestação de serviços de auditoria",
      lines: [
        { accountId: bankAccountId, description: "Depósito BAI", debitMinor: 850_000_00, creditMinor: 0 },
        { accountId: revAccountId, description: "Serviços prestados", debitMinor: 0, creditMinor: 850_000_00 },
      ],
    });
    await postJournalEntry(db, clientAdminCtx, e1.id);

    const e2 = await createJournalEntry(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      journalId: clientJournalId,
      entryDate: period.startDate,
      description: "Energia ENDE mensal",
      lines: [
        { accountId: expAccountId, description: "Energia ENDE", debitMinor: 95_000_00, creditMinor: 0 },
        { accountId: bankAccountId, description: "Pagamento banco", debitMinor: 0, creditMinor: 95_000_00 },
      ],
    });
    await postJournalEntry(db, clientAdminCtx, e2.id);
    await reverseJournalEntry(db, clientAdminCtx, e2.id, {
      reason: "Teste de estorno em SAF-T AO",
      reversalDate: period.startDate,
    });

    const saft = await buildAndValidateSaftAo(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      mode: "download",
    });

    expect(saft.ok).toBe(true);
    expect(saft.summary.isBalanced).toBe(true);
    expect(saft.summary.entriesCount).toBe(3); // e1 + e2 + reversal
    expect(saft.xml).toContain('xmlns="urn:OECD:StandardAuditFile-Tax:AO_1.01_01"');
    expect(saft.xml).toContain("<AuditFileVersion>1.01_01</AuditFileVersion>");
    expect(saft.xml).toContain("<TaxAccountingBasis>C</TaxAccountingBasis>");
    expect(saft.xml).toContain("<CurrencyCode>AOA</CurrencyCode>");
    expect(saft.xml).toContain("<TaxRegistrationNumber>5401239876</TaxRegistrationNumber>");
    expect(saft.xml).toContain("<TransactionType>R</TransactionType>");
    expect(saft.xml).toContain("<TotalDebit>1040000.00</TotalDebit>");
    expect(saft.xml).toContain("<TotalCredit>1040000.00</TotalCredit>");

    // XSD oficial SAFTAO1.01_01.xsd exige <DebitLine> antes de <CreditLine> dentro de <Lines>
    const linesBlock = saft.xml.split("<Lines>")[1].split("</Lines>")[0];
    expect(linesBlock.indexOf("<DebitLine>")).toBeLessThan(linesBlock.indexOf("<CreditLine>"));
    expect(saft.warnings.some((w) => w.includes("SoftwareValidationNumber"))).toBe(true);
  });

  it("3. Fase 3A + 3B: Lote CSV com erro parcial é idempotente na repetição e sugestões explicáveis exigem confirmação", async () => {
    const [period] = await listPeriods(db, clientAdminCtx, clientCompanyId);
    const csv = [
      "tipo;numero;data;descricao;valor;moeda",
      `Fatura;FT-LOTE-01;${period.startDate};Factura Energia ENDE Luanda;110000,00;AOA`,
      `Fatura;FT-LOTE-02;${period.startDate};Factura Telecom Unitel;45000,00;AOA`,
      "Fatura;;data-invalida;Linha com erro;abc;USD",
    ].join("\n");

    const applied1 = await previewOrImportDocumentBatch(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      fileName: "lote-mensal.csv",
      buffer: Buffer.from(csv, "utf-8"),
      mode: "apply",
    });
    expect(applied1.applied).toBe(true);
    if (!applied1.applied) throw new Error("Esperava lote aplicado");
    expect(applied1.summary.processedCount).toBe(2);
    expect(applied1.summary.errorRows).toBe(1);

    // Repetição exacta do mesmo ficheiro NÃO duplica os 2 documentos já importados!
    const repeat = await previewOrImportDocumentBatch(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      fileName: "lote-mensal.csv",
      buffer: Buffer.from(csv, "utf-8"),
      mode: "apply",
    });
    expect(repeat.applied).toBe(true);
    if (!repeat.applied) throw new Error("Esperava lote repetido");
    expect(repeat.summary.processedCount).toBe(0);
    expect(repeat.summary.alreadyImportedSkipped).toBe(2);

    // Corrigir e reprocessar a linha isolada com erro
    const errRows = await listBatchErrorRows(db, clientAdminCtx, applied1.batch.id);
    expect(errRows.length).toBe(1);
    const fixed = await reprocessDocumentBatchErrorRow(db, clientAdminCtx, {
      rowId: errRows[0].id,
      docType: "Fatura",
      docNumber: "FT-LOTE-03",
      docDate: period.startDate,
      description: "Energia ENDE corrigida",
      amountMinor: 30_000_00,
    });
    expect(fixed.document.docNumber).toBe("FT-LOTE-03");

    // 3B: Criar regra a partir de rascunho (DRAFT) é recusado
    const draftOnly = await createJournalEntry(db, clientTechCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      journalId: clientJournalId,
      entryDate: period.startDate,
      description: "Rascunho não aprovado",
      lines: [
        { accountId: expAccountId, description: "Custo", debitMinor: 10_000_00, creditMinor: 0 },
        { accountId: bankAccountId, description: "Banco", debitMinor: 0, creditMinor: 10_000_00 },
      ],
    });
    await expect(
      createRuleFromPostedEntry(db, clientAdminCtx, {
        entryId: draftOnly.id,
        name: "Regra inválida de rascunho",
        counterpartyPattern: "ENDE",
      })
    ).rejects.toThrow(ValidationError);

    // Criar regra a partir de lançamento POSTED aprovado
    const postedBase = await createJournalEntry(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      journalId: clientJournalId,
      entryDate: period.startDate,
      description: "Energia eléctrica ENDE",
      lines: [
        { accountId: expAccountId, description: "Energia ENDE", debitMinor: 50_000_00, creditMinor: 0 },
        { accountId: bankAccountId, description: "Banco", debitMinor: 0, creditMinor: 50_000_00 },
      ],
    });
    await postJournalEntry(db, clientAdminCtx, postedBase.id);

    const rule = await createRuleFromPostedEntry(db, clientAdminCtx, {
      entryId: postedBase.id,
      name: "Regra Fornecedor ENDE",
      counterpartyPattern: "ENDE",
    });
    expect(rule.sourceEntryId).toBe(postedBase.id);

    // Gerar sugestões -> ficam PENDING_REVIEW (NUNCA auto-publicadas!)
    const gen = await generateSuggestionsForPeriod(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
    });
    expect(gen.generatedCount).toBeGreaterThanOrEqual(2);
    expect(gen.suggestions.every((s) => s.status === "PENDING_REVIEW")).toBe(true);
    const sugIds = gen.suggestions.map((s) => s.id);

    // Sem confirmedPreview: true -> bloqueado
    await expect(
      reviewSuggestionsBatch(db, clientAdminCtx, {
        companyId: clientCompanyId,
        suggestionIds: [sugIds[0]],
        decision: "APPROVE_POST",
        confirmedPreview: false,
      })
    ).rejects.toThrow(ValidationError);

    // Técnico NÃO pode APPROVE_POST (RBAC)
    await expect(
      reviewSuggestionsBatch(db, clientTechCtx, {
        companyId: clientCompanyId,
        suggestionIds: [sugIds[0]],
        decision: "APPROVE_POST",
        confirmedPreview: true,
      })
    ).rejects.toThrow(ForbiddenError);

    // Administrador aprova com pré-visualização confirmada
    const reviewed = await reviewSuggestionsBatch(db, clientAdminCtx, {
      companyId: clientCompanyId,
      suggestionIds: [sugIds[0]],
      decision: "APPROVE_POST",
      confirmedPreview: true,
    });
    expect(reviewed.acceptedCount).toBe(1);
  });

  it("4. Fase 3C, 3D e 3E: Reconciliação bancária, Fecho bloqueado por checklist, Lembrete humano e Migração com rollback", async () => {
    const [period] = await listPeriods(db, clientAdminCtx, clientCompanyId);

    // 3C: Extracto bancário CSV (1 match exacto +850.000, 1 divergência -49.500 vs -50.000, 1 sem correspondência -12.000)
    const stmtCsv = [
      "data;descricao;referencia;valor;saldo",
      `${period.startDate};Transferencia cliente auditoria;TRF-01;850000,00;850000,00`,
      `${period.startDate};Pagamento ENDE com comissao;PAG-02;-49500,00;800500,00`,
      `2026-12-20;Taxa de manutencao bancaria;TX-99;-12000,00;788500,00`,
    ].join("\n");

    const recon = await importAndReconcileBankStatement(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      bankAccountId,
      fileName: "extracto-bai.csv",
      buffer: Buffer.from(stmtCsv, "utf-8"),
    });
    expect(recon.statement.matchedCount).toBe(1);
    expect(recon.statement.discrepancyCount).toBe(1);
    expect(recon.statement.unmatchedCount).toBe(1);

    const unmatched = recon.lines.find((l) => l.matchStatus === "UNMATCHED")!;
    const resolved = await resolveBankStatementLine(db, clientAdminCtx, {
      lineId: unmatched.id,
      action: "CREATE_DRAFT",
      contraAccountId: expAccountId,
      journalId: clientJournalId,
    });
    expect(resolved.line.matchStatus).toBe("DRAFT_CREATED");

    const excs = await getReviewExceptions(db, clientAdminCtx, { companyId: clientCompanyId });
    expect(excs.counts.total).toBeGreaterThan(0);

    // 3D: Painel de fecho detecta bloqueadores (há rascunhos/docs pendentes) e IMPEDE fecho!
    const portfolio = await getMonthlyClosePortfolio(db, clientAdminCtx);
    const pItem = portfolio.portfolio.find((p) => p.companyId === clientCompanyId)!;
    expect(pItem.canClose).toBe(false);
    expect(pItem.blockersCount).toBeGreaterThan(0);

    await expect(
      closePeriodGuarded(db, clientAdminCtx, {
        companyId: clientCompanyId,
        periodId: clientPeriodId,
        confirmCompanyId: clientCompanyId,
      })
    ).rejects.toThrow(ConflictError);

    // Lembrete ao cliente requer confirmação humana explícita
    const rem = await prepareClientReminder(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
    });
    expect(rem.status).toBe("DRAFT_PREPARED");
    const sent = await confirmClientReminderSent(db, clientAdminCtx, rem.id);
    expect(sent.status).toBe("CONFIRMED_SENT");

    // 3E: Migração de saldos de abertura desequilibrados é recusada; equilibrada aplica e reverte!
    const badOpening = "conta;descricao;debito;credito\n43.1.1;Banco;100000,00;0\n51;Capital;0;90000,00";
    await expect(
      previewOrApplyLegacyMigration(db, clientAdminCtx, {
        importKind: "OPENING_BALANCES",
        companyId: clientCompanyId,
        periodId: clientPeriodId,
        journalId: clientJournalId,
        fileName: "abertura-erro.csv",
        buffer: Buffer.from(badOpening, "utf-8"),
        mode: "apply",
      })
    ).rejects.toThrow(ValidationError);

    const goodOpening =
      "conta;descricao;debito;credito\n43.1.1;Banco abertura;500000,00;0\n51;Capital abertura;0;500000,00";
    const okMig = await previewOrApplyLegacyMigration(db, clientAdminCtx, {
      importKind: "OPENING_BALANCES",
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      journalId: clientJournalId,
      fileName: "abertura-ok.csv",
      buffer: Buffer.from(goodOpening, "utf-8"),
      mode: "apply",
    });
    expect(okMig.applied).toBe(true);
    if (!okMig.applied) throw new Error("Esperava migração aplicada");

    const rolled = await rollbackLegacyMigrationBatch(db, clientAdminCtx, okMig.batch.id);
    expect(rolled.status).toBe("ROLLED_BACK");
  });

  it("5. Fase 4: Teste de carga em lote grande (120 documentos) sem ocultar falhas e telemetria sem dados sensíveis", async () => {
    const [period] = await listPeriods(db, clientAdminCtx, clientCompanyId);
    const lines = ["tipo;numero;data;descricao;valor;moeda"];
    for (let i = 1; i <= 120; i++) {
      lines.push(
        `Fatura;LOAD-2026-${String(i).padStart(4, "0")};${period.startDate};Movimento de carga #${i};${1000 + i},50;AOA`
      );
    }

    const res = await previewOrImportDocumentBatch(db, clientAdminCtx, {
      companyId: clientCompanyId,
      periodId: clientPeriodId,
      fileName: "carga-120.csv",
      buffer: Buffer.from(lines.join("\n"), "utf-8"),
      mode: "apply",
    });
    expect(res.applied).toBe(true);
    if (!res.applied) throw new Error("Esperava carga aplicada");
    expect(res.summary.processedCount).toBe(120);
    expect(res.summary.errorRows).toBe(0);

    // Telemetria devolve métricas medidas sem expor descrições comerciais nem NIFs
    const tel = await getPilotTelemetrySummary(db, clientAdminCtx, { days: 30 });
    expect(tel.sample.totalEvents).toBeGreaterThan(0);
    expect(tel.metrics.batchDocumentsProcessed).toBeGreaterThanOrEqual(122);
    expect(tel.metrics.saftExportsCount).toBeGreaterThanOrEqual(1);
    const serialized = JSON.stringify(tel);
    expect(serialized).not.toContain("5401239876");
    expect(serialized).not.toContain("Mariana");
  });

  it("6. Portal Admin: licença mensal multi-mês (1, 2, 3...), edição completa de cliente/empresa/utilizador, reposição de senha e mensagem WhatsApp", async () => {
    // 6.1 Provisionar cliente com licença Mensal de 3 meses (90 dias)
    const multiMonth = await adminProvisionClientWorkspace(db, platformAdminCtx, {
      workspaceName: "Huambo Fiscal, Lda.",
      nif: "5405556667",
      phone: "923 444 555",
      contactEmail: "contato@huambofiscal.ao",
      ownerName: "Pedro Administrador",
      ownerEmail: "pedro@huambofiscal.ao",
      planType: "MONTHLY",
      months: 3,
      priceMinor: 120_000_00,
      createInitialCompany: true,
    });

    expect(multiMonth.license.planType).toBe("MONTHLY");
    expect(multiMonth.license.durationMonths).toBe(3);
    expect(multiMonth.license.planLabel).toBe("Mensal (3 meses)");
    expect(multiMonth.license.daysRemaining).toBe(90);

    // 6.2 Mensagens WhatsApp indicam explicitamente o tipo de licença (7 dias, N meses ou Anual)
    const wa7d = buildAdminActivationWhatsAppText({
      recipientName: "Ana",
      workspaceName: "Teste",
      email: "ana@teste.ao",
      planType: "TRIAL_7D",
      activationUrl: "https://somaqui.online/login?invite=abc",
    });
    expect(wa7d).toContain("Teste 7 Dias");

    const wa3m = buildAdminActivationWhatsAppText({
      recipientName: "Pedro",
      workspaceName: "Huambo Fiscal, Lda.",
      email: "pedro@huambofiscal.ao",
      planType: "MONTHLY",
      durationMonths: 3,
      expiresAtLabel: "16/03/2027",
      activationUrl: "https://somaqui.online/login?invite=xyz",
    });
    expect(wa3m).toContain("Mensal — 3 meses (90 dias)");
    expect(buildWhatsAppHref(wa3m, "923 444 555")).toMatch(/^https:\/\/wa\.me\/244923444555\?text=/);

    const waAnnual = buildAdminLicenseUpdatedWhatsAppText({
      workspaceName: "Huambo Fiscal, Lda.",
      planType: "ANNUAL",
      expiresAtLabel: "16/12/2027",
      loginUrl: "https://somaqui.online/login",
    });
    expect(waAnnual).toContain("Anual (12 meses / 365 dias)");

    // 6.3 Renovar mensal por +2 meses (passa de 90d para ~150d = 5 meses) e depois redefinir para 2 meses a partir de hoje
    const extended = await adminUpdateClientLicense(db, platformAdminCtx, multiMonth.workspace.id, {
      planType: "MONTHLY",
      months: 2,
      workspaceInfo: {
        name: "Huambo Fiscal & Auditoria, Lda.",
        nif: "5405556668",
        contactEmail: "novo@huambofiscal.ao",
        phone: "+244 923 777 888",
        province: "Huambo",
      },
    });
    expect(extended.daysRemaining).toBeGreaterThanOrEqual(149);
    expect(extended.durationMonths).toBe(5);

    const reset2m = await adminUpdateClientLicense(db, platformAdminCtx, multiMonth.workspace.id, {
      planType: "MONTHLY",
      months: 2,
      resetFromNow: true,
    });
    expect(reset2m.durationMonths).toBe(2);
    expect(reset2m.planLabel).toBe("Mensal (2 meses)");
    expect(reset2m.daysRemaining).toBe(60);

    // 6.4 Editar qualquer dado da empresa do cliente (nome, NIF, e-mail, telefone, regime IVA, notas)
    const updatedCo = await adminUpdateClientCompany(
      db,
      platformAdminCtx,
      multiMonth.workspace.id,
      multiMonth.initialCompany!.id,
      {
        name: "Huambo Fiscal & Auditoria, S.A.",
        nif: "5405559991",
        contactEmail: "empresa@huambofiscal.ao",
        phone: "+244 924 100 200",
        province: "Huambo",
        regimeIva: "SIMPLIFICADO",
        notes: "Actualizado via Portal Admin",
      }
    );
    expect(updatedCo.name).toBe("Huambo Fiscal & Auditoria, S.A.");
    expect(updatedCo.nif).toBe("5405559991");
    expect(updatedCo.contactEmail).toBe("empresa@huambofiscal.ao");
    expect(updatedCo.regimeIva).toBe("SIMPLIFICADO");

    // 6.5 Editar utilizador do cliente (nome, e-mail, perfil) e confirmar sincronização de ownerEmail
    const updatedUser = await adminUpdateClientUser(
      db,
      platformAdminCtx,
      multiMonth.workspace.id,
      multiMonth.user.id,
      {
        name: "Pedro Director",
        email: "pedro.director@huambofiscal.ao",
        role: "ADMIN",
      }
    );
    expect(updatedUser.email).toBe("pedro.director@huambofiscal.ao");
    expect(updatedUser.name).toBe("Pedro Director");

    // 6.6 Repor palavra-passe directamente (gera senha forte) e confirmar login real
    const directReset = await adminResetClientUserPassword(
      db,
      platformAdminCtx,
      multiMonth.workspace.id,
      multiMonth.user.id,
      { mode: "SET_PASSWORD", generateStrong: true }
    );
    expect(directReset.mode).toBe("SET_PASSWORD");
    if (directReset.mode !== "SET_PASSWORD") throw new Error("Esperava SET_PASSWORD");
    expect(directReset.temporaryPassword.length).toBeGreaterThanOrEqual(12);

    const waPwdMsg = buildAdminPasswordResetWhatsAppText({
      userName: directReset.name,
      workspaceName: "Huambo Fiscal & Auditoria, Lda.",
      email: directReset.email,
      mode: "SET_PASSWORD",
      temporaryPassword: directReset.temporaryPassword,
      loginUrl: "https://somaqui.online/login",
    });
    expect(waPwdMsg).toContain(directReset.temporaryPassword);

    const loginAfterDirect = await loginWithEmailPassword(db, {
      email: "pedro.director@huambofiscal.ao",
      password: directReset.temporaryPassword,
    });
    expect(loginAfterDirect.user.email).toBe("pedro.director@huambofiscal.ao");

    // 6.7 Repor palavra-passe por link único (24h) e concluir fluxo real em resetPasswordWithToken
    const linkReset = await adminResetClientUserPassword(
      db,
      platformAdminCtx,
      multiMonth.workspace.id,
      multiMonth.user.id,
      { mode: "RESET_LINK" }
    );
    expect(linkReset.mode).toBe("RESET_LINK");
    if (linkReset.mode !== "RESET_LINK") throw new Error("Esperava RESET_LINK");

    const consumed = await resetPasswordWithToken(db, {
      token: linkReset.rawToken,
      newPassword: "NovaSenhaForte#2026!",
    });
    expect(consumed.ok).toBe(true);

    const loginAfterLink = await loginWithEmailPassword(db, {
      email: "pedro.director@huambofiscal.ao",
      password: "NovaSenhaForte#2026!",
    });
    expect(loginAfterLink.user.email).toBe("pedro.director@huambofiscal.ao");
  });
});
