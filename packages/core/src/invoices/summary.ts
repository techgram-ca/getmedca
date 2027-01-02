import type { ServiceClient } from "@getmed/db/service";
import type { DeliveryZone, OrderChargeKind, OrderSource } from "@getmed/db/types";
import { BUSINESS_ZONE, businessDay, slugify, zonedInstant } from "../format";
import { DELIVERY_ZONES, zoneLabel } from "../pricing";
import { getPlatformSettings } from "../settings";
import { withTax } from "./tax";

export type InvoiceLine = {
  orderId: string;
  /** When the charge was raised — the delivery, or the attempt that failed. */
  deliveredAt: string;
  fee: number;
  type: DeliveryZone | null;
  kind: OrderChargeKind;
  /** Which trip this line bills. 1 unless the order was sent out again. */
  attempt: number;
  /**
   * Who raised the order. `staff` is one GetMed entered on the pharmacy's
   * behalf, at a price it never quoted on, so the invoice has to say so —
   * a line a pharmacy cannot account for is the start of a dispute.
   */
  source: OrderSource;
};

/** One row per delivery type used in the period. */
export type InvoiceBreakdownRow = {
  type: DeliveryZone | "uncategorised" | "failed";
  label: string;
  count: number;
  subtotal: number;
  /** Price per delivery when every order of this type was charged the same. */
  unitPrice: number | null;
};

export type InvoiceSummary = {
  id: string; // YYYY-MM
  pharmacyId: string;
  pharmacyName: string;
  periodStart: string;
  periodEnd: string;
  deliveredCount: number;
  /** Attempts that failed and were billed. Zero when none, or when the rate is 0%. */
  failedCount: number;
  /** The delivery charges themselves, before tax. */
  subtotal: number;
  /** HST on the subtotal. */
  tax: number;
  /** What the pharmacy owes: subtotal plus tax. */
  total: number;
  /** Shown on the invoice so a pharmacy can claim the tax back. Null until an admin sets it. */
  hstNumber: string | null;
  breakdown: InvoiceBreakdownRow[];
  lines: InvoiceLine[];
};

/**
 * The month, as the business lives it.
 *
 * In UTC, December begins at seven in the evening on the 30th of November
 * here — so every delivery in the last five hours of a month was billed to
 * the next one, and the invoice printed its own period as starting a day
 * early. Both of those are the same mistake, fixed in one place.
 */
export function monthBounds(id: string): { start: Date; end: Date } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(id);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  if (mo < 0 || mo > 11) return null;
  return { start: zonedInstant(y, mo, 1), end: zonedInstant(y, mo + 1, 1) };
}

