import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accountingRules,
  accounts,
  bankStatementImports,
  bankStatementLines,
  companies,
  counterparties,
  documentFiles,
  documents,
  fixedAssetDepreciations,
  fixedAssets,
  journalEntries,
  journalEntryLines,
  journals,
  recurringEntryTemplates,
} from "@/db/schema";
import {
  assertActiveLicense,
  assertCompanyAccess,
  assertRole,
  type AuthContext,
} from "@/lib/auth";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { formatKz } from "@/lib/money";
import { generateVatSettlementDraft } from "./angola-fiscal-engine";
import { runMonthlyDepreciationDraft } from "./assets-einvoice-service";
import { recordAudit } from "./audit";
import {
  createRuleFromPostedEntry,
  generateSuggestionsForPeriod,
} from "./automation-service";
import { createDocument } from "./document-task-service";
import type { ExtractedInvoiceFields } from "./document-vault-ocr";
import { createJournalEntry, postJournalEntry } from "./ledger-service";
import { runRecurringTemplatesForPeriod } from "./recurring-service";
import { recordProductivityEvent } from "./telemetry-service";

interface AccountRow {
  id: string;
  code: string;
  name: string;
  classCode: string;
  isActive: boolean;
  postingPolicy: string;
}

interface RuleRow {
  id: string;
  name: string;
  counterpartyPattern: string;
  docTypeFilter: string;
  journalId: string;
  debitAccountId: string;
  creditAccountId: string;
  confidenceScore: number;
  isActive: boolean;
}

export interface InvoiceClassification {
  accountId: string;
  accountCode: string;
  accountName: string;
  source: "RULE" | "ANGOLA_DICTIONARY" | "FALLBACK";
  matchedLabel: string;
  suggestWithholding65: boolean;
}

const ANGOLA_PGCA_KEYWORDS: Array<{
  pattern: RegExp;
  label: string;
  preferredCodes: string[];
  suggestWithholding65?: boolean;
}> = [
  {
    pattern: /\b(?:ende|electricidade|energia\s+el[eé]ctrica|kwh|ilumina[cç][aã]o)\b/i,
    label: "Electricidade / ENDE",
    preferredCodes: ["75.2.12", "75.2.11", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:epal|[aá]gua\s+canalizada|abastecimento\s+de\s+[aá]gua|saneamento)\b/i,
    label: "Água / EPAL",
    preferredCodes: ["75.2.13", "75.2.12", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:unitel|movicel|africell|zap|angola\s*telecom|tv\s*cabo|internet|telecomunica[cç][oõ]es|comunica[cç][oõ]es|fibra|hosting|cloud)\b/i,
    label: "Comunicações / Telecom",
    preferredCodes: ["75.2.21", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:sonangol|pumangol|totalenergies|combust[ií]vel|gas[oó]leo|gasolina|lubrificante|posto\s+de\s+abastecimento)\b/i,
    label: "Combustíveis / Lubrificantes",
    preferredCodes: ["75.2.14", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:consultoria|auditoria|advocacia|jur[ií]dic|contabilidade|honor[aá]rios|assessoria|engenharia|forma[cç][aã]o|servi[cç]os\s+t[eé]cnicos)\b/i,
    label: "Serviços Especializados / Honorários",
    preferredCodes: ["75.2.23", "75.2.19", "75.2"],
    suggestWithholding65: true,
  },
  {
    pattern: /\b(?:renda|arrendamento|aluguer|loca[cç][aã]o\s+de\s+im[oó]vel|condom[ií]nio)\b/i,
    label: "Rendas e Alugueres",
    preferredCodes: ["75.2.19", "75.2.24", "75.2"],
  },
  {
    pattern: /\b(?:seguro|ap[oó]lice|ensa|fidelidade|nossa\s+seguros|global\s+seguros|sanlam|bic\s+seguros)\b/i,
    label: "Seguros",
    preferredCodes: ["75.2.26", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:conserva[cç][aã]o|repara[cç][aã]o|manuten[cç][aã]o|oficina|revis[aã]o\s+viatura|limpeza)\b/i,
    label: "Conservação e Reparação",
    preferredCodes: ["75.2.17", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:papelaria|material\s+de\s+escrit[oó]rio|tinteiro|toner|economato|impress[oõ]es|ncr|sistec)\b/i,
    label: "Material de Escritório",
    preferredCodes: ["75.2.15", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:taag|hotel|hospedagem|viagem|estadia|passagem|bilhete|alojamento|restaurante|refei[cç][aã]o)\b/i,
    label: "Viagens e Estadias",
    preferredCodes: ["75.2.22", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:publicidade|marketing|propaganda|an[uú]ncio|design|branding|meta|google\s+ads)\b/i,
    label: "Publicidade e Marketing",
    preferredCodes: ["75.2.20", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:transporte|frete|log[ií]stica|courier|despacho|alf[aâ]ndega|estiva|dhl|fedex)\b/i,
    label: "Transportes e Fretes",
    preferredCodes: ["75.2.25", "75.2.19", "75.2"],
  },
  {
    pattern: /\b(?:mercadoria|revenda|stock|compra\s+de\s+bens|alimentos|grossista)\b/i,
    label: "Compras / Mercadorias",
    preferredCodes: ["21.2", "71.1", "71.2", "75.2.19"],
  },
  {
    pattern: /\b(?:comiss[aã]o\s+banc[aá]ria|manuten[cç][aã]o\s+conta|despesas\s+banc[aá]rias|multicaixa)\b/i,
    label: "Comissões Bancárias",
    preferredCodes: ["75.2.27", "76.1", "75.2.19"],
  },
];

function isPostable(acc: AccountRow | undefined): acc is AccountRow {
  return Boolean(acc && acc.isActive && acc.postingPolicy !== "AGGREGATION");
}

function findPostableAccountByPriority(
  companyAccounts: AccountRow[],
  preferredCodes: string[]
): AccountRow | null {
  const postable = companyAccounts.filter(isPostable);
  for (const code of preferredCodes) {
    const exact = postable.find((a) => a.code === code);
    if (exact) return exact;
  }
  for (const code of preferredCodes) {
    const prefix = postable.find((a) => a.code.startsWith(`${code}.`));
    if (prefix) return prefix;
  }
  return null;
}

/**
 * Classifica automaticamente a conta PGCA Angola de uma factura de fornecedor/despesa em 3 níveis:
 * 1) Regras aprovadas da empresa (`accounting_rules`)
 * 2) Dicionário semântico angolano (ENDE, EPAL, UNITEL, Sonangol, Consultoria, etc.)
 * 3) Fallback seguro para primeira conta activa e movimentável da Classe 7.
 */
