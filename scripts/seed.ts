import { getDbRuntime, runMigrationsOnRuntime } from "../src/db";
import { seedDemoData } from "../src/db/seed-demo";

async function main() {
  const rt = await getDbRuntime();
  await runMigrationsOnRuntime(rt);
  await seedDemoData(rt.db);
  console.log("[somaqui] Dados fictícios de demonstração carregados com sucesso.");
  await rt.close();
}

main().catch((err) => {
  console.error("[somaqui] Erro ao semear dados de demonstração:", err);
  process.exit(1);
});
