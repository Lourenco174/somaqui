import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountImportBatches,
  accounts,
  chartVersionAccounts,
  chartVersions,
  companies,
  companyChartMigrations,
  entryTemplates,
  journalEntryLines,
} from "@/db/schema";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import {
  comparePgcCodes,
  getOfficialPgcDataset,
  inferAccountHierarchy,
  LEGACY_STARTER_TO_PGC_MAP,
  PGC_DEFAULT_VERSION_CODE,
} from "@/lib/pgc-catalog";
import {
  ACCOUNT_TYPE_VALUES,
  NORMAL_BALANCE_VALUES,
  POSTING_POLICY_VALUES,
  type AccountType,
  type NormalBalance,
  type PostingPolicy,
} from "@/lib/validation";
import { recordAudit } from "./audit";

const INSERT_CHUNK_SIZE = 150;

/**
 * Garante que a versão oficial do PGC Angolano (Decreto n.º 82/01 + IVA Dec. Pres. n.º 180/19)
 * está carregada de forma idempotente nas tabelas `chart_versions` e `chart_version_accounts`.
 */
export async function ensureOfficialPgcCatalog(db: AppDb): Promise<{
  id: string;
  code: string;
  name: string;
  totalAccounts: number;
}> {
  const dataset = getOfficialPgcDataset();
  const [existing] = await db
    .select()
    .from(chartVersions)
    .where(eq(chartVersions.code, dataset.versionCode))
    .limit(1);

  let versionId = existing?.id;

  if (!versionId) {
    const [inserted] = await db
      .insert(chartVersions)
      .values({
        code: dataset.versionCode,
        name: dataset.name,
        countryCode: dataset.countryCode,
        scope: dataset.scope,
        sourceDiploma: dataset.sourceDiploma,
        sourceUrl: dataset.sourceUrl,
        sourceChecksum: dataset.sourceTextSha256,
        consultedAt: dataset.consultedAt,
        effectiveDate: dataset.effectiveDate,
        validationStatus: dataset.validationStatus,
        isOfficial: true,
        includesClass9: false,
        metadataJson: {
          sourceHtmlSha256: dataset.sourceHtmlSha256,
          secondarySourceUrl: dataset.secondarySourceUrl,
          secondarySourceStatus: dataset.secondarySourceStatus,
          excludedSectors: dataset.excludedSectors,
          excludedDiplomas: dataset.excludedDiplomas,
          classCounts: dataset.classCounts,
          levelCounts: dataset.levelCounts,
          exceptionCount: dataset.exceptionCount,
          exceptionsRequiringReview: dataset.exceptions.filter((e) => e.requiresAccountantReview)
            .length,
        },
      })
      .onConflictDoNothing()
      .returning({ id: chartVersions.id });

    if (inserted?.id) {
      versionId = inserted.id;
    } else {
      const [refetched] = await db
        .select({ id: chartVersions.id })
        .from(chartVersions)
        .where(eq(chartVersions.code, dataset.versionCode))
        .limit(1);
      versionId = refetched.id;
    }
  }

  const countRows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(chartVersionAccounts)
    .where(eq(chartVersionAccounts.chartVersionId, versionId));

  const currentCount = Number(countRows[0]?.count ?? 0);
  if (currentCount < dataset.accounts.length) {
    for (let i = 0; i < dataset.accounts.length; i += INSERT_CHUNK_SIZE) {
      const chunk = dataset.accounts.slice(i, i + INSERT_CHUNK_SIZE);
      await db
        .insert(chartVersionAccounts)
        .values(
          chunk.map((a) => ({
            chartVersionId: versionId!,
            code: a.code,
            name: a.name,
            classCode: a.classCode,
            level: a.level,
            parentCode: a.parentCode,
            type: a.type,
            normalBalance: a.normalBalance,
            isGroupCandidate: a.isGroupCandidate,
            isIvaExtension: a.isIvaExtension,
            sourceDiploma: a.sourceDiploma,
            sourceSection: a.sourceSection,
            sourceLine: a.sourceLine,
            hasSourceException: a.hasSourceException,
            sourceExceptionNote: a.sourceExceptionNote,
            notes: a.notes,
          }))
        )
        .onConflictDoNothing();
    }
  }

  return {
    id: versionId,
    code: dataset.versionCode,
    name: dataset.name,
    totalAccounts: dataset.accounts.length,
  };
}

export async function listChartVersions(db: AppDb) {
  await ensureOfficialPgcCatalog(db);
  const versions = await db
    .select()
    .from(chartVersions)
    .orderBy(desc(chartVersions.createdAt));

  const counts = await db
    .select({
      chartVersionId: chartVersionAccounts.chartVersionId,
      total: sql<number>`COUNT(*)`,
    })
    .from(chartVersionAccounts)
    .groupBy(chartVersionAccounts.chartVersionId);

  const countMap = new Map(counts.map((c) => [c.chartVersionId, Number(c.total)]));
  return versions.map((v) => ({
    ...v,
    accountCount: countMap.get(v.id) ?? 0,
  }));
}

