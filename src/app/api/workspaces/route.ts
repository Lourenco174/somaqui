import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { createWorkspaceForExistingAdmin } from "@/services/workspace-service";

const schema = z.object({
  name: z.string().trim().min(2, "Indique o nome do escritório.").max(120),
});

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = schema.parse(await request.json());
    const workspace = await createWorkspaceForExistingAdmin(db, ctx, body.name);
    return NextResponse.json({ workspace }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
