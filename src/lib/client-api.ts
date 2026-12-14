/**
 * Helper cliente para chamadas às APIs do Somaqui com tratamento consistente de:
 * - Sessão expirada (401 -> redirecciona para /login?reason=expired)
 * - Falta de permissão (403 -> mensagem clara em português)
 * - Erro de rede / servidor (mensagem amigável para repetição)
 */
export class ClientApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ClientApiError";
    this.status = status;
    this.code = code;
  }
}

export async function apiFetchJson<T = any>(
  url: string,
  init?: RequestInit
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      cache: init?.cache ?? "no-store",
    });
  } catch {
    throw new ClientApiError(
      "Não foi possível contactar o servidor. Verifique a ligação à internet e tente novamente.",
      0,
      "NETWORK_ERROR"
    );
  }

  if (res.status === 401) {
    if (typeof window !== "undefined") {
      const next = `${window.location.pathname}${window.location.search}`;
      const qs = new URLSearchParams({ reason: "expired" });
      if (next && next !== "/" && !next.startsWith("/login")) {
        qs.set("next", next);
      }
      window.location.assign(`/login?${qs.toString()}`);
    }
    throw new ClientApiError(
      "A sua sessão expirou. A redireccionar para o início de sessão...",
      401,
      "UNAUTHORIZED"
    );
  }

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    const fallback =
      res.status === 403
        ? "Não tem permissão para aceder ou executar esta operação."
        : res.status === 404
        ? "O registo solicitado não foi encontrado."
        : "Ocorreu um erro ao comunicar com o servidor. Tente novamente.";
    throw new ClientApiError(json.error ?? fallback, res.status, json.code);
  }

  return json as T;
}
