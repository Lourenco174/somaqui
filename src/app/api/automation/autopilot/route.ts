import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  autoLearnAccountingRules,
  getAutopilotPreview,
  postAllValidVaultFiles,
  postVaultFileToAccounting,
  runAccountantAutopilot,
} from "@/services/accountant-autopilot-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    const periodId = req.nextUrl.searchParams.get("periodId");
    if (!companyId || !periodId) {
      throw new ValidationError("Indique companyId e periodId.");
    }
    const preview = await getAutopilotPreview(db, ctx, { companyId, periodId });
    return NextResponse.json(preview);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body?.action === "run_autopilot") {
      const parsed = z
        .object({
          companyId: z.string().uuid(),
          periodId: z.string().uuid(),
          autoPostVaultEntries: z.boolean().optional(),
          tasks: z
            .object({
              processVaultFiles: z.boolean().optional(),
              classifyPendingDocs: z.boolean().optional(),
              runRecurring: z.boolean().optional(),
              runDepreciations: z.boolean().optional(),
              postBankFees: z.boolean().optional(),
              draftVatSettlement: z.boolean().optional(),
              learnRules: z.boolean().optional(),
            })
            .optional(),
        })
        .parse(body);
      const res = await runAccountantAutopilot(db, ctx, parsed);
      return NextResponse.json(res, { status: 201 });
    }

    if (body?.action === "post_vault_file") {
      const parsed = z
        .object({
          fileId: z.string().uuid(),
          periodId: z.string().uuid().optional(),
          autoPost: z.boolean().optional(),
          overrides: z
            .object({
              supplierName: z.string().nullable().optional(),
              supplierNif: z.string().nullable().optional(),
              invoiceNumber: z.string().nullable().optional(),
              issueDate: z.string().nullable().optional(),
              baseMinor: z.number().int().min(0).nullable().optional(),
              vatMinor: z.number().int().min(0).nullable().optional(),
              vatRatePct: z.number().min(0).max(100).nullable().optional(),
              totalMinor: z.number().int().min(0).nullable().optional(),
              expenseAccountId: z.string().uuid().nullable().optional(),
              applyWithholding65: z.boolean().optional(),
              journalId: z.string().uuid().nullable().optional(),
            })
            .optional(),
        })
        .parse(body);
      const res = await postVaultFileToAccounting(db, ctx, parsed);
      return NextResponse.json(res, { status: 201 });
    }

    if (body?.action === "post_all_valid_vault_files") {
      const parsed = z
        .object({
          companyId: z.string().uuid(),
          periodId: z.string().uuid().optional(),
          autoPost: z.boolean().optional(),
        })
        .parse(body);
      const res = await postAllValidVaultFiles(db, ctx, parsed);
      return NextResponse.json(res, { status: 201 });
    }

    if (body?.action === "learn_rules") {
      const parsed = z.object({ companyId: z.string().uuid() }).parse(body);
      const res = await autoLearnAccountingRules(db, ctx, parsed);
      return NextResponse.json(res, { status: 201 });
    }

    throw new ValidationError("Acção inválida.");
  } catch (err) {
    return handleApiError(err);
  }
}
