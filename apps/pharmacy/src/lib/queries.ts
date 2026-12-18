import { businessDay, startOfBusinessDay } from "@getmed/core/format";
import type { ServiceClient } from "@getmed/db/service";

/** Orders visible to a pharmacy: only phone-verified submissions. */
export function visibleOrders(db: ServiceClient, pharmacyId: string) {
  return db.from("orders").select("*").eq("pharmacy_id", pharmacyId).not("phone_verified_at", "is", null);
}

/**
 * Just the columns the orders list renders. `orders` is the widest table in
 * the schema — prescription, insurance and health-card fields included — and a
 * window of a thousand rows carried all of it to render eleven, twice: once
 * out of Postgres and again to the browser as props.
 */
const ORDER_LIST_COLUMNS =
  "id, created_at, phone_verified_at, status, order_type, source, patient_name, patient_phone, delivery_type, delivery_fee_charged, delivery_quote_min, delivery_quote_max";

export function visibleOrderList(db: ServiceClient, pharmacyId: string) {
  return db.from("orders").select(ORDER_LIST_COLUMNS).eq("pharmacy_id", pharmacyId).not("phone_verified_at", "is", null);
}

export async function dashboardStats(db: ServiceClient, pharmacyId: string) {
  const now = new Date();
  // Today and this month as the counter lives them. Taken from the server's
  // clock, both began at seven the previous evening in Toronto: "today"
  // counted five hours of yesterday, and the first of the month was billed
  // against the month before.
  const today = businessDay(now);
  const startOfDay = startOfBusinessDay(today).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();
  const monthStart = startOfBusinessDay(`${today.slice(0, 7)}-01`).toISOString();

  const [pendingRes, todayRes, weekRes, consultsRes, deliveredRes, acceptedRes] = await Promise.all([
    visibleOrders(db, pharmacyId).eq("status", "pending"),
    visibleOrders(db, pharmacyId).gte("created_at", startOfDay),
    visibleOrders(db, pharmacyId).gte("created_at", weekAgo),
    db.from("consultation_requests").select("id", { count: "exact", head: true }).eq("pharmacy_id", pharmacyId).eq("status", "new").not("phone_verified_at", "is", null),
    // Billed from order_charges: a failed attempt is charged too, and a retried
    // order is charged once per trip.
    db.from("order_charges").select("amount, kind").eq("pharmacy_id", pharmacyId).gte("created_at", monthStart),
    db.from("orders").select("phone_verified_at, accepted_at").eq("pharmacy_id", pharmacyId).not("accepted_at", "is", null).gte("created_at", weekAgo),
  ]);

  const accepted = acceptedRes.data ?? [];
  const avgAcceptMin =
    accepted.length > 0
      ? accepted.reduce((s, o) => s + (new Date(o.accepted_at!).getTime() - new Date(o.phone_verified_at!).getTime()) / 60000, 0) / accepted.length
      : null;

  return {
    pending: pendingRes.data ?? [],
    todayCount: todayRes.data?.length ?? 0,
    weekCount: weekRes.data?.length ?? 0,
    pendingConsults: consultsRes.count ?? 0,
    monthOwed: (deliveredRes.data ?? []).reduce((s, c) => s + Number(c.amount ?? 0), 0),
    monthDelivered: (deliveredRes.data ?? []).filter((c) => c.kind === "delivery").length,
    monthFailed: (deliveredRes.data ?? []).filter((c) => c.kind === "failed_delivery").length,
    avgAcceptMin,
  };
}
