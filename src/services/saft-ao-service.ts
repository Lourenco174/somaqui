import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  accountingPeriods,
  accounts,
  companies,
  documents,
  journalEntries,
  journalEntryLines,
  journals,
  users,
} from "@/db/schema";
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

function sanitizeDigits(raw: string, fallback = "999999999"): string {
  const digits = raw.replace(/\D+/g, "");
  return digits.length > 0 ? digits.slice(0, 20) : fallback;
}

function sanitizeSaftText(raw: string | null | undefined, maxLen: number, fallback: string): string {
  const cleaned = (raw ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim();
  const value = cleaned.length > 0 ? cleaned : fallback;
  return value.slice(0, maxLen);
}

/**
 * Gera e valida ficheiro XML no esquema SAF-T (AO) v1.01_01 (`urn:OECD:StandardAuditFile-Tax:AO_1.01_01`)
 * para Contabilidade (`TaxAccountingBasis` = `C`) a submeter/conferir no Portal do Contribuinte da AGT.
 *
 * Transparência obrigatória: o campo `SoftwareValidationNumber` usa o número configurado na empresa
 * ou na variável de ambiente `SOMAQUI_AGT_SOFTWARE_VALIDATION_NUMBER` (por omissão "0" até
 * homologação formal emitida pela AGT — nunca fabrica certificados falsos).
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
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "exportar o ficheiro SAF-T (AO)");
  await assertCompanyAccess(db, ctx, input.companyId);

  const [company] = await db
    .select()
    .from(companies)
    .where(and(eq(companies.id, input.companyId), eq(companies.workspaceId, ctx.workspace.id)))
    .limit(1);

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

  const nifDigits = company.nif.replace(/\D+/g, "");
  if (nifDigits.length < 5) {
    errors.push("NIF da empresa inválido ou em falta. Actualize o NIF nos dados da empresa.");
  } else if (nifDigits.length < 9) {
    warnings.push(
      `O NIF registado (${company.nif}) tem menos de 9 dígitos; confirme o NIF oficial da AGT antes de submeter.`
    );
  }
  if (!company.address.trim()) {
    warnings.push(
      'Endereço fiscal da empresa não preenchido; o XML usará "Desconhecido" em AddressDetail.'
    );
  }

  const softwareValidationNumber =
    (company.softwareValidationNumber && company.softwareValidationNumber !== "0"
      ? company.softwareValidationNumber
      : process.env.SOMAQUI_AGT_SOFTWARE_VALIDATION_NUMBER?.trim()) || "0";

  if (softwareValidationNumber === "0") {
    warnings.push(
      'SoftwareValidationNumber definido como "0" (sem número de certificado AGT configurado). Configure o número oficial emitido pela AGT nos dados da empresa antes da submissão definitiva.'
    );
  }

  const productCompanyTaxId = sanitizeDigits(
    process.env.SOMAQUI_PRODUCER_NIF?.trim() || "999999999",
    "999999999"
  );

  // Carregar contas, diários, balancete (saldos de abertura/fecho) e lançamentos publicados
  const [companyAccounts, companyJournals, tb, entriesRows, workspaceUsers] = await Promise.all([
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
  ]);

  const userNameMap = new Map(workspaceUsers.map((u) => [u.id, u.name]));
  const accountById = new Map(companyAccounts.map((a) => [a.id, a]));
  const tbByAccountId = new Map(tb.rows.map((r) => [r.accountId, r]));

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
      "Não existem lançamentos publicados (POSTED) no intervalo seleccionado. O ficheiro SAF-T conterá apenas cabeçalho e plano de contas."
    );
  }

  // Contas a incluir em GeneralLedgerAccounts: todas as contas movimentadas + seus ancestrais + contas de saldo
  const accountByCode = new Map(companyAccounts.map((a) => [a.code, a]));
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
  // Se não houver movimentos ainda, incluir as contas principais de nível 1 e 2
  if (includedAccountIds.size === 0) {
    for (const acc of companyAccounts.filter((a) => a.level <= 2)) {
      includedAccountIds.add(acc.id);
    }
  }

  const exportedAccounts = Array.from(includedAccountIds)
    .map((id) => accountById.get(id)!)
    .filter(Boolean)
    .sort((a, b) => comparePgcCodes(a.code, b.code));

  const todayIso = new Date().toISOString().slice(0, 10);
  const basis = input.taxAccountingBasis ?? "C";
  const journalMap = new Map(companyJournals.map((j) => [j.id, j]));

  // Agrupar lançamentos por diário
  const entriesByJournal = new Map<string, typeof entriesRows>();
  for (const entry of entriesRows) {
    const arr = entriesByJournal.get(entry.journalId) ?? [];
    arr.push(entry);
    entriesByJournal.set(entry.journalId, arr);
  }

  // Construir XML seguindo estritamente a ordem XSD `urn:OECD:StandardAuditFile-Tax:AO_1.01_01`
  const xmlParts: string[] = [];
  xmlParts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  xmlParts.push(
    `<AuditFile xmlns="urn:OECD:StandardAuditFile-Tax:AO_1.01_01" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
  );

  // 1. HEADER
  xmlParts.push(`  <Header>`);
  xmlParts.push(`    <AuditFileVersion>1.01_01</AuditFileVersion>`);
  xmlParts.push(`    <CompanyID>${xmlEscape(sanitizeDigits(company.nif, company.id.slice(0, 20)))}</CompanyID>`);
  xmlParts.push(`    <TaxRegistrationNumber>${xmlEscape(sanitizeDigits(company.nif))}</TaxRegistrationNumber>`);
  xmlParts.push(`    <TaxAccountingBasis>${xmlEscape(basis)}</TaxAccountingBasis>`);
  xmlParts.push(`    <CompanyName>${xmlEscape(sanitizeSaftText(company.name, 100, "Empresa"))}</CompanyName>`);
  if (company.commercialName.trim()) {
    xmlParts.push(
      `    <BusinessName>${xmlEscape(sanitizeSaftText(company.commercialName, 60, company.name))}</BusinessName>`
    );
  }
  xmlParts.push(`    <CompanyAddress>`);
  xmlParts.push(
    `      <AddressDetail>${xmlEscape(sanitizeSaftText(company.address, 210, "Desconhecido"))}</AddressDetail>`
  );
  xmlParts.push(
    `      <City>${xmlEscape(sanitizeSaftText(company.city, 50, "Luanda"))}</City>`
  );
  if (company.postalCode.trim()) {
    xmlParts.push(
      `      <PostalCode>${xmlEscape(sanitizeSaftText(company.postalCode, 20, "0000"))}</PostalCode>`
    );
  }
  xmlParts.push(
    `      <Province>${xmlEscape(sanitizeSaftText(company.province, 50, "Luanda"))}</Province>`
  );
  xmlParts.push(`      <Country>AO</Country>`);
  xmlParts.push(`    </CompanyAddress>`);
  xmlParts.push(`    <FiscalYear>${fiscalYear}</FiscalYear>`);
  xmlParts.push(`    <StartDate>${startDate}</StartDate>`);
  xmlParts.push(`    <EndDate>${endDate}</EndDate>`);
  xmlParts.push(`    <CurrencyCode>${xmlEscape(company.defaultCurrency || "AOA")}</CurrencyCode>`);
  xmlParts.push(`    <DateCreated>${todayIso}</DateCreated>`);
  xmlParts.push(`    <TaxEntity>${xmlEscape(sanitizeSaftText(company.taxEntity, 20, "Global"))}</TaxEntity>`);
  xmlParts.push(`    <ProductCompanyTaxID>${xmlEscape(productCompanyTaxId)}</ProductCompanyTaxID>`);
  xmlParts.push(`    <SoftwareValidationNumber>${xmlEscape(softwareValidationNumber)}</SoftwareValidationNumber>`);
  xmlParts.push(`    <ProductID>Somaqui/Contabilidade</ProductID>`);
  xmlParts.push(`    <ProductVersion>1.0.0</ProductVersion>`);
  if (company.phone.trim()) {
    xmlParts.push(`    <Telephone>${xmlEscape(sanitizeSaftText(company.phone, 20, ""))}</Telephone>`);
  }
  if (company.contactEmail.trim()) {
    xmlParts.push(`    <Email>${xmlEscape(sanitizeSaftText(company.contactEmail, 60, ""))}</Email>`);
  }
  xmlParts.push(`  </Header>`);

  // 2. MASTER FILES
  xmlParts.push(`  <MasterFiles>`);
  xmlParts.push(`    <GeneralLedgerAccounts>`);
  xmlParts.push(`      <TaxonomyReference>P</TaxonomyReference>`);
  for (const acc of exportedAccounts) {
    const bal = tbByAccountId.get(acc.id);
    const groupingCategory =
      acc.level <= 1 ? "GR" : acc.postingPolicy === "AGGREGATION" ? "GA" : "GM";
    xmlParts.push(`      <Account>`);
    xmlParts.push(`        <AccountID>${xmlEscape(acc.code.slice(0, 30))}</AccountID>`);
    xmlParts.push(
      `        <AccountDescription>${xmlEscape(sanitizeSaftText(acc.name, 100, acc.code))}</AccountDescription>`
    );
    xmlParts.push(
      `        <OpeningDebitBalance>${minorToSaftDecimal(bal?.openingDebitMinor ?? 0)}</OpeningDebitBalance>`
    );
    xmlParts.push(
      `        <OpeningCreditBalance>${minorToSaftDecimal(bal?.openingCreditMinor ?? 0)}</OpeningCreditBalance>`
    );
    xmlParts.push(
      `        <ClosingDebitBalance>${minorToSaftDecimal(bal?.closingDebitMinor ?? 0)}</ClosingDebitBalance>`
    );
    xmlParts.push(
      `        <ClosingCreditBalance>${minorToSaftDecimal(bal?.closingCreditMinor ?? 0)}</ClosingCreditBalance>`
    );
    xmlParts.push(`        <GroupingCategory>${groupingCategory}</GroupingCategory>`);
    if (groupingCategory !== "GR" && acc.parentCode) {
      xmlParts.push(`        <GroupingCode>${xmlEscape(acc.parentCode.slice(0, 30))}</GroupingCode>`);
    }
    xmlParts.push(`      </Account>`);
  }
  xmlParts.push(`    </GeneralLedgerAccounts>`);
  xmlParts.push(`    <TaxTable>`);
  xmlParts.push(`      <TaxTableEntry>`);
  xmlParts.push(`        <TaxType>IVA</TaxType>`);
  xmlParts.push(`        <TaxCountryRegion>AO</TaxCountryRegion>`);
  xmlParts.push(`        <TaxCode>NOR</TaxCode>`);
  xmlParts.push(`        <Description>IVA Taxa Normal (14%)</Description>`);
  xmlParts.push(`        <TaxPercentage>14.00</TaxPercentage>`);
  xmlParts.push(`      </TaxTableEntry>`);
  xmlParts.push(`      <TaxTableEntry>`);
  xmlParts.push(`        <TaxType>IVA</TaxType>`);
  xmlParts.push(`        <TaxCountryRegion>AO</TaxCountryRegion>`);
  xmlParts.push(`        <TaxCode>RED</TaxCode>`);
  xmlParts.push(`        <Description>IVA Taxa Reduzida (7%)</Description>`);
  xmlParts.push(`        <TaxPercentage>7.00</TaxPercentage>`);
  xmlParts.push(`      </TaxTableEntry>`);
  xmlParts.push(`      <TaxTableEntry>`);
  xmlParts.push(`        <TaxType>IVA</TaxType>`);
  xmlParts.push(`        <TaxCountryRegion>AO</TaxCountryRegion>`);
  xmlParts.push(`        <TaxCode>ISE</TaxCode>`);
  xmlParts.push(`        <Description>Isento de IVA</Description>`);
  xmlParts.push(`        <TaxPercentage>0.00</TaxPercentage>`);
  xmlParts.push(`      </TaxTableEntry>`);
  xmlParts.push(`    </TaxTable>`);
  xmlParts.push(`  </MasterFiles>`);

  // 3. GENERAL LEDGER ENTRIES
  xmlParts.push(`  <GeneralLedgerEntries>`);
  xmlParts.push(`    <NumberOfEntries>${entriesRows.length}</NumberOfEntries>`);
  xmlParts.push(`    <TotalDebit>${minorToSaftDecimal(totalDebitMinor)}</TotalDebit>`);
  xmlParts.push(`    <TotalCredit>${minorToSaftDecimal(totalCreditMinor)}</TotalCredit>`);

  for (const [journalId, jEntries] of entriesByJournal.entries()) {
    const journal = journalMap.get(journalId);
    const jCode = sanitizeSaftText(journal?.code ?? "GERAL", 30, "GERAL");
    const jName = sanitizeSaftText(journal?.name ?? "Diário Geral", 60, "Diário Geral");
    xmlParts.push(`    <Journal>`);
    xmlParts.push(`      <JournalID>${xmlEscape(jCode)}</JournalID>`);
    xmlParts.push(`      <Description>${xmlEscape(jName)}</Description>`);

    for (const entry of jEntries) {
      const monthNum = Math.min(Math.max(Number(entry.entryDate.slice(5, 7)) || 1, 1), 12);
      const txId = `${entry.entryDate} ${jCode} ${entry.entryNumber}`;
      const sourceUser = sanitizeSaftText(
        userNameMap.get(entry.postedBy ?? entry.createdBy ?? "") ?? ctx.user.name,
        30,
        "Admin"
      );
      const archivalNum = sanitizeSaftText(
        (entry.sourceDocumentId ? docMap.get(entry.sourceDocumentId) : null) ??
          `LANC-${entry.entryNumber}`,
        20,
        String(entry.entryNumber)
      );
      const glPostingDate = (entry.postedAt ?? entry.createdAt).toISOString().slice(0, 10);
      const sysEntryDate = entry.createdAt.toISOString().slice(0, 19);
      const entryLines = linesByEntry.get(entry.id) ?? [];
      const creditLines = entryLines.filter((l) => Number(l.creditMinor) > 0);
      const debitLines = entryLines.filter((l) => Number(l.debitMinor) > 0);

      xmlParts.push(`      <Transaction>`);
      xmlParts.push(`        <TransactionID>${xmlEscape(txId.slice(0, 70))}</TransactionID>`);
      xmlParts.push(`        <Period>${monthNum}</Period>`);
      xmlParts.push(`        <TransactionDate>${entry.entryDate}</TransactionDate>`);
      xmlParts.push(`        <SourceID>${xmlEscape(sourceUser)}</SourceID>`);
      xmlParts.push(
        `        <Description>${xmlEscape(sanitizeSaftText(entry.description, 200, "Lançamento"))}</Description>`
      );
      xmlParts.push(`        <DocArchivalNumber>${xmlEscape(archivalNum)}</DocArchivalNumber>`);
      xmlParts.push(`        <TransactionType>${entry.reversalOfEntryId ? "R" : "N"}</TransactionType>`);
      xmlParts.push(`        <GLPostingDate>${glPostingDate}</GLPostingDate>`);
      xmlParts.push(`        <Lines>`);

      // XSD SAFT-AO exige CreditLine antes de DebitLine
      for (const cl of creditLines) {
        const acc = accountById.get(cl.accountId);
        xmlParts.push(`          <CreditLine>`);
        xmlParts.push(`            <RecordID>${entry.entryNumber}-${cl.lineNumber}</RecordID>`);
        xmlParts.push(`            <AccountID>${xmlEscape((acc?.code ?? "0").slice(0, 30))}</AccountID>`);
        if (cl.sourceDocumentId && docMap.has(cl.sourceDocumentId)) {
          xmlParts.push(
            `            <SourceDocumentID>${xmlEscape(sanitizeSaftText(docMap.get(cl.sourceDocumentId), 60, ""))}</SourceDocumentID>`
          );
        }
        xmlParts.push(`            <SystemEntryDate>${sysEntryDate}</SystemEntryDate>`);
        xmlParts.push(
          `            <Description>${xmlEscape(sanitizeSaftText(cl.description, 200, entry.description))}</Description>`
        );
        xmlParts.push(
          `            <CreditAmount>${minorToSaftDecimal(Number(cl.creditMinor))}</CreditAmount>`
        );
        xmlParts.push(`          </CreditLine>`);
      }

      for (const dl of debitLines) {
        const acc = accountById.get(dl.accountId);
        xmlParts.push(`          <DebitLine>`);
        xmlParts.push(`            <RecordID>${entry.entryNumber}-${dl.lineNumber}</RecordID>`);
        xmlParts.push(`            <AccountID>${xmlEscape((acc?.code ?? "0").slice(0, 30))}</AccountID>`);
        if (dl.sourceDocumentId && docMap.has(dl.sourceDocumentId)) {
          xmlParts.push(
            `            <SourceDocumentID>${xmlEscape(sanitizeSaftText(docMap.get(dl.sourceDocumentId), 60, ""))}</SourceDocumentID>`
          );
        }
        xmlParts.push(`            <SystemEntryDate>${sysEntryDate}</SystemEntryDate>`);
        xmlParts.push(
          `            <Description>${xmlEscape(sanitizeSaftText(dl.description, 200, entry.description))}</Description>`
        );
        xmlParts.push(
          `            <DebitAmount>${minorToSaftDecimal(Number(dl.debitMinor))}</DebitAmount>`
        );
        xmlParts.push(`          </DebitLine>`);
      }

      xmlParts.push(`        </Lines>`);
      xmlParts.push(`      </Transaction>`);
    }

    xmlParts.push(`    </Journal>`);
  }

  xmlParts.push(`  </GeneralLedgerEntries>`);
  xmlParts.push(`</AuditFile>\n`);

  const xml = xmlParts.join("\n");
  const fileName = `SAFT-AO_${sanitizeDigits(company.nif, "empresa")}_${startDate}_${endDate}.xml`;

  await Promise.all([
    recordAudit(db, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "SAFT_AO_EXPORTED",
      entityType: "company",
      entityId: company.id,
      summary: `SAF-T (AO) 1.01_01 gerado (${startDate} a ${endDate}, ${entriesRows.length} lançamentos, ${exportedAccounts.length} contas).`,
      after: {
        startDate,
        endDate,
        fiscalYear,
        entriesCount: entriesRows.length,
        accountsCount: exportedAccounts.length,
        totalDebitMinor,
        totalCreditMinor,
      },
    }),
    recordProductivityEvent(db, {
      workspaceId: ctx.workspace.id,
      companyId: company.id,
      actorUserId: ctx.user.id,
      eventType: "SAFT_AO_EXPORTED",
      itemCount: entriesRows.length,
      outcome: errors.length === 0 ? "SUCCESS" : "ERROR",
      metadata: { basis },
    }),
  ]);

  return {
    ok: errors.length === 0,
    schemaVersion: "1.01_01",
    namespace: "urn:OECD:StandardAuditFile-Tax:AO_1.01_01",
    taxAccountingBasis: basis,
    fileName,
    errors,
    warnings,
    summary: {
      companyName: company.name,
      nif: company.nif,
      fiscalYear,
      startDate,
      endDate,
      accountsCount: exportedAccounts.length,
      entriesCount: entriesRows.length,
      totalDebitMinor,
      totalCreditMinor,
      isBalanced: totalDebitMinor === totalCreditMinor,
      softwareValidationNumber,
    },
    complianceNote:
      "Ficheiro estruturado no esquema SAF-T (AO) v1.01_01 (Contabilidade) para validação e submissão no Portal do Contribuinte da AGT. Não afirma homologação formal da AGT enquanto SoftwareValidationNumber for '0'.",
    xml,
  };
}