export function classifyAngolanInvoiceAccount(
  companyAccounts: AccountRow[],
  rules: RuleRow[],
  supplierText: string,
  docType = "Fatura"
): InvoiceClassification | null {
  const hay = `${supplierText} ${docType}`.toLowerCase();
  const byId = new Map(companyAccounts.map((a) => [a.id, a]));

  // Nível 1: regras aprovadas da própria empresa
  const matchedRules = rules
    .filter((r) => {
      if (!r.isActive) return false;
      const pat = r.counterpartyPattern.trim().toLowerCase();
      if (!pat || !hay.includes(pat)) return false;
      if (r.docTypeFilter && !docType.toLowerCase().includes(r.docTypeFilter.toLowerCase())) {
        return false;
      }
      return isPostable(byId.get(r.debitAccountId));
    })
    .sort((a, b) => b.confidenceScore - a.confidenceScore);

  if (matchedRules.length > 0) {
    const best = matchedRules[0];
    const acc = byId.get(best.debitAccountId)!;
    const isServiceHint = /\b(?:consultoria|auditoria|advocacia|honor[aá]rios|assessoria|servi[cç]o)\b/i.test(hay);
    return {
      accountId: acc.id,
      accountCode: acc.code,
      accountName: acc.name,
      source: "RULE",
      matchedLabel: `Regra: ${best.name}`,
      suggestWithholding65: isServiceHint,
    };
  }

  // Nível 2: dicionário semântico PGCA Angola
  for (const entry of ANGOLA_PGCA_KEYWORDS) {
    if (entry.pattern.test(supplierText)) {
      const acc = findPostableAccountByPriority(companyAccounts, entry.preferredCodes);
      if (acc) {
        return {
          accountId: acc.id,
          accountCode: acc.code,
          accountName: acc.name,
          source: "ANGOLA_DICTIONARY",
          matchedLabel: entry.label,
          suggestWithholding65: Boolean(entry.suggestWithholding65),
        };
      }
    }
  }

  // Nível 3: fallback seguro (75.2.19 -> 75.2 -> qualquer conta Classe 7 postable)
  const fallback =
    findPostableAccountByPriority(companyAccounts, ["75.2.19", "75.2", "75", "71.1"]) ??
    companyAccounts.find((a) => isPostable(a) && a.classCode === "7") ??
    companyAccounts.find(isPostable) ??
    null;

  if (!fallback) return null;
  return {
    accountId: fallback.id,
    accountCode: fallback.code,
    accountName: fallback.name,
    source: "FALLBACK",
    matchedLabel: "Conta operacional padrão",
    suggestWithholding65: /\b(?:consultoria|auditoria|honor[aá]rios|assessoria|servi[cç]o)\b/i.test(hay),
  };
}

function normalizeDocTypeLabel(rawType: string | null | undefined): string {
  const t = (rawType ?? "").trim().toUpperCase();
  if (t === "NC") return "Nota de Crédito";
  if (t === "REC") return "Recibo";
  if (t === "VD") return "Recibo";
  return "Fatura";
}

