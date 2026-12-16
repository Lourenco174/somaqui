import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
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
          "Content-Disposition": `attachment; filename="folha-${pdfMode.toLowerCase()}.pdf"`,
          "Cache-Control": "no-store",
        },
      });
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
