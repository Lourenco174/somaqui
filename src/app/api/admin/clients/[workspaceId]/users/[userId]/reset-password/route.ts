import { NextResponse } from "next/server";
import { getCanonicalAppOrigin } from "@/lib/app-url";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { adminResetUserPasswordSchema } from "@/lib/validation";
import { adminResetClientUserPassword } from "@/services/admin-license-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ workspaceId: string; userId: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { workspaceId, userId } = await context.params;
    const body = adminResetUserPasswordSchema.parse(await request.json());
    const result = await adminResetClientUserPassword(db, ctx, workspaceId, userId, body);
    const origin = getCanonicalAppOrigin(request.url);

    if (result.mode === "RESET_LINK") {
      return NextResponse.json({
        mode: result.mode,
        userId: result.userId,
        name: result.name,
        email: result.email,
        expiresAt: result.expiresAt,
        resetUrl: `${origin}/login?resetToken=${encodeURIComponent(result.rawToken)}`,
      });
    }

    return NextResponse.json({
      mode: result.mode,
      userId: result.userId,
      name: result.name,
      email: result.email,
      temporaryPassword: result.temporaryPassword,
      loginUrl: `${origin}/login`,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