/**
 * Instancia as contas oficiais da versão PGC seleccionada numa empresa recém-criada.
 * As contas oficiais são marcadas com `isOfficial = true`, `validationStatus = 'PENDING_VALIDATION'`
 * e `postingPolicyValidated = false` para revisão do contabilista antes de bloquear contas de agregação.
 */
export async function seedCompanyChartFromVersion(
  db: AppDb,
  params: {
    workspaceId: string;
    companyId: string;
    versionCode?: string;
  }
): Promise<{ chartVersionId: string; versionCode: string; insertedCount: number }> {
  await ensureOfficialPgcCatalog(db);
  const targetCode = params.versionCode?.trim() || PGC_DEFAULT_VERSION_CODE;

  const [version] = await db
    .select()
    .from(chartVersions)
    .where(eq(chartVersions.code, targetCode))
    .limit(1);

  if (!version) {
    throw new NotFoundError(`Versão do plano de contas "${targetCode}" não encontrada.`);
  }

  const catalogRows = await db
    .select()
    .from(chartVersionAccounts)
    .where(eq(chartVersionAccounts.chartVersionId, version.id));

  let insertedCount = 0;
  for (let i = 0; i < catalogRows.length; i += INSERT_CHUNK_SIZE) {
    const chunk = catalogRows.slice(i, i + INSERT_CHUNK_SIZE);
    const res = await db
      .insert(accounts)
      .values(
        chunk.map((a) => ({
          workspaceId: params.workspaceId,
          companyId: params.companyId,
          chartVersionId: version.id,
          code: a.code,
          name: a.name,
          classCode: a.classCode,
          level: a.level,
          type: a.type,
          normalBalance: a.normalBalance,
          parentCode: a.parentCode,
          isOfficial: true,
          postingPolicy: a.isGroupCandidate ? "AGGREGATION" : "POSTABLE",
          postingPolicyValidated: false,
          sourceReference: `${a.sourceDiploma} · ${a.sourceSection}${a.sourceLine ? ` (L${a.sourceLine})` : ""}`,
          isActive: true,
          validationStatus: "PENDING_VALIDATION",
          notes: a.sourceExceptionNote ? `${a.notes} [Revisão fonte: ${a.sourceExceptionNote}]` : a.notes,
        }))
      )
      .onConflictDoNothing()
      .returning({ id: accounts.id });
    insertedCount += res.length;
  }

  await db
    .update(companies)
    .set({ chartVersionId: version.id, updatedAt: new Date() })
    .where(
      and(eq(companies.id, params.companyId), eq(companies.workspaceId, params.workspaceId))
    );

  return { chartVersionId: version.id, versionCode: version.code, insertedCount };
}

export interface ChartMigrationPreview {
  companyId: string;
  currentVersionCode: string | null;
  targetVersionCode: string;
  targetVersionName: string;
  targetSourceDiploma: string;
  targetSourceChecksum: string;
  targetValidationStatus: string;
  existingAccountCount: number;
  accountsToAddCount: number;
  mappedLegacyAccounts: Array<{
    oldAccountId: string;
    oldCode: string;
    oldName: string;
    targetCode: string;
    targetName: string;
    rationale: string;
    entryLineCount: number;
  }>;
  unmappedNonOfficialAccounts: Array<{
    accountId: string;
    code: string;
    name: string;
    entryLineCount: number;
  }>;
  requiresExplicitConfirmationForUsedAccounts: boolean;
}

/**
 * Pré-visualiza ou aplica uma migração explícita e auditável do plano de contas de uma empresa
 * para uma versão oficial do PGC Angolano, preservando a integridade referencial de lançamentos históricos.
 */
