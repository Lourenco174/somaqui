import { NextRequest, NextResponse } from "next/server";
import { assertRole, requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  listAllTaxRuleSets,
  upsertTaxRuleSet,
  type TaxRuleDomain,
} from "@/services/tax-rules-service";

export async function GET() {
  try {
    const { db } = await requireSession();
    const rules = await listAllTaxRuleSets(db);
    return NextResponse.json({ rules });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    assertRole(ctx, ["ADMIN"], "publicar versão de tabela fiscal");
    const body = await req.json();
    if (!body.code || !body.domain || !body.effectiveFrom || !body.rules) {
      throw new ValidationError("Indique code, domain, effectiveFrom e rules.");
    }
    const rule = await upsertTaxRuleSet(db, {
      code: String(body.code),
      domain: body.domain as TaxRuleDomain,
      versionLabel: String(body.versionLabel ?? body.code),
      legalReference: String(body.legalReference ?? ""),
      effectiveFrom: String(body.effectiveFrom),
      effectiveTo: body.effectiveTo ? String(body.effectiveTo) : null,
      rules: body.rules as Record<string, unknown>,
    });
    return NextResponse.json({ rule }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
