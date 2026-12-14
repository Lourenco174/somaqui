import { getDbRuntime, runMigrationsOnRuntime } from "../src/db";
import { clearDemoData } from "../src/db/seed-demo";

async function main() {
  const rt = await getDbRuntime();
  await runMigrationsOnRuntime(rt);
  const count = await clearDemoData(rt.db);
  console.log(`[somaqui] ${count} escritório(s) de demonstração removido(s).`);
  await rt.close();
}

main().catch((err) => {
  console.error("[somaqui] Erro ao limpar dados de demonstração:", err);
  process.exit(1);
});
