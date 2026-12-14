import { NextResponse, type NextRequest } from "next/server";
import { shouldUseSecureCookies } from "@/lib/env";
import { SESSION_COOKIE_NAME, verifySignedSessionToken } from "@/lib/session-token";

/**
 * Proxy de protecção de rotas (Next.js 16) usando a mesma verificação criptográfica
 * de sessão que os endpoints /api/* e o layout autenticado (SSR).
 *
 * - Rotas de página protegidas sem cookie redireccionam para /login (preservando destino).
 * - Cookies expirados ou adulterados redireccionam para /login?reason=expired e limpam o cookie
 *   para impedir loops de redireccionamento.
 * - A verificação definitiva contra a base de dados (revogação em logout, utilizador activo,
 *   isolamento multi-escritório e RBAC) continua a ser imposta no layout SSR e em cada rota API.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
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
    "/empresas/:path*",
    "/documentos/:path*",
    "/tarefas/:path*",
    "/lancamentos/:path*",
    "/relatorios/:path*",
    "/equipa/:path*",
  ],
};
