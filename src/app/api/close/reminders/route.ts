import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import {
  confirmClientReminderSent,
  prepareClientReminder,
} from "@/services/close-migration-service";

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = z
      .object({
        companyId: z.string().uuid(),
        periodId: z.string().uuid().optional(),
        recipientEmail: z.string().trim().max(120).optional(),
        customNote: z.string().trim().max(1000).optional(),
      })
      .parse(await request.json());
    const reminder = await prepareClientReminder(db, ctx, body);
    return NextResponse.json({ reminder }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const body = z.object({ reminderId: z.string().uuid() }).parse(await request.json());
    const reminder = await confirmClientReminderSent(db, ctx, body.reminderId);
    return NextResponse.json({ reminder });
  } catch (err) {
    return handleApiError(err);
  }
}
