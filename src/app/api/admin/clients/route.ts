import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { adminCreateClientSchema } from "@/lib/validation";
import {
  adminProvisionClientWorkspace,
  listAdminPortalOverview,
} from "@/services/admin-license-service";

export async function GET() {
  try {
    const { db, ctx } = await requireSession();
    const overview = await listAdminPortalOverview(db, ctx);
    return NextResponse.json(overview);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = adminCreateClientSchema.parse(await request.json());
    const result = await adminProvisionClientWorkspace(db, ctx, body);
    const origin =
      process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") ||
      new URL(request.url).origin;
    return NextResponse.json(
      {
        ...result,
        activationUrl: `${origin}/login?invite=${encodeURIComponent(result.activationToken)}`,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
