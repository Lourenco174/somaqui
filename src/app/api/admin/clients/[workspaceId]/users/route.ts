import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { ROLE_VALUES } from "@/lib/validation";
import { adminInviteUserByEmail } from "@/services/admin-license-service";

const inviteSchema = z.object({
  name: z.string().trim().min(2, "Indique o nome completo.").max(120),
  email: z.string().trim().email("Indique um e-mail válido."),
  role: z.enum(ROLE_VALUES).default("ADMIN"),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
) {
  try {
    const { db, ctx } = await requireSession();
    const { workspaceId } = await context.params;
    const body = inviteSchema.parse(await request.json());
    const res = await adminInviteUserByEmail(db, ctx, workspaceId, body);
    const origin =
      process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") ||
      new URL(request.url).origin;
    return NextResponse.json(
      {
        ...res,
        activationUrl: `${origin}/login?invite=${encodeURIComponent(res.rawToken)}`,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
