const CANONICAL_PRODUCTION_ORIGIN = "https://somaqui.online";

function isLocalOrigin(origin: string): boolean {
  return (
    origin.startsWith("http://localhost") ||
    origin.startsWith("http://127.0.0.1") ||
    origin.startsWith("https://localhost")
  );
}

function isVercelPreviewOrLegacyDomain(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host.endsWith(".vercel.app");
  } catch {
    return false;
  }
}

/**
 * Devolve sempre o domínio oficial canónico (`https://somaqui.online`) para links de convite,
 * mensagens WhatsApp, reposição de senha e portal do cliente — nunca o antigo domínio `*.vercel.app`.
 * Em desenvolvimento local (`localhost`), preserva o endereço local.
 */
export function getCanonicalAppOrigin(requestUrl?: string): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");
  if (configured && !isVercelPreviewOrLegacyDomain(configured)) {
    return configured;
  }

  if (requestUrl) {
    try {
      const reqOrigin = new URL(requestUrl).origin;
      if (isLocalOrigin(reqOrigin)) {
        return reqOrigin;
      }
      if (!isVercelPreviewOrLegacyDomain(reqOrigin)) {
        return reqOrigin;
      }
    } catch {
      // fallback abaixo
    }
  }

  return CANONICAL_PRODUCTION_ORIGIN;
}

/**
 * Versão para componentes client-side (ex.: Portal Admin ao gerar mensagens WhatsApp).
 */
export function getClientCanonicalOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");
  if (configured && !isVercelPreviewOrLegacyDomain(configured)) {
    return configured;
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    const current = window.location.origin;
    if (isLocalOrigin(current)) return current;
    if (!isVercelPreviewOrLegacyDomain(current)) return current;
  }
  return CANONICAL_PRODUCTION_ORIGIN;
}
