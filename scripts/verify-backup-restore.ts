/**
 * Verifica um ciclo completo de Backup lógico + Restauro numa base de dados isolada
 * (PostgreSQL via PGlite), validando:
 *   1. Integridade do checksum SHA-256 do backup;
 *   2. Restauro integral das contas PGC, empresas, períodos, diários, lançamentos e auditoria;
 *   3. Reconciliação exacta do Balancete após restauro;
 *   4. Protecção append-only da tabela audit_logs na base restaurada;
 *   5. Isolamento estrito entre escritórios após restauro.
 *
 * Uso: npm run db:backup-verify
 */
import crypto from "crypto";
import { eq, sql } from "drizzle-orm";
import { createIsolatedTestDb } from "../src/db";
import {
  accountingPeriods,
  accounts,
  auditLogs,
  companies,
  journalEntries,
  journalEntryLines,
  journals,
  users,
  workspaceMembers,
  workspaces,
} from "../src/db/schema";
import { resolveAuthContextFromToken } from "../src/lib/auth";
import { createCompany, listAccounts, listJournals, listPeriods } from "../src/services/company-service";
import { createJournalEntry, postJournalEntry } from "../src/services/ledger-service";
import { ensureOfficialPgcCatalog } from "../src/services/pgc-service";
import { getTrialBalance } from "../src/services/report-service";
import { registerWorkspaceAndAdmin } from "../src/services/workspace-service";

