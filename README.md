# Somaqui — MVP de Contabilidade Cloud para Escritórios em Angola

Plataforma web multi-escritório e multiempresa desenhada para escritórios de contabilidade e consultores em Angola que gerem várias empresas-clientes em **AOA/Kz**.

> **Transparência obrigatória:** O Somaqui MVP é um produto em validação funcional. **Não afirma certificação nem aprovação pela AGT**, não impõe taxas fiscais ou regras legais angolanas não validadas, e mantém o plano de contas e a estrutura de relatórios configuráveis e sinalizados como *Por validar* até revisão por contabilista inscrito em Angola.

---

## Stack escolhida (e porquê)

- **Next.js 16 (App Router + `src/proxy.ts`) + React 19 + TypeScript** — aplicação full-stack única (SSR + Route Handlers em Node.js Fluid Compute na Vercel), tipagem forte ponta a ponta e baixa sobrecarga operacional.
- **Tailwind CSS v4** — interface limpa, acessível e rápida para trabalho diário em computador e tablet, alinhada com a identidade visual do Somaqui (`#17243A`, `#16B89A`, `#FAF8F2`).
- **PostgreSQL + Drizzle ORM + migrações SQL versionadas (`drizzle/`)** — integridade transaccional ACID e `CHECK` constraints de partidas dobradas directamente na base de dados. Em produção liga-se a **PostgreSQL gerido** (ex.: Neon Postgres via Vercel Marketplace) através de `DATABASE_URL`; em desenvolvimento local e testes automatizados usa **PGlite** (PostgreSQL real embebido) com as mesmas migrações SQL, sem depender de Docker.
- **Precisão monetária em inteiros (`BIGINT` em cêntimos de AOA)** — `1,00 Kz = 100 cêntimos`, sem aritmética binária de ponto flutuante (`float`).
- **Autenticação, sessão unificada & RBAC no servidor** — hashes `scrypt` com *salt* aleatório, cookie `somaqui_session` assinado com **HMAC-SHA256** (`SESSION_SECRET`) e validado contra a tabela `sessions` em PostgreSQL. A mesma fonte de verdade é utilizada no Proxy (`src/proxy.ts`), na renderização SSR (`src/app/(app)/layout.tsx`) e em todos os endpoints `/api/*`. Atributos de cookie em produção HTTPS/Vercel: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
- **Vitest + Playwright** — testes automatizados de regras contabilísticas, isolamento multi-escritório, persistência/fail-closed e testes end-to-end em browser real para regressão de login, reload, logout e sessões expiradas.

---

## Ambientes: Produção Persistente vs. Demonstração Controlada

| Ambiente | Variáveis obrigatórias | Armazenamento (`storage.driver`) | Contas demo |
|---|---|---|---|
| **Produção operacional (clientes reais)** | `DATABASE_URL` + `SESSION_SECRET` + `SOMAQUI_DEMO_MODE=false` | `postgres` (`isPersistent: true`) | **Desactivadas e bloqueadas** no login/API |
| **Produção sem `DATABASE_URL` e sem demo** | *(configuração incompleta)* | **Recusa arrancar (HTTP 503)** | Desactivadas (nunca grava em memória ou `/tmp`) |
| **Demonstração controlada (Vercel / preview)** | `SOMAQUI_DEMO_MODE=true` + `SESSION_SECRET` *(e opcionalmente `DATABASE_URL` dedicada a demo)* | `pglite-vercel-demo` (`isPersistent: false`) ou `postgres` demo | Apenas dados fictícios isolados (`is_demo = true`) |
| **Desenvolvimento local** | Nenhuma obrigatória (ou `.env.local`) | `pglite-local` (`.data/somaqui-pg`) | Activas localmente (desligue com `SOMAQUI_DEMO_MODE=false`) |

> **Diagnóstico de persistência:** `GET /api/health` e `GET /api/auth/me` expõem sempre `storage.driver`, `storage.isPersistent`, `storage.demoMode` e `storage.label` (sem nunca expor segredos ou strings de ligação).

---

## Como executar localmente

### Pré-requisitos
- Node.js 22+ (`node -v`)
- npm 10+

### 1. Instalar dependências e configurar ambiente
```bash
npm install
cp .env.example .env.local
```
- Em desenvolvimento local (`npm run dev`), se não definir `DATABASE_URL`, a aplicação utiliza PostgreSQL local embebido em `.data/somaqui-pg` com migrações automáticas.
- Para produção ou ligação a Neon Postgres (via Vercel Marketplace), defina `DATABASE_URL` (e opcionalmente `DATABASE_URL_POOLED`), `SESSION_SECRET` (gerado com `openssl rand -hex 32`) e `SOMAQUI_DEMO_MODE=false`.

### 2. Migrações e dados de demonstração
```bash
# Aplicar migrações SQL versionadas
npm run db:migrate

# Carregar dados fictícios de demonstração (requer SOMAQUI_DEMO_MODE=true em produção)
npm run db:seed

# Remover exclusivamente escritórios e utilizadores de demonstração (preserva escritórios reais)
npm run db:reset-demo
```

### 3. Iniciar a aplicação
```bash
npm run dev
```
Abra `http://localhost:3000`.

### Contas fictícias de demonstração (apenas quando `SOMAQUI_DEMO_MODE=true`)
- **Administrador:** `admin@somaqui.demo` / `Somaqui2026!`
- **Contabilista / Supervisor:** `contabilista@somaqui.demo` / `Somaqui2026!`
- **Técnico contabilístico:** `tecnico@somaqui.demo` / `Somaqui2026!`
- **Outro escritório isolado (para testar separação):** `outro@somaqui.demo` / `Somaqui2026!`

