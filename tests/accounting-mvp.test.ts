import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { listAuditLogs } from "@/services/audit";
import {
  closePeriod,
  createAccount,
  createCompany,
  createPeriod,
  listAccounts,
  listJournals,
  reopenPeriod,
  updateAccount,
} from "@/services/company-service";
import {
  createDocument,
  createTask,
  listDocuments,
  updateDocument,
} from "@/services/document-task-service";
import {
  createJournalEntry,
  deleteDraftEntry,
  getJournalEntryDetail,
  postJournalEntry,
  reverseJournalEntry,
  submitJournalEntry,
  updateJournalEntry,
} from "@/services/ledger-service";
import {
  getAccountLedger,
  getJournalReport,
  getTrialBalance,
} from "@/services/report-service";
import {
  createWorkspaceUser,
  loginWithEmailPassword,
  registerWorkspaceAndAdmin,
} from "@/services/workspace-service";

describe("Somaqui MVP — Critérios de Aceitação (PostgreSQL real via PGlite)", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;

  let adminA: AuthContext;
  let accountantA: AuthContext;
  let techA: AuthContext;
  let adminB: AuthContext;

  let companyAId: string;
  let periodOctId: string;
  let periodNovId: string;
  let journalGeralId: string;
  let accBankId: string;
  let accClientsId: string;
  let accCapitalId: string;
  let accRevenueId: string;
  let accExpenseId: string;
  let accInactiveId: string;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    // 1. Administrador cria Escritório A
    const regA = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Luanda Rigor",
      adminName: "Helena Admin",
      email: "helena@rigor.ao",
      password: "PasswordSegura2026!",
    });
    adminA = (await resolveAuthContextFromToken(db, regA.session.rawToken))!;

    // 2. Administrador adiciona Contabilista e Técnico
    await createWorkspaceUser(db, adminA, {
      name: "Mateus Contabilista",
      email: "mateus@rigor.ao",
      password: "PasswordSegura2026!",
      role: "ACCOUNTANT",
      allCompanies: true,
    });
    await createWorkspaceUser(db, adminA, {
      name: "Ana Técnica",
      email: "ana@rigor.ao",
      password: "PasswordSegura2026!",
      role: "TECHNICIAN",
      allCompanies: true,
    });

    const loginAcc = await loginWithEmailPassword(db, {
      email: "mateus@rigor.ao",
      password: "PasswordSegura2026!",
    });
    accountantA = (await resolveAuthContextFromToken(db, loginAcc.session.rawToken))!;

    const loginTech = await loginWithEmailPassword(db, {
      email: "ana@rigor.ao",
      password: "PasswordSegura2026!",
    });
    techA = (await resolveAuthContextFromToken(db, loginTech.session.rawToken))!;

    // 3. Criar Empresa A + Períodos Outubro e Novembro 2026
    const companyA = await createCompany(db, adminA, {
      name: "Kwanza Logística, Lda.",
      nif: "5401000011",
      defaultCurrency: "AOA",
      seedStarterChart: true,
    });
    companyAId = companyA.id;

    const pOct = await createPeriod(db, adminA, {
      companyId: companyAId,
      name: "Outubro 2026",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
    });
    periodOctId = pOct.id;

    const pNov = await createPeriod(db, adminA, {
      companyId: companyAId,
      name: "Novembro 2026",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });
    periodNovId = pNov.id;

    const accs = await listAccounts(db, adminA, companyAId);
    const byCode = (code: string) => accs.find((a) => a.code === code)!.id;
    accBankId = byCode("43.1.1");
    accClientsId = byCode("31.1.2.1");
    accCapitalId = byCode("51");
    accRevenueId = byCode("62.1.1");
    accExpenseId = byCode("75.2.19");

    // Criar uma conta inactiva para testar validação
    const inactiveAcc = await createAccount(db, accountantA, {
      companyId: companyAId,
      code: "9999",
      name: "Conta Desactivada de Teste",
      type: "EXPENSE",
      normalBalance: "DEBIT",
    });
    await updateAccount(db, accountantA, inactiveAcc.id, { isActive: false });
    accInactiveId = inactiveAcc.id;

    const js = await listJournals(db, adminA, companyAId);
    journalGeralId = js.find((j) => j.code === "GERAL")!.id;

    // 4. Criar Escritório B completamente separado
    const regB = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Outro Escritório Benguela",
      adminName: "Carlos Outro",
      email: "carlos@outro.ao",
      password: "PasswordSegura2026!",
    });
    adminB = (await resolveAuthContextFromToken(db, regB.session.rawToken))!;
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Técnico regista documento com detecção prudente de duplicado e cria tarefa", async () => {
    const doc1 = await createDocument(db, techA, {
      companyId: companyAId,
      periodId: periodNovId,
      docType: "Fatura",
      docNumber: "FT 2026/001",
      docDate: "2026-11-05",
      description: "Serviços de consultoria logística",
      amountMinor: 500_000_00,
    });
    expect(doc1.duplicateOfDocumentId).toBeNull();

    // Segundo documento com mesmo tipo e número sinaliza possível duplicado sem apagar
    const doc2 = await createDocument(db, techA, {
      companyId: companyAId,
      periodId: periodNovId,
      docType: "Fatura",
      docNumber: "  ft 2026/001 ",
      docDate: "2026-11-06",
      description: "Possível reenvio da fatura",
      amountMinor: 500_000_00,
    });
    expect(doc2.duplicateOfDocumentId).toBe(doc1.id);
    expect(doc2.duplicateReason).toContain("Possível duplicado");

    // Revisão humana confirma não-duplicado e preserva ambos
    const reviewed = await updateDocument(db, techA, doc2.id, {
      confirmNotDuplicate: true,
    });
    expect(reviewed.duplicateReviewedAt).toBeTruthy();

    const task = await createTask(db, techA, {
      companyId: companyAId,
      periodId: periodNovId,
      documentId: doc1.id,
      title: "Preparar lançamento da FT 2026/001",
      dueDate: "2026-11-10",
    });
    expect(task.status).toBe("TODO");
  });

  it("2. Recusa lançamento desequilibrado e contas inactivas no servidor", async () => {
    await expect(
      createJournalEntry(db, techA, {
        companyId: companyAId,
        periodId: periodNovId,
        journalId: journalGeralId,
        entryDate: "2026-11-05",
        description: "Lançamento desequilibrado",
        lines: [
          { accountId: accBankId, description: "Débito banco", debitMinor: 100_000_00, creditMinor: 0 },
          { accountId: accRevenueId, description: "Crédito menor", debitMinor: 0, creditMinor: 99_500_00 },
        ],
      })
    ).rejects.toThrow(ValidationError);

    await expect(
      createJournalEntry(db, techA, {
        companyId: companyAId,
        periodId: periodNovId,
        journalId: journalGeralId,
        entryDate: "2026-11-05",
        description: "Conta inactiva",
        lines: [
          { accountId: accInactiveId, description: "Conta inactiva", debitMinor: 10_000_00, creditMinor: 0 },
          { accountId: accBankId, description: "Banco", debitMinor: 0, creditMinor: 10_000_00 },
        ],
      })
    ).rejects.toThrow(ValidationError);
  });

  it("3. Aceita lançamento equilibrado, exige contabilista para publicar e respeita RBAC", async () => {
    // Lançamento de abertura em Outubro 2026 (para testar saldo de abertura em Novembro!)
    const openingEntry = await createJournalEntry(db, accountantA, {
      companyId: companyAId,
      periodId: periodOctId,
      journalId: journalGeralId,
      entryDate: "2026-10-02",
      description: "Depósito de capital inicial",
      lines: [
        { accountId: accBankId, description: "Entrada em banco", debitMinor: 2_000_000_00, creditMinor: 0 },
        { accountId: accCapitalId, description: "Capital social", debitMinor: 0, creditMinor: 2_000_000_00 },
      ],
    });
    await postJournalEntry(db, accountantA, openingEntry.id);

    // Técnico cria rascunho equilibrado em Novembro e submete para revisão
    const docs = await listDocuments(db, techA, { companyId: companyAId, periodId: periodNovId });
    const sourceDoc = docs.find((d) => d.docNumber === "FT 2026/001")!;

    const draft = await createJournalEntry(db, techA, {
      companyId: companyAId,
      periodId: periodNovId,
      journalId: journalGeralId,
      entryDate: "2026-11-05",
      description: "Faturação FT 2026/001",
      sourceDocumentId: sourceDoc.id,
      lines: [
        { accountId: accClientsId, description: "Cliente — FT 2026/001", debitMinor: 500_000_00, creditMinor: 0 },
        { accountId: accRevenueId, description: "Prestação de serviços", debitMinor: 0, creditMinor: 500_000_00 },
      ],
    });
    expect(draft.status).toBe("DRAFT");

    const submitted = await submitJournalEntry(db, techA, draft.id);
    expect(submitted.status).toBe("SUBMITTED");

    // Técnico NÃO pode publicar lançamento
    await expect(postJournalEntry(db, techA, draft.id)).rejects.toThrow(ForbiddenError);

    // Contabilista aprova e publica
    const posted = await postJournalEntry(db, accountantA, draft.id);
    expect(posted.status).toBe("POSTED");

    // Documento de origem passa automaticamente a POSTED
    const docsAfter = await listDocuments(db, accountantA, { companyId: companyAId });
    expect(docsAfter.find((d) => d.id === sourceDoc.id)?.status).toBe("POSTED");
  });

  it("4. Período fechado impede alterações até reabertura autorizada e auditada", async () => {
    // Técnico não pode fechar período
    await expect(closePeriod(db, techA, periodOctId)).rejects.toThrow(ForbiddenError);

    // Contabilista fecha Outubro 2026
    const closed = await closePeriod(db, accountantA, periodOctId);
    expect(closed.status).toBe("CLOSED");

    // Novo lançamento em período fechado é recusado
    await expect(
      createJournalEntry(db, accountantA, {
        companyId: companyAId,
        periodId: periodOctId,
        journalId: journalGeralId,
        entryDate: "2026-10-20",
        description: "Tentativa em período fechado",
        lines: [
          { accountId: accExpenseId, description: "Despesa", debitMinor: 50_000_00, creditMinor: 0 },
          { accountId: accBankId, description: "Banco", debitMinor: 0, creditMinor: 50_000_00 },
        ],
      })
    ).rejects.toThrow(ConflictError);

    // Técnico não pode reabrir período
    await expect(
      reopenPeriod(db, techA, periodOctId, "Tentativa não autorizada")
    ).rejects.toThrow(ForbiddenError);

    // Administrador reabre com motivo registado em auditoria
    const reopened = await reopenPeriod(
      db,
      adminA,
      periodOctId,
      "Correcção autorizada pela direcção técnica do escritório."
    );
    expect(reopened.status).toBe("OPEN");

    const logs = await listAuditLogs(db, adminA.workspace.id, { companyId: companyAId });
    expect(logs.some((l) => l.action === "PERIOD_CLOSED")).toBe(true);
    expect(logs.some((l) => l.action === "PERIOD_REOPENED")).toBe(true);

    // Voltar a fechar Outubro para manter o fecho limpo
    await closePeriod(db, accountantA, periodOctId);
  });

  it("5. Estorno preserva o original imutável e cria trilho auditável completo", async () => {
    const entry = await createJournalEntry(db, accountantA, {
      companyId: companyAId,
      periodId: periodNovId,
      journalId: journalGeralId,
      entryDate: "2026-11-12",
      description: "Despesa lançada com valor errado",
      lines: [
        { accountId: accExpenseId, description: "Energia", debitMinor: 120_000_00, creditMinor: 0 },
        { accountId: accBankId, description: "Saída banco", debitMinor: 0, creditMinor: 120_000_00 },
      ],
    });
    await postJournalEntry(db, accountantA, entry.id);

    // Lançamento publicado nunca pode ser editado nem eliminado
    await expect(
      updateJournalEntry(db, adminA, entry.id, { description: "Tentativa silenciosa" })
    ).rejects.toThrow(ConflictError);
    await expect(deleteDraftEntry(db, adminA, entry.id)).rejects.toThrow(ConflictError);

    // Técnico não pode estornar
    await expect(
      reverseJournalEntry(db, techA, entry.id, { reason: "Erro de digitação" })
    ).rejects.toThrow(ForbiddenError);

    // Contabilista executa estorno rastreável
    const { originalEntry, reversalEntry } = await reverseJournalEntry(db, accountantA, entry.id, {
      reason: "Montante registado em duplicado na conta bancária.",
      reversalDate: "2026-11-12",
    });

    expect(originalEntry.status).toBe("REVERSED");
    expect(originalEntry.reversedByEntryId).toBe(reversalEntry.id);
    expect(reversalEntry.status).toBe("POSTED");
    expect(reversalEntry.reversalOfEntryId).toBe(originalEntry.id);
    // Verifica linhas invertidas exactamente
    expect(reversalEntry.lines[0].creditMinor).toBe(120_000_00);
    expect(reversalEntry.lines[1].debitMinor).toBe(120_000_00);

    // Original preservado intacto com as suas linhas originais
    const originalDetail = await getJournalEntryDetail(db, accountantA, entry.id);
    expect(originalDetail.lines[0].debitMinor).toBe(120_000_00);

    // Não permite estornar duas vezes
    await expect(
      reverseJournalEntry(db, accountantA, entry.id, { reason: "Segundo estorno" })
    ).rejects.toThrow(ConflictError);

    const logs = await listAuditLogs(db, adminA.workspace.id, { companyId: companyAId });
    expect(logs.some((l) => l.action === "ENTRY_REVERSED" && l.entityId === entry.id)).toBe(true);
  });

  it("6. Balancete, Diário e Razão reconciliam exactamente com os lançamentos publicados", async () => {
    const tb = await getTrialBalance(db, accountantA, {
      companyId: companyAId,
      periodId: periodNovId,
    });

    expect(tb.totals.isReconciled).toBe(true);
    // Saldo de abertura de Novembro = Outubro (2 000 000 Kz Banco / 2 000 000 Kz Capital)
    expect(tb.totals.openingDebitMinor).toBe(2_000_000_00);
    expect(tb.totals.openingCreditMinor).toBe(2_000_000_00);

    // Movimentos de Novembro:
    //   500 000 (FT 2026/001) + 120 000 (Despesa estornada) + 120 000 (Estorno) = 740 000 Kz
    expect(tb.totals.periodDebitMinor).toBe(740_000_00);
    expect(tb.totals.periodCreditMinor).toBe(740_000_00);

    // Saldo final da conta Despesa (75.2.19) após estorno deve ser 0!
    const expRow = tb.rows.find((r) => r.code === "75.2.19")!;
    expect(expRow.closingDebitMinor).toBe(0);
    expect(expRow.closingCreditMinor).toBe(0);

    // Saldo final de Banco (43.1.1) permanece 2 000 000 Kz (abertura + 120k estorno - 120k despesa)
    const bankRow = tb.rows.find((r) => r.code === "43.1.1")!;
    expect(bankRow.closingDebitMinor).toBe(2_000_000_00);

    // Diário de Novembro tem os mesmos totais exactos
    const journalReport = await getJournalReport(db, accountantA, {
      companyId: companyAId,
      periodId: periodNovId,
    });
    expect(journalReport.totals.isBalanced).toBe(true);
    expect(journalReport.totals.totalDebitMinor).toBe(tb.totals.periodDebitMinor);
    expect(journalReport.totals.totalCreditMinor).toBe(tb.totals.periodCreditMinor);

    // Razão da conta Clientes (1300) mostra 500 000 Kz e liga ao documento de origem
    const ledgerClients = await getAccountLedger(db, accountantA, {
      companyId: companyAId,
      accountId: accClientsId,
      periodId: periodNovId,
    });
    expect(ledgerClients.totals.closingDebitMinor).toBe(500_000_00);
    expect(ledgerClients.movements[0].sourceDocumentNumber).toBe("FT 2026/001");
  });

  it("7. Isolamento rigoroso: utilizador de outro escritório não acede nem altera dados", async () => {
    // Escritório B não pode listar contas, documentos, balancete ou criar lançamentos na Empresa A
    await expect(listAccounts(db, adminB, companyAId)).rejects.toThrow(NotFoundError);
    await expect(listDocuments(db, adminB, { companyId: companyAId })).rejects.toThrow(NotFoundError);
    await expect(
      getTrialBalance(db, adminB, { companyId: companyAId, periodId: periodNovId })
    ).rejects.toThrow(NotFoundError);
    await expect(closePeriod(db, adminB, periodNovId)).rejects.toThrow(NotFoundError);

    await expect(
      createJournalEntry(db, adminB, {
        companyId: companyAId,
        periodId: periodNovId,
        journalId: journalGeralId,
        entryDate: "2026-11-15",
        description: "Acesso cruzado indevido",
        lines: [
          { accountId: accBankId, description: "X", debitMinor: 100_00, creditMinor: 0 },
          { accountId: accRevenueId, description: "Y", debitMinor: 0, creditMinor: 100_00 },
        ],
      })
    ).rejects.toThrow(NotFoundError);

    // Isolamento também por atribuição de empresa dentro do mesmo escritório!
    const companyA2 = await createCompany(db, adminA, {
      name: "Empresa Restrita A2",
      nif: "5401000099",
    });
    await createWorkspaceUser(db, adminA, {
      name: "Técnico Restrito",
      email: "restrito@rigor.ao",
      password: "PasswordSegura2026!",
      role: "TECHNICIAN",
      allCompanies: false,
      companyIds: [companyA2.id],
    });
    const loginRes = await loginWithEmailPassword(db, {
      email: "restrito@rigor.ao",
      password: "PasswordSegura2026!",
    });
    const restrictedTech = (await resolveAuthContextFromToken(db, loginRes.session.rawToken))!;

    // Pode aceder à Empresa A2, mas é bloqueado na Empresa A1
    const a2Accounts = await listAccounts(db, restrictedTech, companyA2.id);
    expect(a2Accounts.length).toBeGreaterThan(0);
    await expect(listAccounts(db, restrictedTech, companyAId)).rejects.toThrow(ForbiddenError);
  });
});
