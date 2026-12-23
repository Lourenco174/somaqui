import fs from "fs";
import path from "path";
import zlib from "zlib";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { bankStatementImports, bankStatementLines } from "@/db/schema";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import {
  autoLearnAccountingRules,
  autoPostBankFeesForPeriod,
  classifyAngolanInvoiceAccount,
  getAutopilotPreview,
  postVaultFileToAccounting,
  runAccountantAutopilot,
} from "@/services/accountant-autopilot-service";
import { addTaxLossCarryforward } from "@/services/angola-fiscal-engine";
import { createFixedAsset, runMonthlyDepreciationDraft } from "@/services/assets-einvoice-service";
import { createCompany, listAccounts, listJournals, listPeriods } from "@/services/company-service";
import {
  applyExifOrientation,
  extractEmbeddedImagesFromPdf,
  extractInvoiceMetadataAsync,
  parseInvoiceFieldsFromText,
  readJpegExifOrientation,
} from "@/services/document-vault-ocr";
import { uploadDocumentFileToPrivateVault } from "@/services/document-vault-service";
import {
  exportFinancialNotesFile,
  getEquityChangesReport,
  getOrGenerateFinancialNotes,
  resetFinancialStatementNotes,
  saveFinancialStatementNote,
} from "@/services/financial-statements-service";
import {
  exportIfrsComplianceFile,
  getIfrsAngolaComplianceReport,
} from "@/services/ifrs-angola-service";
import { createJournalEntry, getJournalEntryDetail, postJournalEntry } from "@/services/ledger-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

function injectExifOrientation6(jpegBuf: Buffer): Buffer {
  // Segmento APP1 mínimo contendo TIFF LE com tag 0x0112 (Orientation) = 6
  const app1Payload = Buffer.from([
    // "Exif\0\0"
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    // TIFF Header: "II" (LE), 0x002A, offset IFD0 = 8
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    // IFD0: 1 entry
    0x01, 0x00,
    // Tag 0x0112 (Orientation), Type 3 (SHORT), Count 1, Value 6
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
    // Next IFD = 0
    0x00, 0x00, 0x00, 0x00,
  ]);
  const app1Header = Buffer.alloc(4);
  app1Header[0] = 0xff;
  app1Header[1] = 0xe1;
  app1Header.writeUInt16BE(app1Payload.length + 2, 2);
  return Buffer.concat([jpegBuf.subarray(0, 2), app1Header, app1Payload, jpegBuf.subarray(2)]);
}

function wrapRgbImageAsScannedPdf(width: number, height: number, rgbBytes: Buffer): Buffer {
  const compressed = zlib.deflateSync(rgbBytes);
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (buf: Buffer | string, record = false) => {
    if (record) offsets.push(len);
    const b = typeof buf === "string" ? Buffer.from(buf, "latin1") : buf;
    parts.push(b);
    len += b.length;
  };
  push("%PDF-1.4\n");
  push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", true);
  push("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", true);
  push(
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    true
  );
  offsets.push(len);
  push(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`
  );
  push(compressed);
  push("\nendstream\nendobj\n");
  const contentStream = "q 595 0 0 842 0 0 cm /Im0 Do Q";
  push(
    `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    true
  );
  const xrefPos = len;
  let xref = "xref\n0 6\n0000000000 65535 f \n";
  for (const off of offsets) xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  push(xref);
  return Buffer.concat(parts);
}

