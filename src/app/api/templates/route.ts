import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { entryTemplateSchema } from "@/lib/validation";
import { createEntryTemplate, listEntryTemplates } from "@/services/company-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Informe o parâmetro companyId.");
    const templates = await listEntryTemplates(db, ctx, companyId);
    return NextResponse.json({ templates });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = entryTemplateSchema.parse(await request.json());
    const template = await createEntryTemplate(db, ctx, body);
    return NextResponse.json({ template }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
