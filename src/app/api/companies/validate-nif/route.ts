import { NextRequest, NextResponse } from "next/server";
import { eq, and } from "drizzle-orm";
import { companies } from "@/db/schema";
import { assertCompanyAccess, requireSession } from "@/lib/auth";
import { validateAngolanNif } from "@/lib/angola-tax";
import { handleApiError, ValidationError } from "@/lib/errors";
import { recordAudit } from "@/services/audit";

// Cache simples em memória (15 min) para evitar consultas repetidas ao portal AGT
const nifLookupCache = new Map<
  string,
  {
    checkedAt: number;
    nifStatus: "ACTIVE" | "SUSPENDED" | "CEASED" | "UNVERIFIED";
    taxpayerName: string | null;
    source: string;
    note: string;
  }
>();

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();
    const rawNif = String(body.nif ?? "").trim();
    const companyId = typeof body.companyId === "string" ? body.companyId : null;
    const manualStatus =
      typeof body.manualStatus === "string" &&
      ["ACTIVE", "SUSPENDED", "CEASED", "UNVERIFIED"].includes(body.manualStatus)
        ? (body.manualStatus as "ACTIVE" | "SUSPENDED" | "CEASED" | "UNVERIFIED")
        : null;

    const check = validateAngolanNif(rawNif);
    if (!check.valid) {
      throw new ValidationError(check.error ?? "NIF angolano inválido.");
    }

    let nifStatus: "ACTIVE" | "SUSPENDED" | "CEASED" | "UNVERIFIED" = "UNVERIFIED";
    let taxpayerName: string | null = null;
    let source = "VALIDACAO_ESTRUTURAL_LOCAL";
    let note =
      "Formato de NIF angolano válido. Portal público da AGT exige verificação interactiva (CAPTCHA) ou credencial institucional — confirme ou registe manualmente o estado do contribuinte.";

    if (manualStatus) {
      nifStatus = manualStatus;
      source = "CONFIRMACAO_MANUAL_CONTABILISTA";
      note =
        manualStatus === "SUSPENDED" || manualStatus === "CEASED"
          ? "ATENÇÃO: Contribuinte marcado como Suspenso/Cessado — valide dedutibilidade do IVA e obrigações de retenção antes de contabilizar."
          : "Estado fiscal do NIF confirmado manualmente pelo escritório.";
    } else {
      const cached = nifLookupCache.get(check.normalized);
      if (cached && Date.now() - cached.checkedAt < 15 * 60 * 1000) {
        nifStatus = cached.nifStatus;
        taxpayerName = cached.taxpayerName;
        source = `${cached.source} (cache)`;
        note = cached.note;
      } else {
        // Tentativa não-bloqueante ao endpoint público de consulta (respeitando CAPTCHA / timeout 3s)
        const agtLookupUrl = process.env.SOMAQUI_AGT_NIF_LOOKUP_URL?.trim();
        if (agtLookupUrl) {
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 3000);
            const res = await fetch(`${agtLookupUrl}?nif=${encodeURIComponent(check.normalized)}`, {
              signal: ctrl.signal,
              headers: { Accept: "application/json" },
            });
            clearTimeout(timer);
            if (res.ok) {
              const data = (await res.json()) as {
                status?: string;
                name?: string;
                active?: boolean;
              };
              const st = String(data.status ?? "").toUpperCase();
              if (st.includes("SUSP")) nifStatus = "SUSPENDED";
              else if (st.includes("CESS") || st.includes("INAT")) nifStatus = "CEASED";
              else if (data.active || st.includes("ATIV") || st.includes("ACTIV")) nifStatus = "ACTIVE";
              taxpayerName = data.name ?? null;
              source = "API_CONSULTA_AGT";
              note =
                nifStatus === "SUSPENDED" || nifStatus === "CEASED"
                  ? "ALERTA AGT: Contribuinte consta como suspenso ou cessado."
                  : "Consulta ao serviço AGT concluída com sucesso.";
            } else {
              note =
                "Serviço externo AGT indisponível ou protegido por CAPTCHA (HTTP " +
                res.status +
                "). Fallback manual activo.";
            }
          } catch {
            note =
              "Serviço externo AGT indisponível ou tempo esgotado. Formato do NIF validado localmente; pode confirmar o estado manualmente.";
          }
        }
        nifLookupCache.set(check.normalized, {
          checkedAt: Date.now(),
          nifStatus,
          taxpayerName,
          source,
          note,
        });
      }
    }

    if (companyId) {
      await assertCompanyAccess(db, ctx, companyId);
      await db
        .update(companies)
        .set({
          nifStatus,
          nifVerifiedAt: new Date(),
          nifVerificationSource: source,
          updatedAt: new Date(),
        })
        .where(and(eq(companies.id, companyId), eq(companies.workspaceId, ctx.workspace.id)));

      await recordAudit(db, {
        workspaceId: ctx.workspace.id,
        companyId,
        actorUserId: ctx.user.id,
        actorName: ctx.user.name,
        action: "COMPANY_NIF_VALIDATED",
        entityType: "company",
        entityId: companyId,
        summary: `Validação de NIF ${check.normalized}: estado ${nifStatus} (${source}).`,
        after: { nif: check.normalized, nifStatus, source },
      });
    }

    const alerts: string[] = [];
    if (nifStatus === "SUSPENDED") {
      alerts.push("Contribuinte SUSPENSO na AGT: risco de recusa de dedução de IVA e retenções.");
    } else if (nifStatus === "CEASED") {
      alerts.push("Contribuinte CESSADO na AGT: não emitir nem deduzir facturas sem regularização.");
    }

    return NextResponse.json({
      valid: true,
      nif: check.normalized,
      entityKind: check.entityKind === "LEGAL_ENTITY" ? "Pessoa Colectiva (10 dígitos)" : "Pessoa Singular (BI 14 caracteres)",
      nifStatus,
      taxpayerName,
      source,
      note,
      alerts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
