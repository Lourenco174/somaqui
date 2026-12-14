import fs from "fs";
import path from "path";
import { eq, inArray, or, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  auditLogs,
  companies,
  documents,
  journalEntries,
  journalEntryLines,
  sessions,
  tasks,
  users,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { DEMO_IDS } from "@/db/seed-demo";

const KNOWN_DEMO_SLUGS = ["kwanza-rigor-demo", "atlantico-demo"];
const KNOWN_DEMO_WS_IDS: string[] = [DEMO_IDS.wsMain, DEMO_IDS.wsOther];
const KNOWN_DEMO_COMPANY_IDS: string[] = [
  DEMO_IDS.company1,
  DEMO_IDS.company2,
  DEMO_IDS.companyOther,
];
const KNOWN_DEMO_USER_IDS: string[] = [
  DEMO_IDS.userAdmin,
  DEMO_IDS.userAccountant,
  DEMO_IDS.userTech,
  DEMO_IDS.userOther,
];

export interface AmbiguousRecord {
  table: "workspaces" | "companies" | "users";
  id: string;
  label: string;
  reason: string;
}

export interface DemoClassification {
  demoWorkspaceIds: string[];
  demoCompanyIds: string[];
  demoUserIds: string[];
  counts: {
    workspaces: number;
    companies: number;
    users: number;
    accounts: number;
    periods: number;
    documents: number;
    tasks: number;
    entries: number;
    sessions: number;
    auditLogs: number;
  };
  ambiguousRecords: AmbiguousRecord[];
}

/**
 * Classifica de forma estrita e conservadora os registos inequivocamente de demonstração.
 * Se encontrar qualquer registo ambíguo (ex.: nome/slug contém "demo" mas is_demo = false,
 * ou utilizador @somaqui.demo associado a escritório real), reporta em `ambiguousRecords`
 * para que a limpeza pare imediatamente e peça confirmação ao proprietário.
 */
export async function classifyDemoData(db: AppDb): Promise<DemoClassification> {
  const [allWorkspaces, allCompanies, allUsers, allMembers] = await Promise.all([
    db.select().from(workspaces),
    db.select().from(companies),
    db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        isActive: users.isActive,
      })
      .from(users),
    db.select().from(workspaceMembers),
  ]);

  const demoWorkspaceSet = new Set<string>();
  const ambiguousRecords: AmbiguousRecord[] = [];

  for (const ws of allWorkspaces) {
    const isExplicitDemo =
      ws.isDemo ||
      KNOWN_DEMO_WS_IDS.includes(ws.id) ||
      KNOWN_DEMO_SLUGS.includes(ws.slug.toLowerCase()) ||
      ws.name === "Kwanza & Rigor — Contabilidade (Demo)";

    if (isExplicitDemo) {
      demoWorkspaceSet.add(ws.id);
    } else if (/demo|fict[ií]c|exemplo/i.test(`${ws.name} ${ws.slug}`)) {
      ambiguousRecords.push({
        table: "workspaces",
        id: ws.id,
        label: `${ws.name} (${ws.slug})`,
        reason: "Marcado com is_demo=false mas contém termo 'demo/fictício/exemplo' no nome ou slug.",
      });
    }
  }

  const demoCompanySet = new Set<string>();
  for (const c of allCompanies) {
    const isExplicitDemo =
      c.isDemo ||
      demoWorkspaceSet.has(c.workspaceId) ||
      KNOWN_DEMO_COMPANY_IDS.includes(c.id);

    if (isExplicitDemo) {
      demoCompanySet.add(c.id);
    } else if (/demo|fict[ií]c/i.test(c.name)) {
      ambiguousRecords.push({
        table: "companies",
        id: c.id,
        label: `${c.name} (NIF ${c.nif})`,
        reason: "Empresa com is_demo=false em escritório real mas cujo nome sugere dados demo.",
      });
    }
  }

  // Verificar utilizadores @somaqui.demo / DEMO_IDS
  const userWorkspaces = new Map<string, string[]>();
  for (const m of allMembers) {
    const arr = userWorkspaces.get(m.userId) ?? [];
    arr.push(m.workspaceId);
    userWorkspaces.set(m.userId, arr);
  }

  const demoUserSet = new Set<string>();
  for (const u of allUsers) {
    const emailLower = u.email.toLowerCase();
    const isExplicitDemoUser =
      emailLower.endsWith("@somaqui.demo") || KNOWN_DEMO_USER_IDS.includes(u.id);
    const wsIds = userWorkspaces.get(u.id) ?? [];
    const belongsToRealWorkspace = wsIds.some((wid) => !demoWorkspaceSet.has(wid));

    if (isExplicitDemoUser) {
      if (belongsToRealWorkspace) {
        ambiguousRecords.push({
          table: "users",
          id: u.id,
          label: `${u.name} <${u.email}>`,
          reason:
            "Utilizador @somaqui.demo também pertence a um escritório real (is_demo=false). Requer revisão manual.",
        });
      } else {
        demoUserSet.add(u.id);
      }
    } else if (/demo/i.test(emailLower) && !belongsToRealWorkspace && wsIds.length > 0) {
      ambiguousRecords.push({
        table: "users",
        id: u.id,
        label: `${u.name} <${u.email}>`,
        reason: "E-mail contém 'demo' mas não usa o domínio @somaqui.demo.",
      });
    }
  }

  const demoWorkspaceIds = Array.from(demoWorkspaceSet);
  const demoCompanyIds = Array.from(demoCompanySet);
  const demoUserIds = Array.from(demoUserSet);

  const countWhereWs = async (table: any, col: any) => {
    if (demoWorkspaceIds.length === 0) return 0;
    const rows = await db
      .select({ c: sql<number>`COUNT(*)` })
      .from(table)
      .where(inArray(col, demoWorkspaceIds));
    return Number(rows[0]?.c ?? 0);
  };

  let sessionCount = 0;
  if (demoWorkspaceIds.length > 0 || demoUserIds.length > 0) {
    const conds = [];
    if (demoWorkspaceIds.length > 0) {
      conds.push(inArray(sessions.activeWorkspaceId, demoWorkspaceIds));
    }
    if (demoUserIds.length > 0) {
      conds.push(inArray(sessions.userId, demoUserIds));
    }
    const sRows = await db
      .select({ c: sql<number>`COUNT(*)` })
      .from(sessions)
      .where(conds.length === 1 ? conds[0] : or(...conds));
    sessionCount = Number(sRows[0]?.c ?? 0);
  }

  const [accCount, perCount, docCount, taskCount, entryCount, auditCount] = await Promise.all([
    countWhereWs(accounts, accounts.workspaceId),
    countWhereWs(accountingPeriods, accountingPeriods.workspaceId),
    countWhereWs(documents, documents.workspaceId),
    countWhereWs(tasks, tasks.workspaceId),
    countWhereWs(journalEntries, journalEntries.workspaceId),
    countWhereWs(auditLogs, auditLogs.workspaceId),
  ]);

  return {
    demoWorkspaceIds,
    demoCompanyIds,
    demoUserIds,
    counts: {
      workspaces: demoWorkspaceIds.length,
      companies: demoCompanyIds.length,
      users: demoUserIds.length,
      accounts: accCount,
      periods: perCount,
      documents: docCount,
      tasks: taskCount,
      entries: entryCount,
      sessions: sessionCount,
      auditLogs: auditCount,
    },
    ambiguousRecords,
  };
}

