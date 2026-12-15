import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { createIsolatedTestDb } from "@/db";
import { resolveAuthContextFromToken } from "@/lib/auth";
import { generatePdfBuffer } from "@/lib/pdf-generator";
import { resolveAccountByPriority } from "@/components/fast-entry-grid";
import { bootstrapOwnerAccount, createOwnerBootstrapToken } from "@/services/bootstrap-service";
import { createCompany } from "@/services/company-service";
import { extractInvoiceMetadataAsync } from "@/services/document-vault-ocr";
import {
  generateAngolaFiscalCalendarForCompany,
  getOfficeFiscalCalendarAndProfitability,
} from "@/services/phase3-differentiation-service";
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

      // TaxTable: nenhuma entrada ('ISE', '0.00') duplicada!
      const iseMatches = saft.xml.match(/<TaxCode>ISE<\/TaxCode>/g) ?? [];
      expect(iseMatches.length).toBe(1);
    } finally {
      await isolated.close();
    }
  });
});
