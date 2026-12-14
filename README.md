# Somaqui — MVP de Contabilidade Cloud para Escritórios em Angola

Plataforma web multi-escritório e multiempresa desenhada para escritórios de contabilidade e consultores em Angola que gerem várias empresas-clientes em **AOA/Kz**.

> **Transparência obrigatória:** O Somaqui MVP é um produto em validação funcional. **Não afirma certificação nem aprovação pela AGT**, não impõe taxas fiscais ou regras legais angolanas não validadas, e mantém o plano de contas e a estrutura de relatórios configuráveis e sinalizados como *Por validar* até revisão por contabilista inscrito em Angola.

---

## Stack escolhida (e porquê)

- **Next.js 16 (App Router) + React 19 + TypeScript** — aplicação full-stack única (SSR + Route Handlers em Node.js Fluid Compute na Vercel), tipagem forte ponta a ponta e baixa sobrecarga operacional.
- **Tailwind CSS v4** — interface limpa, acessível e rápida para trabalho diário em computador e tablet, alinhada com a identidade visual do Somaqui (`#17243A`, `#16B89A`, `#FAF8F2`).
- **PostgreSQL + Drizzle ORM + migrações SQL versionadas (`drizzle/`)** — integridade transaccional ACID e `CHECK` constraints de partidas dobradas directamente na base de dados. Em produção liga-se a **PostgreSQL gerido** (ex.: Neon Postgres via Vercel Marketplace) através de `DATABASE_URL`; em desenvolvimento local e testes automatizados usa **PGlite** (PostgreSQL real embebido) com as mesmas migrações SQL, sem depender de Docker.
- **Precisão monetária em inteiros (`BIGINT` em cêntimos de AOA)** — `1,00 Kz = 100 cêntimos`, sem aritmética binária de ponto flutuante (`float`).
- **Autenticação & RBAC no servidor** — hashes `scrypt` com *salt* aleatório, sessões opacas em base de dados com cookie `HttpOnly` + `SameSite=Lax`, verificação de perfil (`ADMIN`, `ACCOUNTANT`, `TECHNICIAN`) e isolamento rigoroso por `workspace_id` e `company_id` em cada pedido.
- **Vitest** — testes automatizados de regras contabilísticas, isolamento multi-escritório e reconciliação de relatórios contra PostgreSQL real.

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
- Se não definir `DATABASE_URL`, a aplicação utiliza PostgreSQL local embebido em `.data/somaqui-pg` com migrações automáticas e dados fictícios de demonstração.
- Para produção ou ligação a Neon Postgres (via Vercel Marketplace), defina `DATABASE_URL` (e opcionalmente `DATABASE_URL_POOLED`) e `SESSION_SECRET`.

### 2. Migrações e dados de demonstração
```bash
# Aplicar migrações SQL versionadas
npm run db:migrate

# Carregar dados fictícios de demonstração (idempotente)
npm run db:seed

# Limpar todos os escritórios e utilizadores de demonstração
npm run db:reset-demo
```

### 3. Iniciar a aplicação
```bash
npm run dev
```
Abra `http://localhost:3000`.

### Contas fictícias de demonstração (quando `SOMAQUI_AUTO_SEED_DEMO=true`)
- **Administrador:** `admin@somaqui.demo` / `Somaqui2026!`
- **Contabilista / Supervisor:** `contabilista@somaqui.demo` / `Somaqui2026!`
- **Técnico contabilístico:** `tecnico@somaqui.demo` / `Somaqui2026!`
- **Outro escritório isolado (para testar separação):** `outro@somaqui.demo` / `Somaqui2026!`

---

## Testes e verificação

```bash
# Verificação estática de tipos TypeScript
npm run typecheck

# Testes automatizados contra PostgreSQL real (PGlite + migrações)
npm test

# Compilação de produção
npm run build
```

Os testes cobrem explicitamente:
1. Precisão monetária em AOA/Kz (cêntimos inteiros, sem erros de ponto flutuante) e protecção de CSV.
2. Detecção prudente de documentos duplicados e confirmação humana.
3. Aceitação de lançamentos equilibrados e recusa no servidor de lançamentos desequilibrados ou contas inactivas.
4. Bloqueio de alterações em períodos fechados e reabertura apenas por utilizador autorizado com motivo auditado.
5. Imutabilidade de lançamentos publicados e correcção exclusivamente por estorno rastreável com preservação do original.
6. Reconciliação exacta entre **Diário**, **Razão por conta** e **Balancete por período** (incluindo saldos de abertura).
7. Isolamento rigoroso entre escritórios e restrição por empresa-cliente no servidor.

---

## Limitações conhecidas do MVP

- **Anexação de ficheiros em Documentos:** desactivada intencionalmente no MVP para nunca armazenar documentos contabilísticos sensíveis em armazenamento público. Deve ser ligada a armazenamento privado autenticado (ex.: Vercel Blob privado) antes de receber PDFs/imagens reais.
- **Armazenamento sem `DATABASE_URL` na Vercel:** se o projecto for publicado na Vercel antes de ligar uma base de dados PostgreSQL (ex.: Neon), arranca em modo demonstração temporário (`/tmp`) com aviso explícito na barra superior. Para produção real, ligue uma base de dados PostgreSQL em `DATABASE_URL`.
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