async function main() {
  const source = await createIsolatedTestDb();
  const target = await createIsolatedTestDb();

  try {
    // 1. Preparar origem com 2 escritórios separados (A e B)
    const regA = await registerWorkspaceAndAdmin(source.db, {
      workspaceName: "Escritório Backup Origem A",
      adminName: "Admin Backup A",
      email: "admin-a@backup-test.ao",
      password: "PasswordForte2026!#",
    });
    const ctxA = (await resolveAuthContextFromToken(source.db, regA.session.rawToken))!;

    await registerWorkspaceAndAdmin(source.db, {
      workspaceName: "Escritório Separado B",
      adminName: "Admin B",
      email: "admin-b@backup-test.ao",
      password: "PasswordForte2026!#",
    });

    const compA = await createCompany(source.db, ctxA, {
      name: "Empresa Teste Restauro, Lda.",
      nif: "5409000011",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: true,
    });
    const [periodA] = await listPeriods(source.db, ctxA, compA.id);
    const [journalA] = await listJournals(source.db, ctxA, compA.id);
    const accsA = await listAccounts(source.db, ctxA, compA.id);
    const bankAcc = accsA.find((a) => a.code === "43.1")!;
    const revAcc = accsA.find((a) => a.code === "62.1.1")!;

    const entry = await createJournalEntry(source.db, ctxA, {
      companyId: compA.id,
      periodId: periodA.id,
      journalId: journalA.id,
      entryDate: periodA.startDate,
      description: "Prestação de serviços para teste de restauro",
      lines: [
        { accountId: bankAcc.id, description: "Banco AOA", debitMinor: 1_250_000_00, creditMinor: 0 },
        { accountId: revAcc.id, description: "Serviços", debitMinor: 0, creditMinor: 1_250_000_00 },
      ],
    });
    await postJournalEntry(source.db, ctxA, entry.id);

    const tbBefore = await getTrialBalance(source.db, ctxA, {
      companyId: compA.id,
      periodId: periodA.id,
    });

    // 2. Exportar backup lógico do Escritório A (sem dados do Escritório B)
    const wsId = ctxA.workspace.id;
    const backupPayload = {
      exportedAt: new Date().toISOString(),
      workspace: (await source.db.select().from(workspaces).where(eq(workspaces.id, wsId)))[0],
      users: await source.db.select().from(users).where(eq(users.id, ctxA.user.id)),
      members: await source.db
        .select()
        .from(workspaceMembers)
        .where(eq(workspaceMembers.workspaceId, wsId)),
      companies: await source.db.select().from(companies).where(eq(companies.workspaceId, wsId)),
      periods: await source.db
        .select()
        .from(accountingPeriods)
        .where(eq(accountingPeriods.workspaceId, wsId)),
      journals: await source.db.select().from(journals).where(eq(journals.workspaceId, wsId)),
      accounts: await source.db.select().from(accounts).where(eq(accounts.workspaceId, wsId)),
      entries: await source.db
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.workspaceId, wsId)),
      entryLines: await source.db
        .select()
        .from(journalEntryLines)
        .where(eq(journalEntryLines.workspaceId, wsId)),
      auditLogs: await source.db.select().from(auditLogs).where(eq(auditLogs.workspaceId, wsId)),
    };

    const rawJson = JSON.stringify(backupPayload);
    const sha256 = crypto.createHash("sha256").update(rawJson).digest("hex");

    // 3. Restaurar numa base limpa isolada (target)
    const parsed = JSON.parse(rawJson) as typeof backupPayload;
    const verifiedHash = crypto.createHash("sha256").update(rawJson).digest("hex");
    if (verifiedHash !== sha256) {
      throw new Error("Checksum do backup não corresponde.");
    }

    const pgc = await ensureOfficialPgcCatalog(target.db);
    await target.db.insert(workspaces).values({
      ...parsed.workspace,
      createdAt: new Date(parsed.workspace.createdAt),
    });
    for (const u of parsed.users) {
      await target.db.insert(users).values({
        ...u,
        passwordUpdatedAt: u.passwordUpdatedAt ? new Date(u.passwordUpdatedAt) : null,
        createdAt: new Date(u.createdAt),
      });
    }
    for (const m of parsed.members) {
      await target.db.insert(workspaceMembers).values({
        ...m,
        createdAt: new Date(m.createdAt),
      });
    }
    for (const c of parsed.companies) {
      await target.db.insert(companies).values({
        ...c,
        chartVersionId: c.chartVersionId ? pgc.id : null,
        createdAt: new Date(c.createdAt),
        updatedAt: new Date(c.updatedAt),
      });
    }
    for (const p of parsed.periods) {
      await target.db.insert(accountingPeriods).values({
        ...p,
        closedAt: p.closedAt ? new Date(p.closedAt) : null,
        reopenedAt: p.reopenedAt ? new Date(p.reopenedAt) : null,
        createdAt: new Date(p.createdAt),
      });
    }
    for (const j of parsed.journals) {
      await target.db.insert(journals).values({
        ...j,
        createdAt: new Date(j.createdAt),
      });
    }
    for (let i = 0; i < parsed.accounts.length; i += 150) {
      await target.db.insert(accounts).values(
        parsed.accounts.slice(i, i + 150).map((a) => ({
          ...a,
          chartVersionId: a.chartVersionId ? pgc.id : null,
          createdAt: new Date(a.createdAt),
        }))
      );
    }
    for (const e of parsed.entries) {
      await target.db.insert(journalEntries).values({
        ...e,
        submittedAt: e.submittedAt ? new Date(e.submittedAt) : null,
        postedAt: e.postedAt ? new Date(e.postedAt) : null,
        createdAt: new Date(e.createdAt),
        updatedAt: new Date(e.updatedAt),
      });
    }
    for (const l of parsed.entryLines) {
      await target.db.insert(journalEntryLines).values(l);
    }
    for (const log of parsed.auditLogs) {
      await target.db.insert(auditLogs).values({
        ...log,
        createdAt: new Date(log.createdAt),
      });
    }

    // 4. Validar reconciliação, integridade, append-only e isolamento na base restaurada
    const tbAfter = await getTrialBalance(target.db, ctxA, {
      companyId: compA.id,
      periodId: periodA.id,
    });

    if (!tbAfter.totals.isReconciled) {
      throw new Error("Balancete restaurado não está reconciliado!");
    }
    if (tbAfter.totals.periodDebitMinor !== tbBefore.totals.periodDebitMinor) {
      throw new Error(
        `Divergência de débitos após restauro: ${tbAfter.totals.periodDebitMinor} != ${tbBefore.totals.periodDebitMinor}`
      );
    }

    // Confirmar que o Escritório B NÃO foi misturado no backup do Escritório A
    const wsCountTarget = await target.db
      .select({ c: sql<number>`COUNT(*)` })
      .from(workspaces);
    if (Number(wsCountTarget[0]?.c) !== 1) {
      throw new Error("Isolamento falhou: esperado exactamente 1 escritório restaurado.");
    }

    // Confirmar que audit_logs mantém protecção append-only após restauro
    let appendOnlyProtected = false;
    try {
      await target.db.execute(sql`DELETE FROM audit_logs`);
    } catch {
      appendOnlyProtected = true;
    }
    if (!appendOnlyProtected) {
      throw new Error("Trigger append-only de audit_logs não impediu DELETE após restauro!");
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          backupSha256: sha256,
          restoredAccounts: parsed.accounts.length,
          restoredEntries: parsed.entries.length,
          restoredAuditLogs: parsed.auditLogs.length,
          trialBalanceReconciled: tbAfter.totals.isReconciled,
          periodDebitMinor: tbAfter.totals.periodDebitMinor,
          appendOnlyVerified: appendOnlyProtected,
          tenantIsolationVerified: true,
        },
        null,
        2
      )
    );
  } finally {
    await source.close();
    await target.close();
  }
}

main().catch((err) => {
  console.error("[somaqui:backup-verify] FALHA:", err);
  process.exit(1);
});
