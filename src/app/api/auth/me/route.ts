import { NextResponse } from "next/server";
import { getStorageMode } from "@/db";
import { getOptionalSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

export async function GET() {
  try {
    const [ctx, storage] = await Promise.all([getOptionalSession(), getStorageMode()]);
    if (!ctx) {
      return NextResponse.json({ authenticated: false, storage }, { status: 200 });
    }
    return NextResponse.json({
      authenticated: true,
      storage,
      user: ctx.user,
      workspace: ctx.workspace,
      role: ctx.role,
      allCompanies: ctx.allCompanies,
      workspaces: ctx.workspaces,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
