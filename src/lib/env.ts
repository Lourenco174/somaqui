import crypto from "crypto";

export type EnvLike = Record<string, string | undefined>;

/**
 * Indica se há ligação PostgreSQL persistente configurada via variável de ambiente.
 */
export function getDatabaseConnectionString(env: EnvLike = process.env): string {
  return env.DATABASE_URL_POOLED?.trim() || env.DATABASE_URL?.trim() || "";
}

export function hasPersistentDatabaseUrl(env: EnvLike = process.env): boolean {
  return getDatabaseConnectionString(env).length > 0;
}

/**
 * Controla explicitamente a activação do modo demonstração.
 * - Em produção / Vercel: DESACTIVADO por omissão; só fica activo com SOMAQUI_DEMO_MODE=true.
 * - Em desenvolvimento local (sem VERCEL): activo por omissão salvo SOMAQUI_DEMO_MODE=false.
 * - Em testes unitários (VITEST / NODE_ENV=test): desactivado por omissão salvo SOMAQUI_DEMO_MODE=true.
 */
export function isDemoModeEnabled(env: EnvLike = process.env): boolean {
  const explicit = env.SOMAQUI_DEMO_MODE?.trim().toLowerCase();
  if (explicit === "true" || explicit === "1") return true;
  if (explicit === "false" || explicit === "0") return false;

  const isTest = env.NODE_ENV === "test" || Boolean(env.VITEST);
  if (isTest) return false;

  const isProdOrVercel =
    Boolean(env.VERCEL) ||
    env.VERCEL_ENV === "production" ||
    env.NODE_ENV === "production";
  if (isProdOrVercel) return false;

  // Desenvolvimento local sem definição explícita
  return true;
}

export function shouldAutoSeedDemo(env: EnvLike = process.env): boolean {
  if (!isDemoModeEnabled(env)) return false;
  if (env.SOMAQUI_AUTO_SEED_DEMO?.trim().toLowerCase() === "false") return false;
  if (env.NODE_ENV === "test" || Boolean(env.VITEST)) return false;
  // Nunca auto-semear dados fictícios numa base PostgreSQL persistente em produção
  const isProdRuntime = env.VERCEL_ENV === "production" || env.NODE_ENV === "production";
  if (hasPersistentDatabaseUrl(env) && isProdRuntime) return false;
  return true;
}

/**
 * Por omissão o registo público aberto está DESACTIVADO em produção:
 * o proprietário activa o primeiro escritório via token único de bootstrap
 * e convida colaboradores por convite de utilização única.
 */
export function isPublicSignupEnabled(env: EnvLike = process.env): boolean {
  const explicit = env.SOMAQUI_ALLOW_PUBLIC_SIGNUP?.trim().toLowerCase();
  if (explicit === "true" || explicit === "1") return true;
  if (explicit === "false" || explicit === "0") return false;
  return false;
}

/**
 * Token de inicialização configurado no ambiente (ex.: Vercel Production Env)
 * para o proprietário criar a primeira conta administradora sem credenciais hardcoded.
 * Exige pelo menos 32 caracteres.
 */
export function getOwnerBootstrapToken(env: EnvLike = process.env): string | null {
  const raw = env.OWNER_BOOTSTRAP_TOKEN?.trim() ?? "";
  return raw.length >= 32 ? raw : null;
}

/**
 * Chave de recuperação do Administrador Geral da Plataforma (configurada na Vercel).
 * Aceita `SOMAQUI_ADMIN_RESET_TOKEN` (>= 16 chars) ou, por conveniência segura,
 * o próprio `OWNER_BOOTSTRAP_TOKEN` (>= 32 chars) já existente na Vercel.
 */
export function getAdminResetTokens(env: EnvLike = process.env): string[] {
  const tokens: string[] = [];
  const reset = env.SOMAQUI_ADMIN_RESET_TOKEN?.trim() ?? "";
  if (reset.length >= 16) tokens.push(reset);
  const bootstrap = getOwnerBootstrapToken(env);
  if (bootstrap && !tokens.includes(bootstrap)) tokens.push(bootstrap);
  return tokens;
}

export function isUsingExplicitSessionSecret(env: EnvLike = process.env): boolean {
  const s = env.SESSION_SECRET?.trim() ?? "";
  return s.length >= 16;
}

/**
 * Chave determinística partilhada entre todas as instâncias/funções serverless.
 * Nunca usa aleatoriedade em memória de uma instância isolada.
 */
export function getSessionSigningSecret(env: EnvLike = process.env): string {
  const explicit = env.SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) {
    return explicit;
  }

  const conn = getDatabaseConnectionString(env);
  if (conn) {
    return crypto
      .createHmac("sha256", "somaqui:session-secret-fallback:v1")
      .update(conn)
      .digest("hex");
  }

  // Modo demonstração controlado ou ambiente local/teste
  const scope = env.VERCEL_PROJECT_ID?.trim() || "somaqui-local-demo";
  return crypto
    .createHash("sha256")
    .update(`somaqui:demo-session-key:v1:${scope}`)
    .digest("hex");
}

/**
 * Decide o atributo Secure do cookie de sessão:
 * - Na Vercel ou em pedidos HTTPS: SEMPRE true.
 * - Em testes locais sobre http://127.0.0.1 ou http://localhost: false para permitir
 *   validação real em browser/HTTP sem enfraquecer produção HTTPS.
 */
export function shouldUseSecureCookies(
  request?: Request,
  env: EnvLike = process.env
): boolean {
  const override = env.SOMAQUI_COOKIE_SECURE?.trim().toLowerCase();
  if (override === "true" || override === "1") return true;
  if ((override === "false" || override === "0") && !env.VERCEL) return false;

  if (Boolean(env.VERCEL) || Boolean(env.VERCEL_ENV)) {
    return true;
  }

  if (request) {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (forwardedProto === "https") return true;
    if (forwardedProto === "http") return false;
    try {
      const url = new URL(request.url);
      if (url.protocol === "https:") return true;
      if (url.protocol === "http:") return false;
    } catch {
      // ignora URL inválida
    }
  }

  if (env.NEXT_PUBLIC_APP_URL?.trim().startsWith("https://")) {
    return true;
  }

  return false;
}
