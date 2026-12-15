import { NextResponse } from "next/server";
import { ensureDbReady, getDb } from "@/db";
import { handleApiError } from "@/lib/errors";
import { resetPasswordSchema } from "@/lib/validation";
import { resetPasswordWithToken } from "@/services/password-reset-service";

export async function POST(request: Request) {
  try {
    await ensureDbReady();
    const db = await getDb();
    const body = resetPasswordSchema.parse(await request.json());
    const res = await resetPasswordWithToken(db, body);
    return NextResponse.json({
      ok: true,
      email: res.email,
      message: "Palavra-passe redefinida com sucesso. Já pode iniciar sessão com a nova palavra-passe.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
