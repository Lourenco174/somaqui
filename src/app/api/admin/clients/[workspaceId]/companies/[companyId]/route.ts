import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { updateCompanySchema } from "@/lib/validation";
import { adminUpdateClientCompany } from "@/services/admin-license-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ workspaceId: string; companyId: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { workspaceId, companyId } = await context.params;
    const body = updateCompanySchema.parse(await request.json());
    const company = await adminUpdateClientCompany(db, ctx, workspaceId, companyId, body);
    return NextResponse.json({ company });
  } catch (err) {
    return handleApiError(err);
  }
}