function normalizeEntityToken(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface PostVaultFileOverrides {
  supplierName?: string | null;
  supplierNif?: string | null;
  invoiceNumber?: string | null;
  issueDate?: string | null;
  baseMinor?: number | null;
  vatMinor?: number | null;
  vatRatePct?: number | null;
  totalMinor?: number | null;
  expenseAccountId?: string | null;
  applyWithholding65?: boolean;
  journalId?: string | null;
}

export interface PostVaultFileResult {
  fileId: string;
  documentId: string;
  entryId: string;
  entryNumber: number;
  status: string;
  expenseAccountCode: string;
  expenseAccountName: string;
  classificationSource: string;
  baseMinor: number;
  vatMinor: number;
  withholdingMinor: number;
  totalMinor: number;
  netPayableMinor: number;
  alreadyLinked?: boolean;
}

/**
 * Converte automaticamente um ficheiro do Cofre Digital (já lido por OCR/QR) num documento
 * contabilístico + lançamento equilibrado em partidas dobradas (Base + IVA Dedutível - Retenção 6,5% = Fornecedor).
 * 100% idempotente: se o ficheiro já estiver ligado a um documento/lançamento, recusa duplicar.
 */
export async function postVaultFileToAccounting(
  db: AppDb,
  ctx: AuthContext,
  input: {
    fileId: string;
    periodId?: string;
    autoPost?: boolean;
    overrides?: PostVaultFileOverrides;
  }
): Promise<PostVaultFileResult> {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT", "TECHNICIAN"], "gerar lançamento automático a partir do OCR/QR");
  assertActiveLicense(ctx);

  const [fileRow] = await db
    .select()
    .from(documentFiles)
    .where(and(eq(documentFiles.id, input.fileId), eq(documentFiles.workspaceId, ctx.workspace.id)))
    .limit(1);

  if (!fileRow) {
    throw new NotFoundError("Ficheiro não encontrado no arquivo digital.");
  }
  const company = await assertCompanyAccess(db, ctx, fileRow.companyId);

  if (fileRow.documentId) {
    throw new ConflictError("Este ficheiro já foi contabilizado e ligado a um documento existente.");
  }

  const [companyFull] = await db
    .select({ regimeIva: companies.regimeIva })
    .from(companies)
    .where(eq(companies.id, company.id))
    .limit(1);

  const extracted = (fileRow.ocrExtractedJson ?? {}) as Partial<ExtractedInvoiceFields>;
  const ov = input.overrides ?? {};

  const supplierName = (ov.supplierName ?? extracted.supplierName?.value ?? "").trim();
  const supplierNif = (ov.supplierNif ?? extracted.supplierNif?.value ?? "").trim().toUpperCase();
  const invoiceNumber =
    (ov.invoiceNumber ?? extracted.invoiceNumber?.value ?? "").trim() ||
    `OCR-${fileRow.sha256.slice(0, 8).toUpperCase()}`;
  const rawDate = (ov.issueDate ?? extracted.issueDate?.value ?? "").trim();
  const issueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : new Date().toISOString().slice(0, 10);

  let totalMinor = ov.totalMinor ?? extracted.totalMinor?.value ?? null;
  let vatMinor = ov.vatMinor ?? extracted.vatMinor?.value ?? 0;
  let baseMinor = ov.baseMinor ?? extracted.baseMinor?.value ?? null;

  if (totalMinor === null && baseMinor !== null) {
    totalMinor = baseMinor + (vatMinor ?? 0);
  }
  if (totalMinor === null || totalMinor <= 0) {
    throw new ValidationError(
      "O ficheiro ainda não tem um valor total válido extraído pelo OCR/QR. Reveja ou edite os campos antes de contabilizar."
    );
  }

  vatMinor = Math.max(0, Math.round(vatMinor ?? 0));
  if (companyFull?.regimeIva === "EXCLUSAO") {
    // No Regime de Exclusão o IVA suportado não é dedutível e incorpora o custo
    vatMinor = 0;
    baseMinor = totalMinor;
  } else if (baseMinor === null || baseMinor <= 0) {
    baseMinor = Math.max(0, totalMinor - vatMinor);
  } else {
    baseMinor = Math.round(baseMinor);
    // Ajustar arredondamento mínimo ou recusar divergência real > 1 Kz
    const diff = Math.abs(baseMinor + vatMinor - totalMinor);
    if (diff > 100) {
      throw new ValidationError(
        `Divergência aritmética: Base (${formatKz(baseMinor)}) + IVA (${formatKz(vatMinor)}) ≠ Total (${formatKz(totalMinor)}). Corrija antes de lançar.`
      );
    }
    if (diff > 0) {
      totalMinor = baseMinor + vatMinor;
    }
  }

  // Escolhe período aberto compatível com a data do documento (ou último aberto)
  const openPeriods = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.workspaceId, ctx.workspace.id),
        eq(accountingPeriods.companyId, company.id),
        eq(accountingPeriods.status, "OPEN")
      )
    )
    .orderBy(asc(accountingPeriods.startDate));

  let period = input.periodId
    ? openPeriods.find((p) => p.id === input.periodId)
    : openPeriods.find((p) => p.startDate <= issueDate && p.endDate >= issueDate) ??
      openPeriods[openPeriods.length - 1];

  if (!period) {
    throw new ConflictError(
      "Não existe nenhum período contabilístico aberto para esta empresa. Abra ou crie um período em Fechos antes de lançar."
    );
  }

  const safeEntryDate =
    issueDate >= period.startDate && issueDate <= period.endDate ? issueDate : period.endDate;

  const [companyAccounts, activeRules, companyJournals, existingParties] = await Promise.all([
    db
      .select({
        id: accounts.id,
        code: accounts.code,
        name: accounts.name,
        classCode: accounts.classCode,
        isActive: accounts.isActive,
        postingPolicy: accounts.postingPolicy,
      })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, company.id))),
    db
      .select({
        id: accountingRules.id,
        name: accountingRules.name,
        counterpartyPattern: accountingRules.counterpartyPattern,
        docTypeFilter: accountingRules.docTypeFilter,
        journalId: accountingRules.journalId,
        debitAccountId: accountingRules.debitAccountId,
        creditAccountId: accountingRules.creditAccountId,
        confidenceScore: accountingRules.confidenceScore,
        isActive: accountingRules.isActive,
      })
      .from(accountingRules)
      .where(
        and(
          eq(accountingRules.workspaceId, ctx.workspace.id),
          eq(accountingRules.companyId, company.id),
          eq(accountingRules.isActive, true)
        )
      ),
    db
      .select()
      .from(journals)
      .where(and(eq(journals.workspaceId, ctx.workspace.id), eq(journals.companyId, company.id)))
      .orderBy(asc(journals.code)),
    db
      .select({ id: counterparties.id, nif: counterparties.nif, name: counterparties.name })
      .from(counterparties)
      .where(
        and(eq(counterparties.workspaceId, ctx.workspace.id), eq(counterparties.companyId, company.id))
      ),
  ]);

  const journal =
    (ov.journalId ? companyJournals.find((j) => j.id === ov.journalId && j.isActive) : null) ??
    companyJournals.find((j) => j.isActive && /COM|FOR|DIV/i.test(j.code)) ??
    companyJournals.find((j) => j.isActive) ??
    companyJournals[0];

  if (!journal) {
    throw new ValidationError("Esta empresa não tem nenhum diário contabilístico configurado.");
  }

  const docTypeLabel = normalizeDocTypeLabel(extracted.docType?.value);
  const searchHint = `${supplierName} ${supplierNif} ${fileRow.filename} ${extracted.rawTextPreview?.slice(0, 200) ?? ""}`;

  let expenseAcc: AccountRow | null = null;
  let classificationSource = "MANUAL_OVERRIDE";
  let suggestWh = false;

  if (ov.expenseAccountId) {
    const picked = companyAccounts.find((a) => a.id === ov.expenseAccountId);
    if (!isPostable(picked)) {
      throw new ValidationError("A conta de despesa/compra escolhida está inactiva ou é de agregação.");
    }
    expenseAcc = picked;
  } else {
    const cls = classifyAngolanInvoiceAccount(companyAccounts, activeRules, searchHint, docTypeLabel);
    if (!cls) {
      throw new ValidationError("Nenhuma conta movimentável disponível no plano de contas desta empresa.");
    }
    expenseAcc = companyAccounts.find((a) => a.id === cls.accountId) ?? null;
    classificationSource = cls.source;
    suggestWh = cls.suggestWithholding65;
  }

  if (!expenseAcc) {
    throw new ValidationError("Não foi possível determinar a conta de débito.");
  }

  const vatAcc =
    vatMinor > 0
      ? findPostableAccountByPriority(companyAccounts, ["34.5.2.3", "34.5.2.2", "34.5.2.1", "34.5.1.3"])
      : null;

  const supplierAcc = findPostableAccountByPriority(companyAccounts, [
    "32.1.2.1",
    "32.1.2.2",
    "32.1.2",
    "32.1.1",
    "32.1",
    "37.9",
  ]);
  if (!supplierAcc) {
    throw new ValidationError("Não foi encontrada nenhuma conta movimentável de Fornecedores (32.1.x).");
  }

  const effectiveBaseForEntry = vatAcc ? baseMinor : totalMinor;
  const effectiveVatForEntry = vatAcc ? vatMinor : 0;

  const shouldWithhold =
    Boolean(ov.applyWithholding65 ?? false) && effectiveBaseForEntry >= 2_000_000;
  const withholdingAcc = shouldWithhold
    ? findPostableAccountByPriority(companyAccounts, ["34.1.3", "34.1.1", "34.1.2", "34.1"])
    : null;
  const withholdingMinor =
    shouldWithhold && withholdingAcc ? Math.round((effectiveBaseForEntry * 650) / 10_000) : 0;
  const netPayableMinor = totalMinor - withholdingMinor;

  // Associa ou regista fornecedor no cadastro se tiver NIF novo (não bloqueante)
  if (supplierNif && supplierNif.length >= 9) {
    const existsParty = existingParties.find(
      (p) => p.nif.replace(/[^0-9A-Z]/gi, "").toUpperCase() === supplierNif.replace(/[^0-9A-Z]/gi, "").toUpperCase()
    );
    if (!existsParty && supplierName) {
      try {
        await db.insert(counterparties).values({
          workspaceId: ctx.workspace.id,
          companyId: company.id,
          kind: "SUPPLIER",
          code: `F-${supplierNif.slice(-6)}`,
          name: supplierName.slice(0, 120),
          nif: supplierNif,
          accountId: supplierAcc.id,
        });
      } catch {
        // ignora conflito de código único
      }
    }
  }

  const descriptionParts = [
    supplierName || (supplierNif ? `Fornecedor NIF ${supplierNif}` : fileRow.filename),
    invoiceNumber,
  ];
  const fullDescription = `${docTypeLabel} ${descriptionParts.join(" · ")}`.slice(0, 220);

  // 1. Cria documento contabilístico
  const createdDoc = await createDocument(db, ctx, {
    companyId: company.id,
    periodId: period.id,
    docType: docTypeLabel,
    docNumber: invoiceNumber,
    docDate: safeEntryDate,
    description: `${supplierName || fileRow.filename}${supplierNif ? ` (NIF ${supplierNif})` : ""}`.slice(0, 200),
    amountMinor: totalMinor,
    status: "IN_REVIEW",
    notes: `Gerado automaticamente via ${extracted.extractionMethod ?? "OCR"} (confiança ${fileRow.ocrConfidence}%).${
      suggestWh && !shouldWithhold ? " Verifique eventual retenção II 6,5%." : ""
    }`,
  });

  // 2. Constrói linhas equilibradas em cêntimos inteiros
  const lines: Array<{
    accountId: string;
    description: string;
    sourceDocumentId: string;
    debitMinor: number;
    creditMinor: number;
  }> = [
    {
      accountId: expenseAcc.id,
      description: fullDescription,
      sourceDocumentId: createdDoc.id,
      debitMinor: effectiveBaseForEntry,
      creditMinor: 0,
    },
  ];

  if (effectiveVatForEntry > 0 && vatAcc) {
    lines.push({
      accountId: vatAcc.id,
      description: `IVA dedutível${extracted.vatRatePct?.value != null ? ` ${extracted.vatRatePct.value}%` : ""} — ${invoiceNumber}`,
      sourceDocumentId: createdDoc.id,
      debitMinor: effectiveVatForEntry,
      creditMinor: 0,
    });
  }

  if (withholdingMinor > 0 && withholdingAcc) {
    lines.push({
      accountId: withholdingAcc.id,
      description: `Retenção II 6,5% na fonte — ${invoiceNumber}`,
      sourceDocumentId: createdDoc.id,
      debitMinor: 0,
      creditMinor: withholdingMinor,
    });
  }

  lines.push({
    accountId: supplierAcc.id,
    description: `${supplierName || "Fornecedor"} — ${invoiceNumber}`,
    sourceDocumentId: createdDoc.id,
    debitMinor: 0,
    creditMinor: netPayableMinor,
  });

  const entry = await createJournalEntry(db, ctx, {
    companyId: company.id,
    periodId: period.id,
    journalId: journal.id,
    entryDate: safeEntryDate,
    description: `[AUTO_OCR] ${fullDescription}`,
    sourceDocumentId: createdDoc.id,
    lines,
  });

  let finalStatus = entry.status;
  const canAutoPost =
    Boolean(input.autoPost) && (ctx.role === "ADMIN" || ctx.role === "ACCOUNTANT");
  if (canAutoPost) {
    const posted = await postJournalEntry(db, ctx, entry.id);
    finalStatus = posted.status;
    await db
      .update(documents)
      .set({ status: "POSTED", updatedAt: new Date() })
      .where(eq(documents.id, createdDoc.id));
  }

  // 3. Vincula o ficheiro do cofre ao documento criado
  await db
    .update(documentFiles)
    .set({
      documentId: createdDoc.id,
      ocrStatus: canAutoPost ? "POSTED" : "EXTRACTED",
    })
    .where(eq(documentFiles.id, fileRow.id));

  await Promise.all([
    recordAudit(db, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "OCR_AUTO_ENTRY_CREATED",
      entityType: "journal_entry",
      entityId: entry.id,
      summary: `Lançamento #${entry.entryNumber} (${finalStatus}) criado automaticamente a partir de "${fileRow.filename}" → Déb. ${expenseAcc.code} (${formatKz(totalMinor)}).`,
      after: {
        fileId: fileRow.id,
        documentId: createdDoc.id,
        entryId: entry.id,
        expenseAccountCode: expenseAcc.code,
        classificationSource,
        vatMinor: effectiveVatForEntry,
        withholdingMinor,
      },
    }),
    recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      actorUserId: ctx.user.id,
      eventType: "OCR_AUTO_ENTRY_CREATED",
      itemCount: 1,
      metadata: {
        extractionMethod: extracted.extractionMethod ?? "OCR",
        classificationSource,
        autoPosted: canAutoPost,
      },
    }),
  ]);

  return {
    fileId: fileRow.id,
    documentId: createdDoc.id,
    entryId: entry.id,
    entryNumber: entry.entryNumber,
    status: finalStatus,
    expenseAccountCode: expenseAcc.code,
    expenseAccountName: expenseAcc.name,
    classificationSource,
    baseMinor: effectiveBaseForEntry,
    vatMinor: effectiveVatForEntry,
    withholdingMinor,
    totalMinor,
    netPayableMinor,
  };
}