/**
 * Executa pré-visualização (dry-run) ou limpeza controlada em transacção única
 * exclusivamente dos registos classificados como demo, com backup prévio restrito
 * (sem passwordHash nem tokens) e verificação pós-limpeza.
 * Nunca executa DROP DATABASE nem TRUNCATE.
 */
export async function executeSafeDemoCleanup(
  db: AppDb,
  opts: { apply: boolean; backupDir?: string }
) {
  const classification = await classifyDemoData(db);

  if (classification.ambiguousRecords.length > 0) {
    return {
      applied: false as const,
      abortedForAmbiguity: true as const,
      classification,
      backupPath: null as string | null,
      postCheck: null,
    };
  }

  let backupPath: string | null = null;
  if (
    opts.backupDir &&
    (classification.demoWorkspaceIds.length > 0 || classification.demoUserIds.length > 0)
  ) {
    fs.mkdirSync(opts.backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    backupPath = path.join(opts.backupDir, `demo-cleanup-backup-${stamp}.json`);

    const wsIds = classification.demoWorkspaceIds;
    const uIds = classification.demoUserIds;

    const snapshot = {
      exportedAt: new Date().toISOString(),
      classification: classification.counts,
      workspaces:
        wsIds.length > 0
          ? await db.select().from(workspaces).where(inArray(workspaces.id, wsIds))
          : [],
      users:
        uIds.length > 0
          ? await db
              .select({
                id: users.id,
                email: users.email,
                name: users.name,
                isActive: users.isActive,
                createdAt: users.createdAt,
              })
              .from(users)
              .where(inArray(users.id, uIds))
          : [],
      companies:
        wsIds.length > 0
          ? await db.select().from(companies).where(inArray(companies.workspaceId, wsIds))
          : [],
      periods:
        wsIds.length > 0
          ? await db
              .select()
              .from(accountingPeriods)
              .where(inArray(accountingPeriods.workspaceId, wsIds))
          : [],
      documents:
        wsIds.length > 0
          ? await db.select().from(documents).where(inArray(documents.workspaceId, wsIds))
          : [],
      tasks:
        wsIds.length > 0
          ? await db.select().from(tasks).where(inArray(tasks.workspaceId, wsIds))
          : [],
      entries:
        wsIds.length > 0
          ? await db
              .select()
              .from(journalEntries)
              .where(inArray(journalEntries.workspaceId, wsIds))
          : [],
      entryLines:
        wsIds.length > 0
          ? await db
              .select()
              .from(journalEntryLines)
              .where(inArray(journalEntryLines.workspaceId, wsIds))
          : [],
      auditLogs:
        wsIds.length > 0
          ? await db.select().from(auditLogs).where(inArray(auditLogs.workspaceId, wsIds))
          : [],
    };

    fs.writeFileSync(backupPath, JSON.stringify(snapshot, null, 2), {
      encoding: "utf-8",
      mode: 0o600,
    });
  }

  if (!opts.apply) {
    return {
      applied: false as const,
      abortedForAmbiguity: false as const,
      classification,
      backupPath,
      postCheck: null,
    };
  }

  await db.transaction(async (tx) => {
    // Permite ao trigger append-only de audit_logs autorizar a remoção estritamente controlada
    // dos logs pertencentes aos workspaces demo dentro desta transacção.
    await tx.execute(sql`SET LOCAL somaqui.allow_demo_cleanup = 'on'`);

    if (classification.demoWorkspaceIds.length > 0) {
      await tx
        .delete(sessions)
        .where(inArray(sessions.activeWorkspaceId, classification.demoWorkspaceIds));
      // Cascade limpa companies, accounts, periods, journals, documents, tasks, entries, lines, memberships, audit_logs
      await tx
        .delete(workspaces)
        .where(inArray(workspaces.id, classification.demoWorkspaceIds));
    }

    if (classification.demoCompanyIds.length > 0) {
      // Caso alguma empresa marcada is_demo=true existisse fora dos demoWorkspaceIds
      await tx
        .delete(companies)
        .where(inArray(companies.id, classification.demoCompanyIds));
    }

    if (classification.demoUserIds.length > 0) {
      await tx.delete(sessions).where(inArray(sessions.userId, classification.demoUserIds));
      await tx.delete(users).where(inArray(users.id, classification.demoUserIds));
    }
  });

  // Verificação pós-limpeza obrigatória
  const [remWs, remComp, remUsers, remSessions] = await Promise.all([
    db
      .select({ c: sql<number>`COUNT(*)` })
      .from(workspaces)
      .where(eq(workspaces.isDemo, true)),
    db
      .select({ c: sql<number>`COUNT(*)` })
      .from(companies)
      .where(eq(companies.isDemo, true)),
    db
      .select({ c: sql<number>`COUNT(*)` })
      .from(users)
      .where(sql`LOWER(${users.email}) LIKE '%@somaqui.demo'`),
    db
      .select({ c: sql<number>`COUNT(*)` })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(sql`LOWER(${users.email}) LIKE '%@somaqui.demo'`),
  ]);

  const postCheck = {
    remainingDemoWorkspaces: Number(remWs[0]?.c ?? 0),
    remainingDemoCompanies: Number(remComp[0]?.c ?? 0),
    remainingDemoEmailUsers: Number(remUsers[0]?.c ?? 0),
    remainingDemoSessions: Number(remSessions[0]?.c ?? 0),
    clean:
      Number(remWs[0]?.c ?? 0) === 0 &&
      Number(remComp[0]?.c ?? 0) === 0 &&
      Number(remUsers[0]?.c ?? 0) === 0 &&
      Number(remSessions[0]?.c ?? 0) === 0,
  };

  return {
    applied: true as const,
    abortedForAmbiguity: false as const,
    classification,
    backupPath,
    postCheck,
  };
}