export async function previewOrApplyCompanyChartMigration(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  input: {
    targetVersionCode?: string;
    mode: "preview" | "apply";
    customMapping?: Record<string, string>;
    confirmRenameInUse?: boolean;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "migrar a versão do plano de contas");
  const company = await assertCompanyAccess(db, ctx, companyId);
  await ensureOfficialPgcCatalog(db);

  const targetCode = input.targetVersionCode?.trim() || PGC_DEFAULT_VERSION_CODE;
  const [targetVersion] = await db
    .select()
    .from(chartVersions)
    .where(eq(chartVersions.code, targetCode))
    .limit(1);

  if (!targetVersion) {
    throw new NotFoundError(`Versão PGC "${targetCode}" não encontrada.`);
  }

  const [companyFull] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, company.id))
    .limit(1);

  let currentVersionCode: string | null = null;
  if (companyFull?.chartVersionId) {
    const [curVer] = await db
      .select({ code: chartVersions.code })
      .from(chartVersions)
      .where(eq(chartVersions.id, companyFull.chartVersionId))
      .limit(1);
    currentVersionCode = curVer?.code ?? null;
  }

  const [catalogRows, existingAccounts, lineUsageRows] = await Promise.all([
    db
      .select()
      .from(chartVersionAccounts)
      .where(eq(chartVersionAccounts.chartVersionId, targetVersion.id)),
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, company.id))),
    db
      .select({
        accountId: journalEntryLines.accountId,
        count: sql<number>`COUNT(*)`,
      })
      .from(journalEntryLines)
      .where(
        and(
          eq(journalEntryLines.workspaceId, ctx.workspace.id),
          eq(journalEntryLines.companyId, company.id)
        )
      )
      .groupBy(journalEntryLines.accountId),
  ]);

  const usageMap = new Map(lineUsageRows.map((u) => [u.accountId, Number(u.count)]));
  const catalogByCode = new Map(catalogRows.map((c) => [c.code, c]));
  const existingByCode = new Map(existingAccounts.map((a) => [a.code, a]));

  const accountsToAdd = catalogRows.filter((c) => !existingByCode.has(c.code));

  const mappedLegacyAccounts: ChartMigrationPreview["mappedLegacyAccounts"] = [];
  const unmappedNonOfficialAccounts: ChartMigrationPreview["unmappedNonOfficialAccounts"] = [];

  for (const acc of existingAccounts) {
    if (catalogByCode.has(acc.code)) continue;
    const customTarget = input.customMapping?.[acc.code]?.trim();
    const defaultMapping = LEGACY_STARTER_TO_PGC_MAP[acc.code];
    const resolvedTargetCode = customTarget || defaultMapping?.targetCode;

    if (resolvedTargetCode && catalogByCode.has(resolvedTargetCode)) {
      const targetRow = catalogByCode.get(resolvedTargetCode)!;
      mappedLegacyAccounts.push({
        oldAccountId: acc.id,
        oldCode: acc.code,
        oldName: acc.name,
        targetCode: resolvedTargetCode,
        targetName: targetRow.name,
        rationale:
          customTarget
            ? "Mapeamento explícito definido pelo contabilista."
            : defaultMapping.rationale,
        entryLineCount: usageMap.get(acc.id) ?? 0,
      });
    } else {
      unmappedNonOfficialAccounts.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        entryLineCount: usageMap.get(acc.id) ?? 0,
      });
    }
  }

  const requiresExplicitConfirmationForUsedAccounts = mappedLegacyAccounts.some(
    (m) => m.entryLineCount > 0
  );

  const preview: ChartMigrationPreview = {
    companyId: company.id,
    currentVersionCode,
    targetVersionCode: targetVersion.code,
    targetVersionName: targetVersion.name,
    targetSourceDiploma: targetVersion.sourceDiploma,
    targetSourceChecksum: targetVersion.sourceChecksum,
    targetValidationStatus: targetVersion.validationStatus,
    existingAccountCount: existingAccounts.length,
    accountsToAddCount: accountsToAdd.length,
    mappedLegacyAccounts,
    unmappedNonOfficialAccounts,
    requiresExplicitConfirmationForUsedAccounts,
  };

  if (input.mode === "preview") {
    return { applied: false as const, preview };
  }

  if (requiresExplicitConfirmationForUsedAccounts && !input.confirmRenameInUse) {
    throw new ConflictError(
      "Existem contas antigas já movimentadas em lançamentos. Confirme explicitamente a conversão (confirmRenameInUse: true) após rever o mapa de conversão."
    );
  }

  const migrationResult = await db.transaction(async (tx) => {
    const txDb = tx as unknown as AppDb;

    // 1. Inserir todas as contas oficiais da nova versão que ainda não existam
    for (let i = 0; i < accountsToAdd.length; i += INSERT_CHUNK_SIZE) {
      const chunk = accountsToAdd.slice(i, i + INSERT_CHUNK_SIZE);
      await tx
        .insert(accounts)
        .values(
          chunk.map((a) => ({
            workspaceId: ctx.workspace.id,
            companyId: company.id,
            chartVersionId: targetVersion.id,
            code: a.code,
            name: a.name,
            classCode: a.classCode,
            level: a.level,
            type: a.type,
            normalBalance: a.normalBalance,
            parentCode: a.parentCode,
            isOfficial: true,
            postingPolicy: a.isGroupCandidate ? "AGGREGATION" : "POSTABLE",
            postingPolicyValidated: false,
            sourceReference: `${a.sourceDiploma} · ${a.sourceSection}${a.sourceLine ? ` (L${a.sourceLine})` : ""}`,
            isActive: true,
            validationStatus: "PENDING_VALIDATION",
            notes: a.sourceExceptionNote
              ? `${a.notes} [Revisão fonte: ${a.sourceExceptionNote}]`
              : a.notes,
          }))
        )
        .onConflictDoNothing();
    }

    // Recarregar mapa completo de códigos -> IDs na empresa
    const refreshedAccounts = await tx
      .select({ id: accounts.id, code: accounts.code })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, company.id)));
    const codeToId = new Map(refreshedAccounts.map((a) => [a.code, a.id]));

    // 2. Re-apontar linhas de lançamentos e modelos de lançamento das contas antigas mapeadas
    let remappedLinesCount = 0;
    const oldToNewId = new Map<string, string>();
    for (const m of mappedLegacyAccounts) {
      const newAccountId = codeToId.get(m.targetCode);
      if (!newAccountId) continue;
      oldToNewId.set(m.oldAccountId, newAccountId);

      const moved = await tx
        .update(journalEntryLines)
        .set({ accountId: newAccountId })
        .where(
          and(
            eq(journalEntryLines.workspaceId, ctx.workspace.id),
            eq(journalEntryLines.companyId, company.id),
            eq(journalEntryLines.accountId, m.oldAccountId)
          )
        )
        .returning({ id: journalEntryLines.id });
      remappedLinesCount += moved.length;
    }

    // Re-apontar modelos de lançamento (entry_templates.lines_json)
    if (oldToNewId.size > 0) {
      const tpls = await tx
        .select()
        .from(entryTemplates)
        .where(
          and(
            eq(entryTemplates.workspaceId, ctx.workspace.id),
            eq(entryTemplates.companyId, company.id)
          )
        );
      for (const tpl of tpls) {
        const lines = Array.isArray(tpl.linesJson) ? (tpl.linesJson as Array<Record<string, unknown>>) : [];
        let changed = false;
        const nextLines = lines.map((l) => {
          const aid = typeof l.accountId === "string" ? l.accountId : "";
          const replacement = oldToNewId.get(aid);
          if (replacement) {
            changed = true;
            return { ...l, accountId: replacement };
          }
          return l;
        });
        if (changed) {
          await tx
            .update(entryTemplates)
            .set({ linesJson: nextLines })
            .where(eq(entryTemplates.id, tpl.id));
        }
      }

      // Desactivar e remover códigos legados migrados que já ficaram sem linhas associadas
      const migratedOldIds = mappedLegacyAccounts.map((m) => m.oldAccountId);
      if (migratedOldIds.length > 0) {
        await tx
          .delete(accounts)
          .where(
            and(
              eq(accounts.workspaceId, ctx.workspace.id),
              eq(accounts.companyId, company.id),
              inArray(accounts.id, migratedOldIds)
            )
          );
      }
    }

    // 3. Actualizar referência da versão PGC na empresa
    await tx
      .update(companies)
      .set({ chartVersionId: targetVersion.id, updatedAt: new Date() })
      .where(eq(companies.id, company.id));

    const [migrationRow] = await tx
      .insert(companyChartMigrations)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: company.id,
        fromVersionCode: currentVersionCode,
        toVersionCode: targetVersion.code,
        mappingJson: mappedLegacyAccounts,
        diffJson: {
          addedOfficialAccounts: accountsToAdd.length,
          migratedLegacyAccounts: mappedLegacyAccounts.length,
          remappedJournalLines: remappedLinesCount,
          preservedCustomAccounts: unmappedNonOfficialAccounts.length,
        },
        status: "APPLIED",
        approvedBy: ctx.user.id,
      })
      .returning();

    await recordAudit(txDb, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "CHART_VERSION_MIGRATED",
      entityType: "company",
      entityId: company.id,
      summary: `Plano de contas migrado para ${targetVersion.code} (${accountsToAdd.length} conta(s) oficiais adicionadas, ${mappedLegacyAccounts.length} conta(s) legadas convertidas, ${remappedLinesCount} linha(s) de lançamento preservadas).`,
      before: { chartVersionCode: currentVersionCode, existingAccountCount: existingAccounts.length },
      after: {
        chartVersionCode: targetVersion.code,
        migrationId: migrationRow.id,
        remappedLinesCount,
      },
    });

    return {
      migrationId: migrationRow.id,
      addedOfficialAccounts: accountsToAdd.length,
      migratedLegacyAccounts: mappedLegacyAccounts.length,
      remappedLinesCount,
    };
  });

  return { applied: true as const, preview, result: migrationResult };
}

