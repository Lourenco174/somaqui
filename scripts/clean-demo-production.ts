/**
 * Script de limpeza segura de dados de demonstração para bases de produção.
 *
 * Uso:
 *   npm run db:clean-demo            (dry-run por omissão: classifica, exporta backup e NÃO apaga)
 *   npm run db:clean-demo -- --apply (exporta backup restrito em .backups/ e remove APENAS registos demo)
 *
 * Regras de segurança:
 *   - Nunca executa DROP DATABASE nem TRUNCATE.
 *   - Se encontrar qualquer registo ambíguo (ex.: nome contém "demo" mas is_demo=false),
 *     pára imediatamente sem apagar nada e reporta os registos ao proprietário.
 */
import path from "path";
import { getDb, getStorageMode } from "../src/db";
import { executeSafeDemoCleanup } from "../src/services/demo-cleanup-service";

async function main() {
  const apply = process.argv.includes("--apply");
  const backupDir = path.join(process.cwd(), ".backups");

  const [db, storage] = await Promise.all([getDb(), getStorageMode()]);
  console.log(`[somaqui:clean-demo] Armazenamento: ${storage.driver} (persistente=${storage.isPersistent})`);
  console.log(`[somaqui:clean-demo] Modo: ${apply ? "APLICAR LIMPEZA (transacção)" : "DRY-RUN (sem alterações)"}`);

  const res = await executeSafeDemoCleanup(db, { apply, backupDir });

  if (res.abortedForAmbiguity) {
    console.error(
      "[somaqui:clean-demo] ABORTADO: foram encontrados registos ambíguos que não podem ser classificados com segurança:"
    );
    for (const amb of res.classification.ambiguousRecords) {
      console.error(`  - [${amb.table}] ${amb.id} | ${amb.label} -> ${amb.reason}`);
    }
    console.error("Nenhum registo foi alterado. Confirme manualmente antes de prosseguir.");
    process.exit(2);
  }

  console.log("[somaqui:clean-demo] Contagem de registos demo identificados:");
  console.log(JSON.stringify(res.classification.counts, null, 2));

  if (res.backupPath) {
    console.log(`[somaqui:clean-demo] Backup restrito guardado em: ${res.backupPath}`);
  }

  if (!res.applied) {
    console.log("[somaqui:clean-demo] Dry-run concluído. Execute com --apply para remover apenas estes registos.");
    return;
  }

  console.log("[somaqui:clean-demo] Verificação pós-limpeza:");
  console.log(JSON.stringify(res.postCheck, null, 2));
  if (!res.postCheck?.clean) {
    console.error("[somaqui:clean-demo] ATENÇÃO: ainda existem vestígios demo após a limpeza!");
    process.exit(1);
  }
  console.log("[somaqui:clean-demo] Limpeza concluída com sucesso (0 registos demo remanescentes).");
}

main().catch((err) => {
  console.error("[somaqui:clean-demo] Erro fatal:", err);
  process.exit(1);
});
