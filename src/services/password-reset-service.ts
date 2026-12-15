import crypto from "crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { AppDb } from "@/db";
import { passwordResetTokens, sessions, users, workspaceMembers } from "@/db/schema";
import { hashPassword } from "@/lib/auth";
import { ValidationError } from "@/lib/errors";
import { strongPasswordSchema } from "@/lib/validation";
import { recordAudit } from "./audit";

const RESET_TTL_MS = 60 * 60 * 1000; // 1 hora

function hashResetToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/**
 * Emite um token de utilização única (validade 1h) para recuperação segura de palavra-passe.
 * Em ambiente com provedor de e-mail configurado (`SOMAQUI_EMAIL_WEBHOOK_URL`), despacha o link;
 * nunca revela na resposta pública se o e-mail existe (prevenção de enumeração de contas).
 */
export async function requestPasswordReset(
  db: AppDb,
  email: string,
  originUrl?: string
): Promise<{ accepted: true; dispatched: boolean; devResetUrl?: string }> {
  const normalized = email.trim().toLowerCase();
  const [user] = await db
    .select({ id: users.id, name: users.name, email: users.email, isActive: users.isActive })
    .from(users)
    .where(eq(users.email, normalized))
    .limit(1);

  if (!user || !user.isActive) {
    return { accepted: true, dispatched: false };
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashResetToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TTL_MS);

  await db.insert(passwordResetTokens).values({
    userId: user.id,
    tokenHash,
    expiresAt,
  });

  const [membership] = await db
    .select({ workspaceId: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, user.id))
    .limit(1);

  if (membership) {
    await recordAudit(db, {
      workspaceId: membership.workspaceId,
      actorUserId: user.id,
      actorName: user.name,
      action: "PASSWORD_RESET_REQUESTED",
      entityType: "user",
      entityId: user.id,
      summary: `Pedido de recuperação de palavra-passe registado para ${user.email} (validade 1 hora).`,
    });
  }

  const base = originUrl?.replace(/\/$/, "") || "";
  const resetUrl = `${base}/login?resetToken=${encodeURIComponent(rawToken)}`;

  let dispatched = false;
  const webhookUrl = process.env.SOMAQUI_EMAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(process.env.SOMAQUI_EMAIL_WEBHOOK_SECRET
            ? { Authorization: `Bearer ${process.env.SOMAQUI_EMAIL_WEBHOOK_SECRET}` }
            : {}),
        },
        body: JSON.stringify({
          to: user.email,
          subject: "Somaqui — Recuperação de palavra-passe",
          text: `Recebemos um pedido de recuperação de palavra-passe para a sua conta Somaqui.\n\nAceda ao link de utilização única (válido por 1 hora):\n${resetUrl}\n\nSe não fez este pedido, ignore esta mensagem.`,
        }),
      });
      dispatched = res.ok;
    } catch {
      dispatched = false;
    }
  }

  return {
    accepted: true,
    dispatched,
    ...(process.env.NODE_ENV === "test" ? { devResetUrl: resetUrl } : {}),
  };
}

/**
 * Consome o token único de recuperação, aplica nova palavra-passe forte (12+ caracteres)
 * e revoga todas as sessões activas do utilizador.
 */
export async function resetPasswordWithToken(
  db: AppDb,
  input: { token: string; newPassword: string }
): Promise<{ ok: true; email: string }> {
  strongPasswordSchema.parse(input.newPassword);
  const tokenHash = hashResetToken(input.token.trim());

  const [row] = await db
    .select()
    .from(passwordResetTokens)
    .where(and(eq(passwordResetTokens.tokenHash, tokenHash), isNull(passwordResetTokens.usedAt)))
    .limit(1);

  if (!row || row.expiresAt.getTime() < Date.now()) {
    throw new ValidationError(
      "Link de recuperação inválido, já utilizado ou expirado. Solicite um novo pedido de recuperação."
    );
  }

  const [user] = await db
    .select({ id: users.id, name: users.name, email: users.email, isActive: users.isActive })
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);

  if (!user || !user.isActive) {
    throw new ValidationError("Conta inactiva ou inexistente.");
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(passwordResetTokens)
      .set({ usedAt: now })
      .where(eq(passwordResetTokens.id, row.id));

    await tx
      .update(users)
      .set({
        passwordHash: hashPassword(input.newPassword),
        mustChangePassword: false,
        passwordUpdatedAt: now,
      })
      .where(eq(users.id, user.id));

    // Revogar todas as sessões anteriores por segurança
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
  });

  const [membership] = await db
    .select({ workspaceId: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, user.id))
    .limit(1);

  if (membership) {
    await recordAudit(db, {
      workspaceId: membership.workspaceId,
      actorUserId: user.id,
      actorName: user.name,
      action: "PASSWORD_RESET_COMPLETED",
      entityType: "user",
      entityId: user.id,
      summary: `Palavra-passe redefinida via token único para ${user.email}; todas as sessões anteriores foram revogadas.`,
    });
  }

  return { ok: true, email: user.email };
}
