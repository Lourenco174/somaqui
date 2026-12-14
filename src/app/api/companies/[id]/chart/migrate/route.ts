import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { previewOrApplyCompanyChartMigration } from "@/services/pgc-service";

const migrateSchema = z.object({
  targetVersionCode: z.string().trim().max(64).optional(),
  mode: z.enum(["preview", "apply"]).default("preview"),
  confirmRenameInUse: z.boolean().optional().default(false),
  customMapping: z.record(z.string(), z.string()).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const body = migrateSchema.parse(await request.json());
    const result = await previewOrApplyCompanyChartMigration(db, ctx, id, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
