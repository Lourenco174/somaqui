import { eq, sql } from "drizzle-orm";
import type { AppDb } from "./index";
import {
  accountingPeriods,
  accounts,
  companies,
  documents,
  entryTemplates,
  journalEntries,
  journalEntryLines,
  journals,
  tasks,
  users,
  workspaceMembers,
  workspaces,
} from "./schema";
import { STARTER_ACCOUNTS, STARTER_JOURNALS } from "./starter-data";
import { hashPassword } from "@/lib/auth";
import { recordAudit } from "@/services/audit";

export const DEMO_ACCOUNTS_INFO = [
  {
    role: "ADMIN",
    label: "Administrador do escritório",
    name: "Helena Tchimboto",
    email: "admin@somaqui.demo",
    password: "Somaqui2026!",
  },
  {
    role: "ACCOUNTANT",
    label: "Contabilista / Supervisor",
    name: "Mateus Cassule",
    email: "contabilista@somaqui.demo",
    password: "Somaqui2026!",
  },
  {
    role: "TECHNICIAN",
    label: "Técnico contabilístico",
    name: "Ana Domingos",
    email: "tecnico@somaqui.demo",
    password: "Somaqui2026!",
  },
] as const;

export async function seedDemoIfEmpty(db: AppDb): Promise<boolean> {
  const existing = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(workspaces);
  if (Number(existing[0]?.count ?? 0) > 0) {
    return false;
  }
  await seedDemoData(db);
  return true;
}