/**
 * Contabiliza em lote todos os ficheiros OCR/QR válidos do cofre (confiança >= 70%,
 * total > 0, sem divergência aritmética, sem duplicado semântico e ainda sem documentId).
 */
export async function postAllValidVaultFiles(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId?: string; autoPost?: boolean }
) {
  await assertCompanyAccess(db, ctx, params.companyId);
  const candidates = await db
    .select()
    .from(documentFiles)
    .where(
      and(
        eq(documentFiles.workspaceId, ctx.workspace.id),
        eq(documentFiles.companyId, params.companyId),
        isNull(documentFiles.documentId)
      )
    )
    .orderBy(asc(documentFiles.createdAt));

  const created: PostVaultFileResult[] = [];
  const skipped: Array<{ fileId: string; filename: string; reason: string }> = [];

  for (const f of candidates) {
    const ex = (f.ocrExtractedJson ?? {}) as Partial<ExtractedInvoiceFields>;
    if (f.semanticDuplicateReason) {
      skipped.push({ fileId: f.id, filename: f.filename, reason: "Possível duplicado semântico — reveja manualmente." });
      continue;
    }
    if (ex.arithmeticMismatch) {
      skipped.push({ fileId: f.id, filename: f.filename, reason: "Divergência aritmética Base+IVA≠Total." });
      continue;
    }
    if ((f.ocrConfidence ?? 0) < 70 || !ex.totalMinor?.value || ex.totalMinor.value <= 0) {
      skipped.push({ fileId: f.id, filename: f.filename, reason: "Confiança OCR/QR insuficiente (< 70%) ou sem total." });
      continue;
    }

    try {
      const res = await postVaultFileToAccounting(db, ctx, {
        fileId: f.id,
        periodId: params.periodId,
        autoPost: params.autoPost,
      });
      created.push(res);
    } catch (err) {
      skipped.push({
        fileId: f.id,
        filename: f.filename,
        reason: err instanceof Error ? err.message : "Erro ao lançar ficheiro.",
      });
    }
  }

  return {
    createdCount: created.length,
    skippedCount: skipped.length,
    created,
    skipped,
  };
}