---

## Testes e verificação

```bash
# 1. Verificação estática de tipos TypeScript
npm run typecheck

# 2. Testes unitários e de integração (Vitest + PostgreSQL PGlite isolado)
npm test

# 3. Compilação de produção
npm run build

# 4. Testes end-to-end em browser real (Playwright contra servidor local e BD isolada)
npm run test:e2e
```

> **Nota sobre `npm run test:e2e`:** utiliza uma base de dados isolada temporária em `.data/e2e-test-pg` (criada de raiz antes da execução e removida no final), nunca toca em dados de produção nem em `.data/somaqui-pg`. Em ambientes CI sem Chrome instalado, execute `npx playwright install chromium` antes de `npm run test:e2e`.

Os testes cobrem explicitamente:
1. Precisão monetária em AOA/Kz (cêntimos inteiros, sem erros de ponto flutuante) e protecção de CSV.
2. Detecção prudente de documentos duplicados e confirmação humana.
3. Aceitação de lançamentos equilibrados e recusa no servidor de lançamentos desequilibrados ou contas inactivas.
4. Bloqueio de alterações em períodos fechados e reabertura apenas por utilizador autorizado com motivo auditado.
5. Imutabilidade de lançamentos publicados e correcção exclusivamente por estorno rastreável com preservação do original.
6. Reconciliação exacta entre **Diário**, **Razão por conta** e **Balancete por período** (incluindo saldos de abertura).
7. Isolamento rigoroso entre escritórios e restrição por empresa-cliente no servidor.
8. **Regressão de autenticação e sessão (Vitest + Playwright E2E):** login válido, persistência após recarregar página, acesso autenticado às 6 páginas protegidas (`/`, `/empresas`, `/documentos`, `/tarefas`, `/lancamentos`, `/relatorios`), redireccionamento 307 sem sessão, resposta 401 nos endpoints `/api/*` sem sessão, revogação real no servidor após logout (rejeitando reutilização de cookie antigo), tratamento sem loop de cookies adulterados/expirados, comportamento *fail-closed* sem `DATABASE_URL` em produção e isolamento de contas/reset demo.

---

## Configuração na Vercel para Produção Real

1. No painel da Vercel, abra o projecto **somaqui** → **Storage** → crie ou ligue uma base de dados **Neon Postgres** (gera automaticamente `DATABASE_URL` / `POSTGRES_URL`).
2. Em **Settings → Environment Variables**, confirme:
   - `DATABASE_URL` = *(ligação PostgreSQL gerida, ex.: Neon)*
   - `SESSION_SECRET` = *(valor aleatório de 64 hex gerado com `openssl rand -hex 32`, marcado como Sensitive)*
   - `SOMAQUI_DEMO_MODE` = `false` (em Production)
   - `SOMAQUI_AUTO_SEED_DEMO` = `false` (em Production)
3. Execute as migrações versionadas contra a base de dados (`npm run db:migrate`) ou deixe a aplicação aplicá-las no primeiro arranque seguro, e efectue um novo deploy.
4. Mantenha um projecto ou ambiente **Preview** separado com `SOMAQUI_DEMO_MODE=true` se desejar manter uma demonstração pública separada dos clientes reais.

---

## Limitações conhecidas do MVP

- **Anexação de ficheiros em Documentos:** desactivada intencionalmente no MVP para nunca armazenar documentos contabilísticos sensíveis em armazenamento público. Deve ser ligada a armazenamento privado autenticado (ex.: Vercel Blob privado) antes de receber PDFs/imagens reais.
- **Modo demonstração sem `DATABASE_URL`:** só funciona quando `SOMAQUI_DEMO_MODE=true` está explicitamente configurado; o armazenamento é claramente marcado como temporário (`isPersistent: false`) e a criação de novos escritórios permanentes fica bloqueada até existir PostgreSQL persistente.
- **Fora do âmbito do MVP (propositadamente):** facturação/POS, gestão de stocks, processamento salarial, portal do cliente, declarações fiscais, certificação AGT, geração de SAF-T (AO), integração bancária e publicação automática por IA.

---

## Decisões que requerem validação por contabilista inscrito em Angola

Antes de utilizar o Somaqui em produção com empresas reais em Angola, um contabilista/consultor inscrito na OCPCA deve validar:
1. **Estrutura do Plano de Contas (PGCA):** códigos, classes, subcontas obrigatórias e regras de movimentação segundo o Plano Geral de Contabilidade de Angola.
2. **Modelo de Balancete e Demonstrações Financeiras:** colunas exigidas, agrupamentos e apresentação de saldos de abertura/encerramento de exercício.
3. **Política de numeração e séries de lançamentos/diários:** sequência anual vs. mensal, por diário ou global por empresa.
4. **Regras de fecho e reabertura de períodos:** quem pode reabrir um período fechado (apenas Administrador ou também Contabilista Supervisor) e retenção documental mínima exigida por lei em Angola.
5. **Enquadramento fiscal (IVA, Imposto Industrial, IRT, retenções na fonte, SAF-T AO):** qualquer automatização ou reporte fiscal deverá ser especificado separadamente após validação profissional e legal.

Consulte também a política de cópias de segurança em [docs/BACKUPS_E_SEGURANCA.md](./docs/BACKUPS_E_SEGURANCA.md).
