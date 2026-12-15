import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import * as schema from "@/db/schema";
import { validateAngolanNif } from "@/lib/angola-tax";
import { resolveAuthContextFromToken, type AuthContext } from "@/lib/auth";
import { ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
import { pickDefaultPeriod } from "@/lib/periods";
import { listAuditLogs } from "@/services/audit";
import { previewOrApplyLegacyMigration } from "@/services/close-migration-service";
import {
  closePeriod,
  createCompany,
  createPeriod,
  deletePeriod,
  listAccounts,
  listJournals,
  listPeriods,
  updateAccount,
} from "@/services/company-service";
import { createCounterparty } from "@/services/counterparty-service";
import { createDocument, createTask } from "@/services/document-task-service";
import {
  createJournalEntry,
  deleteDraftEntry,
  postJournalEntry,
  rejectJournalEntry,
  reverseJournalEntry,
  submitJournalEntry,
} from "@/services/ledger-service";
import {
  requestPasswordReset,
  resetPasswordWithToken,
} from "@/services/password-reset-service";
import { importAndReconcileBankStatement } from "@/services/reconciliation-service";
import { buildAndValidateSaftAo } from "@/services/saft-ao-service";
import { getPilotTelemetrySummary } from "@/services/telemetry-service";
import {
  createWorkspaceUser,
  loginWithEmailPassword,
  registerWorkspaceAndAdmin,
} from "@/services/workspace-service";

async function applyMigrations(client: PGlite) {
  const dir = path.join(process.cwd(), "drizzle");
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    await client.exec(fs.readFileSync(path.join(dir, file), "utf-8"));
  }
}

