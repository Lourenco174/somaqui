import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { adminUpdateLicenseSchema } from "@/lib/validation";
import { adminUpdateClientLicense } from "@/services/admin-license-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { workspaceId } = await context.params;
    const body = adminUpdateLicenseSchema.parse(await request.json());
    const license = await adminUpdateClientLicense(db, ctx, workspaceId, body);
    return NextResponse.json({ license });
  } catch (err) {
    return handleApiError(err);
  }
}
