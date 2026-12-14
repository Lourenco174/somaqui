import type { EnvLike } from "./env";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return `${parsed.protocol}//${parsed.host.toLowerCase()}`;
  } catch {
    return null;
  }
}

/**
 * Verifica protecção CSRF baseada em Origin/Referer e Sec-Fetch-Site
 * para pedidos mutáveis (`POST`, `PUT`, `PATCH`, `DELETE`).
 */
export function verifyCsrfOrigin(
  request: Request,
  env: EnvLike = process.env
): { ok: true } | { ok: false; reason: string } {
  if (!MUTATION_METHODS.has(request.method.toUpperCase())) {
    return { ok: true };
  }

  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return { ok: false, reason: "Pedido cross-site bloqueado (Sec-Fetch-Site: cross-site)." };
  }

  const originHeader = request.headers.get("origin");
  const refererHeader = request.headers.get("referer");
  const incomingOrigin = normalizeOrigin(originHeader) ?? normalizeOrigin(refererHeader);

  // Se o cliente não enviou Origin nem Referer (ex.: chamada directa CLI/API sem contexto cross-site),
  // o cookie HttpOnly + SameSite=Lax já previne submissão cross-site pelo browser.
  if (!incomingOrigin) {
    return { ok: true };
  }

  const allowed = new Set<string>();

  try {
    const reqUrl = new URL(request.url);
    allowed.add(`${reqUrl.protocol}//${reqUrl.host.toLowerCase()}`);
  } catch {
    // ignora
  }

  const hostHeader =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host")?.trim();
  const protoHeader =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    (request.url.startsWith("https://") ? "https" : "http");
  if (hostHeader) {
    allowed.add(`${protoHeader}://${hostHeader.toLowerCase()}`);
    allowed.add(`https://${hostHeader.toLowerCase()}`);
    allowed.add(`http://${hostHeader.toLowerCase()}`);
  }

  const appOrigin = normalizeOrigin(env.NEXT_PUBLIC_APP_URL);
  if (appOrigin) allowed.add(appOrigin);

  const vercelHost = env.VERCEL_URL?.trim().toLowerCase();
  if (vercelHost) {
    allowed.add(`https://${vercelHost}`);
  }

  if (allowed.has(incomingOrigin)) {
    return { ok: true };
  }

  return {
    ok: false,
    reason: `Origem não autorizada (${incomingOrigin}).`,
  };
}
