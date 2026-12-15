import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { createRuleFromPostedEntry, listAccountingRules } from "@/services/automation-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = new URL(request.url).searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Informe companyId.");
    const rules = await listAccountingRules(db, ctx, companyId);
    return NextResponse.json({ rules });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = z
      .object({
        entryId: z.string().uuid("Lançamento de origem inválido."),
        name: z.string().trim().min(2, "Indique o nome da regra.").max(120),
        counterpartyPattern: z.string().trim().min(2, "Indique o padrão de texto/fornecedor.").max(120),
        docTypeFilter: z.string().trim().max(60).optional(),
      })
      .parse(await request.json());
    const rule = await createRuleFromPostedEntry(db, ctx, body);
    return NextResponse.json({ rule }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
