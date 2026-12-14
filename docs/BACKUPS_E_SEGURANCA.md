# Política de Cópias de Segurança, Recuperação e Segurança — Somaqui (MVP)

Este documento define a política operacional mínima recomendada para operar o **Somaqui** em ambiente de produção com dados reais de escritórios de contabilidade em Angola.

## 1. Isolamento, Sessões e Controlo de Acesso
- **Sessão unificada e cookies seguros:** o cookie `somaqui_session` é emitido com `HttpOnly=true`, `SameSite=Lax`, `Path=/` e `Secure=true` em produção/HTTPS (Vercel). O token contém assinatura HMAC-SHA256 (`SESSION_SECRET`) e identificador de sessão validado na tabela `sessions` do PostgreSQL partilhado, garantindo que logout revoga imediatamente o acesso em todas as instâncias serverless.
- **Falha segura em produção (Fail-Closed):** sem `DATABASE_URL` configurada em produção e sem `SOMAQUI_DEMO_MODE=true` explícito, a aplicação recusa operar com HTTP 503 em vez de recorrer silenciosamente a armazenamento temporário (`/tmp` ou memória).
- **Delimitação de demonstração:** quando `SOMAQUI_DEMO_MODE=false`, as contas públicas de demonstração não são semeadas nem aceites pelo login, e os escritórios `is_demo = true` ficam inacessíveis.
- **Multi-escritório (`workspace_id`):** todas as tabelas de negócio contêm `workspace_id` (e `company_id` nas entidades por empresa) com verificação obrigatória no servidor antes de qualquer leitura ou escrita.
- **Menor privilégio (RBAC):**
  - `ADMIN`: gestão do escritório, utilizadores, permissões, empresas e períodos.
  - `ACCOUNTANT`: supervisão, plano de contas, fecho/reabertura auditada, aprovação/publicação e estorno de lançamentos, relatórios.
  - `TECHNICIAN`: registo de documentos, gestão de tarefas e preparação/submissão de rascunhos de lançamento.
- **Imutabilidade contabilística:** lançamentos com estado `POSTED` ou `REVERSED` não podem ser editados nem eliminados; qualquer correcção ocorre por estorno ligado ao registo original e registado em `audit_logs`.
- **Segredos e auditoria:** nenhuma credencial real é guardada no repositório. O serviço `audit.ts` filtra chaves sensíveis (`password`, `passwordHash`, `token`, `secret`, `cookie`) antes de gravar qualquer snapshot em `audit_logs`.

## 2. Política de Cópias de Segurança (Backups) — Produção PostgreSQL
Assim que o projecto estiver ligado a uma base de dados PostgreSQL gerida (ex.: **Neon Postgres** ou **AWS RDS/Aurora PostgreSQL**):

- **Point-in-Time Recovery (PITR):** activar retenção mínima de **7 a 30 dias** no provedor PostgreSQL para recuperação ao segundo em caso de incidente operacional.
- **Cópias lógicas diárias (`pg_dump`):** executar exportação cifrada diária (formato custom `-Fc`) às 02:00 WAT (Luanda, UTC+1) para armazenamento privado com versionamento e acesso restrito (object lock recomendado para retenção anual/legal).
- **Retenção mínima recomendada:**
  - Backups diários: 30 dias
  - Backups mensais (após fecho mensal): 12 meses
  - Backups anuais (após fecho do exercício): alinhar com o prazo legal de conservação contabilística em Angola (confirmar com contabilista/assessor jurídico).

## 3. Recuperação e Testes de Restauro (RPO / RTO)
- **RPO alvo (perda máxima tolerável de dados):** ≤ 5 minutos com PITR activo.
- **RTO alvo (tempo de reposição do serviço):** ≤ 60 minutos.
- **Teste trimestral de restauro:** restaurar a cópia mais recente numa base de dados isolada de *staging* e validar:
  1. Contagem de lançamentos publicados e integridade do balancete (`Débitos = Créditos`).
  2. Integridade do trilho de auditoria (`audit_logs`).
  3. Isolamento entre escritórios de teste.

## 4. Armazenamento de Documentos / Anexos (Fase pós-MVP)
- Nunca guardar facturas ou extractos bancários em *buckets* públicos.
- Ao activar anexos, utilizar armazenamento privado autenticado (ex.: Vercel Blob privado com `access: 'private'`) servido apenas através de rota autenticada que valide `workspace_id` e `company_id`.
