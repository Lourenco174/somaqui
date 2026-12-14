import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { rollbackAccountImportBatch } from "@/services/pgc-service";

const rollbackBodySchema = z.object({
  companyId: z.string().uuid("Empresa inválida."),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { batchId } = await context.params;
    const body = rollbackBodySchema.parse(await request.json());
    const batch = await rollbackAccountImportBatch(db, ctx, body.companyId, batchId);
    return NextResponse.json({ batch });
  } catch (err) {
    return handleApiError(err);
  }
}
