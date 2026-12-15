import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import {
  classifyAngolaBankMovement,
  detectAngolaBankProfile,
  findOneToManyMatches,
} from "@/services/angola-bank-parsers";
import { createCompany, listAccounts, listJournals, listPeriods } from "@/services/company-service";
import {
  answerAccountingQuestionWithCitations,
  generateClosePreparationDrafts,
  runCopilotAudit,
} from "@/services/copilot-audit-service";
import {
  createSignedFileToken,
  readDecryptedPrivateFile,
  uploadDocumentFileToPrivateVault,
} from "@/services/document-vault-service";
import { createDocument } from "@/services/document-task-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import { createRecurringTemplate, runRecurringTemplatesForPeriod } from "@/services/recurring-service";
import {
  importSaftAccountingMigration,
  importSaftBillingToDraftEntries,
} from "@/services/saft-importer-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Fase 2 — Automação Radical: Cofre Privado OCR/QR, Recorrentes, SAF-T Faturação, Bancos AO e Copilot", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let otherWsCtx: AuthContext;
  let companyId: string;
  let periodId: string;
  let periodStart: string;
  let journalId: string;
  let accByCode: Map<string, string>;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Escritório Automação Fase 2",
      adminName: "Dr. Carlos Automação",
      email: "carlos@auto-ao.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const otherReg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Outro Escritório Isolado",
      adminName: "Intruso Isolado",
      email: "outro@auto-ao.test",
      password: "PasswordForte2026!",
    });
    otherWsCtx = (await resolveAuthContextFromToken(db, otherReg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Atlântico Logística, Lda.",
      nif: "5407778899",
      province: "Luanda",
      regimeIva: "GERAL",
      provisionFiscalSubaccounts: true,
    });
    companyId = co.id;

    const periods = await listPeriods(db, adminCtx, companyId);
    periodId = periods[0].id;
    periodStart = periods[0].startDate;
    journalId = (await listJournals(db, adminCtx, companyId))[0].id;
    accByCode = new Map((await listAccounts(db, adminCtx, companyId)).map((a) => [a.code, a.id]));
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Cofre Digital Privado AES-256-GCM + URL assinada curta + isolamento estrito + OCR/QR + duplicado semântico", async () => {
    // Regista documento existente para testar detecção semântica (mesmo fornecedor, valor, data ±3 dias, n.º escrito diferente)
    await createDocument(db, adminCtx, {
      companyId,
      periodId,
      docType: "Fatura",
      docNumber: "FT 2026/0012",
      docDate: periodStart,
      description: "ENDE Energia Luanda NIF 5401234567",
      amountMinor: 11_400_000, // 114.000 Kz
    });

    const qrContent = Buffer.from(
      `A:5401234567*B:5407778899*F:${periodStart.replace(/-/g, "")}*G:FT2026-12*N:14000.00*O:114000.00\nFornecedor: ENDE Energia Luanda`,
      "utf-8"
    );

    const uploaded = await uploadDocumentFileToPrivateVault(db, adminCtx, {
      companyId,
      filename: "factura-ende-qr.txt",
      mimeType: "text/plain",
      buffer: qrContent,
    });

    expect(uploaded.file.ocrExtracted.extractionMethod).toBe("QR_AGT");
    expect(uploaded.file.ocrExtracted.supplierNif.value).toBe("5401234567");
    expect(uploaded.file.ocrExtracted.totalMinor.value).toBe(11_400_000);
    expect(uploaded.file.ocrExtracted.vatMinor.value).toBe(1_400_000);
    expect(uploaded.file.ocrExtracted.arithmeticMismatch).toBe(false);
    expect(uploaded.file.semanticDuplicateOfId).toBeTruthy();

    // Leitura com assinatura válida devolve exacto conteúdo desencriptado
    const signedUrl = new URL(`https://somaqui.test${uploaded.file.signedUrl}`);
    const dec = await readDecryptedPrivateFile(db, adminCtx, {
      fileId: uploaded.file.id,
      exp: Number(signedUrl.searchParams.get("exp")),
      sig: signedUrl.searchParams.get("sig")!,
    });
    expect(dec.buffer.toString("utf-8")).toBe(qrContent.toString("utf-8"));

    // Assinatura expirada ou adulterada é recusada (403)
    const expired = createSignedFileToken({
      fileId: uploaded.file.id,
      workspaceId: adminCtx.workspace.id,
      companyId,
      ttlSeconds: -10,
    });
    await expect(
      readDecryptedPrivateFile(db, adminCtx, {
        fileId: uploaded.file.id,
        exp: expired.exp,
        sig: expired.sig,
      })
    ).rejects.toThrow(ForbiddenError);

    // Isolamento multi-escritório: outro escritório NÃO consegue aceder ao ficheiro (404)
    await expect(
      readDecryptedPrivateFile(db, otherWsCtx, {
        fileId: uploaded.file.id,
        exp: Number(signedUrl.searchParams.get("exp")),
        sig: signedUrl.searchParams.get("sig")!,
      })
    ).rejects.toThrow(NotFoundError);
  });

  it("2. Motor de Lançamentos Recorrentes (idempotente) + Importador SAF-T (AO) de Faturação", async () => {
    await createRecurringTemplate(db, adminCtx, {
      companyId,
      journalId,
      name: "Seguro Multirriscos Escritório",
      category: "DIFERIMENTO",
      frequency: "MONTHLY",
      dayOfMonth: 5,
      startDate: periodStart,
      totalInstallments: 12,
      lines: [
        { accountId: accByCode.get("75.2.26") ?? accByCode.get("75.2.19")!, description: "Quota mensal seguro", debitMinor: 5_000_000, creditMinor: 0 },
        { accountId: accByCode.get("37.5.1") ?? accByCode.get("43.1.1")!, description: "Diferimento despesa", debitMinor: 0, creditMinor: 5_000_000 },
      ],
    });

    const run1 = await runRecurringTemplatesForPeriod(db, adminCtx, { companyId, periodId });
    expect(run1.generated.length).toBe(1);
    const run2 = await runRecurringTemplatesForPeriod(db, adminCtx, { companyId, periodId });
    expect(run2.generated.length).toBe(0);
    expect(run2.skipped.length).toBe(1);

    // Importador SAF-T Faturação (PHC / Primavera / Moloni)
    const saftXml = `<?xml version="1.0" encoding="UTF-8"?>
<AuditFile xmlns="urn:OECD:StandardAuditFile-Tax:AO_1.01_01">
  <Header>
    <ProductID>Primavera/Facturacao</ProductID>
    <TaxAccountingBasis>F</TaxAccountingBasis>
    <CompanyName>Atlântico Logística, Lda.</CompanyName>
    <TaxRegistrationNumber>5407778899</TaxRegistrationNumber>
  </Header>
  <MasterFiles>
    <Customer>
      <CustomerID>C001</CustomerID>
      <CustomerTaxID>5401112223</CustomerTaxID>
      <CompanyName>Sonangol Distribuidora</CompanyName>
    </Customer>
  </MasterFiles>
  <SourceDocuments>
    <SalesInvoices>
      <Invoice>
        <InvoiceNo>FT 2026/100</InvoiceNo>
        <DocumentStatus><InvoiceStatus>N</InvoiceStatus></DocumentStatus>
        <InvoiceDate>${periodStart}</InvoiceDate>
        <InvoiceType>FT</InvoiceType>
        <CustomerID>C001</CustomerID>
        <Line>
          <CreditAmount>100000.00</CreditAmount>
          <Tax><TaxPercentage>14</TaxPercentage></Tax>
        </Line>
        <DocumentTotals>
          <TaxPayable>14000.00</TaxPayable>
          <NetTotal>100000.00</NetTotal>
          <GrossTotal>114000.00</GrossTotal>
        </DocumentTotals>
      </Invoice>
    </SalesInvoices>
  </SourceDocuments>
</AuditFile>`;

    const preview = await importSaftBillingToDraftEntries(db, adminCtx, {
      companyId,
      periodId,
      filename: "saft-f.xml",
      xmlText: saftXml,
      applyImport: false,
    });
    expect(preview.mode).toBe("PREVIEW");
    if (preview.mode === "PREVIEW") {
      expect(preview.inPeriodCount).toBe(1);
    }

    const applied = await importSaftBillingToDraftEntries(db, adminCtx, {
      companyId,
      periodId,
      filename: "saft-f.xml",
      xmlText: saftXml,
      applyImport: true,
    });
    expect(applied.mode).toBe("APPLIED");
    if (applied.mode === "APPLIED") {
      expect(applied.importedEntries).toBe(1);
    }

    // Reimportação idempotente não duplica
    const repeat = await importSaftBillingToDraftEntries(db, adminCtx, {
      companyId,
      periodId,
      filename: "saft-f.xml",
      xmlText: saftXml,
      applyImport: true,
    });
    if (repeat.mode === "APPLIED") {
      expect(repeat.importedEntries).toBe(0);
      expect(repeat.skippedDuplicates).toBe(1);
    }
  });

  it("3. Parsers dos 9 Bancos Angolanos (Comissões + Imposto de Selo + 1-para-N) e Copilot de Auditoria + Q&A", async () => {
    const bai = detectAngolaBankProfile("Extracto BAI Data Mov Data Valor Montante");
    expect(bai.code).toBe("BAI");

    const comm = classifyAngolaBankMovement("Comissao transferencia interbancaria SWIFT", -500_000);
    expect(comm.category).toBe("BANK_COMMISSION");
    expect(comm.suggestedPgcCode).toBe("75.2.27");
    expect(comm.estimatedStampDutyMinor).toBe(5_000);

    const stamp = classifyAngolaBankMovement("Imposto de Selo s/ Comissao", -5_000);
    expect(stamp.category).toBe("STAMP_DUTY");
    expect(stamp.suggestedPgcCode).toBe("75.3.1");

    // 1 transferência de 1.500.000 Kz paga 3 facturas (500k + 600k + 400k)
    const match1N = findOneToManyMatches(150_000_000, [
      { id: "e1", label: "FT-1", amountAbsMinor: 50_000_000, date: periodStart },
      { id: "e2", label: "FT-2", amountAbsMinor: 60_000_000, date: periodStart },
      { id: "e3", label: "FT-3", amountAbsMinor: 40_000_000, date: periodStart },
      { id: "e4", label: "FT-4", amountAbsMinor: 25_000_000, date: periodStart },
    ]);
    expect(match1N).not.toBeNull();
    expect(match1N!.matchedIds.sort()).toEqual(["e1", "e2", "e3"]);

    // Criar anomalias reais para o Copilot detectar: renda (75.2.21) sem retenção IP 15% + IVA suportado 34.5.1.3 em aberto
    const eRent = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: periodStart,
      description: "Pagamento de renda do armazém",
      lines: [
        { accountId: accByCode.get("75.2.21")!, description: "Renda mensal", debitMinor: 40_000_000, creditMinor: 0 },
        { accountId: accByCode.get("34.5.1.3")!, description: "IVA suportado por apurar", debitMinor: 5_600_000, creditMinor: 0 },
        { accountId: accByCode.get("43.1.1")!, description: "Saída Banco ___", debitMinor: 0, creditMinor: 45_600_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, eRent.id);

    const audit = await runCopilotAudit(db, adminCtx, { companyId, periodId });
    const ids = audit.findings.map((f) => f.id);
    expect(ids).toContain("OPEN_IVA_3451");
    expect(ids).toContain("MISSING_IP_RENT_15");
    expect(ids).toContain("UNRENAMED_PLACEHOLDERS");
    expect(audit.readyToClose).toBe(false);

    // 1-clique "Gerar rascunhos de regularização e apuramento"
    const prep = await generateClosePreparationDrafts(db, adminCtx, { companyId, periodId });
    expect(prep.governanceNote).toContain("RASCUNHO");

    // Pergunta em linguagem natural com citações reais
    const qa = await answerAccountingQuestionWithCitations(db, adminCtx, {
      companyId,
      periodId,
      question: "Quanto IVA estimado vou pagar este mês?",
    });
    expect(qa.answer).toContain("IVA");
    expect(qa.citations.length).toBeGreaterThan(0);
  });

  it("4. Migração Assistida SAF-T (AO) de Contabilidade (Primavera/Contas Cloud) com mapeamento PGCA e reconciliação", async () => {
    const saftAccountingXml = `<?xml version="1.0" encoding="UTF-8"?>
<AuditFile xmlns="urn:OECD:StandardAuditFile-Tax:AO_1.01_01">
  <Header>
    <ProductID>Cegid Primavera ERP Evolution</ProductID>
    <TaxAccountingBasis>C</TaxAccountingBasis>
  </Header>
  <GeneralLedgerEntries>
    <Journal>
      <JournalID>DIAR</JournalID>
      <Transaction>
        <TransactionID>${periodStart} DIAR 1</TransactionID>
        <TransactionDate>${periodStart}</TransactionDate>
        <Description>Migração saldo abertura Primavera</Description>
        <Lines>
          <DebitLine>
            <AccountID>4311</AccountID>
            <Description>Banco BAI</Description>
            <DebitAmount>250000.00</DebitAmount>
          </DebitLine>
          <CreditLine>
            <AccountID>51</AccountID>
            <Description>Capital Social</Description>
            <CreditAmount>250000.00</CreditAmount>
          </CreditLine>
        </Lines>
      </Transaction>
    </Journal>
  </GeneralLedgerEntries>
</AuditFile>`;

    const prev = await importSaftAccountingMigration(db, adminCtx, {
      companyId,
      periodId,
      filename: "primavera-saft-c.xml",
      xmlText: saftAccountingXml,
      applyImport: false,
    });
    expect(prev.mode).toBe("PREVIEW_ACCOUNTING");
    expect(prev.reconciliationReport.isReconciled).toBe(true);
    expect(prev.reconciliationReport.mappedAccountsCount).toBe(2);

    const applied = await importSaftAccountingMigration(db, adminCtx, {
      companyId,
      periodId,
      filename: "primavera-saft-c.xml",
      xmlText: saftAccountingXml,
      applyImport: true,
    });
    expect(applied.mode).toBe("APPLIED_ACCOUNTING");
    if (applied.mode === "APPLIED_ACCOUNTING") {
      expect(applied.importedEntries).toBe(1);
    }
  });
});
