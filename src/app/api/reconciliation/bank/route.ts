import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  importAndReconcileBankStatement,
  listBankStatements,
  resolveBankStatementLine,
} from "@/services/reconciliation-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = new URL(request.url).searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Informe companyId.");
    const statements = await listBankStatements(db, ctx, companyId);
    return NextResponse.json({ statements });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const contentType = request.headers.get("content-type") ?? "";
    let companyId = "";
    let periodId = "";
    let bankAccountId = "";
    let fileName = "extracto.csv";
    let buffer: Buffer;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      companyId = String(form.get("companyId") ?? "").trim();
      periodId = String(form.get("periodId") ?? "").trim();
      bankAccountId = String(form.get("bankAccountId") ?? "").trim();
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) {
        throw new ValidationError("Envie um extracto bancário CSV ou XLSX.");
      }
      fileName = file.name || fileName;
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      const body = z
        .object({
          companyId: z.string().uuid(),
          periodId: z.string().uuid(),
          bankAccountId: z.string().uuid(),
          fileName: z.string().default("extracto.csv"),
          csvText: z.string().min(1),
        })
        .parse(await request.json());
      companyId = body.companyId;
      periodId = body.periodId;
      bankAccountId = body.bankAccountId;
      fileName = body.fileName;
      buffer = Buffer.from(body.csvText, "utf-8");
    }

    const res = await importAndReconcileBankStatement(db, ctx, {
      companyId,
      periodId,
      bankAccountId,
      fileName,
      buffer,
    });
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = z
      .object({
        lineId: z.string().uuid(),
        action: z.enum(["CONFIRM_MATCH", "IGNORE", "CREATE_DRAFT"]),
        entryId: z.string().uuid().optional(),
        contraAccountId: z.string().uuid().optional(),
        journalId: z.string().uuid().optional(),
      })
      .parse(await request.json());
    const res = await resolveBankStatementLine(db, ctx, body);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
