# Fase 0 — Auditoria Pré-Alterações, Backup, Plano Incremental e Rollback (Somaqui)

**Data da auditoria:** 2026-12-15  
**Repositório:** `https://github.com/Lourenco174/somaqui.git` (`main`)  
**Commit base auditado (local e publicado):** `146accc3a0ea630e30150f34a5ac4eae6e0d8add`  
**Implantação Vercel auditada:** `dpl_FX24B8fxLpHuQh8mDgTsJVucm2P7` (`prj_RMSRiBQ68W40yXRxuvWcEghSjI2x`, URL `https://somaqui.vercel.app`)

---

## 1. Reprodução Exacta do Estado Publicado (Linha de Base)

Verificação executada contra `https://somaqui.vercel.app` antes de qualquer alteração:

| Verificação | Resultado observado | Observação |
|---|---|---|
| `GET /api/health` | `200 OK` | `driver: "pglite-vercel-demo"`, `isPersistent: false`, `demoMode: true`, `demoAccountsEnabled: true` |
| Endpoints protegidos sem sessão (`/api/companies`, `/api/documents`, `/api/entries`, `/api/tasks`, `/api/reports/trial-balance`, `/api/audit`) | `401 Unauthorized` | Controlo de sessão funcional |
| Login demo (`admin@somaqui.demo`) | `200 OK` | Cookie `somaqui_session` `HttpOnly`, `SameSite=Lax`, `Secure` |
| Páginas autenticadas (`/`, `/empresas`, `/documentos`, `/tarefas`, `/lancamentos`, `/relatorios`, `/equipa`) | `200 OK` | Renderização funcional |
| Empresas demo | 2 empresas (`Kwanza Logística, Lda. (Demo)`, `Benguela Serviços Técnicos, Lda. (Demo)`) | 0 dados reais de clientes |
| Contas por empresa | **14 contas** cada, todas `PENDING_VALIDATION`, apenas códigos `1100–5300` | Faltavam Classes 6, 7 e 8 e o catálogo oficial do PGC |
| Erro de mapeamento detectado | **`4100 — Prestações de Serviços`** na Classe 4 | No PGC (Decreto n.º 82/01), Classe 4 é **Meios Monetários** (`41 = Títulos negociáveis`) e Classe 6 é **Proveitos** (`62.1.1 = Prestações de serviço`) |
| Balancete demo | `isReconciled: true` | Indica apenas equilíbrio aritmético (Débitos = Créditos), não conformidade com PGC ou AGT |
| Variáveis Vercel (`prj_RMSRiBQ68W40yXRxuvWcEghSjI2x`) | `SOMAQUI_DEMO_MODE=true`, `SOMAQUI_AUTO_SEED_DEMO=true`, `NEXT_PUBLIC_APP_URL`, `SESSION_SECRET` | **Sem `DATABASE_URL`** (integração Neon Postgres `icfg_7fZPwkQzvuGHzUFZFAGF3Z54` já instalada na equipa, pronta a ligar) |
| Suite de testes de linha de base | `tsc --noEmit` (0 erros), `vitest run` (**18/18** passaram) | Base limpa antes das alterações |

---

## 2. Backup dos Dados Demo Antes de Qualquer Alteração

- Exportação restrita guardada fora do repositório Git (sem publicação e sem segredos):
  - Ficheiro de auditoria/backup Fase 0 arquivado no directório restrito de artefactos (`phase0-demo-backup-2026-12-15.json`).
  - **Confirmação de ausência de dados reais:** apenas o escritório `Kwanza & Rigor — Contabilidade (Demo)` (`isDemo: true`), 2 empresas fictícias `(Demo)`, 5 documentos fictícios, 3 tarefas, 5 lançamentos e 3 períodos. Zero registos reais.
- Script dedicado para limpeza controlada em produção (`npm run db:clean-demo`):
  - Corre em `dry-run` por omissão; exige `--apply` para apagar.
  - Exporta cópia de segurança em `.backups/` (ignorado no Git) antes de qualquer remoção.
  - Aborta imediatamente se existir qualquer registo ambíguo (ex.: `is_demo = false` com palavra `"demo"` no nome/slug/e-mail).

