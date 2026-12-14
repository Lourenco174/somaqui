import { getDbRuntime, runMigrationsOnRuntime } from "../src/db";

async function main() {
  const rt = await getDbRuntime();
  console.log(`[somaqui] Aplicando migrações em: ${rt.mode.label}`);
  await runMigrationsOnRuntime(rt);
  console.log("[somaqui] Migrações concluídas com sucesso.");
  await rt.close();
}

main().catch((err) => {
  console.error("[somaqui] Erro ao aplicar migrações:", err);
  process.exit(1);
});