// ============================================================================
// IMPORTAÇÃO CSV / XLSX DE PLANO PRÓPRIO COM PRÉ-VISUALIZAÇÃO, CONFLITOS E ROLLBACK
// ============================================================================

export interface ParsedChartRow {
  rowNumber: number;
  code: string;
  name: string;
  type: AccountType;
  normalBalance: NormalBalance;
  parentCode: string | null;
  postingPolicy: PostingPolicy;
  notes: string;
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function mapTypeValue(raw: string, code: string): AccountType {
  const v = raw.trim().toUpperCase();
  if ((ACCOUNT_TYPE_VALUES as readonly string[]).includes(v)) return v as AccountType;
  if (v.startsWith("ACT") || v.startsWith("ATI")) return "ASSET";
  if (v.startsWith("PAS") || v.startsWith("LIAB")) return "LIABILITY";
  if (v.startsWith("CAP") || v.startsWith("EQU")) return "EQUITY";
  if (v.startsWith("PRO") || v.startsWith("REV") || v.startsWith("REND")) return "REVENUE";
  if (v.startsWith("CUS") || v.startsWith("GAS") || v.startsWith("EXP")) return "EXPENSE";
  if (v.startsWith("RES")) return "RESULT";
  if (v.startsWith("MIS") || v.startsWith("MIX")) return "MIXED";

  // Inferência conservadora pela classe PGC se a coluna estiver vazia
  const cls = code[0];
  if (cls === "1" || cls === "2" || cls === "4") return "ASSET";
  if (cls === "5") return "EQUITY";
  if (cls === "6") return "REVENUE";
  if (cls === "7") return "EXPENSE";
  if (cls === "8") return "RESULT";
  return "MIXED";
}

function mapNormalBalanceValue(raw: string, type: AccountType): NormalBalance {
  const v = raw.trim().toUpperCase();
  if ((NORMAL_BALANCE_VALUES as readonly string[]).includes(v)) return v as NormalBalance;
  if (v.startsWith("DEV") || v === "D") return "DEBIT";
  if (v.startsWith("CRE") || v === "C") return "CREDIT";
  if (v.startsWith("MIS") || v.startsWith("MIX")) return "MIXED";
  if (type === "ASSET" || type === "EXPENSE") return "DEBIT";
  if (type === "LIABILITY" || type === "EQUITY" || type === "REVENUE") return "CREDIT";
  return "MIXED";
}

function mapPostingPolicyValue(raw: string): PostingPolicy {
  const v = raw.trim().toUpperCase();
  if ((POSTING_POLICY_VALUES as readonly string[]).includes(v)) return v as PostingPolicy;
  if (v.includes("AGREG") || v.includes("GRUPO") || v.includes("NAO") || v === "FALSE" || v === "0") {
    return "AGGREGATION";
  }
  if (v.includes("MOV") || v.includes("LANC") || v === "TRUE" || v === "1" || v === "SIM") {
    return "POSTABLE";
  }
  return "UNVALIDATED";
}

export async function parseChartImportBuffer(
  buffer: Buffer,
  fileName: string
): Promise<{ rows: ParsedChartRow[]; parseErrors: Array<{ rowNumber: number; message: string }> }> {
  const lower = fileName.toLowerCase();
  let matrix: string[][] = [];

  if (lower.endsWith(".xlsx")) {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.worksheets[0];
    if (!sheet) {
      throw new ValidationError("O ficheiro XLSX não contém nenhuma folha de cálculo.");
    }
    sheet.eachRow((row) => {
      const vals: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        vals[colNumber - 1] = String(cell.text ?? cell.value ?? "").trim();
      });
      matrix.push(vals);
    });
  } else {
    const text = buffer.toString("utf-8").replace(/^\uFEFF/, "");
    const rawLines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (rawLines.length === 0) {
      throw new ValidationError("O ficheiro CSV está vazio.");
    }
    const firstLine = rawLines[0];
    const delimiter =
      (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
    matrix = rawLines.map((line) => splitCsvLine(line, delimiter));
  }

  if (matrix.length < 2) {
    throw new ValidationError(
      "O ficheiro deve conter uma linha de cabeçalho e pelo menos uma conta."
    );
  }

  const headers = matrix[0].map((h) => normalizeHeaderKey(h || ""));
  const findCol = (candidates: string[]) =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const codeCol = findCol(["codigo", "code", "conta", "numero"]);
  const nameCol = findCol(["designacao", "nome", "name", "descricao", "titulo"]);
  const typeCol = findCol(["tipo", "type", "natureza_conta", "elemento"]);
  const balanceCol = findCol(["saldo", "normal_balance", "natureza", "debito_credito"]);
  const parentCol = findCol(["pai", "parent", "parent_code", "conta_pai"]);
  const policyCol = findCol(["movimentavel", "posting_policy", "lancavel", "agregacao"]);
  const notesCol = findCol(["notas", "notes", "observacoes"]);

  if (codeCol < 0 || nameCol < 0) {
    throw new ValidationError(
      'Cabeçalhos obrigatórios não encontrados. Inclua pelo menos as colunas "codigo" e "designacao" (ou "code" e "name").'
    );
  }

  const rows: ParsedChartRow[] = [];
  const parseErrors: Array<{ rowNumber: number; message: string }> = [];

  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i];
    const rowNumber = i + 1;
    const code = (r[codeCol] ?? "").trim();
    const name = (r[nameCol] ?? "").trim();
    if (!code && !name) continue;

    if (!code || !/^[0-9A-Za-z.\-]+$/.test(code)) {
      parseErrors.push({
        rowNumber,
        message: `Código inválido "${code}". Use apenas números, letras, pontos ou hífen.`,
      });
      continue;
    }
    if (name.length < 2) {
      parseErrors.push({
        rowNumber,
        message: `Designação demasiado curta para a conta "${code}".`,
      });
      continue;
    }

    const type = mapTypeValue(typeCol >= 0 ? (r[typeCol] ?? "") : "", code);
    const normalBalance = mapNormalBalanceValue(
      balanceCol >= 0 ? (r[balanceCol] ?? "") : "",
      type
    );
    const rawParent = parentCol >= 0 ? (r[parentCol] ?? "").trim() : "";
    const parentCode = rawParent || inferAccountHierarchy(code).parentCode;
    const postingPolicy = mapPostingPolicyValue(policyCol >= 0 ? (r[policyCol] ?? "") : "");
    const notes = notesCol >= 0 ? (r[notesCol] ?? "").trim() : "";

    rows.push({
      rowNumber,
      code,
      name,
      type,
      normalBalance,
      parentCode,
      postingPolicy,
      notes,
    });
  }

  return { rows, parseErrors };
}

