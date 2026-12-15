import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  counterparties,
  documents,
  journalEntries,
  journalEntryLines,
  journals,
  users,
  workspaces,
} from "@/db/schema";
import {
  ANGOLA_AGT_TAX_EXEMPTION_CODES,
  ANGOLA_SAFT_TAX_TABLE_2026,
  isValidSoftwareValidationNumber,
  validateAngolanNif,
} from "@/lib/angola-tax";
import { assertCompanyAccess, assertRole, type AuthContext } from "@/lib/auth";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { comparePgcCodes } from "@/lib/pgc-catalog";
import { recordAudit } from "./audit";
import { getTrialBalance } from "./report-service";
import { recordProductivityEvent } from "./telemetry-service";

function xmlEscape(raw: string | number | null | undefined): string {
  const s = String(raw ?? "");
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function minorToSaftDecimal(minor: number): string {
  const abs = Math.abs(Math.trunc(minor));
  const whole = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, "0");
  return `${minor < 0 ? "-" : ""}${whole}.${cents}`;
}

function pluralPt(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function cleanControlChars(raw: string | null | undefined): string {
  return (raw ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
}

function sanitizeSaftText(
  raw: string | null | undefined,
  maxLen: number,
  fallback: string
): { value: string; original: string; truncated: boolean } {
  const cleaned = cleanControlChars(raw);
  const effective = cleaned.length > 0 ? cleaned : fallback;
  const truncated = effective.length > maxLen;
  return {
    value: effective.slice(0, maxLen),
    original: effective,
    truncated,
  };
}

/**
 * Converte identificadores que o XSD `SAFTAO1.01_01.xsd` proíbe conter espaços
 * (`SAFTAODocArchivalNumber` = `[^ ]{1,20}`, `JournalID` em `SAFAOTransactionID` = `[^ ]{1,30}`).
 */
function sanitizeSaftNoSpaceToken(
  raw: string | null | undefined,
  maxLen: number,
  fallback: string
): { value: string; original: string; truncated: boolean } {
  const cleaned = cleanControlChars(raw);
  const effective = cleaned.length > 0 ? cleaned : fallback;
  const noSpaces = effective.replace(/\s+/g, "-").replace(/[^A-Za-z0-9._\-/]/g, "-");
  const normalized = noSpaces.replace(/-+/g, "-").replace(/^-|-$/g, "") || fallback;
  const truncated = normalized.length > maxLen;
  return {
    value: normalized.slice(0, maxLen),
    original: effective,
    truncated,
  };
}

function sanitizeIsoCountry(raw: string | null | undefined): string {
  const c = (raw ?? "AO").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : "AO";
}

export interface SaftTruncationRecord {
  field: "DocArchivalNumber" | "SourceID" | "JournalID" | "SourceDocumentID";
  entryNumber?: number;
  original: string;
  exported: string;
  maxLength: number;
}

/**
 * Gera e valida ficheiro XML no esquema oficial SAF-T (AO) v1.01_01
 * (`urn:OECD:StandardAuditFile-Tax:AO_1.01_01`, XSD oficial `SAFTAO1.01_01.xsd`).
 *
 * Notas técnicas XSD verificadas contra `data/saft-ao/SAFTAO1.01_01.xsd`:
 * - `<GeneralLedgerAccounts>` NÃO possui `<TaxonomyReference>` no XSD angolano (ao contrário do SAF-T PT);
 *   os elementos `<Account>` são filhos directos de `<GeneralLedgerAccounts>`.
 * - `<Lines>` em `<GeneralLedgerEntries>/<Journal>/<Transaction>` exige `<xs:sequence>` estrita:
 *   TODAS as `<DebitLine>` primeiro, seguidas por TODAS as `<CreditLine>`.
 * - Contas agregadoras (`GR` e `GA`) exportam o rollup hierárquico real dos saldos de abertura e fecho.
 * - `mode: "validate"` audita `SAFT_AO_VALIDATED` sem inflacionar métricas de exportação;
 *   apenas `mode: "download"` regista `SAFT_AO_EXPORTED`.
 */
export async function buildAndValidateSaftAo(
  db: AppDb,
  ctx: AuthContext,
  input: {
    companyId: string;
    periodId?: string;
    fiscalYear?: number;
    startDate?: string;
    endDate?: string;
    taxAccountingBasis?: "C" | "I";
    mode?: "validate" | "download";
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "exportar o ficheiro SAF-T (AO)");
  await assertCompanyAccess(db, ctx, input.companyId);

  const mode = input.mode ?? "validate";

  const [[company], [workspaceRow]] = await Promise.all([
    db
      .select()
      .from(companies)
      .where(and(eq(companies.id, input.companyId), eq(companies.workspaceId, ctx.workspace.id)))
      .limit(1),
    db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, ctx.workspace.id))
      .limit(1),
  ]);

  if (!company) throw new NotFoundError("Empresa não encontrada.");

  let startDate = input.startDate?.trim() || "";
  let endDate = input.endDate?.trim() || "";
  let fiscalYear = input.fiscalYear;

  if (input.periodId) {
    const [period] = await db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, input.periodId),
          eq(accountingPeriods.companyId, company.id),
          eq(accountingPeriods.workspaceId, ctx.workspace.id)
        )
      )
      .limit(1);
    if (!period) throw new NotFoundError("Período contabilístico não encontrado.");
    startDate = period.startDate;
    endDate = period.endDate;
    fiscalYear = Number(period.startDate.slice(0, 4));
  } else {
    const year = fiscalYear ?? new Date().getFullYear();
    fiscalYear = year;
    if (!startDate) startDate = `${year}-01-01`;
    if (!endDate) endDate = `${year}-12-31`;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new ValidationError("Datas de início e fim do SAF-T inválidas (use AAAA-MM-DD).");
  }
  if (startDate > endDate) {
    throw new ValidationError("A data de início do SAF-T deve ser anterior ou igual à data de fim.");
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const truncations: SaftTruncationRecord[] = [];

  // 1. Validação rigorosa do NIF angolano (10 dígitos iniciados por 5 ou BI de 14 caracteres)
  const nifCheck = validateAngolanNif(company.nif);
  if (!nifCheck.valid) {
    errors.push(
      nifCheck.error ??
        "NIF da empresa inválido. Indique um NIF angolano válido (10 dígitos começando por 5 ou BI com 14 caracteres)."
    );
  } else if (nifCheck.warning) {
    warnings.push(nifCheck.warning);
  }

  const resolvedAddress = cleanControlChars(company.address);
  const resolvedCity = cleanControlChars(company.city || company.municipality);
  const resolvedProvince = cleanControlChars(company.province);
  const resolvedRegistry = cleanControlChars(company.commercialRegistry);

  if (!resolvedAddress) {
    warnings.push(
      'Endereço fiscal da empresa não preenchido; actualize a ficha fiscal da empresa antes de submeter (o XML usará "Sem endereço fiscal configurado" em AddressDetail).'
    );
  }
  if (!resolvedCity) {
    warnings.push(
      'Município / Cidade da empresa não preenchido; configure na ficha da empresa antes da submissão definitiva.'
    );
  }
  if (!resolvedProvince) {
    warnings.push("Província da empresa não preenchida na ficha fiscal.");
  }
  if (!resolvedRegistry) {
    warnings.push(
      "Conservatória / Registo Comercial não preenchido; o campo <CompanyID> usará o NIF da empresa até configurar o registo comercial."
    );
  }

  const softwareValidationNumber =
    (company.softwareValidationNumber && company.softwareValidationNumber !== "0"
      ? company.softwareValidationNumber.trim()
      : process.env.SOMAQUI_AGT_SOFTWARE_VALIDATION_NUMBER?.trim()) || "0";

  if (!isValidSoftwareValidationNumber(softwareValidationNumber)) {
    errors.push(
      `SoftwareValidationNumber "${softwareValidationNumber}" inválido no XSD SAFTAO1.01_01.xsd. Use "0" ou o formato oficial "NNN/AGT/AAAA".`
    );
  } else if (softwareValidationNumber === "0") {
    warnings.push(
      'SoftwareValidationNumber definido como "0" (sem certificação formal da AGT configurada). Configure o número oficial emitido pela AGT (NNN/AGT/AAAA) nos dados da empresa após homologação.'
    );
  }

  // NIF da entidade produtora do software (nunca misturar com o NIF da empresa cliente)
  const rawProducerNif =
    workspaceRow?.producerNif?.trim() ||
    process.env.SOMAQUI_PRODUCER_NIF?.trim() ||
    workspaceRow?.nif?.trim() ||
    "";
  const producerNifCheck = rawProducerNif ? validateAngolanNif(rawProducerNif) : null;
  let productCompanyTaxId = "";
  if (producerNifCheck?.valid) {
    productCompanyTaxId = producerNifCheck.normalized;
  } else {
    // SAFAOtextTypeMandatoryMax20Car exige valor não vazio no XSD; "Desconhecido" evita misturar com NIF do cliente
    productCompanyTaxId = "Desconhecido";
    warnings.push(
      'NIF da entidade produtora do software (<ProductCompanyTaxID>) não configurado nas definições do escritório ou em SOMAQUI_PRODUCER_NIF. O XML usa "Desconhecido" (sem misturar com o NIF da empresa cliente) — configure o NIF real do produtor antes da submissão definitiva.'
    );
  }

  // Carregar contas, diários, balancete, lançamentos, utilizadores e terceiros
  const [companyAccounts, companyJournals, tb, entriesRows, workspaceUsers, companyCounterparties] =
    await Promise.all([
      db
        .select()
        .from(accounts)
        .where(and(eq(accounts.workspaceId, ctx.workspace.id), eq(accounts.companyId, company.id))),
      db
        .select()
        .from(journals)
        .where(and(eq(journals.workspaceId, ctx.workspace.id), eq(journals.companyId, company.id)))
        .orderBy(asc(journals.code)),
      getTrialBalance(db, ctx, { companyId: company.id, periodId: input.periodId }),
      db
        .select()
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.workspaceId, ctx.workspace.id),
            eq(journalEntries.companyId, company.id),
            inArray(journalEntries.status, ["POSTED", "REVERSED"]),
            gte(journalEntries.entryDate, startDate),
            lte(journalEntries.entryDate, endDate)
          )
        )
        .orderBy(asc(journalEntries.entryDate), asc(journalEntries.entryNumber)),
      db.select({ id: users.id, name: users.name }).from(users),
      db
        .select()
        .from(counterparties)
        .where(
          and(
            eq(counterparties.workspaceId, ctx.workspace.id),
            eq(counterparties.companyId, company.id),
            eq(counterparties.isActive, true)
          )
        )
        .orderBy(asc(counterparties.code)),
    ]);

  const userNameMap = new Map(workspaceUsers.map((u) => [u.id, u.name]));
  const accountById = new Map(companyAccounts.map((a) => [a.id, a]));
  const accountByCode = new Map(companyAccounts.map((a) => [a.code, a]));
  const tbByAccountId = new Map(tb.rows.map((r) => [r.accountId, r]));
  const counterpartyById = new Map(companyCounterparties.map((c) => [c.id, c]));

  const entryIds = entriesRows.map((e) => e.id);
  const allLines =
    entryIds.length > 0
      ? await db
          .select()
          .from(journalEntryLines)
          .where(inArray(journalEntryLines.entryId, entryIds))
          .orderBy(asc(journalEntryLines.lineNumber))
      : [];

  const docIds = Array.from(
    new Set(
      [
        ...entriesRows.map((e) => e.sourceDocumentId),
        ...allLines.map((l) => l.sourceDocumentId),
      ].filter((id): id is string => Boolean(id))
    )
  );
  const docRows =
    docIds.length > 0
      ? await db
          .select({ id: documents.id, docType: documents.docType, docNumber: documents.docNumber })
          .from(documents)
          .where(inArray(documents.id, docIds))
      : [];
  const docMap = new Map(docRows.map((d) => [d.id, `${d.docType} ${d.docNumber}`]));

  const linesByEntry = new Map<string, typeof allLines>();
  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  const usedAccountIds = new Set<string>();

  for (const line of allLines) {
    const arr = linesByEntry.get(line.entryId) ?? [];
    arr.push(line);
    linesByEntry.set(line.entryId, arr);
    totalDebitMinor += Number(line.debitMinor);
    totalCreditMinor += Number(line.creditMinor);
    usedAccountIds.add(line.accountId);
    if (!accountById.has(line.accountId)) {
      errors.push(`Linha de lançamento ${line.id} referencia uma conta inexistente no plano.`);
    }
  }

  if (totalDebitMinor !== totalCreditMinor) {
    errors.push(
      `Desequilíbrio contabilístico detectado nos lançamentos do período: Débitos (${minorToSaftDecimal(
        totalDebitMinor
      )}) != Créditos (${minorToSaftDecimal(totalCreditMinor)}).`
    );
  }

  if (entriesRows.length === 0) {
    warnings.push(
      "Não existem lançamentos publicados (POSTED) no intervalo seleccionado. O ficheiro SAF-T conterá apenas cabeçalho, plano de contas e tabelas mestras."
    );
  }

  // Contas a incluir em GeneralLedgerAccounts: todas as contas movimentadas + terceiros + ancestrais
  const includedAccountIds = new Set<string>();
  const addWithAncestors = (acc: (typeof companyAccounts)[number] | undefined) => {
    let cur = acc;
    while (cur && !includedAccountIds.has(cur.id)) {
      includedAccountIds.add(cur.id);
      cur = cur.parentCode ? accountByCode.get(cur.parentCode) : undefined;
    }
  };

  for (const aid of usedAccountIds) addWithAncestors(accountById.get(aid));
  for (const r of tb.rows) addWithAncestors(accountById.get(r.accountId));
  for (const cp of companyCounterparties) {
    if (cp.accountId) addWithAncestors(accountById.get(cp.accountId));
  }
  if (includedAccountIds.size === 0) {
    for (const acc of companyAccounts.filter((a) => a.level <= 2)) {
      addWithAncestors(acc);
    }
  }

  const exportedAccounts = Array.from(includedAccountIds)
    .map((id) => accountById.get(id)!)
    .filter(Boolean)
    .sort((a, b) => comparePgcCodes(a.code, b.code));

  // Rollup hierárquico real dos saldos para contas agregadoras (GR e GA)
  // Cada conta folha (GM) propaga o seu saldo de abertura e fecho até às contas integradoras (GA) e de 1.º grau (GR)
  type RolledBalance = {
    openingDebitMinor: number;
    openingCreditMinor: number;
    closingDebitMinor: number;
    closingCreditMinor: number;
  };
  const rolledBalances = new Map<string, RolledBalance>();
  for (const acc of exportedAccounts) {
    rolledBalances.set(acc.id, {
      openingDebitMinor: 0,
      openingCreditMinor: 0,
      closingDebitMinor: 0,
      closingCreditMinor: 0,
    });
  }

  for (const acc of exportedAccounts) {
    const own = tbByAccountId.get(acc.id);
    if (!own) continue;
    const addOpeningDebit = Number(own.openingDebitMinor ?? 0);
    const addOpeningCredit = Number(own.openingCreditMinor ?? 0);
    const addClosingDebit = Number(own.closingDebitMinor ?? 0);
    const addClosingCredit = Number(own.closingCreditMinor ?? 0);

    let cur: (typeof companyAccounts)[number] | undefined = acc;
    const visited = new Set<string>();
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      const target = rolledBalances.get(cur.id);
      if (target) {
        target.openingDebitMinor += addOpeningDebit;
        target.openingCreditMinor += addOpeningCredit;
        target.closingDebitMinor += addClosingDebit;
        target.closingCreditMinor += addClosingCredit;
      }
      cur = cur.parentCode ? accountByCode.get(cur.parentCode) : undefined;
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const basis = input.taxAccountingBasis ?? "C";
  const journalMap = new Map(companyJournals.map((j) => [j.id, j]));

  const entriesByJournal = new Map<string, typeof entriesRows>();
  for (const entry of entriesRows) {
    const arr = entriesByJournal.get(entry.journalId) ?? [];
    arr.push(entry);
    entriesByJournal.set(entry.journalId, arr);
  }

  // Terceiros separados em Clientes (<Customer>) e Fornecedores (<Supplier>)
  const exportedCustomers = companyCounterparties.filter(
    (c) => c.kind === "CUSTOMER" || c.kind === "BOTH"
  );
  const exportedSuppliers = companyCounterparties.filter(
    (c) => c.kind === "SUPPLIER" || c.kind === "BOTH"
  );
  const customerCodeMap = new Map<string, string>();
  const supplierCodeMap = new Map<string, string>();

  // TaxEntity conforme XSD oficial: "Sede" para ficheiro de contabilidade (C) ou integrado (I)
  const rawTaxEntity = cleanControlChars(company.taxEntity);
  const taxEntity =
    !rawTaxEntity || (rawTaxEntity === "Global" && (basis === "C" || basis === "I"))
      ? "Sede"
      : rawTaxEntity.slice(0, 20);

  const companyIdValue = sanitizeSaftText(
    resolvedRegistry || (nifCheck.valid ? nifCheck.normalized : company.id.slice(0, 20)),
    50,
    nifCheck.normalized || "SEM-REGISTO"
  ).value;

  const taxRegNumber = nifCheck.valid
    ? nifCheck.normalized
    : (company.nif.replace(/[^A-Za-z0-9]/g, "") || "5000000000").padEnd(10, "0").slice(0, 15);

  const currencyCode = company.defaultCurrency === "USD" ? "USD" : "AOA";

  // Construir XML seguindo estritamente `SAFTAO1.01_01.xsd`
  const xmlParts: string[] = [];
  xmlParts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  xmlParts.push(
    `<AuditFile xmlns="urn:OECD:StandardAuditFile-Tax:AO_1.01_01" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
  );

  // 1. HEADER
  xmlParts.push(`  <Header>`);
  xmlParts.push(`    <AuditFileVersion>1.01_01</AuditFileVersion>`);
  xmlParts.push(`    <CompanyID>${xmlEscape(companyIdValue)}</CompanyID>`);
  xmlParts.push(`    <TaxRegistrationNumber>${xmlEscape(taxRegNumber)}</TaxRegistrationNumber>`);
  xmlParts.push(`    <TaxAccountingBasis>${xmlEscape(basis)}</TaxAccountingBasis>`);
  xmlParts.push(
    `    <CompanyName>${xmlEscape(sanitizeSaftText(company.name, 100, "Empresa").value)}</CompanyName>`
  );
  if (company.commercialName.trim()) {
    xmlParts.push(
      `    <BusinessName>${xmlEscape(
        sanitizeSaftText(company.commercialName, 60, company.name).value
      )}</BusinessName>`
    );
  }
  xmlParts.push(`    <CompanyAddress>`);
  xmlParts.push(
    `      <AddressDetail>${xmlEscape(
      sanitizeSaftText(resolvedAddress, 210, "Sem endereço fiscal configurado").value
    )}</AddressDetail>`
  );
  xmlParts.push(
    `      <City>${xmlEscape(sanitizeSaftText(resolvedCity, 50, "Sem município").value)}</City>`
  );
  if (company.postalCode.trim()) {
    xmlParts.push(
      `      <PostalCode>${xmlEscape(sanitizeSaftText(company.postalCode, 10, "").value)}</PostalCode>`
    );
  }
  if (resolvedProvince) {
    xmlParts.push(
      `      <Province>${xmlEscape(sanitizeSaftText(resolvedProvince, 50, "").value)}</Province>`
    );
  }
  xmlParts.push(`      <Country>AO</Country>`);
  xmlParts.push(`    </CompanyAddress>`);
  xmlParts.push(`    <FiscalYear>${fiscalYear}</FiscalYear>`);
  xmlParts.push(`    <StartDate>${startDate}</StartDate>`);
  xmlParts.push(`    <EndDate>${endDate}</EndDate>`);
  xmlParts.push(`    <CurrencyCode>${currencyCode}</CurrencyCode>`);
  xmlParts.push(`    <DateCreated>${todayIso}</DateCreated>`);
  xmlParts.push(`    <TaxEntity>${xmlEscape(taxEntity)}</TaxEntity>`);
  xmlParts.push(`    <ProductCompanyTaxID>${xmlEscape(productCompanyTaxId.slice(0, 20))}</ProductCompanyTaxID>`);
  xmlParts.push(
    `    <SoftwareValidationNumber>${xmlEscape(softwareValidationNumber)}</SoftwareValidationNumber>`
  );
  xmlParts.push(`    <ProductID>Somaqui/Contabilidade</ProductID>`);
  xmlParts.push(`    <ProductVersion>1.0.0</ProductVersion>`);
  if (company.phone.trim()) {
    xmlParts.push(
      `    <Telephone>${xmlEscape(sanitizeSaftText(company.phone, 20, "").value)}</Telephone>`
    );
  }
  if (company.contactEmail.trim()) {
    xmlParts.push(
      `    <Email>${xmlEscape(sanitizeSaftText(company.contactEmail, 60, "").value)}</Email>`
    );
  }
  xmlParts.push(`  </Header>`);

  // 2. MASTER FILES
  xmlParts.push(`  <MasterFiles>`);

  // 2.1 GeneralLedgerAccounts (XSD SAFTAO1.01_01.xsd: filhos directos <Account>, sem <TaxonomyReference>)
  if (exportedAccounts.length > 0) {
    xmlParts.push(`    <GeneralLedgerAccounts>`);
    const exportedCodeSet = new Set(exportedAccounts.map((a) => a.code));
    for (const acc of exportedAccounts) {
      const bal = rolledBalances.get(acc.id);
      const groupingCategory =
        acc.level <= 1 ? "GR" : acc.postingPolicy === "AGGREGATION" ? "GA" : "GM";
      xmlParts.push(`      <Account>`);
      xmlParts.push(`        <AccountID>${xmlEscape(acc.code.slice(0, 30))}</AccountID>`);
      xmlParts.push(
        `        <AccountDescription>${xmlEscape(
          sanitizeSaftText(acc.name, 100, acc.code).value
        )}</AccountDescription>`
      );
      xmlParts.push(
        `        <OpeningDebitBalance>${minorToSaftDecimal(
          bal?.openingDebitMinor ?? 0
        )}</OpeningDebitBalance>`
      );
      xmlParts.push(
        `        <OpeningCreditBalance>${minorToSaftDecimal(
          bal?.openingCreditMinor ?? 0
        )}</OpeningCreditBalance>`
      );
      xmlParts.push(
        `        <ClosingDebitBalance>${minorToSaftDecimal(
          bal?.closingDebitMinor ?? 0
        )}</ClosingDebitBalance>`
      );
      xmlParts.push(
        `        <ClosingCreditBalance>${minorToSaftDecimal(
          bal?.closingCreditMinor ?? 0
        )}</ClosingCreditBalance>`
      );
      xmlParts.push(`        <GroupingCategory>${groupingCategory}</GroupingCategory>`);
      if (groupingCategory !== "GR" && acc.parentCode && exportedCodeSet.has(acc.parentCode)) {
        xmlParts.push(
          `        <GroupingCode>${xmlEscape(acc.parentCode.slice(0, 30))}</GroupingCode>`
        );
      }
      xmlParts.push(`      </Account>`);
    }
    xmlParts.push(`    </GeneralLedgerAccounts>`);
  }

  // 2.2 Customer (Tabela de Clientes)
  for (const cust of exportedCustomers) {
    const cid = sanitizeSaftNoSpaceToken(cust.code, 30, cust.id.slice(0, 12)).value;
    customerCodeMap.set(cust.id, cid);
    const linkedAcc = cust.accountId ? accountById.get(cust.accountId) : undefined;
    const country = sanitizeIsoCountry(cust.countryCode);

    xmlParts.push(`    <Customer>`);
    xmlParts.push(`      <CustomerID>${xmlEscape(cid)}</CustomerID>`);
    xmlParts.push(
      `      <AccountID>${xmlEscape(
        linkedAcc ? linkedAcc.code.slice(0, 30) : "Desconhecido"
      )}</AccountID>`
    );
    xmlParts.push(
      `      <CustomerTaxID>${xmlEscape(
        sanitizeSaftText(cust.nif, 30, "999999999").value
      )}</CustomerTaxID>`
    );
    xmlParts.push(
      `      <CompanyName>${xmlEscape(sanitizeSaftText(cust.name, 100, cid).value)}</CompanyName>`
    );
    xmlParts.push(`      <BillingAddress>`);
    xmlParts.push(
      `        <AddressDetail>${xmlEscape(
        sanitizeSaftText(cust.address, 210, "Desconhecido").value
      )}</AddressDetail>`
    );
    xmlParts.push(
      `        <City>${xmlEscape(sanitizeSaftText(cust.city, 50, "Desconhecido").value)}</City>`
    );
    if (cust.postalCode.trim()) {
      xmlParts.push(
        `        <PostalCode>${xmlEscape(sanitizeSaftText(cust.postalCode, 20, "").value)}</PostalCode>`
      );
    }
    if (cust.province.trim()) {
      xmlParts.push(
        `        <Province>${xmlEscape(sanitizeSaftText(cust.province, 50, "").value)}</Province>`
      );
    }
    xmlParts.push(`        <Country>${xmlEscape(country)}</Country>`);
    xmlParts.push(`      </BillingAddress>`);
    if (cust.phone.trim()) {
      xmlParts.push(
        `      <Telephone>${xmlEscape(sanitizeSaftText(cust.phone, 20, "").value)}</Telephone>`
      );
    }
    if (cust.email.trim()) {
      xmlParts.push(
        `      <Email>${xmlEscape(sanitizeSaftText(cust.email, 60, "").value)}</Email>`
      );
    }
    xmlParts.push(`      <SelfBillingIndicator>${cust.selfBilling ? 1 : 0}</SelfBillingIndicator>`);
    xmlParts.push(`    </Customer>`);
  }

  // 2.3 Supplier (Tabela de Fornecedores)
  for (const sup of exportedSuppliers) {
    const sid = sanitizeSaftNoSpaceToken(sup.code, 30, sup.id.slice(0, 12)).value;
    supplierCodeMap.set(sup.id, sid);
    const linkedAcc = sup.accountId ? accountById.get(sup.accountId) : undefined;
    const country = sanitizeIsoCountry(sup.countryCode);

    xmlParts.push(`    <Supplier>`);
    xmlParts.push(`      <SupplierID>${xmlEscape(sid)}</SupplierID>`);
    xmlParts.push(
      `      <AccountID>${xmlEscape(
        linkedAcc ? linkedAcc.code.slice(0, 30) : "Desconhecido"
      )}</AccountID>`
    );
    xmlParts.push(
      `      <SupplierTaxID>${xmlEscape(
        sanitizeSaftText(sup.nif, 20, "999999999").value
      )}</SupplierTaxID>`
    );
    xmlParts.push(
      `      <CompanyName>${xmlEscape(sanitizeSaftText(sup.name, 100, sid).value)}</CompanyName>`
    );
    xmlParts.push(`      <BillingAddress>`);
    xmlParts.push(
      `        <AddressDetail>${xmlEscape(
        sanitizeSaftText(sup.address, 210, "Desconhecido").value
      )}</AddressDetail>`
    );
    xmlParts.push(
      `        <City>${xmlEscape(sanitizeSaftText(sup.city, 50, "Desconhecido").value)}</City>`
    );
    if (sup.postalCode.trim()) {
      xmlParts.push(
        `        <PostalCode>${xmlEscape(sanitizeSaftText(sup.postalCode, 20, "").value)}</PostalCode>`
      );
    }
    if (sup.province.trim()) {
      xmlParts.push(
        `        <Province>${xmlEscape(sanitizeSaftText(sup.province, 50, "").value)}</Province>`
      );
    }
    xmlParts.push(`        <Country>${xmlEscape(country)}</Country>`);
    xmlParts.push(`      </BillingAddress>`);
    if (sup.phone.trim()) {
      xmlParts.push(
        `      <Telephone>${xmlEscape(sanitizeSaftText(sup.phone, 20, "").value)}</Telephone>`
      );
    }
    if (sup.email.trim()) {
      xmlParts.push(
        `      <Email>${xmlEscape(sanitizeSaftText(sup.email, 60, "").value)}</Email>`
      );
    }
    xmlParts.push(`      <SelfBillingIndicator>${sup.selfBilling ? 1 : 0}</SelfBillingIndicator>`);
    xmlParts.push(`    </Supplier>`);
  }

  // 2.4 TaxTable completa 2026 sem duplicados (14% NOR, 7% RED, 5% INT, 1% Cabinda OUT/AO-CAB, 0% ISE, IS 1% OUT, NS)
  xmlParts.push(`    <TaxTable>`);
  const seenTaxKeys = new Set<string>();
  for (const rate of ANGOLA_SAFT_TAX_TABLE_2026) {
    const key = `${rate.taxType}:${rate.taxCountryRegion}:${rate.taxCode}:${rate.taxPercentage}`;
    if (seenTaxKeys.has(key)) continue;
    seenTaxKeys.add(key);
    xmlParts.push(`      <TaxTableEntry>`);
    xmlParts.push(`        <TaxType>${xmlEscape(rate.taxType)}</TaxType>`);
    xmlParts.push(`        <TaxCountryRegion>${xmlEscape(rate.taxCountryRegion)}</TaxCountryRegion>`);
    xmlParts.push(`        <TaxCode>${xmlEscape(rate.taxCode)}</TaxCode>`);
    xmlParts.push(`        <Description>${xmlEscape(rate.description)}</Description>`);
    xmlParts.push(`        <TaxPercentage>${xmlEscape(rate.taxPercentage)}</TaxPercentage>`);
    xmlParts.push(`      </TaxTableEntry>`);
  }
  xmlParts.push(`    </TaxTable>`);
  xmlParts.push(`  </MasterFiles>`);

  // 3. GENERAL LEDGER ENTRIES
  xmlParts.push(`  <GeneralLedgerEntries>`);
  xmlParts.push(`    <NumberOfEntries>${entriesRows.length}</NumberOfEntries>`);
  xmlParts.push(`    <TotalDebit>${minorToSaftDecimal(totalDebitMinor)}</TotalDebit>`);
  xmlParts.push(`    <TotalCredit>${minorToSaftDecimal(totalCreditMinor)}</TotalCredit>`);

  const usedTxIds = new Set<string>();

  for (const [journalId, jEntries] of entriesByJournal.entries()) {
    const journal = journalMap.get(journalId);
    const jCodeRes = sanitizeSaftNoSpaceToken(journal?.code ?? "GERAL", 30, "GERAL");
    if (jCodeRes.truncated) {
      truncations.push({
        field: "JournalID",
        original: jCodeRes.original,
        exported: jCodeRes.value,
        maxLength: 30,
      });
    }
    const jName = sanitizeSaftText(journal?.name ?? "Diário Geral", 60, "Diário Geral").value;
    xmlParts.push(`    <Journal>`);
    xmlParts.push(`      <JournalID>${xmlEscape(jCodeRes.value)}</JournalID>`);
    xmlParts.push(`      <Description>${xmlEscape(jName)}</Description>`);

    for (const entry of jEntries) {
      const monthNum = Math.min(Math.max(Number(entry.entryDate.slice(5, 7)) || 1, 1), 12);

      const rawSourceUser =
        userNameMap.get(entry.postedBy ?? entry.createdBy ?? "") ?? ctx.user.name;
      const sourceUserRes = sanitizeSaftText(rawSourceUser, 30, "Admin");
      if (sourceUserRes.truncated) {
        truncations.push({
          field: "SourceID",
          entryNumber: entry.entryNumber,
          original: sourceUserRes.original,
          exported: sourceUserRes.value,
          maxLength: 30,
        });
      }

      const rawArchival =
        (entry.sourceDocumentId ? docMap.get(entry.sourceDocumentId) : null) ??
        `LANC-${entry.entryNumber}`;
      const archivalRes = sanitizeSaftNoSpaceToken(rawArchival, 20, `LANC-${entry.entryNumber}`);
      if (archivalRes.truncated) {
        truncations.push({
          field: "DocArchivalNumber",
          entryNumber: entry.entryNumber,
          original: archivalRes.original,
          exported: archivalRes.value,
          maxLength: 20,
        });
      }

      // Garante TransactionID único e conforme padrão XSD `YYYY-MM-DD <JournalID> <DocArchivalNumber>`
      let archivalFinal = archivalRes.value;
      let txId = `${entry.entryDate} ${jCodeRes.value} ${archivalFinal}`;
      if (usedTxIds.has(txId)) {
        const suffix = `-${entry.entryNumber}`;
        archivalFinal = `${archivalRes.value.slice(0, Math.max(1, 20 - suffix.length))}${suffix}`;
        txId = `${entry.entryDate} ${jCodeRes.value} ${archivalFinal}`;
      }
      usedTxIds.add(txId);

      const glPostingDate = (entry.postedAt ?? entry.createdAt).toISOString().slice(0, 10);
      const sysEntryDate = entry.createdAt.toISOString().slice(0, 19);
      const entryLines = linesByEntry.get(entry.id) ?? [];
      const debitLines = entryLines.filter((l) => Number(l.debitMinor) > 0);
      const creditLines = entryLines.filter((l) => Number(l.creditMinor) > 0);

      if (debitLines.length === 0 || creditLines.length === 0) {
        errors.push(
          `Lançamento #${entry.entryNumber} não possui simultaneamente linhas de débito e de crédito válidas.`
        );
      }

      xmlParts.push(`      <Transaction>`);
      xmlParts.push(`        <TransactionID>${xmlEscape(txId.slice(0, 70))}</TransactionID>`);
      xmlParts.push(`        <Period>${monthNum}</Period>`);
      xmlParts.push(`        <TransactionDate>${entry.entryDate}</TransactionDate>`);
      xmlParts.push(`        <SourceID>${xmlEscape(sourceUserRes.value)}</SourceID>`);
      xmlParts.push(
        `        <Description>${xmlEscape(
          sanitizeSaftText(entry.description, 200, "Lançamento").value
        )}</Description>`
      );
      xmlParts.push(`        <DocArchivalNumber>${xmlEscape(archivalFinal)}</DocArchivalNumber>`);
      xmlParts.push(
        `        <TransactionType>${entry.reversalOfEntryId ? "R" : "N"}</TransactionType>`
      );
      xmlParts.push(`        <GLPostingDate>${glPostingDate}</GLPostingDate>`);

      if (entry.counterpartyId) {
        const cp = counterpartyById.get(entry.counterpartyId);
        if (cp) {
          if (cp.kind === "SUPPLIER" && supplierCodeMap.has(cp.id)) {
            xmlParts.push(
              `        <SupplierID>${xmlEscape(supplierCodeMap.get(cp.id)!)}</SupplierID>`
            );
          } else if (customerCodeMap.has(cp.id)) {
            xmlParts.push(
              `        <CustomerID>${xmlEscape(customerCodeMap.get(cp.id)!)}</CustomerID>`
            );
          }
        }
      }

      xmlParts.push(`        <Lines>`);

      // XSD oficial SAFTAO1.01_01.xsd exige <xs:sequence>: TODAS as <DebitLine> primeiro, depois TODAS as <CreditLine>
      for (const dl of debitLines) {
        const acc = accountById.get(dl.accountId);
        xmlParts.push(`          <DebitLine>`);
        xmlParts.push(`            <RecordID>${entry.entryNumber}-${dl.lineNumber}</RecordID>`);
        xmlParts.push(
          `            <AccountID>${xmlEscape((acc?.code ?? "0").slice(0, 30))}</AccountID>`
        );
        if (dl.sourceDocumentId && docMap.has(dl.sourceDocumentId)) {
          const srcDocRes = sanitizeSaftText(docMap.get(dl.sourceDocumentId), 30, "");
          if (srcDocRes.truncated) {
            truncations.push({
              field: "SourceDocumentID",
              entryNumber: entry.entryNumber,
              original: srcDocRes.original,
              exported: srcDocRes.value,
              maxLength: 30,
            });
          }
          xmlParts.push(`            <SourceDocumentID>${xmlEscape(srcDocRes.value)}</SourceDocumentID>`);
        }
        xmlParts.push(`            <SystemEntryDate>${sysEntryDate}</SystemEntryDate>`);
        xmlParts.push(
          `            <Description>${xmlEscape(
            sanitizeSaftText(dl.description, 200, entry.description).value
          )}</Description>`
        );
        xmlParts.push(
          `            <DebitAmount>${minorToSaftDecimal(Number(dl.debitMinor))}</DebitAmount>`
        );
        xmlParts.push(`          </DebitLine>`);
      }

      for (const cl of creditLines) {
        const acc = accountById.get(cl.accountId);
        xmlParts.push(`          <CreditLine>`);
        xmlParts.push(`            <RecordID>${entry.entryNumber}-${cl.lineNumber}</RecordID>`);
        xmlParts.push(
          `            <AccountID>${xmlEscape((acc?.code ?? "0").slice(0, 30))}</AccountID>`
        );
        if (cl.sourceDocumentId && docMap.has(cl.sourceDocumentId)) {
          const srcDocRes = sanitizeSaftText(docMap.get(cl.sourceDocumentId), 30, "");
          if (srcDocRes.truncated) {
            truncations.push({
              field: "SourceDocumentID",
              entryNumber: entry.entryNumber,
              original: srcDocRes.original,
              exported: srcDocRes.value,
              maxLength: 30,
            });
          }
          xmlParts.push(`            <SourceDocumentID>${xmlEscape(srcDocRes.value)}</SourceDocumentID>`);
        }
        xmlParts.push(`            <SystemEntryDate>${sysEntryDate}</SystemEntryDate>`);
        xmlParts.push(
          `            <Description>${xmlEscape(
            sanitizeSaftText(cl.description, 200, entry.description).value
          )}</Description>`
        );
        xmlParts.push(
          `            <CreditAmount>${minorToSaftDecimal(Number(cl.creditMinor))}</CreditAmount>`
        );
        xmlParts.push(`          </CreditLine>`);
      }

      xmlParts.push(`        </Lines>`);
      xmlParts.push(`      </Transaction>`);
    }

    xmlParts.push(`    </Journal>`);
  }

  xmlParts.push(`  </GeneralLedgerEntries>`);
  xmlParts.push(`</AuditFile>\n`);

  if (truncations.length > 0) {
    const sample = truncations
      .slice(0, 3)
      .map((t) => `${t.field} ("${t.original}" → "${t.exported}")`)
      .join("; ");
    warnings.push(
      `${pluralPt(truncations.length, "campo foi truncado", "campos foram truncados")} para respeitar o limite do XSD SAF-T (AO) (identificador completo preservado no rastreio): ${sample}.`
    );
  }

  const xml = xmlParts.join("\n");
  const fileName = `SAFT-AO_${taxRegNumber}_${startDate}_${endDate}.xml`;

  // Auditoria separada: validação (SAFT_AO_VALIDATED) NÃO inflaciona métricas nem regista SAFT_AO_EXPORTED
  const countLabel = `${pluralPt(entriesRows.length, "lançamento", "lançamentos")}, ${pluralPt(
    exportedAccounts.length,
    "conta",
    "contas"
  )}`;

  if (mode === "download") {
    await Promise.all([
      recordAudit(db, {
        workspaceId: ctx.workspace.id,
        companyId: company.id,
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        action: "SAFT_AO_EXPORTED",
        entityType: "company",
        entityId: company.id,
        summary: `SAF-T (AO) 1.01_01 exportado (${startDate} a ${endDate}, ${countLabel}).`,
        after: {
          startDate,
          endDate,
          fiscalYear,
          entriesCount: entriesRows.length,
          accountsCount: exportedAccounts.length,
          customersCount: exportedCustomers.length,
          suppliersCount: exportedSuppliers.length,
          totalDebitMinor,
          totalCreditMinor,
          truncationsCount: truncations.length,
        },
      }),
      recordProductivityEvent(db, {
        workspaceId: ctx.workspace.id,
        companyId: company.id,
        actorUserId: ctx.user.id,
        eventType: "SAFT_AO_EXPORTED",
        itemCount: entriesRows.length,
        outcome: errors.length === 0 ? "SUCCESS" : "ERROR",
        metadata: { basis, truncationsCount: truncations.length },
      }),
    ]);
  } else {
    await recordAudit(db, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "SAFT_AO_VALIDATED",
      entityType: "company",
      entityId: company.id,
      summary: `Pré-validação SAF-T (AO) 1.01_01 executada (${startDate} a ${endDate}, ${countLabel}).`,
      after: {
        startDate,
        endDate,
        fiscalYear,
        entriesCount: entriesRows.length,
        accountsCount: exportedAccounts.length,
        errorsCount: errors.length,
        warningsCount: warnings.length,
      },
    });
  }

  return {
    ok: errors.length === 0,
    schemaVersion: "1.01_01",
    namespace: "urn:OECD:StandardAuditFile-Tax:AO_1.01_01",
    taxAccountingBasis: basis,
    fileName,
    errors,
    warnings,
    truncations,
    taxExemptionCodes: ANGOLA_AGT_TAX_EXEMPTION_CODES,
    summary: {
      companyName: company.name,
      nif: company.nif,
      fiscalYear,
      startDate,
      endDate,
      accountsCount: exportedAccounts.length,
      customersCount: exportedCustomers.length,
      suppliersCount: exportedSuppliers.length,
      entriesCount: entriesRows.length,
      totalDebitMinor,
      totalCreditMinor,
      isBalanced: totalDebitMinor === totalCreditMinor,
      softwareValidationNumber,
      productCompanyTaxId,
    },
    complianceNote:
      "Ficheiro estruturado conforme o XSD oficial SAF-T (AO) v1.01_01 (Contabilidade) para validação e submissão no Portal do Contribuinte da AGT. Não afirma certificação ou homologação formal da AGT enquanto SoftwareValidationNumber for '0'.",
    xml,
  };
}
