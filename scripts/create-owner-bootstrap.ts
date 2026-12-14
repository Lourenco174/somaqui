/**
 * Emite um token de utilização única na base de dados para a activação da primeira
 * conta administradora do proprietário (sem palavras-passe hardcoded).
 *
 * Uso:
 *   npm run owner:invite
 *   npm run owner:invite -- --email=proprietario@escritorio.ao --hours=24
 */
import { getDb, getStorageMode } from "../src/db";
import { createOwnerBootstrapToken } from "../src/services/bootstrap-service";

async function main() {
  const emailArg = process.argv.find((a) => a.startsWith("--email="))?.split("=")[1];
  const hoursArg = Number(
    process.argv.find((a) => a.startsWith("--hours="))?.split("=")[1] ?? "24"
  );

  const [db, storage] = await Promise.all([getDb(), getStorageMode()]);
  if (!storage.isPersistent) {
    console.error(
      "[somaqui:owner-invite] ERRO: armazenamento não é persistente. Configure DATABASE_URL antes de emitir o convite do proprietário."
    );
    process.exit(1);
  }

  const created = await createOwnerBootstrapToken(db, {
    emailHint: emailArg,
    expiresInHours: Number.isFinite(hoursArg) && hoursArg > 0 ? hoursArg : 24,
  });

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") || "http://localhost:3000";
  console.log("=== Convite de Inicialização Única do Proprietário ===");
  console.log(`ID do registo: ${created.invitationId}`);
  console.log(`Validade até : ${created.expiresAt.toISOString()}`);
  console.log(`URL de acesso: ${baseUrl}/login`);
  console.log("");
  console.log("Token único (visível apenas nesta execução — não guardado em texto simples):");
  console.log(created.rawToken);
  console.log("");
  console.log("Instrução: abra o separador 'Activar proprietário' em /login, cole o token e defina uma palavra-passe forte (>= 12 caracteres).");
}

main().catch((err) => {
  console.error("[somaqui:owner-invite] Erro:", err instanceof Error ? err.message : err);
  process.exit(1);
});
