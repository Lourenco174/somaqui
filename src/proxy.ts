import { NextResponse, type NextRequest } from "next/server";
import { verifyCsrfOrigin } from "@/lib/csrf";
import { shouldUseSecureCookies } from "@/lib/env";
import { SESSION_COOKIE_NAME, verifySignedSessionToken } from "@/lib/session-token";

/**
 * Proxy de protecção de rotas e segurança HTTP (Next.js 16):
 * - Em `/api/*`, valida origem CSRF em pedidos mutáveis (`POST`, `PUT`, `PATCH`, `DELETE`).
 * - Em `/admin/login`, permite acesso público ao ecrã autónomo do Portal Admin.
 * - Em `/admin` e `/admin/*`, redirecciona sem sessão para `/admin/login` (separado do software contabilístico).
 * - Nas páginas de contabilidade, redirecciona sem sessão para `/login`.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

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

  // O ecrã de login do Portal Admin é autónomo e acessível sem sessão
  if (pathname === "/admin/login") {
    return NextResponse.next();
  }

  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const verification = verifySignedSessionToken(rawToken);
  if (verification.ok) {
    return NextResponse.next();
  }

  const isAdminPath = pathname === "/admin" || pathname.startsWith("/admin/");
  const loginUrl = new URL(isAdminPath ? "/admin/login" : "/login", request.url);
  if (verification.reason === "expired" || verification.reason === "invalid") {
    loginUrl.searchParams.set("reason", "expired");
  }
  const requestedPath = `${pathname}${search}`;
  if (
    !isAdminPath &&
    requestedPath &&
    requestedPath !== "/" &&
    requestedPath.startsWith("/")
  ) {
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
    "/equipa/:path*",
    "/api/:path*",
  ],
};
