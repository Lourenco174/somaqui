import { NextResponse, type NextRequest } from "next/server";
import { verifyCsrfOrigin } from "@/lib/csrf";
import { shouldUseSecureCookies } from "@/lib/env";
import { SESSION_COOKIE_NAME, verifySignedSessionToken } from "@/lib/session-token";

const REDIRECT_TO_CANONICAL_HOSTS = new Set(["somaqui.vercel.app", "www.somaqui.online"]);
const CANONICAL_ORIGIN = "https://somaqui.online";

/**
 * Proxy de protecção de rotas, domínio canónico e segurança HTTP (Next.js 16):
 * - Redirecciona permanentemente (308) qualquer pedido em `somaqui.vercel.app` ou `www.somaqui.online` para `https://somaqui.online`.
 * - Em `/api/*`, valida origem CSRF em pedidos mutáveis (`POST`, `PUT`, `PATCH`, `DELETE`).
 * - Raiz `/` é pública (mostra a Landing Page a visitantes sem sessão e o Painel a utilizadores autenticados).
 * - `/admin/login` redirecciona directamente para `/login?next=/admin`.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const host = (request.headers.get("host") ?? "").split(":")[0].toLowerCase();

  // Garantir domínio canónico oficial https://somaqui.online
  if (REDIRECT_TO_CANONICAL_HOSTS.has(host)) {
    const target = new URL(`${pathname}${search}`, CANONICAL_ORIGIN);
    return NextResponse.redirect(target, 308);
  }

  if (pathname.startsWith("/api/")) {
    const csrf = verifyCsrfOrigin(request);
    if (!csrf.ok) {
      return NextResponse.json(
        {
          error: "Pedido recusado pela protecção contra CSRF (origem inválida).",
          code: "CSRF_ORIGIN_MISMATCH",
        },
        { status: 403 }
      );
    }
    return NextResponse.next();
  }

  // Login unificado: /admin/login redirecciona para o mesmo /login
  if (pathname === "/admin/login") {
    const unified = new URL("/login", request.url);
    unified.searchParams.set("next", "/admin");
    return NextResponse.redirect(unified);
  }

  // Rotas públicas (Landing Page, Login e Portal do Cliente por token)
  if (
    pathname === "/" ||
    pathname === "/site" ||
    pathname === "/login" ||
    pathname.startsWith("/portal/")
  ) {
    return NextResponse.next();
  }

  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const verification = verifySignedSessionToken(rawToken);
  if (verification.ok) {
    return NextResponse.next();
  }

  const loginUrl = new URL("/login", request.url);
  if (verification.reason === "expired" || verification.reason === "invalid") {
    loginUrl.searchParams.set("reason", "expired");
  }
  const requestedPath = `${pathname}${search}`;
  if (requestedPath && requestedPath !== "/" && requestedPath.startsWith("/")) {
    loginUrl.searchParams.set("next", requestedPath);
  }

  const response = NextResponse.redirect(loginUrl);
  if (rawToken) {
    response.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: shouldUseSecureCookies(request),
      path: "/",
      maxAge: 0,
      expires: new Date(0),
    });
  }
  return response;
}

export const config = {
  matcher: [
    "/",
    "/site",
    "/login",
    "/admin",
    "/admin/:path*",
    "/empresas/:path*",
    "/documentos/:path*",
    "/tarefas/:path*",
    "/lancamentos/:path*",
    "/reconciliacao/:path*",
    "/fecho/:path*",
    "/fiscalidade/:path*",
    "/copilot/:path*",
    "/escritorio/:path*",
    "/migracao/:path*",
    "/relatorios/:path*",
    "/impressao",
    "/impressao/:path*",
    "/equipa/:path*",
    "/portal/:path*",
    "/api/:path*",
  ],
};
