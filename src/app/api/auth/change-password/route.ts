import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { changePasswordSchema } from "@/lib/validation";
import { changeUserPassword } from "@/services/bootstrap-service";

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = changePasswordSchema.parse(await request.json());
    const res = await changeUserPassword(db, ctx, body);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