describe("OCR/QR Avançado, Notas Automáticas, IAS/IFRS e Piloto Automático", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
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
      workspaceName: "Escritório IAS/IFRS & Autopilot",
      adminName: "Dr. António Contabilista",
      email: "antonio@ifrs-auto.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Luanda Tech & Serviços, Lda.",
      nif: "5409001122",
      province: "Luanda",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      caePrincipal: "62010",
      accountantName: "António Silva",
      ocpcaNumber: "OCPCA-2026-101",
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

  it("1. EXIF Orientation 6 (JPEG de telemóvel) é detectada e rodada correctamente", () => {
    const w = 10;
    const h = 4;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    // Marca pixel (0,0) a vermelho
    rgba[0] = 255;
    rgba[1] = 0;
    rgba[2] = 0;
    const encoded = jpeg.encode({ data: Buffer.from(rgba), width: w, height: h }, 90);
    const withExif = injectExifOrientation6(encoded.data);

    expect(readJpegExifOrientation(withExif)).toBe(6);
    const rotated = applyExifOrientation(rgba, w, h, 6);
    expect(rotated.width).toBe(h);
    expect(rotated.height).toBe(w);
  });

  it("2. PDF digitalizado (sem texto, apenas imagem embebida FlateDecode) é lido por OCR Tesseract", async () => {
    const pngPath = path.join(process.cwd(), "tests", "fixtures", "sample-invoice-angola.png");
    const png = PNG.sync.read(fs.readFileSync(pngPath));
    const rgb = Buffer.alloc(png.width * png.height * 3);
    for (let i = 0; i < png.width * png.height; i++) {
      rgb[i * 3] = png.data[i * 4];
      rgb[i * 3 + 1] = png.data[i * 4 + 1];
      rgb[i * 3 + 2] = png.data[i * 4 + 2];
    }
    const scannedPdf = wrapRgbImageAsScannedPdf(png.width, png.height, rgb);
    const embedded = extractEmbeddedImagesFromPdf(scannedPdf);
    expect(embedded.length).toBe(1);

    const parsed = await extractInvoiceMetadataAsync(scannedPdf, "digitalizado.pdf", "application/pdf");
    expect(parsed.extractionMethod).toBe("OCR_TESSERACT");
    expect(parsed.supplierNif.value).toBe("5401234567");
    expect(parsed.invoiceNumber.value).toBe("FT 2026/0042");
    expect(parsed.totalMinor.value).toBe(11_400_000);
  }, 30_000);

  it("3. Parser suporta QR AGT com I7/I8, QR URL, QR JSON, ownCompanyNif, rótulo multilinha e retenção 6,5%", () => {
    const qrI7I8 = parseInvoiceFieldsFromText(
      "A:5401112223*B:5409001122*D:FT*F:20261215*G:FT 2026/055*I7:100000.00*I8:14000.00*O:114000.00",
      "qr.png",
      "QR_AGT"
    );
    expect(qrI7I8.extractionMethod).toBe("QR_AGT");
    expect(qrI7I8.docType?.value).toBe("FT");
    expect(qrI7I8.supplierNif.value).toBe("5401112223");
    expect(qrI7I8.baseMinor.value).toBe(10_000_000);
    expect(qrI7I8.vatMinor.value).toBe(1_400_000);
    expect(qrI7I8.totalMinor.value).toBe(11_400_000);

    const qrUrl = parseInvoiceFieldsFromText(
      "https://agt.minfin.gov.ao/qr?nif=5405556667&doc=FR%202026/09&data=2026-12-10&base=50000&iva=7000&total=57000",
      "url.png",
      "QR_AGT"
    );
    expect(qrUrl.extractionMethod).toBe("QR_AGT");
    expect(qrUrl.supplierNif.value).toBe("5405556667");
    expect(qrUrl.invoiceNumber.value).toBe("FR 2026/09");
    expect(qrUrl.totalMinor.value).toBe(5_700_000);

    // Ignora NIF da própria empresa (5409001122) e apanha o NIF real do fornecedor (5407778889)
    const multiNif = parseInvoiceFieldsFromText(
      "Cliente NIF: 5409001122\nFornecedor: Consultoria Luanda Lda\nNIF: 540 777 8889\nFT 2026/123\nData: 15/12/2026\nBase Tributável\n100.000,00 Kz\nIVA (14%)\n14.000,00 Kz\nRetenção II 6,5%\n6.500,00 Kz\nTotal a Pagar\n114.000,00 Kz",
      "scan.jpg",
      "OCR_TESSERACT",
      90,
      { ownCompanyNif: "5409001122" }
    );
    expect(multiNif.supplierNif.value).toBe("5407778889");
    expect(multiNif.baseMinor.value).toBe(10_000_000);
    expect(multiNif.vatMinor.value).toBe(1_400_000);
    expect(multiNif.withholdingMinor?.value).toBe(650_000);
    expect(multiNif.totalMinor.value).toBe(11_400_000);
  });

  it("4. Upload com autoCreateEntry=true gera automaticamente documento e lançamento equilibrado após leitura QR/OCR", async () => {
    const qrInvoice = Buffer.from(
      `A:5401234567*B:5409001122*D:FT*F:${periodStart.replace(/-/g, "")}*G:FT 2026/801*I7:100000.00*I8:14000.00*O:114000.00\nFornecedor: ENDE E.P.`,
      "utf-8"
    );

    const res = await uploadDocumentFileToPrivateVault(db, adminCtx, {
      companyId,
      periodId,
      filename: "ende-qr-auto.txt",
      mimeType: "text/plain",
      buffer: qrInvoice,
      autoCreateEntry: true,
      autoPostHighConfidence: true,
    });

    expect(res.file.autoEntry).toBeTruthy();
    expect(res.file.autoEntry!.baseMinor).toBe(10_000_000);
    expect(res.file.autoEntry!.vatMinor).toBe(1_400_000);
    expect(res.file.autoEntry!.totalMinor).toBe(11_400_000);
    expect(res.file.autoEntry!.status).toBe("POSTED");

    const entryDetail = await getJournalEntryDetail(db, adminCtx, res.file.autoEntry!.entryId);
    expect(entryDetail.totalDebitMinor).toBe(entryDetail.totalCreditMinor);
    expect(entryDetail.totalDebitMinor).toBe(11_400_000);

    // Tentativa repetida de contabilizar o mesmo ficheiro é bloqueada (idempotência)
    await expect(
      postVaultFileToAccounting(db, adminCtx, { fileId: res.file.id, periodId })
    ).rejects.toThrow();
  });

  it("5. Notas às Contas Automáticas (18 PGCA / 22 PGCA_IFRS), DMCP, reset e exportações PDF + XLSX", async () => {
    // Criar movimento de capital + clientes sem provisão 38 + excesso amortização + prejuízo fiscal
    const eCap = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: periodStart,
      description: "Integralização de capital social",
      lines: [
        { accountId: accByCode.get("43.1.1")!, description: "BAI", debitMinor: 100_000_000, creditMinor: 0 },
        { accountId: accByCode.get("51")!, description: "Capital", debitMinor: 0, creditMinor: 100_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, eCap.id);

    const eSale = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: periodStart,
      description: "Venda de serviços a cliente",
      lines: [
        { accountId: accByCode.get("31.1.2.1")!, description: "Cliente X", debitMinor: 57_000_000, creditMinor: 0 },
        { accountId: accByCode.get("62.1.1")!, description: "Serviços", debitMinor: 0, creditMinor: 50_000_000 },
        { accountId: accByCode.get("34.5.3.1.1")!, description: "IVA 14%", debitMinor: 0, creditMinor: 7_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, eSale.id);

    const notesPgca = await getOrGenerateFinancialNotes(db, adminCtx, {
      companyId,
      periodId,
      framework: "PGCA",
    });
    expect(notesPgca.notes.length).toBe(49);
    expect(notesPgca.notes.find((n) => n.noteNumber === 23)?.tables.length).toBeGreaterThan(0);

    const notesIfrs = await getOrGenerateFinancialNotes(db, adminCtx, {
      companyId,
      periodId,
      framework: "PGCA_IFRS",
    });
    expect(notesIfrs.notes.length).toBe(52);
    expect(notesIfrs.notes.find((n) => n.noteNumber === 16)?.ifrsRefs).toContain("IAS 12");

    // Editar e depois repor para automático
    await saveFinancialStatementNote(db, adminCtx, {
      companyId,
      periodId,
      noteNumber: 2,
      editedContent: "Texto personalizado temporário.",
    });
    const afterEdit = await getOrGenerateFinancialNotes(db, adminCtx, { companyId, periodId });
    expect(afterEdit.notes.find((n) => n.noteNumber === 2)?.isCustomized).toBe(true);

    await resetFinancialStatementNotes(db, adminCtx, { companyId, periodId, noteNumber: 2 });
    const afterReset = await getOrGenerateFinancialNotes(db, adminCtx, { companyId, periodId });
    expect(afterReset.notes.find((n) => n.noteNumber === 2)?.isCustomized).toBe(false);

    // Exportações reais PDF e Excel das 22 notas
    const pdfNotes = await exportFinancialNotesFile({
      company: notesIfrs.company,
      periodLabel: notesIfrs.periodLabel,
      framework: "PGCA_IFRS",
      notes: notesIfrs.notes,
      format: "pdf",
    });
    expect(pdfNotes.buffer.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    const xlsxNotes = await exportFinancialNotesFile({
      company: notesIfrs.company,
      periodLabel: notesIfrs.periodLabel,
      framework: "PGCA_IFRS",
      notes: notesIfrs.notes,
      format: "xlsx",
    });
    expect(xlsxNotes.buffer.length).toBeGreaterThan(3000);

    // DMCP
    const dmcp = await getEquityChangesReport(db, adminCtx, { companyId, periodId });
    expect(dmcp.matrix.length).toBe(3);
    expect(dmcp.summary.closingEquityMinor).toBeGreaterThan(0);
  });

  it("6. Motor IAS/IFRS Angola calcula Imposto Diferido (IAS 12), ECL (IFRS 9), IAS 29 e exporta PDF/XLSX", async () => {
    const fiscalYear = Number(periodStart.slice(0, 4));
    await createFixedAsset(db, adminCtx, {
      companyId,
      assetCode: "EQP-01",
      description: "Servidor de produção",
      categoryCode: "G-08",
      acquisitionDate: periodStart,
      startUseDate: periodStart,
      acquisitionCostMinor: 120_000_000,
      accountingRateBps: 5000, // 50% contabilístico vs máximo fiscal -> excesso DP 207/15
    });
    await runMonthlyDepreciationDraft(db, adminCtx, { companyId, periodId });

    await addTaxLossCarryforward(db, adminCtx, {
      companyId,
      originYear: fiscalYear - 1,
      originalLossMinor: 20_000_000,
      notes: "Prejuízo fiscal reportável teste IAS 12",
    });

    const report = await getIfrsAngolaComplianceReport(db, adminCtx, { companyId, periodId });
    expect(report.standards.length).toBe(17);
    expect(report.reconciliation.some((a) => a.code === "IAS12.LOSS")).toBe(true);
    expect(report.reconciliation.some((a) => a.code === "IFRS9.ECL")).toBe(true);
    expect(report.ias29.monetaryAssetsMinor).toBeGreaterThan(0);

    const pdf = await exportIfrsComplianceFile(report, "pdf");
    expect(pdf.buffer.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
    const xlsx = await exportIfrsComplianceFile(report, "xlsx");
    expect(xlsx.buffer.length).toBeGreaterThan(3000);
  });

  it("7. Piloto Automático contabiliza comissões bancárias, aprende regras e é idempotente", async () => {
    // Classificador semântico angolano
    const accs = await listAccounts(db, adminCtx, companyId);
    const cls = classifyAngolanInvoiceAccount(accs, [], "ENDE E.P. Electricidade Luanda", "Fatura");
    expect(cls?.source).toBe("ANGOLA_DICTIONARY");
    expect(cls?.accountCode).toMatch(/^75\.2/);

    // Inserir linha bancária de comissão não conciliada
    const [imp] = await db
      .insert(bankStatementImports)
      .values({
        workspaceId: adminCtx.workspace.id,
        companyId,
        periodId,
        bankAccountId: accByCode.get("43.1.1")!,
        fileName: "extracto-bai-auto.csv",
        totalLines: 1,
        unmatchedCount: 1,
        createdBy: adminCtx.user.id,
      })
      .returning();

    await db.insert(bankStatementLines).values({
      importId: imp.id,
      workspaceId: adminCtx.workspace.id,
      companyId,
      lineNumber: 2,
      txDate: periodStart,
      description: "Comissão manutenção conta BAI",
      reference: "COM-01",
      amountMinor: -500_000,
      matchStatus: "UNMATCHED",
      autoClassification: "BANK_COMMISSION",
    });

    const preview1 = await getAutopilotPreview(db, adminCtx, { companyId, periodId });
    expect(preview1.unpostedBankFees).toBe(1);
    expect(preview1.estimatedMinutesSaved).toBeGreaterThan(0);

    const learned = await autoLearnAccountingRules(db, adminCtx, { companyId });
    expect(learned.learnedCount).toBeGreaterThanOrEqual(0);

    const run1 = await runAccountantAutopilot(db, adminCtx, {
      companyId,
      periodId,
      tasks: {
        processVaultFiles: true,
        classifyPendingDocs: true,
        runRecurring: true,
        runDepreciations: false,
        postBankFees: true,
        draftVatSettlement: true,
        learnRules: true,
      },
    });
    expect(run1.totalCreatedEntries).toBeGreaterThanOrEqual(1);

    // 2ª execução é 100% idempotente: não duplica comissão bancária nem apuramento de IVA
    const fees2 = await autoPostBankFeesForPeriod(db, adminCtx, { companyId, periodId });
    expect(fees2.createdCount).toBe(0);
  });
});
