import type { ServiceClient } from "@getmed/db/service";
import type { OrderChargeKind, OrderRow } from "@getmed/db/types";
import { loadPricingContext } from "../pricing";
import { getPlatformSettings } from "../settings";

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Records a billable event against an order. An order retried after a failed
 * attempt is charged more than once — a failed_delivery row for the trip that
 * failed, then a delivery row for the trip that succeeded — so charges live in
 * their own table rather than in a single column on the order.
 *
 * The unique (order_id, kind, attempt) constraint makes this idempotent: an
 * action replayed on the same attempt updates that row instead of adding one.
 */
async function record(db: ServiceClient, order: OrderRow, kind: OrderChargeKind, amount: number) {
  const { error } = await db.from("order_charges").upsert(
    {
      order_id: order.id,
      pharmacy_id: order.pharmacy_id,
      kind,
      amount: round2(amount),
      delivery_type: order.delivery_type,
      attempt: order.delivery_attempt,
    },
    { onConflict: "order_id,kind,attempt" },
  );
  if (error) throw error;
}

/** A charge as the delivery statement writes it. */
export type ChargeInput = {
  kind: OrderChargeKind;
  amount: number;
  delivery_type: string | null;
  attempt: number;
};

/**
 * What a completed delivery bills, worked out and nothing written.
 *
 * The pricing stays here rather than moving into the statement that
 * commits the delivery: a copy of it in plpgsql would drift from this
 * one, and a silently wrong price is worse than a slow one.
 *
 * A surcharge of zero records nothing, as chargeRefrigeration has always
 * done — the handling is still on the order and still reaches the driver,
 * it just does not bill.
 */
export async function deliveryChargesFor(db: ServiceClient, order: OrderRow): Promise<ChargeInput[]> {
  const rows: ChargeInput[] = [];
  rows.push({
    kind: "delivery",
    amount: round2(Number(order.delivery_fee_charged ?? 0)),
    delivery_type: order.delivery_type,
    attempt: order.delivery_attempt,
  });
  if (order.requires_refrigeration) {
    const ctx = await loadPricingContext(db, order.pharmacy_id);
    if (ctx.refrigerationFee > 0) {
      rows.push({
        kind: "refrigeration",
        amount: round2(ctx.refrigerationFee),
        delivery_type: order.delivery_type,
        attempt: order.delivery_attempt,
      });
    }
  }
  return rows;
}

/** Full quoted fee, billed when the driver completes the delivery. */
export async function chargeDelivery(db: ServiceClient, order: OrderRow): Promise<number> {
  const amount = Number(order.delivery_fee_charged ?? 0);
  await record(db, order, "delivery", amount);
  return round2(amount);
}

/**
 * A failed attempt bills a share of the quoted fee — the driver drove the route
 * either way. The share is the admin's `failed_delivery_fee_percent`, and at 0
 * nothing is recorded at all so the invoice does not carry $0.00 noise.
 */
export async function chargeFailedDelivery(db: ServiceClient, order: OrderRow): Promise<number> {
  const settings = await getPlatformSettings(db);
  const percent = Number(settings.failed_delivery_fee_percent ?? 0);
  const amount = round2((Number(order.delivery_fee_charged ?? 0) * percent) / 100);
  if (amount <= 0) return 0;
  await record(db, order, "failed_delivery", amount);
  return amount;
}

/**
 * The cold-chain surcharge, billed alongside the delivery it belongs to.
 *
 * Its own line rather than folded into the delivery price, so the invoice says
 * what the pharmacy paid for. A fee of zero records nothing — the handling is
 * still on the order and still reaches the driver, it just does not bill.
 */
export async function chargeRefrigeration(db: ServiceClient, order: OrderRow): Promise<number> {
  if (!order.requires_refrigeration) return 0;
  const ctx = await loadPricingContext(db, order.pharmacy_id);
  if (ctx.refrigerationFee <= 0) return 0;
  await record(db, order, "refrigeration", ctx.refrigerationFee);
  return ctx.refrigerationFee;
}

export type OrderChargeSummary = { kind: OrderChargeKind; amount: number; attempt: number; createdAt: string };

/** Everything billed against one order, oldest first. */
export async function orderCharges(db: ServiceClient, orderId: string): Promise<OrderChargeSummary[]> {
  const { data } = await db
    .from("order_charges")
    .select("kind, amount, attempt, created_at")
    .eq("order_id", orderId)
    .order("created_at");
  return (data ?? []).map((c) => ({
    kind: c.kind,
    amount: Number(c.amount),
    attempt: c.attempt,
    createdAt: c.created_at,
  }));
}

/**
 * What a charge becomes when the order's delivery fee changes, or null for
 * one that does not follow the fee at all.
 *
 * The cold-chain surcharge is its own fixed amount and has nothing to do
 * with how far the parcel went, so a zone correction leaves it alone.
 */
export function repricedCharge(kind: OrderChargeKind, fee: number, failedPercent: number): number | null {
  if (kind === "delivery") return round2(fee);
  if (kind === "failed_delivery") return round2((fee * failedPercent) / 100);
  return null;
}

/**
 * Brings every charge already raised against an order into line with its
 * current delivery fee.
 *
 * An invoice is derived from these rows rather than stored, so correcting
 * them is what makes a corrected zone reach the pharmacy's invoice, the
 * admin's billing screens and the PDF — there is nowhere else the old
 * figure survives. An order with nothing billed yet has nothing to do here.
 *
 * `delivery_type` is rewritten on every row, the surcharge included, because
 * the invoice groups its breakdown by zone and a row left on the old one
 * would be counted under it.
 */
export async function repriceOrderCharges(db: ServiceClient, order: OrderRow): Promise<number> {
  const { data: existing } = await db
    .from("order_charges")
    .select("id, kind, amount")
    .eq("order_id", order.id);
  if (!existing?.length) return 0;

  const fee = Number(order.delivery_fee_charged ?? 0);
  const settings = await getPlatformSettings(db);
  const percent = Number(settings.failed_delivery_fee_percent ?? 0);

  let changed = 0;
  for (const c of existing) {
    const amount = repricedCharge(c.kind, fee, percent);
    if (amount == null) {
      await db.from("order_charges").update({ delivery_type: order.delivery_type }).eq("id", c.id);
      continue;
    }
    // A charge that reprices to nothing is removed rather than left as a
    // $0.00 line, which is the same rule chargeFailedDelivery applies when
    // it declines to record one in the first place.
    if (amount <= 0) {
      await db.from("order_charges").delete().eq("id", c.id);
      changed += 1;
      continue;
    }
    if (Number(c.amount) !== amount) changed += 1;
    await db.from("order_charges").update({ amount, delivery_type: order.delivery_type }).eq("id", c.id);
  }
  return changed;
}
