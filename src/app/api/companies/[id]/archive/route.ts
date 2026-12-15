import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateCompany } from "@/services/company-service";

/**
 * Arquiva uma empresa-cliente (equivalente a PATCH /api/companies/[id] com { status: "ARCHIVED" }).
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { id } = await context.params;
    const company = await updateCompany(db, ctx, id, { status: "ARCHIVED" });
    return NextResponse.json({ company });
  } catch (err) {
    return handleApiError(err);
  }
}