function validateXmlAgainstOfficialSaftAoXsd(xml: string): { valid: boolean; errors: string } {
  const tmpFile = path.join(os.tmpdir(), `somaqui-saft-test-${Date.now()}.xml`);
  const xsdPath = path.join(process.cwd(), "data", "saft-ao", "SAFTAO1.01_01.xsd");
  fs.writeFileSync(tmpFile, xml, "utf-8");
  try {
    const script = [
      "import sys",
      "from lxml import etree",
      "xsd = etree.XMLSchema(etree.parse(sys.argv[1]))",
      "doc = etree.parse(sys.argv[2])",
      "ok = xsd.validate(doc)",
      "if not ok:",
      "    print('\\n'.join(str(e) for e in xsd.error_log))",
      "    sys.exit(1)",
      "print('XSD_OK')",
    ].join("\n");
    const out = execFileSync("python", ["-c", script, xsdPath, tmpFile], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { valid: out.includes("XSD_OK"), errors: "" };
  } catch (err: any) {
    return {
      valid: false,
      errors: `${err?.stdout ?? ""}\n${err?.stderr ?? ""}`.trim(),
    };
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
}

describe("Fase 0 — Correcções Críticas P0 (XSD SAF-T AO Oficial, Integridade, AGGREGATION, Períodos, Segregação)", () => {
  let pgClient: PGlite;
  let db: AppDb;
  let adminCtx: AuthContext;
  let accountantCtx: AuthContext;
  let techCtx: AuthContext;
  let companyId: string;
  let periodId: string;
  let journalId: string;

  beforeAll(async () => {
    pgClient = new PGlite();
    await pgClient.waitReady;
    await applyMigrations(pgClient);
    db = drizzle(pgClient, { schema }) as unknown as AppDb;

    const reg = await registerWorkspaceAndAdmin(db, {
      workspaceName: "Luanda Rigor Fiscal, Lda.",
      adminName: "Helena Admin",
      email: "helena.p0@rigor.ao",
      password: "PasswordForte#2026!",
    });
    // Configurar NIF produtor no escritório
    await db
      .update(schema.workspaces)
      .set({ producerNif: "5401000033" })
      .where(eq(schema.workspaces.id, reg.workspace.id));

    adminCtx = (await resolveAuthContextFromToken(db, reg.session.rawToken, {
      demoModeEnabled: false,
    }))!;

    await createWorkspaceUser(db, adminCtx, {
      name: "Mateus Contabilista",
      email: "mateus.p0@rigor.ao",
      password: "PasswordForte#2026!",
      role: "ACCOUNTANT",
      allCompanies: true,
    });
    const accLogin = await loginWithEmailPassword(
      db,
      { email: "mateus.p0@rigor.ao", password: "PasswordForte#2026!" },
      { demoModeEnabled: false }
    );
    accountantCtx = (await resolveAuthContextFromToken(db, accLogin.session.rawToken, {
      demoModeEnabled: false,
    }))!;

    await createWorkspaceUser(db, adminCtx, {
      name: "Ana Técnica",
      email: "ana.p0@rigor.ao",
      password: "PasswordForte#2026!",
      role: "TECHNICIAN",
      allCompanies: true,
    });
    const techLogin = await loginWithEmailPassword(
      db,
      { email: "ana.p0@rigor.ao", password: "PasswordForte#2026!" },
      { demoModeEnabled: false }
    );
    techCtx = (await resolveAuthContextFromToken(db, techLogin.session.rawToken, {
      demoModeEnabled: false,
    }))!;

    const co = await createCompany(db, adminCtx, {
      name: "Kwanza Logística & Comércio, Lda.",
      commercialName: "Kwanza Logística",
      nif: "5401999888",
      address: "Rua Amílcar Cabral, n.º 45, Maianga",
      municipality: "Luanda",
      city: "Luanda",
      province: "Luanda",
      postalCode: "1000",
      commercialRegistry: "Luanda 98765",
      phone: "+244923000111",
      contactEmail: "contabilidade@kwanzalog.ao",
      taxEntity: "Sede",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: true,
    });
    companyId = co.id;

    const [p] = await listPeriods(db, adminCtx, companyId);
    const [j] = await listJournals(db, adminCtx, companyId);
    periodId = p.id;
    journalId = j.id;
  });

  afterAll(async () => {
    await pgClient?.close();
  });

  it("0.1A — Valida NIF angolano correctamente (10 dígitos começando por 5 e BI 14 caracteres)", () => {
    expect(validateAngolanNif("5401000033").valid).toBe(true);
    expect(validateAngolanNif("5401000033").entityKind).toBe("LEGAL_ENTITY");
    expect(validateAngolanNif("004512345LA042").valid).toBe(true);
    expect(validateAngolanNif("004512345LA042").entityKind).toBe("INDIVIDUAL_BI");
    expect(validateAngolanNif("1234567890").valid).toBe(false);
    expect(validateAngolanNif("999999999").valid).toBe(false);
    expect(validateAngolanNif("ABC").valid).toBe(false);
  });

  it("0.1B — SAF-T (AO) v1.01_01 passa validação real contra SAFTAO1.01_01.xsd com 0 erros, rollup GR/GA, Customer/Supplier, TaxTable 14/7/5/1/0 e auditoria separada", async () => {
    const accs = await listAccounts(db, adminCtx, companyId);
    const byCode = (code: string) => accs.find((a) => a.code === code)!;

    // Renomear placeholder oficial 43.1.1 para nome do banco real
    await updateAccount(db, adminCtx, byCode("43.1.1").id, {
      name: "Banco BAI — Conta Principal AOA",
    });

    // Criar Cliente e Fornecedor para MasterFiles <Customer> e <Supplier>
    const customer = await createCounterparty(db, adminCtx, {
      companyId,
      kind: "CUSTOMER",
      code: "CLI-001",
      name: "Sonangol Distribuidora, S.A.",
      nif: "5401112223",
      address: "Rua Rainha Ginga, 12",
      city: "Luanda",
      province: "Luanda",
      vatWithholdingRegime: "CAPTIVE_100",
    });

    const supplier = await createCounterparty(db, adminCtx, {
      companyId,
      kind: "SUPPLIER",
      code: "FOR-001",
      name: "ENDE — Electricidade de Angola",
      nif: "5401333444",
      address: "Av. 4 de Fevereiro, 200",
      city: "Luanda",
      province: "Luanda",
      withholdingRegime: "EXEMPT",
    });

    const [period] = await listPeriods(db, adminCtx, companyId);

    // Documento com número longo (> 20 chars) para testar aviso de truncagem explícito no DocArchivalNumber
    const longDoc = await createDocument(db, adminCtx, {
      companyId,
      periodId,
      docType: "Fatura",
      docNumber: "FT-2026-SERIE-PRINCIPAL-00012345",
      docDate: period.startDate,
      description: "Serviços de logística marítima Luanda-Lobito",
      amountMinor: 1_140_000_00,
    });

    // Venda com IVA 14% ligada ao Cliente CLI-001
    const saleEntry = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: period.startDate,
      description: "Faturação serviços logísticos com IVA 14%",
      sourceDocumentId: longDoc.id,
      counterpartyId: customer.id,
      lines: [
        {
          accountId: byCode("31.1.2.1").id,
          description: "Cliente Sonangol Distribuidora",
          debitMinor: 1_140_000_00,
          creditMinor: 0,
        },
        {
          accountId: byCode("62.1.1").id,
          description: "Prestações de serviços nacionais",
          debitMinor: 0,
          creditMinor: 1_000_000_00,
        },
        {
          accountId: byCode("34.5.3.1").id,
          description: "IVA liquidado 14%",
          debitMinor: 0,
          creditMinor: 140_000_00,
        },
      ],
    });
    await postJournalEntry(db, adminCtx, saleEntry.id);

    // Compra ligada ao Fornecedor FOR-001 + estorno
    const purchEntry = await createJournalEntry(db, adminCtx, {
      companyId,
      periodId,
      journalId,
      entryDate: period.startDate,
      description: "Energia eléctrica mensal ENDE",
      counterpartyId: supplier.id,
      lines: [
        {
          accountId: byCode("75.2.12").id,
          description: "Electricidade ENDE",
          debitMinor: 150_000_00,
          creditMinor: 0,
        },
        {
          accountId: byCode("32.1.2.1").id,
          description: "Fornecedor ENDE",
          debitMinor: 0,
          creditMinor: 150_000_00,
        },
      ],
    });
    await postJournalEntry(db, adminCtx, purchEntry.id);
    await reverseJournalEntry(db, adminCtx, purchEntry.id, {
      reason: "Estorno de teste para cobertura TransactionType=R no SAF-T",
      reversalDate: period.startDate,
    });

    // 1) mode="validate" NÃO deve registar SAFT_AO_EXPORTED nem incrementar telemetria de exportação!
    const valRes = await buildAndValidateSaftAo(db, adminCtx, {
      companyId,
      periodId,
      mode: "validate",
    });
    expect(valRes.ok).toBe(true);
    expect(valRes.truncations.some((t) => t.field === "DocArchivalNumber")).toBe(true);
    expect(valRes.warnings.some((w) => w.includes("truncado"))).toBe(true);

    const telAfterValidate = await getPilotTelemetrySummary(db, adminCtx, { days: 30 });
    expect(telAfterValidate.metrics.saftExportsCount).toBe(0);
    const auditAfterValidate = await listAuditLogs(db, adminCtx.workspace.id, { companyId });
    expect(auditAfterValidate.some((a) => a.action === "SAFT_AO_VALIDATED")).toBe(true);
    expect(auditAfterValidate.some((a) => a.action === "SAFT_AO_EXPORTED")).toBe(false);

    // 2) mode="download" regista SAFT_AO_EXPORTED e produz XML 100% válido no XSD oficial SAFTAO1.01_01.xsd!
    const dlRes = await buildAndValidateSaftAo(db, adminCtx, {
      companyId,
      periodId,
      mode: "download",
    });
    expect(dlRes.ok).toBe(true);
    expect(dlRes.summary.customersCount).toBe(1);
    expect(dlRes.summary.suppliersCount).toBe(1);
    expect(dlRes.xml).not.toContain("<TaxonomyReference>");
    expect(dlRes.xml).toContain("<CompanyID>Luanda 98765</CompanyID>");
    expect(dlRes.xml).toContain("<TaxEntity>Sede</TaxEntity>");
    expect(dlRes.xml).toContain("<ProductCompanyTaxID>5401000033</ProductCompanyTaxID>");
    expect(dlRes.xml).toContain("<CustomerID>CLI-001</CustomerID>");
    expect(dlRes.xml).toContain("<SupplierID>FOR-001</SupplierID>");
    // TaxTable completa 2026: 14%, 7%, 5%, 1% Cabinda (AO-CAB), 0%
    expect(dlRes.xml).toContain("<TaxPercentage>14.00</TaxPercentage>");
    expect(dlRes.xml).toContain("<TaxPercentage>7.00</TaxPercentage>");
    expect(dlRes.xml).toContain("<TaxPercentage>5.00</TaxPercentage>");
    expect(dlRes.xml).toContain("<TaxCountryRegion>AO-CAB</TaxCountryRegion>");
    expect(dlRes.xml).toContain("<TaxPercentage>1.00</TaxPercentage>");
    expect(dlRes.xml).toContain("<TaxPercentage>0.00</TaxPercentage>");

    // Rollup hierárquico real nas contas agregadoras GR (Classe 6) e GA (62, 62.1)
    const class6Block = dlRes.xml.split("<AccountID>6</AccountID>")[1].split("</Account>")[0];
    expect(class6Block).toContain("<ClosingCreditBalance>1000000.00</ClosingCreditBalance>");
    expect(class6Block).toContain("<GroupingCategory>GR</GroupingCategory>");

    const acc62Block = dlRes.xml.split("<AccountID>62</AccountID>")[1].split("</Account>")[0];
    expect(acc62Block).toContain("<ClosingCreditBalance>1000000.00</ClosingCreditBalance>");
    expect(acc62Block).toContain("<GroupingCategory>GA</GroupingCategory>");

    // Validação XSD REAL via lxml contra data/saft-ao/SAFTAO1.01_01.xsd!
    const xsdCheck = validateXmlAgainstOfficialSaftAoXsd(dlRes.xml);
    expect(xsdCheck.errors).toBe("");
    expect(xsdCheck.valid).toBe(true);

    const telAfterDownload = await getPilotTelemetrySummary(db, adminCtx, { days: 30 });
    expect(telAfterDownload.metrics.saftExportsCount).toBe(1);
  });

  it("0.2 — Fecho de período no servidor bloqueia (409) com bloqueadores pendentes e exige Admin + motivo para override", async () => {
    const [period] = await listPeriods(db, adminCtx, companyId);
    const accs = await listAccounts(db, adminCtx, companyId);
    const byCode = (code: string) => accs.find((a) => a.code === code)!;

    // Criar tarefa aberta + extracto com linha UNMATCHED
    await createTask(db, adminCtx, {
      companyId,
      periodId,
      title: "Conferir mapa de retenções II 6,5%",
      priority: "HIGH",
    });

    const bankCsv = `data;descricao;referencia;valor\n${period.startDate};Despesa bancária não lançada;REF-99;-35000,00`;
    await importAndReconcileBankStatement(db, adminCtx, {
      companyId,
      periodId,
      bankAccountId: byCode("43.1.1").id,
      fileName: "extracto-pendente.csv",
      buffer: Buffer.from(bankCsv, "utf-8"),
    });

    // Tentativa normal de fecho deve falhar com ConflictError (409) e listar bloqueadores estruturados
    let caught: any = null;
    try {
      await closePeriod(db, accountantCtx, periodId);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConflictError);
    expect(Array.isArray(caught?.details?.blockers)).toBe(true);
    const codes = caught.details.blockers.map((b: any) => b.code);
    expect(codes).toContain("TASKS_CLOSED");
    expect(codes).toContain("BANK_RECON_UNMATCHED");

    // Contabilista (não Admin) não pode fazer override
    await expect(
      closePeriod(db, accountantCtx, periodId, {
        overrideBlockers: true,
        overrideReason: "Tentativa de contabilista sem privilégio Admin",
      })
    ).rejects.toThrow(ForbiddenError);

    // Admin sem motivo válido não pode fazer override
    await expect(
      closePeriod(db, adminCtx, periodId, {
        overrideBlockers: true,
        overrideReason: "curto",
      })
    ).rejects.toThrow(ValidationError);

    // Admin com motivo obrigatório fecha com registo imutável PERIOD_CLOSED_OVERRIDE
    const overridden = await closePeriod(db, adminCtx, periodId, {
      overrideBlockers: true,
      overrideReason: "Fecho excepcional aprovado pela direcção para relatório intercalar.",
    });
    expect(overridden.status).toBe("CLOSED");
    const logs = await listAuditLogs(db, adminCtx.workspace.id, { companyId });
    expect(logs.some((l) => l.action === "PERIOD_CLOSED_OVERRIDE")).toBe(true);
  });

  it("0.3 — Bloqueia lançamentos/migração/extracto em contas AGGREGATION (422) e impede desactivar AGGREGATION com filhas/movimentos (409)", async () => {
    const co2 = await createCompany(db, adminCtx, {
      name: "Benguela Agrícola, Lda.",
      nif: "5402888777",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: true,
    });
    const [p2] = await listPeriods(db, adminCtx, co2.id);
    const [j2] = await listJournals(db, adminCtx, co2.id);
    const accs = await listAccounts(db, adminCtx, co2.id);
    const byCode = (code: string) => accs.find((a) => a.code === code)!;

    // 1. Lançamento directo em conta "4" (Meios monetários) ou "43.1" (Moeda nacional) rejeitado (422)
    await expect(
      createJournalEntry(db, adminCtx, {
        companyId: co2.id,
        periodId: p2.id,
        journalId: j2.id,
        entryDate: p2.startDate,
        description: "Tentativa indevida em classe 4",
        lines: [
          { accountId: byCode("4").id, description: "Agregadora 4", debitMinor: 100_00, creditMinor: 0 },
          { accountId: byCode("51").id, description: "Capital", debitMinor: 0, creditMinor: 100_00 },
        ],
      })
    ).rejects.toThrow(ValidationError);

    // 2. Migração de saldos usando conta agregadora "43.1" é rejeitada
    const aggCsv = "conta;descricao;debito;credito\n43.1;Agregadora;50000,00;0\n51;Capital;0;50000,00";
    const migPrev = await previewOrApplyLegacyMigration(db, adminCtx, {
      importKind: "OPENING_BALANCES",
      companyId: co2.id,
      periodId: p2.id,
      journalId: j2.id,
      fileName: "agg-erro.csv",
      buffer: Buffer.from(aggCsv, "utf-8"),
      mode: "preview",
    });
    expect(migPrev.applied).toBe(false);
    if (!migPrev.applied) {
      expect(migPrev.rejections.length).toBeGreaterThan(0);
      expect(migPrev.rejections[0].message).toContain("agregação");
    }

    // 3. Extracto bancário em conta agregadora "43.1" é rejeitado
    await expect(
      importAndReconcileBankStatement(db, adminCtx, {
        companyId: co2.id,
        periodId: p2.id,
        bankAccountId: byCode("43.1").id,
        fileName: "ext.csv",
        buffer: Buffer.from(`data;descricao;valor\n${p2.startDate};Teste;1000,00`, "utf-8"),
      })
    ).rejects.toThrow(ValidationError);

    // 4. Desactivar conta agregadora "43.1" com subcontas activas falha com 409 ConflictError
    await expect(
      updateAccount(db, adminCtx, byCode("43.1").id, { isActive: false })
    ).rejects.toThrow(ConflictError);
  });

  it("0.4 — Impede períodos sobrepostos (API + trigger DB), escolhe período por omissão correcto e permite eliminar apenas período vazio", async () => {
    const co3 = await createCompany(db, adminCtx, {
      name: "Huambo Construções, Lda.",
      nif: "5403777666",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: true,
    });
    const [existingPeriod] = await listPeriods(db, adminCtx, co3.id);

    // Tentativa de criar sub-período sobreposto dentro do período existente → 409 ConflictError
    const midDay = `${existingPeriod.startDate.slice(0, 8)}10`;
    const midEnd = `${existingPeriod.startDate.slice(0, 8)}20`;
    await expect(
      createPeriod(db, adminCtx, {
        companyId: co3.id,
        name: "Sub-período sobreposto",
        startDate: midDay,
        endDate: midEnd,
      })
    ).rejects.toThrow(ConflictError);

    // Também bloqueado directamente no motor PostgreSQL (trigger SQLSTATE 23P01)
    await expect(
      pgClient.exec(
        `INSERT INTO accounting_periods (workspace_id, company_id, name, start_date, end_date, status)
         VALUES ('${adminCtx.workspace.id}', '${co3.id}', 'Insert Directo Sobreposto', '${midDay}', '${midEnd}', 'OPEN');`
      )
    ).rejects.toThrow();

    // Criar período futuro não sobreposto (Janeiro 2028) → sucesso e pode ser eliminado por estar vazio
    const futurePeriod = await createPeriod(db, adminCtx, {
      companyId: co3.id,
      name: "Janeiro 2028",
      startDate: "2028-01-01",
      endDate: "2028-01-31",
    });

    // pickDefaultPeriod prefere período aberto contendo hoje em vez de sub-período
    const chosen = pickDefaultPeriod(
      [
        { id: "sub", status: "OPEN", startDate: "2026-12-10", endDate: "2026-12-20" },
        { id: "full", status: "OPEN", startDate: "2026-12-01", endDate: "2026-12-31" },
      ],
      undefined,
      "2026-12-15"
    );
    expect(chosen?.id).toBe("full");

    // Eliminar período vazio funciona
    const delRes = await deletePeriod(db, adminCtx, futurePeriod.id);
    expect(delRes.deletedId).toBe(futurePeriod.id);

    // Período com documento associado NÃO pode ser eliminado (409)
    await createDocument(db, adminCtx, {
      companyId: co3.id,
      periodId: existingPeriod.id,
      docType: "Fatura",
      docNumber: "FT-2026-999",
      docDate: existingPeriod.startDate,
      description: "Documento que impede remoção do período",
      amountMinor: 50_000_00,
    });
    await expect(deletePeriod(db, adminCtx, existingPeriod.id)).rejects.toThrow(ConflictError);
  });

  it("0.6 — Bloqueia DELETE em SUBMITTED, devolve a DRAFT com motivo, aplica segregação de funções e recupera palavra-passe com token único", async () => {
    const co4 = await createCompany(db, adminCtx, {
      name: "Lobito Serviços, Lda.",
      nif: "5404666555",
      sectorRegime: "COMMERCIAL_PGC",
      seedStarterChart: true,
    });
    const [p4] = await listPeriods(db, adminCtx, co4.id);
    const [j4] = await listJournals(db, adminCtx, co4.id);
    const accs = await listAccounts(db, adminCtx, co4.id);
    const byCode = (code: string) => accs.find((a) => a.code === code)!;

    // 1. Técnico cria e submete lançamento
    const draft = await createJournalEntry(db, techCtx, {
      companyId: co4.id,
      periodId: p4.id,
      journalId: j4.id,
      entryDate: p4.startDate,
      description: "Compra de material de escritório",
      lines: [
        { accountId: byCode("75.2.17").id, description: "Material", debitMinor: 25_000_00, creditMinor: 0 },
        { accountId: byCode("43.1.1").id, description: "Banco", debitMinor: 0, creditMinor: 25_000_00 },
      ],
    });
    await submitJournalEntry(db, techCtx, draft.id);

    // DELETE directo em SUBMITTED é recusado (409)
    await expect(deleteDraftEntry(db, adminCtx, draft.id)).rejects.toThrow(ConflictError);

    // Devolução para rascunho com motivo funciona e permite posterior eliminação
    const rejected = await rejectJournalEntry(
      db,
      accountantCtx,
      draft.id,
      "Falta anexar a factura original do fornecedor."
    );
    expect(rejected.status).toBe("DRAFT");
    expect(rejected.rejectionReason).toContain("factura original");
    await deleteDraftEntry(db, techCtx, draft.id);

    // 2. Segregação de funções: quando activa no escritório, criador/submissor não aprova o próprio lançamento
    await db
      .update(schema.workspaces)
      .set({ enforceSegregationOfDuties: true })
      .where(eq(schema.workspaces.id, adminCtx.workspace.id));

    const selfEntry = await createJournalEntry(db, accountantCtx, {
      companyId: co4.id,
      periodId: p4.id,
      journalId: j4.id,
      entryDate: p4.startDate,
      description: "Lançamento preparado pelo contabilista",
      lines: [
        { accountId: byCode("75.2.17").id, description: "Material", debitMinor: 15_000_00, creditMinor: 0 },
        { accountId: byCode("43.1.1").id, description: "Banco", debitMinor: 0, creditMinor: 15_000_00 },
      ],
    });
    // Próprio criador bloqueado (403)
    await expect(postJournalEntry(db, accountantCtx, selfEntry.id)).rejects.toThrow(ForbiddenError);
    // Outro utilizador autorizado (adminCtx) consegue aprovar e publicar
    const postedByOther = await postJournalEntry(db, adminCtx, selfEntry.id);
    expect(postedByOther.status).toBe("POSTED");

    // 3. Recuperação de palavra-passe com token único
    const reqReset = await requestPasswordReset(db, "ana.p0@rigor.ao", "https://somaqui.vercel.app");
    expect(reqReset.accepted).toBe(true);
    expect(reqReset.devResetUrl).toBeTruthy();
    const token = new URL(reqReset.devResetUrl!).searchParams.get("resetToken")!;

    // Rejeita palavra-passe fraca
    await expect(
      resetPasswordWithToken(db, { token, newPassword: "fraca123" })
    ).rejects.toThrow();

    // Aceita palavra-passe forte (12+ chars) e invalida reutilização do token
    const doneReset = await resetPasswordWithToken(db, {
      token,
      newPassword: "NovaPasswordForte#2026!",
    });
    expect(doneReset.ok).toBe(true);
    await expect(
      resetPasswordWithToken(db, { token, newPassword: "OutraPasswordForte#2026!" })
    ).rejects.toThrow(ValidationError);
  });
});
