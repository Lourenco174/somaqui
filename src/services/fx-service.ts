import { and, desc, eq, lte } from "drizzle-orm";
import type { AppDb } from "@/db";
import { exchangeRates } from "@/db/schema";
import { assertRole, type AuthContext } from "@/lib/auth";
import { ValidationError } from "@/lib/errors";
import { recordAudit } from "./audit";

export const SUPPORTED_CURRENCIES = ["AOA", "USD", "EUR", "ZAR", "GBP"] as const;

export async function listExchangeRates(
  db: AppDb,
  ctx: AuthContext,
  currencyCode?: string
) {
  const conditions = [eq(exchangeRates.workspaceId, ctx.workspace.id)];
  if (currencyCode) {
    conditions.push(eq(exchangeRates.currencyCode, currencyCode.toUpperCase()));
  }
  return db
    .select()
    .from(exchangeRates)
    .where(and(...conditions))
    .orderBy(desc(exchangeRates.rateDate), exchangeRates.currencyCode)
    .limit(200);
}

export async function upsertExchangeRate(
  db: AppDb,
  ctx: AuthContext,
  input: {
    rateDate: string;
    currencyCode: string;
    rateToAoa: number; // ex.: 912.50 AOA por 1 USD
    source?: string;
  }
) {
  assertRole(ctx, ["ADMIN", "ACCOUNTANT"], "registar taxas de câmbio BNA");
  const ccy = input.currencyCode.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(ccy) || ccy === "AOA") {
    throw new ValidationError("Indique uma moeda estrangeira válida (ex.: USD, EUR, ZAR, GBP).");
  }
  if (!Number.isFinite(input.rateToAoa) || input.rateToAoa <= 0) {
    throw new ValidationError("A taxa de câmbio face ao Kwanza deve ser positiva.");
  }
  const rateToAoaMicro = Math.round(input.rateToAoa * 1_000_000);

  const [existing] = await db
    .select()
    .from(exchangeRates)
    .where(
      and(
        eq(exchangeRates.workspaceId, ctx.workspace.id),
        eq(exchangeRates.rateDate, input.rateDate),
        eq(exchangeRates.currencyCode, ccy)
      )
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(exchangeRates)
      .set({
        rateToAoaMicro,
        source: input.source?.trim() || "BNA",
      })
      .where(eq(exchangeRates.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(exchangeRates)
    .values({
      workspaceId: ctx.workspace.id,
      rateDate: input.rateDate,
      currencyCode: ccy,
      rateToAoaMicro,
      source: input.source?.trim() || "BNA",
    })
    .returning();

  await recordAudit(db, {
    workspaceId: ctx.workspace.id,
    actorUserId: ctx.user.id,
    actorName: ctx.user.name,
    action: "EXCHANGE_RATE_RECORDED",
    entityType: "exchange_rate",
    entityId: created.id,
    summary: `Taxa ${ccy}/AOA de ${input.rateToAoa.toFixed(4)} (${created.source}) em ${created.rateDate}.`,
    after: { currencyCode: ccy, rateDate: created.rateDate, rateToAoaMicro },
  });

  return created;
}

/**
 * Converte montante em cêntimos de moeda estrangeira para cêntimos de AOA (Kz)
 * e calcula a diferença de câmbio face à taxa de liquidação/fecho (contas PGCA 66 / 76).
 */
export async function convertToAoaWithFxDifference(
  db: AppDb,
  workspaceId: string,
  params: {
    currencyCode: string;
    foreignAmountMinor: number;
    bookingDate: string;
    settlementOrCloseDate?: string;
  }
) {
  const ccy = params.currencyCode.trim().toUpperCase();
  if (ccy === "AOA") {
    return {
      currencyCode: "AOA",
      bookingRateToAoaMicro: 1_000_000,
      closeRateToAoaMicro: 1_000_000,
      bookedAoaMinor: params.foreignAmountMinor,
      revaluedAoaMinor: params.foreignAmountMinor,
      fxDifferenceMinor: 0,
      suggestedPgcAccount: null as string | null,
    };
  }

  const findRate = async (asOf: string) => {
    const [r] = await db
      .select()
      .from(exchangeRates)
      .where(
        and(
          eq(exchangeRates.workspaceId, workspaceId),
          eq(exchangeRates.currencyCode, ccy),
          lte(exchangeRates.rateDate, asOf)
        )
      )
      .orderBy(desc(exchangeRates.rateDate))
      .limit(1);
    return r;
  };

  const bookingRow = await findRate(params.bookingDate);
  if (!bookingRow) {
    throw new ValidationError(
      `Sem taxa de câmbio BNA registada para ${ccy}/AOA até ${params.bookingDate}. Registe a taxa em Fiscalidade -> Câmbios BNA.`
    );
  }
  const closeRow = params.settlementOrCloseDate
    ? (await findRate(params.settlementOrCloseDate)) ?? bookingRow
    : bookingRow;

  const bookedAoaMinor = Math.round((params.foreignAmountMinor * bookingRow.rateToAoaMicro) / 1_000_000);
  const revaluedAoaMinor = Math.round((params.foreignAmountMinor * closeRow.rateToAoaMicro) / 1_000_000);
  const fxDifferenceMinor = revaluedAoaMinor - bookedAoaMinor;

  // Diferença cambial favorável (Proveito 66.2.1) vs desfavorável (Custo 76.2.1)
  const suggestedPgcAccount =
    fxDifferenceMinor > 0 ? "66.2.1" : fxDifferenceMinor < 0 ? "76.2.1" : null;

  return {
    currencyCode: ccy,
    bookingRateToAoaMicro: bookingRow.rateToAoaMicro,
    closeRateToAoaMicro: closeRow.rateToAoaMicro,
    bookedAoaMinor,
    revaluedAoaMinor,
    fxDifferenceMinor,
    suggestedPgcAccount,
  };
}
