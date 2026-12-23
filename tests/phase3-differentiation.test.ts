import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIsolatedTestDb, type AppDb } from "@/db";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { createCompany, listAccounts, listJournals, listPeriods } from "@/services/company-service";
import { createJournalEntry, postJournalEntry } from "@/services/ledger-service";
import {
  createClientPortalLink,
  generateAngolaFiscalCalendarForCompany,
  generateExecutiveAdvisoryReport,
  getOfficeFiscalCalendarAndProfitability,
  resolveClientPortalByToken,
  updateFiscalObligation,
  uploadDocumentViaClientPortal,
} from "@/services/phase3-differentiation-service";
import { registerWorkspaceAndAdmin } from "@/services/workspace-service";

describe("Fase 3 — Diferenciação: Portal do Cliente/WhatsApp, Calendário Fiscal Vivo, Rentabilidade e Relatório Executivo", () => {
  let db: AppDb;
  let closeDb: () => Promise<void>;
  let adminCtx: AuthContext;
  let companyId: string;
  let periodId: string;

  beforeAll(async () => {
    const isolated = await createIsolatedTestDb();
    db = isolated.db;
    closeDb = isolated.close;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Consultoria & Contabilidade Luanda",
      adminName: "Dr. Paulo Sócio",
      email: "paulo@consultoria-ao.test",
      password: "PasswordForte2026!",
    });
    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken))!;

    const co = await createCompany(db, adminCtx, {
      name: "Benguela Comércio Geral, Lda.",
      nif: "5405556677",
      province: "Benguela",
      regimeIva: "GERAL",
      regimeImpostoIndustrial: "GERAL",
      provisionFiscalSubaccounts: true,
    });
    companyId = co.id;

    const periods = await listPeriods(db, adminCtx, companyId);
    periodId = periods[0].id;
    const journalId = (await listJournals(db, adminCtx, companyId))[0].id;
    const accByCode = new Map((await listAccounts(db, adminCtx, companyId)).map((a) => [a.code, a.id]));

    const e1 = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: periods[0].startDate,
      description: "Prestação de serviços consultoria",
      lines: [
        { accountId: accByCode.get("43.1.1")!, description: "Recebimento BAI", debitMinor: 228_000_000, creditMinor: 0 },
        { accountId: accByCode.get("62.1.1")!, description: "Serviços", debitMinor: 0, creditMinor: 200_000_000 },
        { accountId: accByCode.get("34.5.3.1.1")!, description: "IVA 14%", debitMinor: 0, creditMinor: 28_000_000 },
      ],
    });
    await postJournalEntry(db, adminCtx, e1.id);
  });

  afterAll(async () => {
    await closeDb();
  });

  it("1. Calendário Fiscal Angolano Vivo gera obrigações por regime, suporta prorrogação AGT, registo de tempo e rentabilidade", async () => {
    const cal = await generateAngolaFiscalCalendarForCompany(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
    });
    expect(cal.insertedCount).toBeGreaterThanOrEqual(40); // 12×3 mensais + 6 anuais = 42 obrigações

    const board = await getOfficeFiscalCalendarAndProfitability(db, adminCtx, {
      companyId,
      fiscalYear: 2026,
    });
    const codes = new Set(board.obligations.map((o) => o.obligationCode));
    expect(codes.has("DP_IVA_MENSAL")).toBe(true);
    expect(codes.has("SAFT_INVENTARIOS")).toBe(true);
    expect(codes.has("MODELO_2_IRT")).toBe(true);
    expect(codes.has("SAFT_CONTABILIDADE")).toBe(true);
    expect(codes.has("II_MODELO_1")).toBe(true);

    // Prorrogação oficial AGT + registo de 90 minutos + conclusão
    const saftOb = board.obligations.find((o) => o.obligationCode === "SAFT_CONTABILIDADE")!;
    const updated = await updateFiscalObligation(db, adminCtx, {
      obligationId: saftOb.id,
      status: "SUBMITTED",
      addMinutes: 90,
      extendedDueDate: "2026-04-30",
      extensionNote: "Despacho prorrogação AGT 2026",
    });
    expect(updated.status).toBe("SUBMITTED");
    expect(updated.timeSpentMinutes).toBe(90);
    expect(updated.extendedDueDate).toBe("2026-04-30");

    const after = await getOfficeFiscalCalendarAndProfitability(db, adminCtx, { companyId, fiscalYear: 2026 });
    expect(after.profitability[0].totalHours).toBe(1.5);
    expect(after.profitability[0].completedObligations).toBe(1);
  });

  it("2. Portal do Cliente seguro (+ WhatsApp) exibe saúde financeira simples e arquiva uploads no cofre encriptado", async () => {
    const created = await createClientPortalLink(db, adminCtx, {
      companyId,
      whatsappPhone: "+244923111222",
      validDays: 30,
    });
    expect(created.portalPath).toMatch(/^\/portal\//);
    expect(created.whatsappShareUrl).toContain("https://wa.me/244923111222");

    const portal = await resolveClientPortalByToken(db, created.rawToken);
    expect(portal.company.name).toBe("Benguela Comércio Geral, Lda.");
    expect(portal.simpleHealth.saldoCaixaBancosMinor).toBe(228_000_000);
    expect(portal.simpleHealth.previsaoIvaPagarMinor).toBe(28_000_000);

    const up = await uploadDocumentViaClientPortal(db, created.rawToken, {
      filename: "recibo-foto-cliente.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("NIF: 5401234567\nFT 2026/77\nData: 2026-12-10\nTotal: 57000.00 Kz"),
    });
    expect(up.file.ingestionChannel).toBe("CLIENT_PORTAL");
    expect(up.file.ocrExtracted.totalMinor.value).toBe(5_700_000);

    // Recarregar portal e validar novos campos (contactos, uploads recentes, facturação e resultado)
    const refreshed = await resolveClientPortalByToken(db, created.rawToken);
    expect(refreshed.officeContact.name).toBe("Consultoria & Contabilidade Luanda");
    expect(refreshed.linkMeta.whatsappPhone).toBe("+244923111222");
    expect(refreshed.simpleHealth.faturacaoPeriodoMinor).toBe(200_000_000);
    expect(refreshed.simpleHealth.resultadoLiquidoMinor).toBe(200_000_000);
    expect(refreshed.recentUploads.length).toBe(1);
    expect(refreshed.recentUploads[0].filename).toBe("recibo-foto-cliente.txt");
    expect(refreshed.recentUploads[0].extractedTotalMinor).toBe(5_700_000);
    expect(refreshed.recentUploads[0].isLinkedToAccounting).toBe(false);
    expect(refreshed.documentStats).toEqual({
      totalUploaded: 1,
      processedCount: 0,
      pendingCount: 1,
    });

    // Token inválido é recusado
    await expect(resolveClientPortalByToken(db, "token-falso-inexistente")).rejects.toThrow(
      NotFoundError
    );
  });

  it("3. Relatório Executivo Consultivo em 1 Clique (KPIs, 3 Recomendações e PDF pronto a enviar)", async () => {
    const jsonRes = await generateExecutiveAdvisoryReport(db, adminCtx, {
      companyId,
      periodId,
      format: "json",
    });
    expect("kpis" in jsonRes).toBe(true);
    if ("kpis" in jsonRes) {
      expect(jsonRes.kpis.volumeNegociosMinor).toBe(200_000_000);
      expect(jsonRes.kpis.ebitdaMinor).toBe(200_000_000);
      expect(jsonRes.recommendations.length).toBe(3);
    }

    const pdfRes = await generateExecutiveAdvisoryReport(db, adminCtx, {
      companyId,
      periodId,
      format: "pdf",
    });
    expect("pdf" in pdfRes && pdfRes.pdf && pdfRes.pdf.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
  });
});
