import fs from "fs";
import path from "path";
import zlib from "zlib";
import { describe, expect, it } from "vitest";
import { createIsolatedTestDb } from "@/db";
import { resolveAuthContextFromToken } from "@/lib/auth";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { getVaultOcrBadgeState } from "@/components/document-vault-panel";
import { resolveAccountByPriority } from "@/components/fast-entry-grid";
import { bootstrapOwnerAccount, createOwnerBootstrapToken } from "@/services/bootstrap-service";
import { createCompany, createPeriod, listCompanies, listPeriods, updateCompany } from "@/services/company-service";
import { createDocument, createTask, listDocuments, listTasks } from "@/services/document-task-service";
import {
  extractInvoiceMetadataAsync,
  extractTextWithTesseract,
  parseInvoiceFieldsFromText,
  parseKzNumberToMinor,
} from "@/services/document-vault-ocr";
import { createJournalEntry, listJournalEntries } from "@/services/ledger-service";
import {
  generateAngolaFiscalCalendarForCompany,
  getOfficeFiscalCalendarAndProfitability,
} from "@/services/phase3-differentiation-service";
import { getDashboardOverview } from "@/services/report-service";
import { buildAndValidateSaftAo } from "@/services/saft-ao-service";

describe("Auditoria Produção — OCR Real (PNG/PDF), Split 34.5.2.3, SAF-T e Calendário Fiscal", () => {
  it("1. OCR real (Tesseract PT) extrai NIF, Factura, Data, Base, IVA 14% e Total de um PNG nítido (sem FILENAME_HEURISTIC)", async () => {
    const pngPath = path.join(process.cwd(), "tests", "fixtures", "sample-invoice-angola.png");
    const pngBuffer = fs.readFileSync(pngPath);

    const res = await extractInvoiceMetadataAsync(pngBuffer, "scan-sem-metadados.png", "image/png");
    expect(res.extractionMethod).toBe("OCR_TESSERACT");
    expect(res.overallConfidence).toBeGreaterThanOrEqual(80);
    expect(res.supplierNif.value).toBe("5401234567");
    expect(res.invoiceNumber.value).toBe("FT 2026/0042");
    expect(res.issueDate.value).toBe("2026-12-15");
    expect(res.baseMinor.value).toBe(10_000_000);
    expect(res.vatMinor.value).toBe(1_400_000);
    expect(res.vatRatePct.value).toBe(14);
    expect(res.totalMinor.value).toBe(11_400_000);
    expect(res.arithmeticMismatch).toBe(false);
  }, 30_000);

  it("2. Leitor real de PDF extrai campos estruturados de um PDF binário real", async () => {
    const pdfBuf = generatePdfBuffer({
      title: "Factura FT 2026/088",
      companyName: "Energia de Luanda, Lda.",
      companyNif: "5409988776",
      sections: [
        {
          type: "paragraph",
          text: "Fornecedor: Energia de Luanda, Lda. NIF: 5409988776 Factura: FT 2026/088 Data: 15/12/2026 Base Tributavel: 200.000,00 Kz IVA 14%: 28.000,00 Kz Total a Pagar: 228.000,00 Kz",
        },
      ],
    });

    const res = await extractInvoiceMetadataAsync(pdfBuf, "documento-fornecedor.pdf", "application/pdf");
    expect(res.extractionMethod).toBe("PDF_TEXT");
    expect(res.overallConfidence).toBeGreaterThanOrEqual(80);
    expect(res.supplierNif.value).toBe("5409988776");
    expect(res.invoiceNumber.value).toBe("FT 2026/088");
    expect(res.issueDate.value).toBe("2026-12-15");
    expect(res.totalMinor.value).toBe(22_800_000);
    expect(res.baseMinor.value).toBe(20_000_000);
    expect(res.vatMinor.value).toBe(2_800_000);
  });

  it("3. Split rápido IVA respeita prioridade e escolhe 34.5.2.3 (IVA Dedutível) em vez de 34.5.1.3 (IVA Suportado)", () => {
    const accounts = [
      { id: "acc-34513", code: "34.5.1.3", name: "IVA suportado — Outros bens e serviços", isActive: true, postingPolicy: "POSTABLE" },
      { id: "acc-34521", code: "34.5.2.1", name: "IVA dedutível — Existências", isActive: true, postingPolicy: "POSTABLE" },
      { id: "acc-34523", code: "34.5.2.3", name: "IVA dedutível — Outros bens e serviços", isActive: true, postingPolicy: "POSTABLE" },
    ];
    const picked = resolveAccountByPriority(accounts, ["34.5.2.3", "34.5.2.2", "34.5.2.1", "34.5.1.3"]);
    expect(picked).toBe("acc-34523");
  });

  it("4. SAF-T (AO) não duplica ISE 0.00 em TaxTable, não mistura NIF do cliente em ProductCompanyTaxID e calendário fiscal retorna obrigações", async () => {
    const isolated = await createIsolatedTestDb();
    try {
      const db = isolated.db;
      const bootTok = await createOwnerBootstrapToken(db);
      const boot = await bootstrapOwnerAccount(db, {
        bootstrapToken: bootTok.rawToken,
        workspaceName: "Escritório Auditoria",
        adminName: "Admin Auditoria",
        email: "audit@somaqui.ao",
        password: "PasswordForte#2026!",
      });
      const ctx = (await resolveAuthContextFromToken(db, boot.session.rawToken, {
        demoModeEnabled: false,
      }))!;

      const company = await createCompany(db, ctx, {
        name: "Cliente Teste SAF-T, Lda.",
        nif: "5417888888",
        sectorRegime: "COMMERCIAL_PGC",
        seedStarterChart: true,
      });

      const gen = await generateAngolaFiscalCalendarForCompany(db, ctx, {
        companyId: company.id,
        fiscalYear: new Date().getFullYear(),
      });
      expect(gen.insertedCount).toBeGreaterThanOrEqual(40);

      const cal = await getOfficeFiscalCalendarAndProfitability(db, ctx, {
        companyId: company.id,
        fiscalYear: new Date().getFullYear(),
      });
      expect(cal.obligations.length).toBeGreaterThanOrEqual(40);

      // SAF-T (AO): sem producerNif configurado, <ProductCompanyTaxID> NÃO pode usar o NIF do cliente (5417888888)
      const saft = await buildAndValidateSaftAo(db, ctx, { companyId: company.id, mode: "validate" });
      expect(saft.xml).toContain("<ProductCompanyTaxID>Desconhecido</ProductCompanyTaxID>");
      expect(saft.xml).not.toContain("<ProductCompanyTaxID>5417888888</ProductCompanyTaxID>");

      // TaxTable: nenhuma entrada ('ISE', '0.00') duplicada nem no modo validate nem no XML bruto download!
      const iseMatches = saft.xml.match(/<TaxCode>ISE<\/TaxCode>/g) ?? [];
      expect(iseMatches.length).toBe(1);

      const saftDownload = await buildAndValidateSaftAo(db, ctx, { companyId: company.id, mode: "download" });
      expect(saftDownload.ok).toBe(true);
      const dlTaxTable = saftDownload.xml.match(/<TaxTable>[\s\S]*?<\/TaxTable>/)?.[0] ?? "";
      expect((dlTaxTable.match(/<TaxCode>ISE<\/TaxCode>/g) ?? []).length).toBe(1);
      expect((dlTaxTable.match(/<TaxTableEntry>/g) ?? []).length).toBe(7);
    } finally {
      await isolated.close();
    }
  });

  it("5. PDF inline compacto (Base 100000.00 IVA 14% 14000.00 Total 114000.00 Kz) extrai Data, Base, IVA e Total sem nulls", async () => {
    const pdfBuf = generatePdfBuffer({
      title: "Factura ENDE",
      companyName: "ENDE E.P.",
      companyNif: "5401234567",
      sections: [
        {
          type: "paragraph",
          text: "ENDE E.P. NIF 5401234567 FT 2026/0010 Data 10/12/2026 Base 100000.00 IVA 14% 14000.00 Total 114000.00 Kz",
        },
      ],
    });

    const res = await extractInvoiceMetadataAsync(pdfBuf, "fatura_ende_inline.pdf", "application/pdf");
    expect(res.extractionMethod).toBe("PDF_TEXT");
    expect(res.supplierNif.value).toBe("5401234567");
    expect(res.invoiceNumber.value).toBe("FT 2026/0010");
    expect(res.issueDate.value).toBe("2026-12-10");
    expect(res.baseMinor.value).toBe(10_000_000);
    expect(res.vatMinor.value).toBe(1_400_000);
    expect(res.vatRatePct.value).toBe(14);
    expect(res.totalMinor.value).toBe(11_400_000);
    expect(res.arithmeticMismatch).toBe(false);
  });

  it("6. CSV estruturado (2026-12-10;ENDE;114000) separa Data, Fornecedor limpo e Total sem misturar a linha inteira", async () => {
    const csvBuf = Buffer.from("2026-12-10;ENDE;114000\n", "utf-8");
    const res = await extractInvoiceMetadataAsync(csvBuf, "movimentos_ende.csv", "text/csv");
    expect(res.extractionMethod).toBe("TEXT_PARSER");
    expect(res.issueDate.value).toBe("2026-12-10");
    expect(res.supplierName.value).toBe("ENDE");
    expect(res.supplierName.value).not.toContain(";");
    expect(res.totalMinor.value).toBe(11_400_000);
  });

  it("7. Timeout duro do OCR em imagem retorna imediatamente sem bloquear o servidor", async () => {
    const pngPath = path.join(process.cwd(), "tests", "fixtures", "sample-invoice-angola.png");
    const pngBuffer = fs.readFileSync(pngPath);
    const t0 = Date.now();
    const res = await extractTextWithTesseract(pngBuffer, 20);
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(2000);
    expect(res?.timedOut).toBe(true);
  });

  it("8. Empresas arquivadas (ARCHIVED) ficam ocultas de KPIs globais, documentos, tarefas, lançamentos e períodos por defeito", async () => {
    const isolated = await createIsolatedTestDb();
    try {
      const db = isolated.db;
      const bootTok = await createOwnerBootstrapToken(db);
      const boot = await bootstrapOwnerAccount(db, {
        bootstrapToken: bootTok.rawToken,
        workspaceName: "Escritório Filtro Arquivadas",
        adminName: "Admin Filtro",
        email: "filtro@somaqui.ao",
        password: "PasswordForte#2026!",
      });
      const ctx = (await resolveAuthContextFromToken(db, boot.session.rawToken, {
        demoModeEnabled: false,
      }))!;

      const company = await createCompany(db, ctx, {
        name: "Empresa R3 Arquivável, Lda.",
        nif: "5417000111",
        sectorRegime: "COMMERCIAL_PGC",
        seedStarterChart: true,
      });
      const existingPeriods = await listPeriods(db, ctx, company.id);
      const period =
        existingPeriods[0] ??
        (await createPeriod(db, ctx, {
          companyId: company.id,
          name: "Dezembro 2026",
          startDate: "2026-12-01",
          endDate: "2026-12-31",
        }));
      await createDocument(db, ctx, {
        companyId: company.id,
        periodId: period.id,
        docType: "INVOICE_PURCHASE",
        docNumber: "FT 2026/99",
        docDate: "2026-12-10",
        description: "Factura ENDE",
        amountMinor: 11_400_000,
        status: "TO_PROCESS",
      });
      await createTask(db, ctx, {
        companyId: company.id,
        periodId: period.id,
        title: "Conferir factura ENDE",
        dueDate: "2026-12-20",
      });

      const { accounts, journals } = await import("@/db/schema");
      const { and, eq } = await import("drizzle-orm");
      const [cAcc] = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.companyId, company.id), eq(accounts.postingPolicy, "POSTABLE")))
        .limit(2);
      const allPostable = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.companyId, company.id), eq(accounts.postingPolicy, "POSTABLE")))
        .limit(2);
      const [jnl] = await db
        .select()
        .from(journals)
        .where(eq(journals.companyId, company.id))
        .limit(1);

      if (cAcc && allPostable.length >= 2 && jnl) {
        await createJournalEntry(db, ctx, {
          companyId: company.id,
          periodId: period.id,
          journalId: jnl.id,
          entryDate: "2026-12-10",
          description: "Lançamento pré-arquivo",
          lines: [
            { accountId: allPostable[0].id, debitMinor: 100_000, creditMinor: 0, description: "D" },
            { accountId: allPostable[1].id, debitMinor: 0, creditMinor: 100_000, description: "C" },
          ],
        });
      }

      // Antes de arquivar: KPIs e listas mostram os registos
      const before = await getDashboardOverview(db, ctx);
      expect(before.counts.activeCompanies).toBe(1);
      expect(before.counts.docsToProcess).toBe(1);
      expect(before.counts.pendingTasks).toBe(1);

      // Arquivar empresa
      await updateCompany(db, ctx, company.id, { status: "ARCHIVED" });

      // Depois de arquivar: KPIs = 0 e listas globais vazias!
      const after = await getDashboardOverview(db, ctx);
      expect(after.counts.activeCompanies).toBe(0);
      expect(after.counts.docsToProcess).toBe(0);
      expect(after.counts.pendingTasks).toBe(0);
      expect(after.counts.entriesAwaitingReview).toBe(0);
      expect(after.counts.openPeriods).toBe(0);

      expect((await listCompanies(db, ctx, { status: "ACTIVE" })).length).toBe(0);
      expect((await listCompanies(db, ctx, { status: "ARCHIVED" })).length).toBe(1);
      expect((await listDocuments(db, ctx, {})).length).toBe(0);
      expect((await listTasks(db, ctx, {})).length).toBe(0);
      expect((await listJournalEntries(db, ctx, {})).length).toBe(0);
      expect((await listPeriods(db, ctx)).length).toBe(0);
    } finally {
      await isolated.close();
    }
  });

  it("9. PDF com linha longa que ultrapassa a margem MediaBox (não comprimido e FlateDecode) não trunca Total 114000.00 para 114,00", async () => {
    const buildSingleLinePdf = (streamBody: string, compress: boolean): Buffer => {
      const payload = compress ? zlib.deflateSync(Buffer.from(streamBody, "latin1")) : Buffer.from(streamBody, "latin1");
      const filter = compress ? "/Filter /FlateDecode " : "";
      const head = [
        "%PDF-1.4\n",
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
      ];
      const parts: Buffer[] = [];
      const offsets: number[] = [];
      let len = 0;
      const pushStr = (s: string, recordObj = false) => {
        if (recordObj) offsets.push(len);
        const b = Buffer.from(s, "latin1");
        parts.push(b);
        len += b.length;
      };
      pushStr(head[0]);
      pushStr(head[1], true);
      pushStr(head[2], true);
      pushStr(head[3], true);
      offsets.push(len);
      const obj4Head = Buffer.from(`4 0 obj\n<< ${filter}/Length ${payload.length} >>\nstream\n`, "latin1");
      const obj4Tail = Buffer.from("\nendstream\nendobj\n", "latin1");
      parts.push(obj4Head, payload, obj4Tail);
      len += obj4Head.length + payload.length + obj4Tail.length;
      pushStr("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n", true);
      const xrefPos = len;
      let xref = `xref\n0 6\n0000000000 65535 f \n`;
      for (const off of offsets) xref += `${String(off).padStart(10, "0")} 00000 n \n`;
      xref += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
      pushStr(xref);
      return Buffer.concat(parts);
    };

    // x=56 em A4 (595pt) faz pdf.js cortar exactamente após "Total 114" se não recompusermos do stream!
    const stream =
      "BT /F1 12 Tf 56 750 Td (ENDE NIF 5401234567 FT 2026/0010 Data 10/12/2026 Base 100000.00 IVA 14% 14000.00 Total 114000.00 Kz) Tj ET";

    for (const compress of [false, true]) {
      const pdfBuf = buildSingleLinePdf(stream, compress);
      const res = await extractInvoiceMetadataAsync(
        pdfBuf,
        compress ? "fatura_clipped_flate.pdf" : "fatura_clipped_raw.pdf",
        "application/pdf"
      );
      expect(res.extractionMethod).toBe("PDF_TEXT");
      expect(res.supplierNif.value).toBe("5401234567");
      expect(res.invoiceNumber.value).toBe("FT 2026/0010");
      expect(res.issueDate.value).toBe("2026-12-10");
      expect(res.baseMinor.value).toBe(10_000_000);
      expect(res.vatMinor.value).toBe(1_400_000);
      expect(res.totalMinor.value).toBe(11_400_000);
      expect(res.arithmeticMismatch).toBe(false);
    }
  });

  it("10. Parser monetário suporta narrow NBSP (\\u202F), espaços duplos, quebra de linha em 000 e preserva detecção de divergência real", () => {
    const validVariants = [
      "NIF 5401234567 FT 2026/0010 Data 10/12/2026 Base 100 000,00 IVA 14% 14 000,00 Total 114\u202F000,00 Kz",
      "NIF 5401234567 FT 2026/0010 Data 10/12/2026 Base 100000.00 IVA 14% 14000.00 Total 114  000,00 Kz",
      "NIF 5401234567 FT 2026/0010 Data 10/12/2026 Base 100000.00 IVA 14% 14000.00 Total 114. 000,00 Kz",
      "NIF 5401234567 FT 2026/0010 Data 10/12/2026 Base 100000.00 IVA 14% 14000.00 Total 114\n000,00 Kz",
      "NIF 5401234567 FT 2026/0010 Data 10/12/2026 Base 100000.00 IVA 14% 14000.00 Total (Kz): 114,000,00",
    ];
    for (const txt of validVariants) {
      const r = parseInvoiceFieldsFromText(txt, "ende.pdf", "PDF_TEXT");
      expect(r.totalMinor.value).toBe(11_400_000);
      expect(r.arithmeticMismatch).toBe(false);
    }

    expect(parseKzNumberToMinor("114000.000")).toBe(11_400_000);
    expect(parseKzNumberToMinor("0.500")).toBe(50);

    // Divergência aritmética genuína continua a ser apanhada (nunca silenciada!)
    const bad = parseInvoiceFieldsFromText(
      "NIF 5401234567 FT 2026/0010 Data 10/12/2026 Base 100000.00 IVA 14% 14000.00 Total 120000.00 Kz",
      "divergencia.pdf",
      "PDF_TEXT"
    );
    expect(bad.totalMinor.value).toBe(12_000_000);
    expect(bad.arithmeticMismatch).toBe(true);
    expect(bad.fieldsNeedingReview).toContain("Divergência aritmética Base+IVA≠Total");
  });

  it("11. Selo de confiança da tabela muda para âmbar (Rever) quando arithmeticMismatch === true mesmo com 90%", () => {
    const mismatchBadge = getVaultOcrBadgeState(90, true);
    expect(mismatchBadge.tone).toBe("amber");
    expect(mismatchBadge.needsReview).toBe(true);
    expect(mismatchBadge.hasMismatch).toBe(true);
    expect(mismatchBadge.label).toBe("Rever · 90%");

    const okBadge = getVaultOcrBadgeState(90, false);
    expect(okBadge.tone).toBe("emerald");
    expect(okBadge.needsReview).toBe(false);
    expect(okBadge.label).toBe("90%");

    const lowBadge = getVaultOcrBadgeState(65, false);
    expect(lowBadge.tone).toBe("amber");
    expect(lowBadge.needsReview).toBe(true);
    expect(lowBadge.label).toBe("65%");
  });
});
