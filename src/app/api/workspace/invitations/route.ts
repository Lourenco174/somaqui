import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { createInviteSchema } from "@/lib/validation";
import {
  createWorkspaceInvitation,
  listWorkspaceInvitations,
} from "@/services/bootstrap-service";

export async function GET() {
  try {
    const { db, ctx } = await requireSession();
    const invitations = await listWorkspaceInvitations(db, ctx);
    return NextResponse.json({ invitations });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = createInviteSchema.parse(await request.json());
    const created = await createWorkspaceInvitation(db, ctx, body);
    const origin =
      process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") ||
      new URL(request.url).origin;
    return NextResponse.json(
      {
        invitation: {
          id: created.id,
          email: created.email,
          name: created.name,
          role: created.role,
          allCompanies: created.allCompanies,
          expiresAt: created.expiresAt,
          inviteUrl: `${origin}/login?invite=${encodeURIComponent(created.rawToken)}`,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