export async function previewOrApplyAccountImport(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  params: {
    fileName: string;
    rows: ParsedChartRow[];
    parseErrors?: Array<{ rowNumber: number; message: string }>;
    mode: "preview" | "apply";
    conflictMode: "skip" | "update_non_official" | "fail";
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "importar plano de contas");
  const company = await assertCompanyAccess(db, ctx, companyId);

  const [existingAccounts, companyFull] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, company.id))),
    db.select().from(companies).where(eq(companies.id, company.id)).limit(1),
  ]);

  let chartVersionMeta: {
    code: string;
    name: string;
    sourceDiploma: string;
    validationStatus: string;
  } | null = null;
  if (companyFull[0]?.chartVersionId) {
    const [cv] = await db
      .select({
        code: chartVersions.code,
        name: chartVersions.name,
        sourceDiploma: chartVersions.sourceDiploma,
        validationStatus: chartVersions.validationStatus,
      })
      .from(chartVersions)
      .where(eq(chartVersions.id, companyFull[0].chartVersionId))
      .limit(1);
    chartVersionMeta = cv ?? null;
  }

  const existingByCode = new Map(existingAccounts.map((a) => [a.code, a]));
  const seenInFile = new Set<string>();
  const errors: Array<{ rowNumber: number; code: string; message: string }> = [
    ...(params.parseErrors ?? []).map((e) => ({
      rowNumber: e.rowNumber,
      code: "",
      message: e.message,
    })),
  ];

  const toCreate: ParsedChartRow[] = [];
  const toUpdate: Array<{ row: ParsedChartRow; existing: (typeof existingAccounts)[number] }> = [];
  const conflicts: Array<{
    rowNumber: number;
    code: string;
    existingName: string;
    incomingName: string;
    isOfficial: boolean;
    action: "SKIP" | "UPDATE" | "ERROR";
  }> = [];

  for (const row of params.rows) {
    if (seenInFile.has(row.code)) {
      errors.push({
        rowNumber: row.rowNumber,
        code: row.code,
        message: `Código duplicado no ficheiro de importação ("${row.code}").`,
      });
      continue;
    }
    seenInFile.add(row.code);

    const existing = existingByCode.get(row.code);
    if (existing) {
      if (existing.isOfficial) {
        // Nunca sobrescrever silenciosamente uma conta oficial do PGC
        conflicts.push({
          rowNumber: row.rowNumber,
          code: row.code,
          existingName: existing.name,
          incomingName: row.name,
          isOfficial: true,
          action: params.conflictMode === "fail" ? "ERROR" : "SKIP",
        });
        if (params.conflictMode === "fail") {
          errors.push({
            rowNumber: row.rowNumber,
            code: row.code,
            message: `A conta oficial PGC "${row.code}" não pode ser substituída por importação externa.`,
          });
        }
        continue;
      }

      if (params.conflictMode === "fail") {
        conflicts.push({
          rowNumber: row.rowNumber,
          code: row.code,
          existingName: existing.name,
          incomingName: row.name,
          isOfficial: false,
          action: "ERROR",
        });
        errors.push({
          rowNumber: row.rowNumber,
          code: row.code,
          message: `A conta "${row.code}" já existe nesta empresa.`,
        });
      } else if (params.conflictMode === "update_non_official") {
        conflicts.push({
          rowNumber: row.rowNumber,
          code: row.code,
          existingName: existing.name,
          incomingName: row.name,
          isOfficial: false,
          action: "UPDATE",
        });
        toUpdate.push({ row, existing });
      } else {
        conflicts.push({
          rowNumber: row.rowNumber,
          code: row.code,
          existingName: existing.name,
          incomingName: row.name,
          isOfficial: false,
          action: "SKIP",
        });
      }
      continue;
    }

    toCreate.push(row);
  }

  // Verificar hierarquia de pais considerando contas existentes + novas
  const knownCodes = new Set([
    ...existingAccounts.map((a) => a.code),
    ...toCreate.map((r) => r.code),
  ]);
  const hierarchyWarnings: Array<{ rowNumber: number; code: string; expectedParent: string }> = [];
  for (const row of toCreate) {
    if (row.parentCode && !knownCodes.has(row.parentCode)) {
      hierarchyWarnings.push({
        rowNumber: row.rowNumber,
        code: row.code,
        expectedParent: row.parentCode,
      });
    }
  }

  const preview = {
    companyId: company.id,
    chartVersion: chartVersionMeta,
    fileName: params.fileName,
    conflictMode: params.conflictMode,
    totalRows: params.rows.length,
    toCreateCount: toCreate.length,
    toUpdateCount: toUpdate.length,
    skippedCount: conflicts.filter((c) => c.action === "SKIP").length,
    errorCount: errors.length,
    errors,
    conflicts,
    hierarchyWarnings,
    sampleRows: toCreate.slice(0, 25),
  };

  if (params.mode === "preview") {
    return { applied: false as const, preview };
  }

  if (errors.length > 0) {
    throw new ValidationError(
      `Importação bloqueada: existem ${errors.length} erro(s) de validação. Corrija o ficheiro ou ajuste a resolução de conflitos.`,
      { errors: errors.slice(0, 20) }
    );
  }

  const batchResult = await db.transaction(async (tx) => {
    const txDb = tx as unknown as AppDb;
    const createdIds: string[] = [];
    const updatedSnapshots: Array<{
      id: string;
      code: string;
      before: {
        name: string;
        type: string;
        normalBalance: string;
        postingPolicy: string;
        notes: string;
      };
    }> = [];

    for (const row of toCreate) {
      const h = inferAccountHierarchy(row.code);
      const [inserted] = await tx
        .insert(accounts)
        .values({
          workspaceId: ctx.workspace.id,
          companyId: company.id,
          chartVersionId: null,
          code: row.code,
          name: row.name,
          classCode: h.classCode,
          level: h.level,
          type: row.type,
          normalBalance: row.normalBalance,
          parentCode: row.parentCode,
          isOfficial: false,
          postingPolicy: row.postingPolicy,
          postingPolicyValidated: false,
          sourceReference: `Importação interna (${params.fileName})`,
          isActive: true,
          validationStatus: "PENDING_VALIDATION",
          notes: row.notes || `Importada de ${params.fileName} — por validar.`,
        })
        .returning({ id: accounts.id });
      createdIds.push(inserted.id);
    }

    for (const { row, existing } of toUpdate) {
      updatedSnapshots.push({
        id: existing.id,
        code: existing.code,
        before: {
          name: existing.name,
          type: existing.type,
          normalBalance: existing.normalBalance,
          postingPolicy: existing.postingPolicy,
          notes: existing.notes,
        },
      });
      await tx
        .update(accounts)
        .set({
          name: row.name,
          type: row.type,
          normalBalance: row.normalBalance,
          postingPolicy: row.postingPolicy,
          notes: row.notes || existing.notes,
        })
        .where(eq(accounts.id, existing.id));
    }

    const [batch] = await tx
      .insert(accountImportBatches)
      .values({
        workspaceId: ctx.workspace.id,
        companyId: company.id,
        fileName: params.fileName,
        conflictMode: params.conflictMode,
        createdAccountIdsJson: createdIds,
        updatedSnapshotsJson: updatedSnapshots,
        summaryJson: {
          created: createdIds.length,
          updated: updatedSnapshots.length,
          skipped: preview.skippedCount,
        },
        status: "APPLIED",
        createdBy: ctx.user.id,
      })
      .returning();

    await recordAudit(txDb, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "CHART_IMPORT_APPLIED",
      entityType: "account_import_batch",
      entityId: batch.id,
      summary: `Importação de plano próprio (${params.fileName}): ${createdIds.length} criada(s), ${updatedSnapshots.length} actualizada(s), ${preview.skippedCount} ignorada(s).`,
      after: batch.summaryJson,
    });

    return batch;
  });

  return { applied: true as const, preview, batch: batchResult };
}

