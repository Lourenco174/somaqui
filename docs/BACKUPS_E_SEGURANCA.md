# Política de Cópias de Segurança, Produção, Recuperação e Segurança — Somaqui

Este documento define os procedimentos operacionais de produção, activação pelo proprietário, backups, restauro e resposta a incidentes do **Somaqui**.

## 1. Controlos de Segurança em Produção
- **Sessão unificada e cookies seguros:** o cookie `somaqui_session` é emitido com `HttpOnly=true`, `SameSite=Lax`, `Path=/` e `Secure=true` em produção/HTTPS (Vercel). A assinatura HMAC-SHA256 (`SESSION_SECRET`) é validada em conjunto com a tabela `sessions` no PostgreSQL persistente, permitindo revogação imediata no logout e na alteração de palavra-passe.
- **Falha segura (Fail-Closed):** sem `DATABASE_URL` em produção e com `SOMAQUI_DEMO_MODE=false`, a aplicação recusa gravar dados em `/tmp` ou memória e devolve HTTP 503.
- **Sem demo nem registo público aberto em produção:**
  - `SOMAQUI_DEMO_MODE=false` desactiva login demo, esconde credenciais demo da interface, bloqueia `/api/demo/reset` e impede auto-seed.
  - `SOMAQUI_ALLOW_PUBLIC_SIGNUP=false` (omissão) fecha `/api/auth/register`.
- **Inicialização única do proprietário:**
  - A primeira conta administradora é criada em `/login` (separador *Activar proprietário*) através de um token único (`OWNER_BOOTSTRAP_TOKEN` >= 32 caracteres ou emitido via `npm run owner:invite` contra `DATABASE_URL`), sem palavras-passe hardcoded nem empresas fictícias pré-carregadas.
  - Exige palavra-passe forte (>= 12 caracteres, maiúscula, minúscula, dígito e símbolo). O token fica permanentemente consumido após o primeiro uso.
  - **MFA recomendado:** recomenda-se activar 2FA/MFA no gestor de palavras-passe, no e-mail do proprietário e na conta Vercel/Neon; o suporte nativo TOTP na aplicação está planeado após validação do piloto.
- **Convites únicos de equipa:** o administrador emite convites de utilização única em `/equipa` (`POST /api/workspace/invitations`). Apenas o hash SHA-256 do token é armazenado na base de dados.
- **Rate limiting persistente:** tentativas de login, bootstrap e aceitação de convite são limitadas na tabela `auth_rate_limits` (HTTP `429` com `Retry-After`), partilhada entre todas as instâncias serverless.
- **Protecção CSRF e cabeçalhos HTTP:** `src/proxy.ts` valida `Origin`, `Referer` e `Sec-Fetch-Site` em pedidos mutáveis para `/api/*`; `next.config.ts` aplica `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` e `Permissions-Policy`.
- **Auditoria append-only:** trigger PostgreSQL (`trg_audit_logs_append_only`) bloqueia `UPDATE` e `DELETE` em `audit_logs` em operação normal. O serviço `audit.ts` redige automaticamente campos sensíveis (`password`, `passwordHash`, `token`, `secret`, `cookie`).

## 2. Procedimento de Activação da Produção (Vercel + Neon Postgres)
Sem nunca partilhar segredos em chat:
1. No painel **Vercel** → projecto `somaqui` → **Storage** → **Connect Store** → seleccionar a integração **Neon Postgres** já instalada na equipa (ou criar nova base PostgreSQL em região próxima) e ligar ao ambiente **Production**. Isto injecta `DATABASE_URL` e `DATABASE_URL_POOLED`.
2. Em **Settings → Environment Variables (Production)**, configurar:
   - `SESSION_SECRET`: segredo aleatório >= 32 bytes (`openssl rand -hex 32`) — marcar como *Sensitive*.
   - `OWNER_BOOTSTRAP_TOKEN`: segredo aleatório único >= 32 bytes (`openssl rand -hex 32`) — marcar como *Sensitive*.
   - `SOMAQUI_DEMO_MODE=false`
   - `SOMAQUI_AUTO_SEED_DEMO=false`
   - `SOMAQUI_ALLOW_PUBLIC_SIGNUP=false`
   - `NEXT_PUBLIC_APP_URL=https://somaqui.vercel.app`
3. Fazer **Redeploy** da produção na Vercel. As migrations (`0000`, `0001`, `0002`) correm automaticamente no arranque contra o PostgreSQL persistente.
4. Confirmar `GET https://somaqui.vercel.app/api/health`: verificar `storage.driver === "postgres"`, `storage.isPersistent === true`, `storage.demoMode === false`, `demoAccountsEnabled === false`, `ownerBootstrapRequired === true`.
5. Abrir `https://somaqui.vercel.app/login` → separador **Activar proprietário**, colar `OWNER_BOOTSTRAP_TOKEN`, criar o escritório e a conta administradora com palavra-passe forte.
6. Remover `OWNER_BOOTSTRAP_TOKEN` das variáveis de ambiente da Vercel (por higiene, embora já tenha sido consumido na BD).
7. Se uma base de produção existente contiver vestígios demo antigos, executar primeiro `npm run db:clean-demo` (dry-run) e depois `npm run db:clean-demo -- --apply` com backup prévio automático.

## 3. Cópias de Segurança, Restauro e Verificação
- **PITR gerido (Neon Postgres):** manter retenção de histórico (Point-in-Time Recovery) activa.
- **Cópias lógicas diárias (`pg_dump -Fc`):** exportar às 02:00 WAT (Luanda, UTC+1) para armazenamento privado cifrado (retenção recomendada: 30 dias diários, 12 meses mensais e arquivo anual conforme legislação contabilística angolana a confirmar por contabilista/advogado).
- **Verificação automatizada de backup + restauro:** executar `npm run db:backup-verify` (valida checksum SHA-256, restauro em base limpa, reconciliação do balancete, trigger append-only e isolamento multi-escritório).
- **RPO / RTO alvo:** RPO ≤ 5 min (com PITR), RTO ≤ 60 min.

## 4. Procedimento de Incidentes e Rollback
1. **Conter:** revogar sessões afectadas (alterar palavra-passe revoga outras sessões; em caso de comprometimento de `SESSION_SECRET`, rodar imediatamente a variável na Vercel para invalidar todos os cookies).
2. **Preservar evidências:** exportar `audit_logs` e logs de runtime Vercel antes de qualquer alteração.
3. **Reverter se necessário:** usar *Vercel Instant Rollback* para o código e os scripts em `drizzle/rollback/*.down.sql` (após `pg_dump` preventivo) para reversão de schema.
4. **Comunicar e validar:** documentar causa raiz, impacto e validar `GET /api/health` e balancetes antes de reabrir o acesso.
