import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { recordMetric } from "@/lib/metrics";
import { companySchema, type CompanyStatus } from "@/lib/validation";
import { createCompany, listCompanies } from "@/services/company-service";
import { generateAngolaFiscalCalendarForCompany } from "@/services/phase3-differentiation-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search") ?? undefined;
    const status = (searchParams.get("status") ?? "ACTIVE") as CompanyStatus | "ALL";
    const items = await listCompanies(db, ctx, { search, status });
    return NextResponse.json({ companies: items });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = companySchema.parse(await request.json());
    const company = await createCompany(db, ctx, body);
    // Gerar automaticamente o calendário fiscal do exercício actual ao criar a empresa via API/UI
    try {
      await generateAngolaFiscalCalendarForCompany(db, ctx, {
        companyId: company.id,
        fiscalYear: new Date().getFullYear(),
      });
    } catch {
      // Não bloqueia criação de empresa
    }
    recordMetric("somaqui.company.created", 1, { outcome: "success" });
    return NextResponse.json({ company }, { status: 201 });
  } catch (err) {
    recordMetric("somaqui.company.created", 1, { outcome: "error" });
    return handleApiError(err);
  }
}
