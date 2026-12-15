import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { workspaces } from "@/db/schema";
import { assertRole, requireSession } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { workspaceSettingsSchema } from "@/lib/validation";
import { recordAudit } from "@/services/audit";

export async function GET() {
  try {
    const { db, ctx } = await requireSession();
    const [ws] = await db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        nif: workspaces.nif,
        producerNif: workspaces.producerNif,
        address: workspaces.address,
        city: workspaces.city,
        province: workspaces.province,
        phone: workspaces.phone,
        contactEmail: workspaces.contactEmail,
        enforceSegregationOfDuties: workspaces.enforceSegregationOfDuties,
      })
      .from(workspaces)
      .where(eq(workspaces.id, ctx.workspace.id))
      .limit(1);

    return NextResponse.json({ settings: ws });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    assertRole(ctx, ["ADMIN"], "alterar definições de segurança e fiscais do escritório");
    const body = workspaceSettingsSchema.parse(await request.json());

    const [before] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, ctx.workspace.id))
      .limit(1);

    const [updated] = await db
      .update(workspaces)
      .set({
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.nif !== undefined ? { nif: body.nif.trim() } : {}),
        ...(body.producerNif !== undefined ? { producerNif: body.producerNif.trim() } : {}),
        ...(body.address !== undefined ? { address: body.address.trim() } : {}),
        ...(body.city !== undefined ? { city: body.city.trim() } : {}),
        ...(body.province !== undefined ? { province: body.province.trim() } : {}),
        ...(body.phone !== undefined ? { phone: body.phone.trim() } : {}),
        ...(body.contactEmail !== undefined ? { contactEmail: body.contactEmail.trim() } : {}),
        ...(body.enforceSegregationOfDuties !== undefined
          ? { enforceSegregationOfDuties: body.enforceSegregationOfDuties }
          : {}),
      })
      .where(eq(workspaces.id, ctx.workspace.id))
      .returning();

    await recordAudit(db, {
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      actorName: ctx.user.name,
      action: "WORKSPACE_SETTINGS_UPDATED",
      entityType: "workspace",
      entityId: ctx.workspace.id,
      summary: `Definições do escritório "${updated.name}" actualizadas (segregação de funções: ${updated.enforceSegregationOfDuties ? "activa" : "desactivada"}).`,
      before: {
        producerNif: before?.producerNif,
        enforceSegregationOfDuties: before?.enforceSegregationOfDuties,
      },
      after: {
        producerNif: updated.producerNif,
        enforceSegregationOfDuties: updated.enforceSegregationOfDuties,
      },
    });

    return NextResponse.json({ settings: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
