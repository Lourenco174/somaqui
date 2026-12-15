import { NextResponse } from "next/server";
import { ensureDbReady } from "@/db";
import { ConfigurationError } from "@/lib/errors";

/**
 * Health check público mínimo (hardening de produção):
 * não expõe driver interno, estado de bootstrap, segredos ou flags de configuração.
 * Diagnósticos detalhados residem em `GET /api/admin/health` (autenticado para Platform Admin).
 */
export async function GET() {
  try {
    await ensureDbReady();
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof ConfigurationError) {
      return NextResponse.json({ ok: false }, { status: 503 });
    }
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
