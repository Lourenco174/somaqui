import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  answerAccountingQuestionWithCitations,
  generateClosePreparationDrafts,
  runCopilotAudit,
} from "@/services/copilot-audit-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const periodId = req.nextUrl.searchParams.get("periodId");
    if (!companyId || !periodId) throw new ValidationError("Indique companyId e periodId.");
    const audit = await runCopilotAudit(db, ctx, { companyId, periodId });
    return NextResponse.json(audit);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();
    const companyId = String(body.companyId ?? "");
    const periodId = String(body.periodId ?? "");
    if (!companyId || !periodId) throw new ValidationError("Indique companyId e periodId.");

    if (body.action === "generate_drafts") {
      const res = await generateClosePreparationDrafts(db, ctx, { companyId, periodId });
      return NextResponse.json(res, { status: 201 });
    }

    if (body.action === "ask") {
      const question = String(body.question ?? "").trim();
      if (!question) throw new ValidationError("Escreva a sua pergunta.");
      const res = await answerAccountingQuestionWithCitations(db, ctx, {
        companyId,
        periodId,
        question,
      });
      return NextResponse.json(res);
    }

    throw new ValidationError("Acção inválida em /api/copilot/audit.");
  } catch (err) {
    return handleApiError(err);
  }
}