/**
 * Aprende regras contabilísticas reutilizáveis exclusivamente a partir de lançamentos
 * já aprovados e publicados (`POSTED`) pelo contabilista.
 */
export async function autoLearnAccountingRules(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "aprender regras automáticas");
  await assertCompanyAccess(db, ctx, params.companyId);

  const [postedEntries, existingRules, allLines, companyAccounts] = await Promise.all([
    db
      .select()
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, params.companyId),
          eq(journalEntries.status, "POSTED")
        )
      )
      .orderBy(desc(journalEntries.entryDate))
      .limit(250),
    db
      .select({ counterpartyPattern: accountingRules.counterpartyPattern })
      .from(accountingRules)
      .where(
        and(
          eq(accountingRules.workspaceId, ctx.workspace.id),
          eq(accountingRules.companyId, params.companyId)
        )
      ),
    db
      .select({
        entryId: journalEntryLines.entryId,
        accountId: journalEntryLines.accountId,
        debitMinor: journalEntryLines.debitMinor,
        creditMinor: journalEntryLines.creditMinor,
      })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, params.companyId),
          eq(journalEntries.status, "POSTED")
        )
      ),
    db
      .select({ id: accounts.id, classCode: accounts.classCode, code: accounts.code })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, params.companyId))),
  ]);

  const knownPatterns = new Set(existingRules.map((r) => r.counterpartyPattern.trim().toLowerCase()));
  const accMap = new Map(companyAccounts.map((a) => [a.id, a]));
  const linesByEntry = new Map<string, typeof allLines>();
  for (const l of allLines) {
    const arr = linesByEntry.get(l.entryId) ?? [];
    arr.push(l);
    linesByEntry.set(l.entryId, arr);
  }

  const learned: Array<{ ruleId: string; pattern: string; name: string }> = [];

  for (const entry of postedEntries) {
    if (
      entry.description.startsWith("[APURAMENTO_") ||
      entry.description.startsWith("[AMORTIZ") ||
      entry.description.startsWith("[TRANSF_")
    ) {
      continue;
    }
    const eLines = linesByEntry.get(entry.id) ?? [];
    const debitLine = eLines.find((l) => {
      const a = accMap.get(l.accountId);
      return Number(l.debitMinor) > 0 && a && (a.classCode === "7" || a.code.startsWith("21"));
    });
    const creditLine = eLines.find((l) => Number(l.creditMinor) > 0);
    if (!debitLine || !creditLine) continue;

    // Extrai nome do fornecedor/conceito limpo (sem prefixos [AUTO_OCR] nem números FT)
    const stripped = entry.description
      .replace(/^\[[^\]]+\]\s*/, "")
      .replace(/\b(?:FT|FR|FA|NC|ND|VD|REC)\s*[A-Z0-9\/-]+\b/gi, "")
      .replace(/\b(?:Fatura|Factura|Recibo|Pagamento|Compra)\b/gi, "")
      .replace(/·.*/g, "")
      .replace(/—.*/g, "");
    const tokens = normalizeEntityToken(stripped)
      .split(" ")
      .filter((t) => t.length >= 4 && !/^\d+$/.test(t));
    if (tokens.length === 0) continue;

    const pattern = tokens.slice(0, 2).join(" ");
    const normKey = pattern.toLowerCase();
    if (knownPatterns.has(normKey)) continue;

    try {
      const rule = await createRuleFromPostedEntry(db, ctx, {
        entryId: entry.id,
        name: `Auto: ${pattern}`,
        counterpartyPattern: pattern,
      });
      knownPatterns.add(normKey);
      learned.push({ ruleId: rule.id, pattern, name: rule.name });
      if (learned.length >= 20) break;
    } catch {
      // ignora erro isolado
    }
  }

  return { learnedCount: learned.length, learned };
}

/**
 * Gera automaticamente rascunhos contabilísticos equilibrados para comissões bancárias e
 * Imposto de Selo ainda por reconciliar nos extractos do período (idempotente).
 */
