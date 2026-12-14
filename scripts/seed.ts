import { getDbRuntime, runMigrationsOnRuntime } from "../src/db";
import { seedDemoData } from "../src/db/seed-demo";
import { isDemoModeEnabled } from "../src/lib/env";

async function main() {
  if (!isDemoModeEnabled(process.env)) {
    console.error(
      "[somaqui] Recusado: para semear dados fictícios de demonstração em produção, defina explicitamente SOMAQUI_DEMO_MODE=true."
    );
    process.exit(1);
  }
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
