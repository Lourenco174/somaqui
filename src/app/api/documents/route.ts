import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { documentSchema, type DocumentStatus } from "@/lib/validation";
import { createDocument, listDocuments } from "@/services/document-task-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") ?? undefined;
    const periodId = searchParams.get("periodId") ?? undefined;
    const status = (searchParams.get("status") ?? "ALL") as DocumentStatus | "ALL";
    const search = searchParams.get("search") ?? undefined;
    const onlyDuplicates = searchParams.get("duplicates") === "true";

    const docs = await listDocuments(db, ctx, {
      companyId,
      periodId,
      status,
      search,
      onlyDuplicates,
    });
    return NextResponse.json({ documents: docs });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = documentSchema.parse(await request.json());
    const doc = await createDocument(db, ctx, body);
    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