export async function autoPostBankFeesForPeriod(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "lançar comissões e imposto de selo bancários automaticamente");
  await assertCompanyAccess(db, ctx, params.companyId);

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, params.periodId),
        eq(accountingPeriods.companyId, params.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!period) throw new NotFoundError("Período não encontrado.");
  if (period.status === "CLOSED") throw new ConflictError("Período fechado.");

  const imports = await db
    .select()
    .from(bankStatementImports)
    .where(
      and(
        eq(bankStatementImports.workspaceId, ctx.workspace.id),
        eq(bankStatementImports.companyId, params.companyId),
        eq(bankStatementImports.periodId, params.periodId)
      )
    );
  if (imports.length === 0) {
    return { createdCount: 0, entries: [] as Array<{ lineId: string; entryId: string; entryNumber: number; amountMinor: number }> };
  }

  const importById = new Map(imports.map((i) => [i.id, i]));
  const importIds = imports.map((i) => i.id);

  const feeLines = await db
    .select()
    .from(bankStatementLines)
    .where(
      and(
        eq(bankStatementLines.workspaceId, ctx.workspace.id),
        eq(bankStatementLines.companyId, params.companyId),
        inArray(bankStatementLines.importId, importIds),
        eq(bankStatementLines.matchStatus, "UNMATCHED"),
        inArray(bankStatementLines.autoClassification, [
          "BANK_COMMISSION",
          "STAMP_DUTY",
          "COMMISSION_WITH_STAMP",
        ])
      )
    );

  if (feeLines.length === 0) {
    return { createdCount: 0, entries: [] as Array<{ lineId: string; entryId: string; entryNumber: number; amountMinor: number }> };
  }

  const [companyAccounts, companyJournals] = await Promise.all([
    db
      .select({
        id: accounts.id,
        code: accounts.code,
        name: accounts.name,
        classCode: accounts.classCode,
        isActive: accounts.isActive,
        postingPolicy: accounts.postingPolicy,
      })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, params.companyId))),
    db
      .select()
      .from(journals)
      .where(and(eq(journals.workspaceId, ctx.workspace.id), eq(journals.companyId, params.companyId)))
      .orderBy(asc(journals.code)),
  ]);

  const commAcc = findPostableAccountByPriority(companyAccounts, ["75.2.27", "76.1", "75.2.19", "75.2"]);
  const stampAcc = findPostableAccountByPriority(companyAccounts, ["75.3.1", "75.3.9", "75.2.27", "75.2.19"]);
  const journal =
    companyJournals.find((j) => j.isActive && /BAN|TES|CAX/i.test(j.code)) ??
    companyJournals.find((j) => j.isActive) ??
    companyJournals[0];

  if (!journal || (!commAcc && !stampAcc)) {
    throw new ValidationError("Falta diário bancário ou contas 75.2.27 / 75.3.1 movimentáveis.");
  }

  const createdEntries: Array<{ lineId: string; entryId: string; entryNumber: number; amountMinor: number }> = [];

  for (const bl of feeLines) {
    const imp = importById.get(bl.importId);
    if (!imp) continue;
    const absAmt = Math.abs(Number(bl.amountMinor));
    if (absAmt <= 0) continue;

    const targetDebit =
      bl.autoClassification === "STAMP_DUTY" ? stampAcc ?? commAcc! : commAcc ?? stampAcc!;
    const safeDate =
      bl.txDate >= period.startDate && bl.txDate <= period.endDate ? bl.txDate : period.endDate;

    const entry = await createJournalEntry(db, ctx, {
      companyId: params.companyId,
      periodId: params.periodId,
      journalId: journal.id,
      entryDate: safeDate,
      description: `[AUTO_BANCO] ${bl.description}`.slice(0, 220),
      lines: [
        {
          accountId: targetDebit.id,
          description: bl.description.slice(0, 180),
          debitMinor: absAmt,
          creditMinor: 0,
        },
        {
          accountId: imp.bankAccountId,
          description: `Débito bancário automático — ${bl.description}`.slice(0, 180),
          debitMinor: 0,
          creditMinor: absAmt,
        },
      ],
    });

    await db
      .update(bankStatementLines)
      .set({
        matchStatus: "MATCHED",
        matchedEntryId: entry.id,
        matchConfidence: 95,
        matchExplanation: `Lançamento #${entry.entryNumber} gerado automaticamente (${targetDebit.code} / Banco).`,
        reviewedBy: ctx.user.id,
        reviewedAt: new Date(),
      })
      .where(eq(bankStatementLines.id, bl.id));

    createdEntries.push({
      lineId: bl.id,
      entryId: entry.id,
      entryNumber: entry.entryNumber,
      amountMinor: absAmt,
    });
  }

  return { createdCount: createdEntries.length, entries: createdEntries };
}

/**
 * Calcula a pré-visualização real de tudo o que o Piloto Automático pode executar
 * neste período e o tempo estimado poupado ao contabilista.
 */