export async function rollbackAccountImportBatch(
  db: AppDb,
  ctx: AuthContext,
  companyId: string,
  batchId: string
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "reverter uma importação de plano de contas");
  const company = await assertCompanyAccess(db, ctx, companyId);

  const [batch] = await db
    .select()
    .from(accountImportBatches)
    .where(
      and(
        eq(accountImportBatches.id, batchId),
        eq(accountImportBatches.companyId, company.id),
        eq(accountImportBatches.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);

  if (!batch) {
    throw new NotFoundError("Lote de importação não encontrado.");
  }
  if (batch.status === "ROLLED_BACK") {
    throw new ConflictError("Este lote de importação já foi revertido anteriormente.");
  }

  const createdIds = Array.isArray(batch.createdAccountIdsJson)
    ? (batch.createdAccountIdsJson as string[])
    : [];
  const updatedSnapshots = Array.isArray(batch.updatedSnapshotsJson)
    ? (batch.updatedSnapshotsJson as Array<{
        id: string;
        code: string;
        before: {
          name: string;
          type: string;
          normalBalance: string;
          postingPolicy: string;
          notes: string;
        };
      }>)
    : [];

  // Impedir rollback se alguma conta criada já recebeu lançamentos
  if (createdIds.length > 0) {
    const used = await db
      .select({ accountId: journalEntryLines.accountId })
      .from(journalEntryLines)
      .where(
        and(
          eq(journalEntryLines.workspaceId, ctx.workspace.id),
          eq(journalEntryLines.companyId, company.id),
          inArray(journalEntryLines.accountId, createdIds)
        )
      )
      .limit(1);
    if (used.length > 0) {
      throw new ConflictError(
        "Não é possível reverter esta importação porque uma ou mais contas criadas já possuem lançamentos contabilísticos."
      );
    }
  }

  const reverted = await db.transaction(async (tx) => {
    const txDb = tx as unknown as AppDb;

    if (createdIds.length > 0) {
      await tx
        .delete(accounts)
        .where(
          and(
            eq(accounts.workspaceId, ctx.workspace.id),
            eq(accounts.companyId, company.id),
            inArray(accounts.id, createdIds)
          )
        );
    }

    for (const snap of updatedSnapshots) {
      await tx
        .update(accounts)
        .set({
          name: snap.before.name,
          type: snap.before.type,
          normalBalance: snap.before.normalBalance,
          postingPolicy: snap.before.postingPolicy,
          notes: snap.before.notes,
        })
        .where(and(eq(accounts.id, snap.id), eq(accounts.companyId, company.id)));
    }

    const [updatedBatch] = await tx
      .update(accountImportBatches)
      .set({
        status: "ROLLED_BACK",
        rolledBackBy: ctx.user.id,
        rolledBackAt: new Date(),
      })
      .where(eq(accountImportBatches.id, batch.id))
      .returning();

    await recordAudit(txDb, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "CHART_IMPORT_ROLLED_BACK",
      entityType: "account_import_batch",
      entityId: batch.id,
      summary: `Importação "${batch.fileName}" revertida (${createdIds.length} conta(s) removidas, ${updatedSnapshots.length} restaurada(s)).`,
    });

    return updatedBatch;
  });

  return reverted;
}

