import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { getPrintCenterData } from "@/services/print-center-service";

const uuidSchema = z.string().uuid();

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const rawCompanyId = req.nextUrl.searchParams.get("companyId");
    if (!rawCompanyId) {
      throw new ValidationError("Indique o parâmetro companyId para carregar a Central de Impressão.");
    }
    const parsed = uuidSchema.safeParse(rawCompanyId);
    if (!parsed.success) {
      throw new ValidationError("O parâmetro companyId deve ser um UUID válido.");
    }

    const data = await getPrintCenterData(db, ctx, { companyId: parsed.data });
    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