export async function getAutopilotPreview(
  db: AppDb,
  ctx: AuthContext,
  params: { companyId: string; periodId: string }
) {
  await assertCompanyAccess(db, ctx, params.companyId);

  const [period] = await db
    .select()
    .from(accountingPeriods)
    .where(
      and(
        eq(accountingPeriods.id, params.periodId),
        eq(accountingPeriods.companyId, params.companyId),
        eq(accountingPeriods.workspaceId, ctx.workspace.id)
      )
    )
    .limit(1);
  if (!period) throw new NotFoundError("Período contabilístico não encontrado.");

  const [
    unlinkedFiles,
    pendingDocs,
    linkedDocEntries,
    recurringTemplates,
    activeAssets,
    periodDeprs,
    bankImports,
    vatEntriesInPeriod,
    existingRules,
    postedEntriesCount,
  ] = await Promise.all([
    db
      .select()
      .from(documentFiles)
      .where(
        and(
          eq(documentFiles.workspaceId, ctx.workspace.id),
          eq(documentFiles.companyId, params.companyId),
          isNull(documentFiles.documentId)
        )
      ),
    db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.workspaceId, ctx.workspace.id),
          eq(documents.companyId, params.companyId),
          eq(documents.periodId, params.periodId),
          inArray(documents.status, ["TO_PROCESS", "IN_REVIEW"])
        )
      ),
    db
      .select({ sourceDocumentId: journalEntries.sourceDocumentId })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, params.companyId),
          eq(journalEntries.periodId, params.periodId)
        )
      ),
    db
      .select()
      .from(recurringEntryTemplates)
      .where(
        and(
          eq(recurringEntryTemplates.workspaceId, ctx.workspace.id),
          eq(recurringEntryTemplates.companyId, params.companyId),
          eq(recurringEntryTemplates.isActive, true)
        )
      ),
    db
      .select({ id: fixedAssets.id })
      .from(fixedAssets)
      .where(
        and(
          eq(fixedAssets.workspaceId, ctx.workspace.id),
          eq(fixedAssets.companyId, params.companyId),
          eq(fixedAssets.status, "ACTIVE")
        )
      ),
    db
      .select({ assetId: fixedAssetDepreciations.assetId })
      .from(fixedAssetDepreciations)
      .where(
        and(
          eq(fixedAssetDepreciations.workspaceId, ctx.workspace.id),
          eq(fixedAssetDepreciations.companyId, params.companyId),
          eq(fixedAssetDepreciations.periodId, params.periodId)
        )
      ),
    db
      .select({ id: bankStatementImports.id })
      .from(bankStatementImports)
      .where(
        and(
          eq(bankStatementImports.workspaceId, ctx.workspace.id),
          eq(bankStatementImports.companyId, params.companyId),
          eq(bankStatementImports.periodId, params.periodId)
        )
      ),
    db
      .select({ id: journalEntries.id, description: journalEntries.description })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, params.companyId),
          eq(journalEntries.periodId, params.periodId)
        )
      ),
    db
      .select({ id: accountingRules.id })
      .from(accountingRules)
      .where(
        and(
          eq(accountingRules.workspaceId, ctx.workspace.id),
          eq(accountingRules.companyId, params.companyId)
        )
      ),
    db
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.workspaceId, ctx.workspace.id),
          eq(journalEntries.companyId, params.companyId),
          eq(journalEntries.status, "POSTED")
        )
      ),
  ]);

  const vaultFilesReady = unlinkedFiles.filter((f) => {
    const ex = (f.ocrExtractedJson ?? {}) as Partial<ExtractedInvoiceFields>;
    return (
      !f.semanticDuplicateReason &&
      !ex.arithmeticMismatch &&
      (f.ocrConfidence ?? 0) >= 70 &&
      Boolean(ex.totalMinor?.value && ex.totalMinor.value > 0)
    );
  }).length;

  const linkedDocSet = new Set(linkedDocEntries.map((e) => e.sourceDocumentId).filter(Boolean));
  const pendingDocsWithoutEntry = pendingDocs.filter((d) => !linkedDocSet.has(d.id)).length;

  const eligibleRecurringTemplates = recurringTemplates.filter((t) => {
    if (t.lastRunPeriodId === params.periodId) return false;
    if (t.startDate > period.endDate) return false;
    if (t.endDate && t.endDate < period.startDate) return false;
    if (t.totalInstallments && t.executedCount >= t.totalInstallments) return false;
    return true;
  }).length;

  const deprDoneSet = new Set(periodDeprs.map((d) => d.assetId));
  const eligibleFixedAssets = activeAssets.filter((a) => !deprDoneSet.has(a.id)).length;

  let unpostedBankFees = 0;
  if (bankImports.length > 0) {
    const fees = await db
      .select({ id: bankStatementLines.id })
      .from(bankStatementLines)
      .where(
        and(
          eq(bankStatementLines.workspaceId, ctx.workspace.id),
          eq(bankStatementLines.companyId, params.companyId),
          inArray(bankStatementLines.importId, bankImports.map((i) => i.id)),
          eq(bankStatementLines.matchStatus, "UNMATCHED"),
          inArray(bankStatementLines.autoClassification, [
            "BANK_COMMISSION",
            "STAMP_DUTY",
            "COMMISSION_WITH_STAMP",
          ])
        )
      );
    unpostedBankFees = fees.length;
  }

  const hasVatSettlement = vatEntriesInPeriod.some((e) =>
    e.description.startsWith("[APURAMENTO_IVA]")
  );
  const vatMovementRows = await db
    .select({ code: accounts.code })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntryLines.entryId, journalEntries.id))
    .innerJoin(accounts, eq(journalEntryLines.accountId, accounts.id))
    .where(
      and(
        eq(journalEntries.workspaceId, ctx.workspace.id),
        eq(journalEntries.companyId, params.companyId),
        eq(journalEntries.periodId, params.periodId),
        inArray(journalEntries.status, ["POSTED", "REVERSED"])
      )
    );
  const hasVatActivity = vatMovementRows.some(
    (r) => r.code.startsWith("34.5.2") || r.code.startsWith("34.5.3")
  );
  const vatReadyForDraft = hasVatActivity && !hasVatSettlement;

  const learnableRulesCandidates =
    postedEntriesCount.length > existingRules.length
      ? Math.min(20, postedEntriesCount.length - existingRules.length)
      : 0;

  const estimatedMinutesSaved =
    vaultFilesReady * 6 +
    pendingDocsWithoutEntry * 4 +
    eligibleRecurringTemplates * 5 +
    eligibleFixedAssets * 3 +
    unpostedBankFees * 3 +
    (vatReadyForDraft ? 20 : 0) +
    learnableRulesCandidates * 2;

  return {
    companyId: params.companyId,
    periodId: params.periodId,
    periodName: period.name,
    periodStatus: period.status,
    vaultFilesReady,
    pendingDocsWithoutEntry,
    eligibleRecurringTemplates,
    eligibleFixedAssets,
    unpostedBankFees,
    vatReadyForDraft,
    learnableRulesCandidates,
    estimatedMinutesSaved,
    totalActionsReady:
      vaultFilesReady +
      pendingDocsWithoutEntry +
      eligibleRecurringTemplates +
      eligibleFixedAssets +
      unpostedBankFees +
      (vatReadyForDraft ? 1 : 0) +
      (learnableRulesCandidates > 0 ? 1 : 0),
  };
}

export interface AutopilotTasksInput {
  processVaultFiles?: boolean;
  classifyPendingDocs?: boolean;
  runRecurring?: boolean;
  runDepreciations?: boolean;
  postBankFees?: boolean;
  draftVatSettlement?: boolean;
  learnRules?: boolean;
}

export interface AutopilotStepResult {
  key: string;
  label: string;
  status: "OK" | "SKIPPED" | "ERROR";
  createdCount: number;
  detail: string;
}

/**
 * Executa o Piloto Automático Mensal do Contabilista de forma segura, idempotente e auditável.
 * Cada rotina corre isoladamente para que um aviso numa rotina não impeça as outras.
 */
