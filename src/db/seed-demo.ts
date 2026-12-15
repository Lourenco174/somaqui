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
import { STARTER_JOURNALS } from "./starter-data";
import { hashPassword } from "@/lib/auth";
import { recordAudit } from "@/services/audit";
import { seedCompanyChartFromVersion } from "@/services/pgc-service";

/**
 * UUIDs determinísticos (v4 válidos) para o ambiente de demonstração.
 * Garante que todas as instâncias serverless em modo demonstração partilham
 * exactamente os mesmos identificadores para escritórios, utilizadores e entidades demo.
 */
function demoUuid(groupHex4: string, seq: number): string {
  const tail = seq.toString(16).padStart(12, "0");
  return `10000000-${groupHex4}-4000-8000-${tail}`;
}

export const DEMO_IDS = {
  wsMain: demoUuid("0001", 1),
  wsOther: demoUuid("0001", 2),
  userAdmin: demoUuid("0002", 1),
  userAccountant: demoUuid("0002", 2),
  userTech: demoUuid("0002", 3),
  userOther: demoUuid("0002", 4),
  company1: demoUuid("0003", 1),
  company2: demoUuid("0003", 2),
  companyOther: demoUuid("0003", 3),
  periodC1Oct: demoUuid("0004", 1),
  periodC1Nov: demoUuid("0004", 2),
  periodC2Nov: demoUuid("0004", 3),
  tplC1Services: demoUuid("0005", 1),
  tplC1Receipt: demoUuid("0005", 2),
  docC1Oct1: demoUuid("0006", 1),
  docC1Nov1: demoUuid("0006", 2),
  docC1Nov2: demoUuid("0006", 3),
  docC1Nov2Dup: demoUuid("0006", 4),
  docC2Nov1: demoUuid("0006", 5),
  entryC1_1: demoUuid("0007", 1),
  entryC1_2: demoUuid("0007", 2),
  entryC1_3: demoUuid("0007", 3),
  entryC1_4: demoUuid("0007", 4),
  entryC2_1: demoUuid("0007", 5),
  taskC1_1: demoUuid("0008", 1),
  taskC1_2: demoUuid("0008", 2),
  taskC2_1: demoUuid("0008", 3),
} as const;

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

