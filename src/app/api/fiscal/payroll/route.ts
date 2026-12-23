import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { accountingPeriods, payrollItems, payrollRuns } from "@/db/schema";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { handleApiError, NotFoundError, ValidationError } from "@/lib/errors";
import { AOA_NUM_FMT, generateExcelBuffer, minorToExcelNumber } from "@/lib/excel-export";
import { safeFileToken, xlsxResponse } from "@/lib/export-response";
import {
  createEmployee,
  generatePayrollPdfReport,
  listEmployeesAndPayrolls,
  processPayrollRunWithDraftEntry,
} from "@/services/angola-fiscal-engine";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const periodId = req.nextUrl.searchParams.get("periodId") ?? undefined;
    const runId = req.nextUrl.searchParams.get("runId");
    const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
    const download = req.nextUrl.searchParams.get("download") === "1";
    const pdfMode = req.nextUrl.searchParams.get("pdfMode") as
      | "MAPA_IRT_INSS"
      | "RECIBOS"
      | "MODELO_2"
      | null;

    if (runId && pdfMode) {
      const pdf = await generatePayrollPdfReport(db, ctx, { runId, mode: pdfMode });
      return new NextResponse(new Uint8Array(pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `${download ? "attachment" : "inline"}; filename="somaqui-folha-${pdfMode.toLowerCase()}.pdf"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "xlsx") {
      let run: typeof payrollRuns.$inferSelect | undefined;
      if (runId) {
        [run] = await db
          .select()
          .from(payrollRuns)
          .where(and(eq(payrollRuns.id, runId), eq(payrollRuns.workspaceId, ctx.workspace.id)))
          .limit(1);
      } else if (companyId) {
        await assertCompanyAccess(db, ctx, companyId);
        const conditions = [
          eq(payrollRuns.workspaceId, ctx.workspace.id),
          eq(payrollRuns.companyId, companyId),
        ];
        if (periodId) conditions.push(eq(payrollRuns.periodId, periodId));
        [run] = await db
          .select()
          .from(payrollRuns)
          .where(and(...conditions))
          .orderBy(desc(payrollRuns.createdAt))
          .limit(1);
      } else {
        throw new ValidationError("Indique runId ou companyId para exportar a folha salarial.");
      }

      if (!run) throw new NotFoundError("Processamento salarial não encontrado.");
      const company = await assertCompanyAccess(db, ctx, run.companyId);

      const [[period], items] = await Promise.all([
        db
          .select()
          .from(accountingPeriods)
          .where(
            and(
              eq(accountingPeriods.id, run.periodId),
              eq(accountingPeriods.companyId, run.companyId),
              eq(accountingPeriods.workspaceId, ctx.workspace.id)
            )
          )
          .limit(1),
        db
          .select()
          .from(payrollItems)
          .where(eq(payrollItems.runId, run.id)),
      ]);

      const sumBase = items.reduce((s, i) => s + i.baseSalaryMinor, 0);
      const sumFood = items.reduce((s, i) => s + i.foodAllowanceMinor, 0);
      const sumTransport = items.reduce((s, i) => s + i.transportAllowanceMinor, 0);
      const sumFamily = items.reduce((s, i) => s + i.familyAllowanceMinor, 0);
      const sumOther = items.reduce((s, i) => s + i.otherTaxableMinor + i.vacationChristmasMinor, 0);
      const sumGross = items.reduce((s, i) => s + i.grossMinor, 0);
      const sumInssBase = items.reduce((s, i) => s + i.inssBaseMinor, 0);
      const sumInssEmp = items.reduce((s, i) => s + i.inssEmployeeMinor, 0);
      const sumInssPatr = items.reduce((s, i) => s + i.inssEmployerMinor, 0);
      const sumIrtBase = items.reduce((s, i) => s + i.irtTaxableMinor, 0);
      const sumIrt = items.reduce((s, i) => s + i.irtMinor, 0);
      const sumNet = items.reduce((s, i) => s + i.netSalaryMinor, 0);

      const xlsx = await generateExcelBuffer({
        sheetName: "Folha Salarial",
        title: "Mapa de Folha Salarial — IRT & INSS (Angola)",
        subtitle: `Regras aplicadas: ${run.ruleVersion} · Valores em Kwanzas (AOA)`,
        companyName: company.name,
        companyNif: company.nif,
        periodLabel: period?.name ?? "",
        columns: [
          { header: "Colaborador", key: "name", width: 28 },
          { header: "NIF", key: "nif", width: 16 },
          { header: "Salário Base (AOA)", key: "base", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Sub. Alimentação (AOA)", key: "food", width: 19, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Sub. Transporte (AOA)", key: "transport", width: 19, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Abono Família (AOA)", key: "family", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Outros / Férias-Natal (AOA)", key: "other", width: 22, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Total Bruto (AOA)", key: "gross", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Base INSS (AOA)", key: "inssBase", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "INSS 3% Trab. (AOA)", key: "inssEmp", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "INSS 8% Patr. (AOA)", key: "inssPatr", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Matéria IRT (AOA)", key: "irtBase", width: 18, align: "right", numFmt: AOA_NUM_FMT },
          { header: "IRT Retido (AOA)", key: "irt", width: 17, align: "right", numFmt: AOA_NUM_FMT },
          { header: "Líquido a Receber (AOA)", key: "net", width: 20, align: "right", numFmt: AOA_NUM_FMT },
        ],
        rows: items.map((i) => ({
          name: i.employeeName,
          nif: i.employeeNif || "—",
          base: minorToExcelNumber(i.baseSalaryMinor),
          food: minorToExcelNumber(i.foodAllowanceMinor),
          transport: minorToExcelNumber(i.transportAllowanceMinor),
          family: minorToExcelNumber(i.familyAllowanceMinor),
          other: minorToExcelNumber(i.otherTaxableMinor + i.vacationChristmasMinor),
          gross: minorToExcelNumber(i.grossMinor),
          inssBase: minorToExcelNumber(i.inssBaseMinor),
          inssEmp: minorToExcelNumber(i.inssEmployeeMinor),
          inssPatr: minorToExcelNumber(i.inssEmployerMinor),
          irtBase: minorToExcelNumber(i.irtTaxableMinor),
          irt: minorToExcelNumber(i.irtMinor),
          net: minorToExcelNumber(i.netSalaryMinor),
        })),
        totalsRow: {
          name: "TOTAL",
          nif: `${items.length} trab.`,
          base: minorToExcelNumber(sumBase),
          food: minorToExcelNumber(sumFood),
          transport: minorToExcelNumber(sumTransport),
          family: minorToExcelNumber(sumFamily),
          other: minorToExcelNumber(sumOther),
          gross: minorToExcelNumber(sumGross),
          inssBase: minorToExcelNumber(sumInssBase),
          inssEmp: minorToExcelNumber(sumInssEmp),
          inssPatr: minorToExcelNumber(sumInssPatr),
          irtBase: minorToExcelNumber(sumIrtBase),
          irt: minorToExcelNumber(sumIrt),
          net: minorToExcelNumber(sumNet),
        },
      });

      return xlsxResponse(
        xlsx,
        `somaqui-folha-salarial-${safeFileToken(company.nif)}-${safeFileToken(
          period?.name ?? run.id.slice(0, 8)
        )}.xlsx`
      );
    }

    if (!companyId) throw new ValidationError("Indique companyId.");
    const data = await listEmployeesAndPayrolls(db, ctx, companyId, periodId);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "create_employee") {
      const employee = await createEmployee(db, ctx, {
        companyId: String(body.companyId),
        code: String(body.code),
        fullName: String(body.fullName),
        nif: body.nif,
        inssNumber: body.inssNumber,
        roleTitle: body.roleTitle,
        roleType: body.roleType === "BOARD_MEMBER" ? "BOARD_MEMBER" : "EMPLOYEE",
        admissionDate: body.admissionDate,
        birthDate: body.birthDate,
        baseSalaryMinor: Number(body.baseSalaryMinor),
        foodAllowanceMinor: Number(body.foodAllowanceMinor ?? 0),
        transportAllowanceMinor: Number(body.transportAllowanceMinor ?? 0),
        familyAllowanceMinor: Number(body.familyAllowanceMinor ?? 0),
        otherTaxableMinor: Number(body.otherTaxableMinor ?? 0),
        irtExemptReason: body.irtExemptReason,
      });
      return NextResponse.json({ employee }, { status: 201 });
    }

    if (body.action === "process_payroll") {
      const result = await processPayrollRunWithDraftEntry(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
        vacationChristmasByEmployeeId: body.vacationChristmasByEmployeeId,
        createAccountingDraft: body.createAccountingDraft !== false,
      });
      return NextResponse.json(result, { status: 201 });
    }

    throw new ValidationError("Acção inválida em /api/fiscal/payroll.");
  } catch (err) {
    return handleApiError(err);
  }
}