export async function runAccountantAutopilot(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId: string;
    autoPostVaultEntries?: boolean;
    tasks?: AutopilotTasksInput;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "executar o Piloto Automático Mensal");
  assertActiveLicense(ctx);
  await assertCompanyAccess(db, ctx, input.companyId);

  const tasks: Required<AutopilotTasksInput> = {
    processVaultFiles: input.tasks?.processVaultFiles ?? true,
    classifyPendingDocs: input.tasks?.classifyPendingDocs ?? true,
    runRecurring: input.tasks?.runRecurring ?? true,
    runDepreciations: input.tasks?.runDepreciations ?? true,
    postBankFees: input.tasks?.postBankFees ?? true,
    draftVatSettlement: input.tasks?.draftVatSettlement ?? true,
    learnRules: input.tasks?.learnRules ?? true,
  };

  const steps: AutopilotStepResult[] = [];
  let totalCreatedEntries = 0;
  let totalCreatedDocs = 0;
  let totalRulesLearned = 0;
  let minutesSaved = 0;

  if (tasks.learnRules) {
    try {
      const r = await autoLearnAccountingRules(db, ctx, { companyId: input.companyId });
      totalRulesLearned += r.learnedCount;
      minutesSaved += r.learnedCount * 2;
      steps.push({
        key: "learnRules",
        label: "Aprender regras a partir de lançamentos aprovados",
        status: r.learnedCount > 0 ? "OK" : "SKIPPED",
        createdCount: r.learnedCount,
        detail:
          r.learnedCount > 0
            ? `${r.learnedCount} regra(s) nova(s) aprendida(s) do histórico POSTED.`
            : "Sem novos padrões consistentes para aprender.",
      });
    } catch (err) {
      steps.push({
        key: "learnRules",
        label: "Aprender regras",
        status: "ERROR",
        createdCount: 0,
        detail: err instanceof Error ? err.message : "Erro ao aprender regras.",
      });
    }
  }

  if (tasks.processVaultFiles) {
    try {
      const r = await postAllValidVaultFiles(db, ctx, {
        companyId: input.companyId,
        periodId: input.periodId,
        autoPost: Boolean(input.autoPostVaultEntries),
      });
      totalCreatedDocs += r.createdCount;
      totalCreatedEntries += r.createdCount;
      minutesSaved += r.createdCount * 6;
      steps.push({
        key: "processVaultFiles",
        label: "Contabilizar facturas lidas por OCR / QR Code",
        status: r.createdCount > 0 ? "OK" : "SKIPPED",
        createdCount: r.createdCount,
        detail:
          r.createdCount > 0
            ? `${r.createdCount} factura(s) lançada(s) automaticamente (${r.skippedCount} reservada(s) para revisão).`
            : r.skippedCount > 0
            ? `0 lançadas; ${r.skippedCount} ficheiro(s) aguardam revisão manual.`
            : "Sem ficheiros OCR/QR pendentes no arquivo.",
      });
    } catch (err) {
      steps.push({
        key: "processVaultFiles",
        label: "Contabilizar facturas OCR / QR",
        status: "ERROR",
        createdCount: 0,
        detail: err instanceof Error ? err.message : "Erro ao contabilizar ficheiros OCR/QR.",
      });
    }
  }

  if (tasks.classifyPendingDocs) {
    try {
      const r = await generateSuggestionsForPeriod(db, ctx, {
        companyId: input.companyId,
        periodId: input.periodId,
      });
      minutesSaved += r.generatedCount * 4;
      steps.push({
        key: "classifyPendingDocs",
        label: "Gerar sugestões para documentos pendentes",
        status: r.generatedCount > 0 ? "OK" : "SKIPPED",
        createdCount: r.generatedCount,
        detail:
          r.generatedCount > 0
            ? `${r.generatedCount} sugestão(ões) explicável(eis) pronta(s) para revisão.`
            : "Sem novos documentos correspondentes às regras activas.",
      });
    } catch (err) {
      steps.push({
        key: "classifyPendingDocs",
        label: "Sugestões para documentos pendentes",
        status: "ERROR",
        createdCount: 0,
        detail: err instanceof Error ? err.message : "Erro ao gerar sugestões.",
      });
    }
  }

  if (tasks.runRecurring) {
    try {
      const r = await runRecurringTemplatesForPeriod(db, ctx, {
        companyId: input.companyId,
        periodId: input.periodId,
      });
      totalCreatedEntries += r.generated.length;
      minutesSaved += r.generated.length * 5;
      steps.push({
        key: "runRecurring",
        label: "Gerar lançamentos recorrentes e diferimentos",
        status: r.generated.length > 0 ? "OK" : "SKIPPED",
        createdCount: r.generated.length,
        detail:
          r.generated.length > 0
            ? `${r.generated.length} rascunho(s) recorrente(s) criado(s).`
            : "Sem recorrentes elegíveis neste período.",
      });
    } catch (err) {
      steps.push({
        key: "runRecurring",
        label: "Lançamentos recorrentes",
        status: "ERROR",
        createdCount: 0,
        detail: err instanceof Error ? err.message : "Erro ao executar recorrentes.",
      });
    }
  }

  if (tasks.runDepreciations) {
    try {
      const r = await runMonthlyDepreciationDraft(db, ctx, {
        companyId: input.companyId,
        periodId: input.periodId,
      });
      const count = r.journalEntryId ? 1 : 0;
      totalCreatedEntries += count;
      minutesSaved += r.processedAssets * 3;
      steps.push({
        key: "runDepreciations",
        label: "Executar amortizações mensais (DP 207/15)",
        status: count > 0 ? "OK" : "SKIPPED",
        createdCount: count,
        detail:
          count > 0
            ? `Rascunho criado para ${r.processedAssets} activo(s) fixo(s) (${formatKz(r.totalDepreciationMinor)}).`
            : "Todos os activos fixos já estão amortizados neste período.",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao executar amortizações.";
      const isNoAssets = /nenhum activo|já amortizado|sem activos/i.test(msg);
      steps.push({
        key: "runDepreciations",
        label: "Amortizações mensais (DP 207/15)",
        status: isNoAssets ? "SKIPPED" : "ERROR",
        createdCount: 0,
        detail: msg,
      });
    }
  }

  if (tasks.postBankFees) {
    try {
      const r = await autoPostBankFeesForPeriod(db, ctx, {
        companyId: input.companyId,
        periodId: input.periodId,
      });
      totalCreatedEntries += r.createdCount;
      minutesSaved += r.createdCount * 3;
      steps.push({
        key: "postBankFees",
        label: "Lançar comissões bancárias e Imposto de Selo",
        status: r.createdCount > 0 ? "OK" : "SKIPPED",
        createdCount: r.createdCount,
        detail:
          r.createdCount > 0
            ? `${r.createdCount} lançamento(s) bancário(s) criado(s) e conciliado(s).`
            : "Sem comissões ou imposto de selo por lançar.",
      });
    } catch (err) {
      steps.push({
        key: "postBankFees",
        label: "Comissões bancárias e selo",
        status: "ERROR",
        createdCount: 0,
        detail: err instanceof Error ? err.message : "Erro ao lançar comissões bancárias.",
      });
    }
  }

  if (tasks.draftVatSettlement) {
    try {
      const r = await generateVatSettlementDraft(db, ctx, {
        companyId: input.companyId,
        periodId: input.periodId,
      });
      totalCreatedEntries += 1;
      minutesSaved += 20;
      steps.push({
        key: "draftVatSettlement",
        label: "Preparar apuramento mensal do IVA (Modelo 7)",
        status: "OK",
        createdCount: 1,
        detail: `Rascunho de apuramento IVA #${r.entry.entryNumber} criado.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sem movimento IVA elegível.";
      const isSkip = /sem movimento|já existe|não há|zero|sem saldo/i.test(msg);
      steps.push({
        key: "draftVatSettlement",
        label: "Apuramento mensal do IVA (Modelo 7)",
        status: isSkip ? "SKIPPED" : "ERROR",
        createdCount: 0,
        detail: msg,
      });
    }
  }

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    companyId: input.companyId,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "ACCOUNTANT_AUTOPILOT_EXECUTED",
    entityType: "accounting_period",
    entityId: input.periodId,
    summary: `Piloto Automático executado: ${totalCreatedEntries} lançamento(s), ${totalCreatedDocs} doc(s), ${totalRulesLearned} regra(s) (~${minutesSaved} min poupados).`,
    after: { totalCreatedEntries, totalCreatedDocs, totalRulesLearned, minutesSaved },
  });

  return {
    steps,
    totalCreatedEntries,
    totalCreatedDocs,
    totalRulesLearned,
    minutesSaved,
  };
}
