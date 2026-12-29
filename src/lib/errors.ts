import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { MoneyError } from "./money";

export class AppError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    status = 400,
    code = "BAD_REQUEST",
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Sessão inválida ou expirada. Inicie sessão novamente.") {
    super(message, 401, "UNAUTHORIZED");
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Não tem permissão para executar esta operação.") {
    super(message, 403, "FORBIDDEN");
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Registo não encontrado ou sem acesso autorizado.") {
    super(message, 404, "NOT_FOUND");
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 409, "CONFLICT", details);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 422, "VALIDATION_ERROR", details);
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 503, "STORAGE_NOT_CONFIGURED", details);
  }
}

export class RateLimitError extends AppError {
  retryAfterSeconds: number;

  constructor(
    message = "Demasiadas tentativas num curto espaço de tempo. Aguarde antes de tentar novamente.",
    retryAfterSeconds = 60
  ) {
    super(message, 429, "RATE_LIMITED", { retryAfterSeconds });
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof RateLimitError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        retryAfterSeconds: err.retryAfterSeconds,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(err.retryAfterSeconds),
        },
      }
    );
  }

  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {}),
        ...(Array.isArray(err.details?.missingMonths)
          ? { missingMonths: err.details.missingMonths }
          : {}),
      },
      { status: err.status }
    );
  }

  if (err instanceof ZodError) {
    const first = err.errors[0];
    return NextResponse.json(
      {
        error: first?.message ?? "Dados inválidos. Verifique os campos preenchidos.",
        code: "VALIDATION_ERROR",
        issues: err.errors.map((e) => ({
          path: e.path.join("."),
          message: e.message,
        })),
      },
      { status: 422 }
    );
  }

  if (err instanceof MoneyError) {
    return NextResponse.json(
      { error: err.message, code: "INVALID_AMOUNT" },
      { status: 422 }
    );
  }

  // Postgres unique violation / foreign key constraint
  const pgCode =
    (err as { code?: string; cause?: { code?: string } })?.code ??
    (err as { cause?: { code?: string } })?.cause?.code;

  if (pgCode === "23505") {
    return NextResponse.json(
      {
        error: "Já existe um registo com este identificador ou código único.",
        code: "DUPLICATE_KEY",
      },
      { status: 409 }
    );
  }

  if (pgCode === "23P01") {
    return NextResponse.json(
      {
        error:
          "Conflito de intervalo: já existe um período contabilístico com datas sobrepostas para esta empresa.",
        code: "OVERLAP_CONFLICT",
      },
      { status: 409 }
    );
  }

  if (pgCode === "23503") {
    return NextResponse.json(
      {
        error: "Não é possível concluir a operação porque existem registos associados.",
        code: "REFERENCE_CONFLICT",
      },
      { status: 409 }
    );
  }

  console.error("[somaqui-api-error]", err);
  return NextResponse.json(
    { error: "Ocorreu um erro interno no servidor. Tente novamente.", code: "INTERNAL_ERROR" },
    { status: 500 }
  );
}
