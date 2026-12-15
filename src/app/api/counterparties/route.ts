import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { counterpartySchema } from "@/lib/validation";
import { createCounterparty, listCounterparties } from "@/services/counterparty-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Indique a empresa para listar terceiros.");
    const kindParam = (searchParams.get("kind") ?? "ALL").toUpperCase();
    const kind =
      kindParam === "CUSTOMER" || kindParam === "SUPPLIER" || kindParam === "BOTH"
        ? kindParam
        : "ALL";
    const items = await listCounterparties(db, ctx, companyId, kind);
    return NextResponse.json({ counterparties: items });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = counterpartySchema.parse(await request.json());
    const counterparty = await createCounterparty(db, ctx, body);
    return NextResponse.json({ counterparty }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