export const DEMO_USER_EMAILS = [
  "admin@somaqui.demo",
  "contabilista@somaqui.demo",
  "tecnico@somaqui.demo",
  "outro@somaqui.demo",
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
      id: DEMO_IDS.wsMain,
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
      id: DEMO_IDS.userAdmin,
      email: "admin@somaqui.demo",
      name: "Helena Tchimboto",
      passwordHash: demoPasswordHash,
      isActive: true,
      isPlatformAdmin: true,
    })
    .onConflictDoNothing()
    .returning();

  const resolvedAdmin =
    adminUser ??
    (
      await db
        .select()
        .from(users)
        .where(eq(users.email, "admin@somaqui.demo"))
        .limit(1)
    )[0];

  const [accountantUser] = await db
    .insert(users)
    .values({
      id: DEMO_IDS.userAccountant,
      email: "contabilista@somaqui.demo",
      name: "Mateus Cassule",
      passwordHash: demoPasswordHash,
      isActive: true,
    })
    .onConflictDoNothing()
    .returning();

  const resolvedAccountant =
    accountantUser ??
    (
      await db
        .select()
        .from(users)
        .where(eq(users.email, "contabilista@somaqui.demo"))
        .limit(1)
    )[0];

  const [techUser] = await db
    .insert(users)
    .values({
      id: DEMO_IDS.userTech,
      email: "tecnico@somaqui.demo",
      name: "Ana Domingos",
      passwordHash: demoPasswordHash,
      isActive: true,
    })
    .onConflictDoNothing()
    .returning();

  const resolvedTech =
    techUser ??
    (
      await db
        .select()
        .from(users)
        .where(eq(users.email, "tecnico@somaqui.demo"))
        .limit(1)
    )[0];

  await db.insert(workspaceMembers).values([
    { workspaceId: ws1.id, userId: resolvedAdmin.id, role: "ADMIN", allCompanies: true },
    { workspaceId: ws1.id, userId: resolvedAccountant.id, role: "ACCOUNTANT", allCompanies: true },
    { workspaceId: ws1.id, userId: resolvedTech.id, role: "TECHNICIAN", allCompanies: true },
  ]);

  // Helper para criar estrutura base de empresa demo com IDs determinísticos
  async function setupCompanyBase(params: {
    id: string;
    companySeq: number;
    name: string;
    nif: string;
    notes: string;
  }) {
    const [comp] = await db
      .insert(companies)
      .values({
        id: params.id,
        workspaceId: ws1.id,
        name: params.name,
        nif: params.nif,
        defaultCurrency: "AOA",
        status: "ACTIVE",
        notes: params.notes,
        isDemo: true,
        createdBy: resolvedAdmin.id,
      })
      .returning();

    await seedCompanyChartFromVersion(db, {
      workspaceId: ws1.id,
      companyId: comp.id,
    });

    const companyAccs = await db
      .select({ id: accounts.id, code: accounts.code })
      .from(accounts)
      .where(eq(accounts.companyId, comp.id));

    const accMap = new Map<string, string>(companyAccs.map((a) => [a.code, a.id]));

    const jMap = new Map<string, string>();
    for (let i = 0; i < STARTER_JOURNALS.length; i++) {
      const j = STARTER_JOURNALS[i];
      const [row] = await db
        .insert(journals)
        .values({
          id: demoUuid("0011", params.companySeq * 100 + i + 1),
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
    id: DEMO_IDS.company1,
    companySeq: 1,
    name: "Kwanza Logística, Lda. (Demo)",
    nif: "5401000011",
    notes: "Dados fictícios de demonstração — transporte e logística em Luanda. Moeda AOA.",
  });

  // Período Outubro 2026 (FECHADO) e Novembro 2026 (ABERTO)
  const [p1Oct] = await db
    .insert(accountingPeriods)
    .values({
      id: DEMO_IDS.periodC1Oct,
      workspaceId: ws1.id,
      companyId: c1.id,
      name: "Outubro 2026",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      status: "CLOSED",
      closedAt: new Date("2026-11-05T16:30:00Z"),
      closedBy: resolvedAccountant.id,
    })
    .returning();

  const [p1Nov] = await db
    .insert(accountingPeriods)
    .values({
      id: DEMO_IDS.periodC1Nov,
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
      id: DEMO_IDS.tplC1Services,
      workspaceId: ws1.id,
      companyId: c1.id,
      journalId: j1.get("COMPRAS")!,
      name: "Fatura de serviços de terceiros (a prazo)",
      description: "Registo base de fornecimento externo a crédito de fornecedores — rever contas.",
      linesJson: [
        { accountId: a1.get("75.2.19")!, description: "Fornecimentos e serviços de terceiros", side: "DEBIT" },
        { accountId: a1.get("32.1.2.1")!, description: "Fornecedores correntes — Nacionais", side: "CREDIT" },
      ],
      createdBy: resolvedAccountant.id,
    },
    {
      id: DEMO_IDS.tplC1Receipt,
      workspaceId: ws1.id,
      companyId: c1.id,
      journalId: j1.get("TESOURARIA")!,
      name: "Recebimento de cliente por transferência bancária",
      description: "Entrada em bancos (Classe 4) por liquidação de cliente (Classe 3).",
      linesJson: [
        { accountId: a1.get("43.1.1")!, description: "Depósitos à ordem — Moeda nacional", side: "DEBIT" },
        { accountId: a1.get("31.1.2.1")!, description: "Liquidação de saldo de cliente nacional", side: "CREDIT" },
      ],
      createdBy: resolvedAccountant.id,
    },
  ]);

  // Documentos de demonstração em c1
  const [docOct1] = await db
    .insert(documents)
    .values({
      id: DEMO_IDS.docC1Oct1,
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Oct.id,
      docType: "Fatura",
      docNumber: "FT 2026/104",
      docDate: "2026-10-14",
      description: "Prestação de serviços de transporte — Cliente Talatona Distribuição (Demo)",
      amountMinor: 1_850_000_00,
      currency: "AOA",
      status: "POSTED",
      assignedToUserId: resolvedTech.id,
      notes: "Documento fictício de demonstração.",
      createdBy: resolvedTech.id,
    })
    .returning();

  const [docNov1] = await db
    .insert(documents)
    .values({
      id: DEMO_IDS.docC1Nov1,
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      docType: "Fatura",
      docNumber: "FT-FORN 889",
      docDate: "2026-11-08",
      description: "Manutenção de frota — Oficina Viana Sul (Demo)",
      amountMinor: 425_500_00,
      currency: "AOA",
      status: "IN_REVIEW",
      assignedToUserId: resolvedTech.id,
      notes: "Preparado pela técnica para revisão do contabilista.",
      createdBy: resolvedTech.id,
    })
    .returning();

  const [docNov2] = await db
    .insert(documents)
    .values({
      id: DEMO_IDS.docC1Nov2,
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
      assignedToUserId: resolvedTech.id,
      notes: "Recebido por e-mail; falta classificar e lançar.",
      createdBy: resolvedTech.id,
    })
    .returning();

  // Possível duplicado sinalizado para demonstração de revisão humana
  await db.insert(documents).values({
    id: DEMO_IDS.docC1Nov2Dup,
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
    assignedToUserId: resolvedTech.id,
    notes: "Sinalizado automaticamente como possível duplicado para revisão humana.",
    duplicateOfDocumentId: docNov2.id,
    duplicateReason:
      'Possível duplicado: já existe Fatura n.º "FT-FORN 912" (18/11/2026, 148 000,00 Kz) nesta empresa. Reveja antes de lançar.',
    createdBy: resolvedTech.id,
  });

  // Lançamento #1 em Outubro (POSTED — cria saldo de abertura real para Novembro)
  const [e1] = await db
    .insert(journalEntries)
    .values({
      id: DEMO_IDS.entryC1_1,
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
      createdBy: resolvedAccountant.id,
      postedBy: resolvedAccountant.id,
      postedAt: new Date("2026-10-02T10:00:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e1.id,
      lineNumber: 1,
      accountId: a1.get("43.1.1")!,
      description: "Depósito inicial em conta bancária AOA (43.1.1)",
      lineDate: "2026-10-02",
      debitMinor: 5_000_000_00,
      creditMinor: 0,
    },
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e1.id,
      lineNumber: 2,
      accountId: a1.get("51")!,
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
      id: DEMO_IDS.entryC1_2,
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
      createdBy: resolvedTech.id,
      submittedBy: resolvedTech.id,
      submittedAt: new Date("2026-10-15T09:00:00Z"),
      postedBy: resolvedAccountant.id,
      postedAt: new Date("2026-10-15T14:20:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e2.id,
      lineNumber: 1,
      accountId: a1.get("31.1.2.1")!,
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
      accountId: a1.get("62.1.1")!,
      description: "Prestações de serviços logísticos (PGC 62.1.1)",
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
      id: DEMO_IDS.entryC1_3,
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
      createdBy: resolvedTech.id,
      postedBy: resolvedAccountant.id,
      postedAt: new Date("2026-11-04T15:10:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e3.id,
      lineNumber: 1,
      accountId: a1.get("43.1.1")!,
      description: "Transferência bancária recebida (43.1.1)",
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
      accountId: a1.get("31.1.2.1")!,
      description: "Regularização parcial cliente",
      sourceDocumentId: docOct1.id,
      lineDate: "2026-11-04",
      debitMinor: 0,
      creditMinor: 1_200_000_00,
    },
  ]);

  // Lançamento #4 em Novembro (SUBMITTED — à espera de revisão do contabilista)
  const [e4] = await db
    .insert(journalEntries)
    .values({
      id: DEMO_IDS.entryC1_4,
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
      createdBy: resolvedTech.id,
      submittedBy: resolvedTech.id,
      submittedAt: new Date("2026-11-10T11:30:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c1.id,
      entryId: e4.id,
      lineNumber: 1,
      accountId: a1.get("75.2.14")!,
      description: "Serviços de manutenção preventiva de viaturas (75.2.14)",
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
      accountId: a1.get("32.1.2.1")!,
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
      id: DEMO_IDS.taskC1_1,
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      documentId: docNov2.id,
      title: "Validar possível duplicado da FT-FORN 912 e lançar despesa",
      description: "Confirmar com o cliente se a fatura de energia foi enviada em duplicado.",
      dueDate: "2026-12-18",
      status: "TODO",
      priority: "HIGH",
      assignedToUserId: resolvedTech.id,
      createdBy: resolvedAccountant.id,
    },
    {
      id: DEMO_IDS.taskC1_2,
      workspaceId: ws1.id,
      companyId: c1.id,
      periodId: p1Nov.id,
      title: "Rever e aprovar lançamento #4 (Manutenção de frota)",
      description: "Conferir conta de fornecimentos e serviços de terceiros antes de publicar.",
      dueDate: "2026-12-16",
      status: "IN_PROGRESS",
      priority: "MEDIUM",
      assignedToUserId: resolvedAccountant.id,
      createdBy: resolvedTech.id,
    },
  ]);

  // Empresa Demo 2: Benguela Serviços Técnicos, Lda.
  const { comp: c2, accMap: a2, jMap: j2 } = await setupCompanyBase({
    id: DEMO_IDS.company2,
    companySeq: 2,
    name: "Benguela Serviços Técnicos, Lda. (Demo)",
    nif: "5401000022",
    notes: "Dados fictícios de demonstração — manutenção industrial em Benguela.",
  });

  const [p2Nov] = await db
    .insert(accountingPeriods)
    .values({
      id: DEMO_IDS.periodC2Nov,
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
      id: DEMO_IDS.docC2Nov1,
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
      assignedToUserId: resolvedTech.id,
      notes: "Extrato de Novembro recebido.",
      createdBy: resolvedTech.id,
    })
    .returning();

  const [eC2] = await db
    .insert(journalEntries)
    .values({
      id: DEMO_IDS.entryC2_1,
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
      createdBy: resolvedAccountant.id,
      postedBy: resolvedAccountant.id,
      postedAt: new Date("2026-11-06T12:00:00Z"),
    })
    .returning();

  await db.insert(journalEntryLines).values([
    {
      workspaceId: ws1.id,
      companyId: c2.id,
      entryId: eC2.id,
      lineNumber: 1,
      accountId: a2.get("43.1.1")!,
      description: "Recebimento pronto pagamento via banco (43.1.1)",
      lineDate: "2026-11-06",
      debitMinor: 950_000_00,
      creditMinor: 0,
    },
    {
      workspaceId: ws1.id,
      companyId: c2.id,
      entryId: eC2.id,
      lineNumber: 2,
      accountId: a2.get("62.1.1")!,
      description: "Serviços técnicos prestados (PGC 62.1.1)",
      lineDate: "2026-11-06",
      debitMinor: 0,
      creditMinor: 950_000_00,
    },
  ]);

  await db.insert(tasks).values({
    id: DEMO_IDS.taskC2_1,
    workspaceId: ws1.id,
    companyId: c2.id,
    periodId: p2Nov.id,
    documentId: docC2.id,
    title: "Conciliar extrato bancário de Novembro 2026",
    description: "Registar comissões bancárias e confirmar saldo final em bancos.",
    dueDate: "2026-12-20",
    status: "TODO",
    priority: "MEDIUM",
    assignedToUserId: resolvedTech.id,
    createdBy: resolvedAccountant.id,
  });

  // Registos de auditoria iniciais (demonstrativos)
  await recordAudit(db, {
    workspaceId: ws1.id,
    companyId: c1.id,
    actorUserId: resolvedAccountant.id,
    actorName: resolvedAccountant.name,
    action: "PERIOD_CLOSED",
    entityType: "period",
    entityId: p1Oct.id,
    summary: 'Período "Outubro 2026" de Kwanza Logística, Lda. (Demo) fechado após revisão.',
  });

  await recordAudit(db, {
    workspaceId: ws1.id,
    companyId: c1.id,
    actorUserId: resolvedTech.id,
    actorName: resolvedTech.name,
    action: "ENTRY_SUBMITTED",
    entityType: "journal_entry",
    entityId: e4.id,
    summary: "Lançamento #4 (425 500,00 Kz) submetido para aprovação do contabilista.",
  });

  // 2. Segundo Escritório Completamente Isolado (para testes e prova de separação multi-tenant)
  const [ws2] = await db
    .insert(workspaces)
    .values({
      id: DEMO_IDS.wsOther,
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
      id: DEMO_IDS.userOther,
      email: "outro@somaqui.demo",
      name: "Carlos Mukendi",
      passwordHash: demoPasswordHash,
      isActive: true,
    })
    .onConflictDoNothing()
    .returning();

  const resolvedOther =
    otherUser ??
    (
      await db
        .select()
        .from(users)
        .where(eq(users.email, "outro@somaqui.demo"))
        .limit(1)
    )[0];

  await db.insert(workspaceMembers).values({
    workspaceId: ws2.id,
    userId: resolvedOther.id,
    role: "ADMIN",
    allCompanies: true,
  });

  await db.insert(companies).values({
    id: DEMO_IDS.companyOther,
    workspaceId: ws2.id,
    name: "Namibe Comércio Geral, Lda. (Demo Isolado)",
    nif: "5409999900",
    defaultCurrency: "AOA",
    status: "ACTIVE",
    notes: "Empresa pertencente a outro escritório — invisível para Kwanza & Rigor.",
    isDemo: true,
    createdBy: resolvedOther.id,
  });
}

/**
 * Remove exclusivamente os escritórios marcados como demonstração (`is_demo = true`)
 * e os utilizadores demo que não pertençam a nenhum escritório operacional real.
 */
export async function clearDemoData(db: AppDb): Promise<number> {
  return db.transaction(async (tx) => {
    // Autoriza explicitamente nesta transacção a eliminação em cascata apenas dos logs de auditoria demo
    await tx.execute(sql`SET LOCAL somaqui.allow_demo_cleanup = 'on'`);

    const deleted = await tx
      .delete(workspaces)
      .where(eq(workspaces.isDemo, true))
      .returning({ id: workspaces.id });

    for (const email of DEMO_USER_EMAILS) {
      const [u] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      if (!u) continue;
      const remainingMemberships = await tx
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, u.id))
        .limit(1);
      if (remainingMemberships.length === 0) {
        await tx.delete(users).where(eq(users.id, u.id));
      }
    }

    return deleted.length;
  });
}

/**
 * Repõe o ambiente de demonstração para o estado inicial sem tocar em escritórios reais.
 */
export async function resetDemoData(db: AppDb): Promise<{ removedWorkspaces: number }> {
  const removedWorkspaces = await clearDemoData(db);
  await seedDemoData(db);
  return { removedWorkspaces };
}