export async function seedDemoData(db: AppDb): Promise<void> {
  // Evitar duplicação se já existir o escritório demo
  const existingDemo = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.slug, "kwanza-rigor-demo"))
    .limit(1);
  if (existingDemo.length > 0) return;

  // 1. Escritório Principal de Demonstração (Dados Fictícios)
  const [ws1] = await db
    .insert(workspaces)
    .values({
      name: "Kwanza & Rigor — Contabilidade (Demo)",
      slug: "kwanza-rigor-demo",
      countryCode: "AO",
      defaultCurrency: "AOA",
      isDemo: true,
    })
    .returning();

  const demoPasswordHash = hashPassword("Somaqui2026!");

  const [adminUser] = await db
    .insert(users)
    .values({
      email: "admin@somaqui.demo",
      name: "Helena Tchimboto",
      passwordHash: demoPasswordHash,
      isActive: true,
    })
    .returning();

  const [accountantUser] = await db
    .insert(users)
    .values({
      email: "contabilista@somaqui.demo",
      name: "Mateus Cassule",
      passwordHash: demoPasswordHash,
      isActive: true,
    })
    .returning();

  const [techUser] = await db
    .insert(users)
    .values({
      email: "tecnico@somaqui.demo",
      name: "Ana Domingos",
      passwordHash: demoPasswordHash,
      isActive: true,
    })
    .returning();

  await db.insert(workspaceMembers).values([
    { workspaceId: ws1.id, userId: adminUser.id, role: "ADMIN", allCompanies: true },
    { workspaceId: ws1.id, userId: accountantUser.id, role: "ACCOUNTANT", allCompanies: true },
    { workspaceId: ws1.id, userId: techUser.id, role: "TECHNICIAN", allCompanies: true },
  ]);

  // Helper para criar estrutura base de empresa demo
  async function setupCompanyBase(params: { name: string; nif: string; notes: string }) {
    const [comp] = await db
      .insert(companies)
      .values({
        workspaceId: ws1.id,
        name: params.name,
        nif: params.nif,
        defaultCurrency: "AOA",
        status: "ACTIVE",
        notes: params.notes,
        isDemo: true,
        createdBy: adminUser.id,
      })
      .returning();

    const accMap = new Map<string, string>();
    for (const a of STARTER_ACCOUNTS) {
      const [row] = await db
        .insert(accounts)
        .values({
          workspaceId: ws1.id,
          companyId: comp.id,
          code: a.code,
          name: a.name,
          type: a.type,
          normalBalance: a.normalBalance,
          isActive: true,
          validationStatus: "PENDING_VALIDATION",
          notes: a.notes,
        })
        .returning();
      accMap.set(a.code, row.id);
    }

    const jMap = new Map<string, string>();
    for (const j of STARTER_JOURNALS) {
      const [row] = await db
        .insert(journals)
        .values({
          workspaceId: ws1.id,
          companyId: comp.id,
          code: j.code,
          name: j.name,
          isActive: true,
        })
        .returning();
      jMap.set(j.code, row.id);
    }

    return { comp, accMap, jMap };
  }

  // Empresa Demo 1: Kwanza Logística, Lda. (Luanda)
  const { comp: c1, accMap: a1, jMap: j1 } = await setupCompanyBase({
    name: "Kwanza Logística, Lda. (Demo)",
    nif: "5401000011",
    notes: "Dados fictícios de demonstração — transporte e logística em Luanda. Moeda AOA.",
  });

  // Período Outubro 2026 (FECHADO) e Novembro 2026 (ABERTO)
  const [p1Oct] = await db
    .insert(accountingPeriods)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      name: "Outubro 2026",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      status: "CLOSED",
      closedAt: new Date("2026-11-05T16:30:00Z"),
      closedBy: accountantUser.id,
    })
    .returning();

  const [p1Nov] = await db
    .insert(accountingPeriods)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      name: "Novembro 2026",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "OPEN",
    })
    .returning();

  // Modelos reutilizáveis em c1
  await db.insert(entryTemplates).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      journalId: j1.get("COMPRAS")!,
      name: "Fatura de serviços de terceiros (a prazo)",
      description: "Registo base de fornecimento externo a crédito de fornecedores — rever contas.",
      linesJson: [
        { accountId: a1.get("5100")!, description: "Fornecimentos e serviços externos", side: "DEBIT" },
        { accountId: a1.get("2100")!, description: "Fornecedor — conta corrente", side: "CREDIT" },
      ],
      createdBy: accountantUser.id,
    },
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      journalId: j1.get("TESOURARIA")!,
      name: "Recebimento de cliente por transferência bancária",
      description: "Entrada em bancos por liquidação de fatura de cliente.",
      linesJson: [
        { accountId: a1.get("1200")!, description: "Depósito bancário recebido", side: "DEBIT" },
        { accountId: a1.get("1300")!, description: "Liquidação de saldo de cliente", side: "CREDIT" },
      ],
      createdBy: accountantUser.id,
    },
  ]);

  // Documentos de demonstração em c1
  const [docOct1] = await db
    .insert(documents)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Oct.id,
      docType: "Fatura",
      docNumber: "FT 2026/104",
      docDate: "2026-10-14",
      description: "Prestação de serviços de transporte — Cliente Talatona Distribuição (Demo)",
      amountMinor: 1_850_000_00, // 1 850 000,00 Kz
      currency: "AOA",
      status: "POSTED",
      assignedToUserId: techUser.id,
      notes: "Documento fictício de demonstração.",
      createdBy: techUser.id,
    })
    .returning();

  const [docNov1] = await db
    .insert(documents)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      docType: "Fatura",
      docNumber: "FT-FORN 889",
      docDate: "2026-11-08",
      description: "Manutenção de frota — Oficina Viana Sul (Demo)",
      amountMinor: 425_500_00, // 425 500,00 Kz
      currency: "AOA",
      status: "IN_REVIEW",
      assignedToUserId: techUser.id,
      notes: "Preparado pela técnica para revisão do contabilista.",
      createdBy: techUser.id,
    })
    .returning();

  const [docNov2] = await db
    .insert(documents)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      docType: "Fatura",
      docNumber: "FT-FORN 912",
      docDate: "2026-11-18",
      description: "Consumo de energia e comunicações — Escritório Maianga (Demo)",
      amountMinor: 148_000_00,
      currency: "AOA",
      status: "TO_PROCESS",
      assignedToUserId: techUser.id,
      notes: "Recebido por e-mail; falta classificar e lançar.",
      createdBy: techUser.id,
    })
    .returning();

  // Possível duplicado sinalizado para demonstração de revisão humana
  await db.insert(documents).values({
    workspaceId: ws1.id,
    companyId: c1.id,
    periodId: p1Nov.id,
    docType: "Fatura",
    docNumber: "FT-FORN 912",
    docDate: "2026-11-18",
    description: "Reenvio — Energia e comunicações Escritório Maianga (Demo)",
    amountMinor: 148_000_00,
    currency: "AOA",
    status: "PENDING",
    assignedToUserId: techUser.id,
    notes: "Sinalizado automaticamente como possível duplicado para revisão humana.",
    duplicateOfDocumentId: docNov2.id,
    duplicateReason:
      'Possível duplicado: já existe Fatura n.º "FT-FORN 912" (18/11/2026, 148 000,00 Kz) nesta empresa. Reveja antes de lançar.',
    createdBy: techUser.id,
  });

  // Lançamento #1 em Outubro (POSTED — cria saldo de abertura real para Novembro!)
  const [e1] = await db
    .insert(journalEntries)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Oct.id,
      journalId: j1.get("GERAL")!,
      entryNumber: 1,
      entryDate: "2026-10-02",
      description: "Constituição de saldo inicial bancário e capital (Demo)",
      status: "POSTED",
      totalDebitMinor: 5_000_000_00,
      totalCreditMinor: 5_000_000_00,
      createdBy: accountantUser.id,
      postedBy: accountantUser.id,
      postedAt: new Date("2026-10-02T10:00:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e1.id,
      lineNumber: 1,
      accountId: a1.get("1200")!,
      description: "Depósito inicial em conta bancária AOA",
      lineDate: "2026-10-02",
      debitMinor: 5_000_000_00,
      creditMinor: 0,
    },
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e1.id,
      lineNumber: 2,
      accountId: a1.get("3100")!,
      description: "Capital social subscrito e realizado (Demo)",
      lineDate: "2026-10-02",
      debitMinor: 0,
      creditMinor: 5_000_000_00,
    },
  ]);

  // Lançamento #2 em Outubro (POSTED ligado a docOct1)
  const [e2] = await db
    .insert(journalEntries)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Oct.id,
      journalId: j1.get("VENDAS")!,
      entryNumber: 2,
      entryDate: "2026-10-14",
      description: "Faturação serviços de transporte — FT 2026/104 (Demo)",
      sourceDocumentId: docOct1.id,
      status: "POSTED",
      totalDebitMinor: 1_850_000_00,
      totalCreditMinor: 1_850_000_00,
      createdBy: techUser.id,
      submittedBy: techUser.id,
      submittedAt: new Date("2026-10-15T09:00:00Z"),
      postedBy: accountantUser.id,
      postedAt: new Date("2026-10-15T14:20:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e2.id,
      lineNumber: 1,
      accountId: a1.get("1300")!,
      description: "Cliente Talatona Distribuição — FT 2026/104",
      sourceDocumentId: docOct1.id,
      lineDate: "2026-10-14",
      debitMinor: 1_850_000_00,
      creditMinor: 0,
    },
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e2.id,
      lineNumber: 2,
      accountId: a1.get("4100")!,
      description: "Prestações de serviços logísticos",
      sourceDocumentId: docOct1.id,
      lineDate: "2026-10-14",
      debitMinor: 0,
      creditMinor: 1_850_000_00,
    },
  ]);

  // Lançamento #3 em Novembro (POSTED — recebimento de cliente)
  const [e3] = await db
    .insert(journalEntries)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      journalId: j1.get("TESOURARIA")!,
      entryNumber: 3,
      entryDate: "2026-11-04",
      description: "Recebimento bancário parcial FT 2026/104 (Demo)",
      sourceDocumentId: docOct1.id,
      status: "POSTED",
      totalDebitMinor: 1_200_000_00,
      totalCreditMinor: 1_200_000_00,
      createdBy: techUser.id,
      postedBy: accountantUser.id,
      postedAt: new Date("2026-11-04T15:10:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e3.id,
      lineNumber: 1,
      accountId: a1.get("1200")!,
      description: "Transferência bancária recebida",
      sourceDocumentId: docOct1.id,
      lineDate: "2026-11-04",
      debitMinor: 1_200_000_00,
      creditMinor: 0,
    },
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e3.id,
      lineNumber: 2,
      accountId: a1.get("1300")!,
      description: "Regularização parcial cliente",
      sourceDocumentId: docOct1.id,
      lineDate: "2026-11-04",
      debitMinor: 0,
      creditMinor: 1_200_000_00,
    },
  ]);

  // Lançamento #4 em Novembro (SUBMITTED — à espera de revisão do contabilista!)
  const [e4] = await db
    .insert(journalEntries)
    .values({
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      journalId: j1.get("COMPRAS")!,
      entryNumber: 4,
      entryDate: "2026-11-08",
      description: "Manutenção de frota — FT-FORN 889 (Demo)",
      sourceDocumentId: docNov1.id,
      status: "SUBMITTED",
      totalDebitMinor: 425_500_00,
      totalCreditMinor: 425_500_00,
      createdBy: techUser.id,
      submittedBy: techUser.id,
      submittedAt: new Date("2026-11-10T11:30:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e4.id,
      lineNumber: 1,
      accountId: a1.get("5100")!,
      description: "Serviços de manutenção preventiva de viaturas",
      sourceDocumentId: docNov1.id,
      lineDate: "2026-11-08",
      debitMinor: 425_500_00,
      creditMinor: 0,
    },
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e4.id,
      lineNumber: 2,
      accountId: a1.get("2100")!,
      description: "Oficina Viana Sul — FT-FORN 889",
      sourceDocumentId: docNov1.id,
      lineDate: "2026-11-08",
      debitMinor: 0,
      creditMinor: 425_500_00,
    },
  ]);

  // Tarefas em c1
  await db.insert(tasks).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      documentId: docNov2.id,
      title: "Validar possível duplicado da FT-FORN 912 e lançar despesa",
      description: "Confirmar com o cliente se a fatura de energia foi enviada em duplicado.",
      dueDate: "2026-12-18",
      status: "TODO",
      priority: "HIGH",
      assignedToUserId: techUser.id,
      createdBy: accountantUser.id,
    },
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      title: "Rever e aprovar lançamento #4 (Manutenção de frota)",
      description: "Conferir conta de fornecimentos e serviços de terceiros antes de publicar.",
      dueDate: "2026-12-16",
      status: "IN_PROGRESS",
      priority: "MEDIUM",
      assignedToUserId: accountantUser.id,
      createdBy: techUser.id,
    },
  ]);

  // Empresa Demo 2: Benguela Serviços Técnicos, Lda.
  const { comp: c2, accMap: a2, jMap: j2 } = await setupCompanyBase({
    name: "Benguela Serviços Técnicos, Lda. (Demo)",
    nif: "5401000022",
    notes: "Dados fictícios de demonstração — manutenção industrial em Benguela.",
  });

  const [p2Nov] = await db
    .insert(accountingPeriods)
    .values({
      workspaceId: ws1.id,
      companyId: c2.id,
      name: "Novembro 2026",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "OPEN",
    })
    .returning();

  const [docC2] = await db
    .insert(documents)
    .values({
      workspaceId: ws1.id,
      companyId: c2.id,
      periodId: p2Nov.id,
      docType: "Recibo",
      docNumber: "RC 2026/041",
      docDate: "2026-11-12",
      description: "Comissão bancária mensal — Banco Comercial (Demo)",
      amountMinor: 35_000_00,
      currency: "AOA",
      status: "TO_PROCESS",
      assignedToUserId: techUser.id,
      notes: "Extrato de Novembro recebido.",
      createdBy: techUser.id,
    })
    .returning();

  const [eC2] = await db
    .insert(journalEntries)
    .values({
      workspaceId: ws1.id,
      companyId: c2.id,
      periodId: p2Nov.id,
      journalId: j2.get("VENDAS")!,
      entryNumber: 1,
      entryDate: "2026-11-06",
      description: "Prestação de serviços de manutenção industrial (Demo)",
      status: "POSTED",
      totalDebitMinor: 950_000_00,
      totalCreditMinor: 950_000_00,
      createdBy: accountantUser.id,
      postedBy: accountantUser.id,
      postedAt: new Date("2026-11-06T12:00:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c2.id,
      entryId: eC2.id,
      lineNumber: 1,
      accountId: a2.get("1200")!,
      description: "Recebimento pronto pagamento via banco",
      lineDate: "2026-11-06",
      debitMinor: 950_000_00,
      creditMinor: 0,
    },
    {
      workspaceId: ws1.id,
      companyId: c2.id,
      entryId: eC2.id,
      lineNumber: 2,
      accountId: a2.get("4100")!,
      description: "Serviços técnicos prestados",
      lineDate: "2026-11-06",
      debitMinor: 0,
      creditMinor: 950_000_00,
    },
  ]);

  await db.insert(tasks).values({
    workspaceId: ws1.id,
    companyId: c2.id,
    periodId: p2Nov.id,
    documentId: docC2.id,
    title: "Conciliar extrato bancário de Novembro 2026",
    description: "Registar comissões bancárias e confirmar saldo final em bancos.",
    dueDate: "2026-12-20",
    status: "TODO",
    priority: "MEDIUM",
    assignedToUserId: techUser.id,
    createdBy: accountantUser.id,
  });

  // Registos de auditoria iniciais (demonstrativos)
  await recordAudit(db, {
    workspaceId: ws1.id,
    companyId: c1.id,
    actorUserId: accountantUser.id,
    actorName: accountantUser.name,
    action: "PERIOD_CLOSED",
    entityType: "period",
    entityId: p1Oct.id,
    summary: 'Período "Outubro 2026" de Kwanza Logística, Lda. (Demo) fechado após revisão.',
  });

  await recordAudit(db, {
    workspaceId: ws1.id,
    companyId: c1.id,
    actorUserId: techUser.id,
    actorName: techUser.name,
    action: "ENTRY_SUBMITTED",
    entityType: "journal_entry",
    entityId: e4.id,
    summary: "Lançamento #4 (425 500,00 Kz) submetido para aprovação do contabilista.",
  });

  // 2. Segundo Escritório Completamente Isolado (para testes e prova de separação multi-tenant)
  const [ws2] = await db
    .insert(workspaces)
    .values({
      name: "Atlântico Consultoria (Demo Isolado)",
      slug: "atlantico-demo",
      countryCode: "AO",
      defaultCurrency: "AOA",
      isDemo: true,
    })
    .returning();

  const [otherUser] = await db
    .insert(users)
    .values({
      email: "outro@somaqui.demo",
      name: "Carlos Mukendi",
      passwordHash: demoPasswordHash,
      isActive: true,
    })
    .returning();

  await db.insert(workspaceMembers).values({
    workspaceId: ws2.id,
    userId: otherUser.id,
    role: "ADMIN",
    allCompanies: true,
  });

  await db.insert(companies).values({
    workspaceId: ws2.id,
    name: "Namibe Comércio Geral, Lda. (Demo Isolado)",
    nif: "5409999900",
    defaultCurrency: "AOA",
    status: "ACTIVE",
    notes: "Empresa pertencente a outro escritório — invisível para Kwanza & Rigor.",
    isDemo: true,
    createdBy: otherUser.id,
  });
}

export async function clearDemoData(db: AppDb): Promise<number> {
  const deleted = await db
    .delete(workspaces)
    .where(eq(workspaces.isDemo, true))
    .returning({ id: workspaces.id });
  // Limpar utilizadores demo que não pertençam a nenhum escritório real
  for (const email of [
    "admin@somaqui.demo",
    "contabilista@somaqui.demo",
    "tecnico@somaqui.demo",
    "outro@somaqui.demo",
  ]) {
    await db.delete(users).where(eq(users.email, email));
  }
  return deleted.length;
}