---

## 3. Plano Incremental e Migrations Reversíveis

1. **Fase 1 — PGC Angolano completo, correcto e versionado:**
   - Extracção reproduzível do **Decreto n.º 82/01** + contas IVA (**Decreto Presidencial n.º 180/19**) via `scripts/extract-pgc-angola.ts` → `data/pgc-angola/pgc-ao-82-01-iva-v1.json` (796 contas, Classes 1–8) e relatório `docs/PGC_VALIDACAO_E_DIFERENCAS.md`.
   - Migration `drizzle/0001_pgc_versioned_catalog.sql` + reversão `drizzle/rollback/0001_pgc_versioned_catalog.down.sql`.
   - Migração segura e auditada de empresas com códigos antigos (`4100 → 62.1.1`) preservando todas as linhas de lançamento.
   - Importação CSV/XLSX de planos próprios com pré-visualização, resolução de conflitos e rollback (`account_import_batches`).
2. **Fase 2 — Produção persistente e segura (sem demo pública):**
   - Migration `drizzle/0002_production_security.sql` + reversão `drizzle/rollback/0002_production_security.down.sql`.
   - Trigger PostgreSQL append-only em `audit_logs`, rate limiting persistente (`auth_rate_limits`), CSRF/Origin em `src/proxy.ts`, cabeçalhos de segurança HTTP, registo público fechado por omissão, bootstrap único do proprietário (`OWNER_BOOTSTRAP_TOKEN` ou `npm run owner:invite`) e convites únicos de equipa.
   - Verificação automatizada de backup + restauro (`npm run db:backup-verify`).
3. **Fases 3 e 4 (seguintes):**
   - Automação controlada (entrada em lote CSV/XLSX, sugestões explicáveis sem auto-publicação, reconciliação de extractos bancários, painel de fecho multiempresa, migração assistida de sistemas anteriores, testes de carga e telemetria de piloto).

---

## 4. Plano de Rollback e Riscos

### Passos de Rollback
1. **Rollback de aplicação (Vercel):** promover instantaneamente o deployment anterior (`dpl_FX24B8fxLpHuQh8mDgTsJVucm2P7`, commit `146accc`) no painel Vercel (*Deployments → Instant Rollback*).
2. **Rollback de base de dados (migrations SQL):**
   - Executar primeiro `pg_dump -Fc` da base actual antes de reverter.
   - Aplicar por ordem inversa:
     1. `drizzle/rollback/0002_production_security.down.sql`
     2. `drizzle/rollback/0001_pgc_versioned_catalog.down.sql`
   - Remover os registos correspondentes em `schema_migrations`.
3. **Restauro de dados demo (apenas se pretendido em staging):** restaurar a partir do ficheiro exportado em `.backups/` ou correr `npm run db:seed` exclusivamente em ambiente de desenvolvimento/staging.

### Riscos Identificados e Mitigação
- **Ausência de `DATABASE_URL` na Vercel:** sem ligar o banco Neon Postgres, desligar `SOMAQUI_DEMO_MODE` faria o site responder HTTP 503 (fail-closed). **Mitigação:** manter estado honesto de *staging* até o proprietário ligar o Neon Postgres e configurar `OWNER_BOOTSTRAP_TOKEN` + `SOMAQUI_DEMO_MODE=false`.
- **Fonte secundária `cooperativas.gov.ao` indisponível (timeout TCP 443):** mitigado com transcrição completa da fonte primária `angolex.com` (com SHA-256) + registo transparente das 11 excepções para validação por contabilista inscrito na OCPCA.
- **Alteração de códigos em lançamentos antigos:** mitigado exigindo pré-visualização, confirmação explícita (`confirmRenameInUse: true`), transacção única e registo em `company_chart_migrations` + `audit_logs`.
