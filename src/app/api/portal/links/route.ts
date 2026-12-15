import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  createClientPortalLink,
  listClientPortalLinks,
} from "@/services/phase3-differentiation-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const companyId = req.nextUrl.searchParams.get("companyId");
    if (!companyId) throw new ValidationError("Indique companyId.");
    const links = await listClientPortalLinks(db, ctx, companyId);
    return NextResponse.json({ links });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();
    if (!body.companyId) throw new ValidationError("Indique companyId.");
    const res = await createClientPortalLink(db, ctx, {
      companyId: String(body.companyId),
      label: body.label,
      whatsappPhone: body.whatsappPhone,
      validDays: body.validDays !== undefined ? Number(body.validDays) : 90,
    });
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
