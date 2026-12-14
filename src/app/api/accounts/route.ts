import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { accountSchema } from "@/lib/validation";
import { createAccount, getCompanyChartMeta, listAccounts } from "@/services/company-service";
import { listImportBatches } from "@/services/pgc-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) {
      throw new ValidationError("Informe o parâmetro companyId.");
    }
    const [items, chartMeta, importBatches] = await Promise.all([
      listAccounts(db, ctx, companyId),
      getCompanyChartMeta(db, ctx, companyId),
      listImportBatches(db, ctx, companyId),
    ]);
    return NextResponse.json({ accounts: items, chartMeta, importBatches });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = accountSchema.parse(await request.json());
    const account = await createAccount(db, ctx, body);
    return NextResponse.json({ account }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