/** Which invoice an instant belongs to — by the local calendar, not UTC. */
export function monthId(d = new Date()): string {
  return businessDay(d).slice(0, 7);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Group delivered orders by delivery type. Orders delivered before delivery
 * types existed have no type and are reported separately rather than being
 * folded into a tier they were never priced at.
 */
export function buildBreakdown(lines: InvoiceLine[]): InvoiceBreakdownRow[] {
  const order: (DeliveryZone | "uncategorised")[] = [...DELIVERY_ZONES.map((t) => t.id), "uncategorised"];
  const groups = new Map<DeliveryZone | "uncategorised", InvoiceLine[]>();
  // Failed attempts are billed at a different rate from completed deliveries,
  // so they get their own row rather than distorting a delivery tier's unit price.
  const failed = lines.filter((l) => l.kind === "failed_delivery");
  for (const line of lines.filter((l) => l.kind !== "failed_delivery")) {
    const key = line.type ?? "uncategorised";
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  const rows: InvoiceBreakdownRow[] = order
    .filter((key) => groups.has(key))
    .map((key) => {
      const group = groups.get(key)!;
      const fees = new Set(group.map((r) => r.fee));
      return {
        type: key,
        label: key === "uncategorised" ? "Uncategorised" : zoneLabel(key),
        count: group.length,
        subtotal: round2(group.reduce((sum, r) => sum + r.fee, 0)),
        unitPrice: fees.size === 1 ? [...fees][0]! : null,
      };
    });
  if (failed.length) {
    const fees = new Set(failed.map((r) => r.fee));
    rows.push({
      type: "failed",
      label: "Failed delivery attempts",
      count: failed.length,
      subtotal: round2(failed.reduce((sum, r) => sum + r.fee, 0)),
      unitPrice: fees.size === 1 ? [...fees][0]! : null,
    });
  }
  return rows;
}

/**
 * A pharmacy's monthly invoice: only DELIVERED orders are billable, each at
 * the price snapshotted when the admin set its delivery type.
 */
export async function buildInvoice(db: ServiceClient, pharmacyId: string, id: string): Promise<InvoiceSummary | null> {
  const bounds = monthBounds(id);
  if (!bounds) return null;
  const [{ data: pharmacy }, settings] = await Promise.all([
    db.from("pharmacies").select("id, name").eq("id", pharmacyId).maybeSingle(),
    getPlatformSettings(db),
  ]);
  if (!pharmacy) return null;

  // Billed from order_charges, not from the orders themselves: an order retried
  // after a failed attempt is charged once per trip.
  const { data: charges } = await db
    .from("order_charges")
    .select("order_id, kind, amount, delivery_type, attempt, created_at")
    .eq("pharmacy_id", pharmacyId)
    .gte("created_at", bounds.start.toISOString())
    .lt("created_at", bounds.end.toISOString())
    .order("created_at", { ascending: true });

  // One lookup for the whole month rather than one per line: the charge
  // table does not carry the source, and a query per charge is the shape
  // that falls over on a busy pharmacy's invoice.
  const orderIds = [...new Set((charges ?? []).map((c) => c.order_id))];
  const { data: sources } = orderIds.length
    ? await db.from("orders").select("id, source").in("id", orderIds)
    : { data: [] };
  const sourceById = new Map((sources ?? []).map((o) => [o.id, o.source]));

  const lines: InvoiceLine[] = (charges ?? []).map((c) => ({
    orderId: c.order_id,
    deliveredAt: c.created_at,
    fee: Number(c.amount),
    type: c.delivery_type,
    kind: c.kind,
    attempt: c.attempt,
    source: sourceById.get(c.order_id) ?? "online",
  }));

  return {
    id,
    pharmacyId,
    pharmacyName: pharmacy.name ?? "Pharmacy",
    periodStart: bounds.start.toISOString(),
    periodEnd: new Date(bounds.end.getTime() - 1).toISOString(),
    deliveredCount: lines.filter((l) => l.kind === "delivery").length,
    failedCount: lines.filter((l) => l.kind === "failed_delivery").length,
    ...withTax(lines.reduce((s, l) => s + l.fee, 0)),
    hstNumber: settings.hst_number,
    breakdown: buildBreakdown(lines),
    lines,
  };
}

/** List of months (newest first) since the pharmacy's first billable event. */
export async function listInvoiceMonths(db: ServiceClient, pharmacyId: string): Promise<InvoiceSummary[]> {
  const { data: first } = await db
    .from("order_charges")
    .select("created_at")
    .eq("pharmacy_id", pharmacyId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const start = first?.created_at ? new Date(first.created_at) : new Date();
  const months: string[] = [];
  // Walked by calendar month in the business's own zone, so the first
  // month is the one the first charge was raised in here, and the last is
  // the one we are in here — not whichever month it happens to be in UTC.
  const [firstYear, firstMonth] = monthId(start).split("-").map(Number) as [number, number];
  const current = monthId();
  let y = firstYear;
  let mo = firstMonth - 1;
  for (let i = 0; i < 36; i += 1) {
    const id = `${y}-${String(mo + 1).padStart(2, "0")}`;
    months.push(id);
    if (id >= current) break;
    mo += 1;
    if (mo > 11) { mo = 0; y += 1; }
  }
  const out: InvoiceSummary[] = [];
  for (const m of months.reverse()) {
    const inv = await buildInvoice(db, pharmacyId, m);
    if (inv) out.push(inv);
  }
  return out;
}

/**
 * What the downloaded PDF is called.
 *
 * It used to be the period alone, so an admin working through a month's
 * unpaid invoices collected a downloads folder full of files with the same
 * name, distinguishable only by the number the browser appended. The
 * pharmacy is the thing that tells them apart, so it leads.
 *
 * The month is short and the year is in full — "dec-2026" sorts badly but
 * reads at a glance, which is what a filename is for. The pharmacy's name
 * goes through the same slug rules as its public URL, so anything the
 * filesystem would object to is already gone.
 */
export function invoiceFileName(inv: Pick<InvoiceSummary, "id" | "pharmacyName">): string {
  const bounds = monthBounds(inv.id);
  const month = bounds
    ? bounds.start.toLocaleDateString("en-CA", { month: "short", timeZone: BUSINESS_ZONE }).toLowerCase()
    : "";
  const year = inv.id.slice(0, 4);
  const name = slugify(inv.pharmacyName);
  return [name || "invoice", month, year].filter(Boolean).join("-") + ".pdf";
}