export async function listImportBatches(db: AppDb, ctx: AuthContext, companyId: string) {
  await assertCompanyAccess(db, ctx, companyId);
  return db
    .select()
    .from(accountImportBatches)
    .where(
      and(
        eq(accountImportBatches.workspaceId, ctx.workspace.id),
        eq(accountImportBatches.companyId, companyId)
      )
    )
    .orderBy(desc(accountImportBatches.createdAt))
    .limit(20);
}

export async function exportCompanyChartReport(
  db: AppDb,
  ctx: AuthContext,
  companyId: string
) {
  const company = await assertCompanyAccess(db, ctx, companyId);
  const [companyRow] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, company.id))
    .limit(1);

  let chartVersion = null;
  if (companyRow?.chartVersionId) {
    const [cv] = await db
      .select()
      .from(chartVersions)
      .where(eq(chartVersions.id, companyRow.chartVersionId))
      .limit(1);
    chartVersion = cv ?? null;
  }

  const rows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, company.id)))
    .orderBy(asc(accounts.code));

  rows.sort((a, b) => comparePgcCodes(a.code, b.code));

  return {
    exportedAt: new Date().toISOString(),
    company: {
      id: company.id,
      name: company.name,
      nif: company.nif,
      sectorRegime: companyRow?.sectorRegime ?? "COMMERCIAL_PGC",
    },
    chartVersion: chartVersion
      ? {
          code: chartVersion.code,
          name: chartVersion.name,
          sourceDiploma: chartVersion.sourceDiploma,
          sourceChecksum: chartVersion.sourceChecksum,
          consultedAt: chartVersion.consultedAt,
          validationStatus: chartVersion.validationStatus,
        }
      : null,
    totalAccounts: rows.length,
    officialAccounts: rows.filter((r) => r.isOfficial).length,
    extensionAccounts: rows.filter((r) => !r.isOfficial).length,
    validatedAccounts: rows.filter((r) => r.validationStatus === "VALIDATED").length,
    accounts: rows,
  };
}

export function formatChartExportCsv(
  report: Awaited<ReturnType<typeof exportCompanyChartReport>>
): string {
  const escape = (v: unknown) => {
    const s = String(v ?? "");
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    "codigo",
    "designacao",
    "classe",
    "nivel",
    "conta_pai",
    "tipo",
    "natureza_saldo",
    "origem_oficial",
    "politica_movimentacao",
    "politica_validada",
    "estado_validacao",
    "activa",
    "referencia_fonte",
    "notas",
  ].join(";");

  const lines = report.accounts.map((a) =>
    [
      a.code,
      a.name,
      a.classCode,
      a.level,
      a.parentCode ?? "",
      a.type,
      a.normalBalance,
      a.isOfficial ? "OFICIAL_PGC" : "EXTENSAO_INTERNA",
      a.postingPolicy,
      a.postingPolicyValidated ? "SIM" : "NAO",
      a.validationStatus,
      a.isActive ? "SIM" : "NAO",
      a.sourceReference,
      a.notes,
    ]
      .map(escape)
      .join(";")
  );

  return `\uFEFF${header}\n${lines.join("\n")}\n`;
}
