import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { taskSchema, type TaskStatus } from "@/lib/validation";
import { createTask, listTasks } from "@/services/document-task-service";

export async function GET(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") ?? undefined;
    const periodId = searchParams.get("periodId") ?? undefined;
    const status = (searchParams.get("status") ?? "ALL") as TaskStatus | "ALL";
    const assignedToUserId = searchParams.get("assignedToUserId") ?? undefined;

    const items = await listTasks(db, ctx, {
      companyId,
      periodId,
      status,
      assignedToUserId,
    });
    return NextResponse.json({ tasks: items });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = taskSchema.parse(await request.json());
    const task = await createTask(db, ctx, body);
    return NextResponse.json({ task }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
