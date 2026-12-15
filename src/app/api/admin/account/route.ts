import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { strongPasswordSchema } from "@/lib/validation";
import { updateOwnPlatformAdminAccount } from "@/services/bootstrap-service";

const updateAdminAccountSchema = z.object({
  currentPassword: z.string().min(1, "Introduza a palavra-passe actual."),
  newEmail: z.string().trim().email("Indique um e-mail válido.").optional(),
  newName: z.string().trim().min(2, "Indique o nome.").max(120).optional(),
  newPassword: z
    .string()
    .optional()
    .refine((v) => !v || strongPasswordSchema.safeParse(v).success, {
      message: "A nova palavra-passe deve ter pelo menos 12 caracteres (maiúscula, minúscula, número e símbolo).",
    }),
});

export async function PATCH(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = updateAdminAccountSchema.parse(await request.json());
    const result = await updateOwnPlatformAdminAccount(db, ctx, body);
    return NextResponse.json({ ok: true, user: result.user });
  } catch (err) {
    return handleApiError(err);
  }
}
