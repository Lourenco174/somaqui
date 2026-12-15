import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { companySchema } from "@/lib/validation";
import { adminAddCompanyToClient } from "@/services/admin-license-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { workspaceId } = await context.params;
    const body = companySchema.parse(await request.json());
    const company = await adminAddCompanyToClient(db, ctx, workspaceId, body);
    return NextResponse.json({ company }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
