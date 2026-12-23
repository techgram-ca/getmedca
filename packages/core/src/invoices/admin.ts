import type { ServiceClient } from "@getmed/db/service";
import type { PharmacyInvoiceRow } from "@getmed/db/types";
import { BUSINESS_ZONE } from "../format";
import { monthBounds, monthId } from "./summary";
import { withTax } from "./tax";

/** One pharmacy's month, as the billing screen needs it. */
export type AdminInvoiceRow = {
  pharmacyId: string;
  pharmacyName: string;
  /** Where a reminder would go. Null means there is nowhere to send one. */
  email: string | null;
  period: string;
  deliveredCount: number;
  failedCount: number;
  /** The delivery charges, before tax — which is what the months view sums. */
  subtotal: number;
  tax: number;
  /** Subtotal plus tax: what is owed, and what a payment is measured against. */
  total: number;
  paidAt: string | null;
  paymentNote: string | null;
  amountPaid: number | null;
  reminderCount: number;
  reminderLastSentAt: string | null;
  /**
   * The month is over, so the figure is final. An open month is shown but
   * never chased — asking for money that is still accruing invites a
   * payment that is wrong by the time it arrives.
   */
  closed: boolean;
};

export type AdminInvoiceTotals = {
  billed: number;
  paid: number;
  outstanding: number;
  pharmacies: number;
  unpaidPharmacies: number;
};

/** True once the calendar month has ended, so nothing more can be charged to it. */
export function isClosedMonth(period: string, now = new Date()): boolean {
  const bounds = monthBounds(period);
  return bounds ? now.getTime() >= bounds.end.getTime() : false;
}

export function monthLabel(period: string): string {
  const bounds = monthBounds(period);
  if (!bounds) return period;
  // In the zone the bounds are drawn in. They used to start at midnight
  // UTC, where reading them back as UTC was the only thing that worked;
  // they now start at local midnight, so this has to follow.
  return bounds.start.toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: BUSINESS_ZONE });
}

/**
 * Every month that has been billed at all, newest first.
 *
 * From the periods view, which is one row per month. Reading the months out
 * of the per-pharmacy view instead would be one row per pharmacy per month,
 * and enough pharmacies push that past the PostgREST row cap — which drops
 * the oldest months off the picker and says nothing about it.
 */
export async function listBilledMonths(db: ServiceClient): Promise<string[]> {
  const { data, error } = await db.from("pharmacy_invoice_periods").select("period");
  if (error) throw error;
  const months = new Set((data ?? []).map((r) => r.period));
  // The current month belongs on the list even before its first delivery, or
  // the screen looks broken on the 1st.
  months.add(monthId());
  return [...months].sort().reverse();
}

export function summarise(rows: AdminInvoiceRow[]): AdminInvoiceTotals {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const billed = rows.reduce((s, r) => s + r.total, 0);
  // What was actually settled, not what was owed: a month marked paid at
  // $400 that has since grown to $430 is $30 outstanding, and reporting it
  // as fully paid is how $30 goes missing.
  const paid = rows.reduce((s, r) => (r.paidAt ? s + (r.amountPaid ?? r.total) : s), 0);
  return {
    billed: round2(billed),
    paid: round2(paid),
    outstanding: round2(billed - paid),
    pharmacies: rows.length,
    unpaidPharmacies: rows.filter((r) => !r.paidAt && r.total > 0).length,
  };
}

/**
 * The billing run for one month: every pharmacy that was charged anything,
 * with whatever an admin has recorded against it.
 *
 * Three bounded queries rather than one per pharmacy. Building each invoice
 * separately would be a query per pharmacy per month, which is the shape
 * that turns a month-end screen into a timeout.
 */
export async function listAdminInvoices(db: ServiceClient, period: string): Promise<AdminInvoiceRow[]> {
  if (!monthBounds(period)) return [];

  const [months, settlements] = await Promise.all([
    db.from("pharmacy_invoice_months").select("*").eq("period", period),
    db.from("pharmacy_invoices").select("*").eq("period", period),
  ]);
  if (months.error) throw months.error;
  if (settlements.error) throw settlements.error;

  const rows = months.data ?? [];
  const ids = [...new Set(rows.map((r) => r.pharmacy_id))];
  const { data: pharmacies, error: pharmErr } = ids.length
    ? await db.from("pharmacies").select("id, name, email").in("id", ids)
    : { data: [], error: null };
  if (pharmErr) throw pharmErr;

  const byId = new Map((pharmacies ?? []).map((p) => [p.id, p]));
  const settled = new Map((settlements.data ?? []).map((s) => [s.pharmacy_id, s]));
  const closed = isClosedMonth(period);

  return rows
    .map((r) => {
      const s = settled.get(r.pharmacy_id);
      return {
        pharmacyId: r.pharmacy_id,
        pharmacyName: byId.get(r.pharmacy_id)?.name ?? "Unknown pharmacy",
        email: byId.get(r.pharmacy_id)?.email ?? null,
        period: r.period,
        deliveredCount: r.delivered_count,
        failedCount: r.failed_count,
        // The view sums order_charges, which are net of tax by definition.
        ...withTax(Number(r.total)),
        paidAt: s?.paid_at ?? null,
        paymentNote: s?.payment_note ?? null,
        amountPaid: s?.amount_paid != null ? Number(s.amount_paid) : null,
        reminderCount: s?.reminder_count ?? 0,
        reminderLastSentAt: s?.reminder_last_sent_at ?? null,
        closed,
      } satisfies AdminInvoiceRow;
    })
    .sort((a, b) => b.total - a.total || a.pharmacyName.localeCompare(b.pharmacyName));
}

/**
 * Records that a month was paid.
 *
 * `amount` is written down rather than recomputed later because the charges
 * underneath it can still change: a failed attempt from the 30th can be
 * billed on the 2nd, after the cheque cleared.
 */
export async function markInvoicePaid(
  db: ServiceClient,
  input: { pharmacyId: string; period: string; amount: number; note?: string | null; adminUserId?: string | null },
): Promise<PharmacyInvoiceRow> {
  const { data, error } = await db
    .from("pharmacy_invoices")
    .upsert(
      {
        pharmacy_id: input.pharmacyId,
        period: input.period,
        paid_at: new Date().toISOString(),
        paid_by: input.adminUserId ?? null,
        payment_note: input.note?.trim() || null,
        amount_paid: input.amount,
      },
      { onConflict: "pharmacy_id,period" },
    )
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

/** Undoes a mark. The reminder history is deliberately left alone. */
export async function markInvoiceUnpaid(db: ServiceClient, pharmacyId: string, period: string): Promise<void> {
  const { error } = await db
    .from("pharmacy_invoices")
    .update({ paid_at: null, paid_by: null, amount_paid: null, payment_note: null })
    .eq("pharmacy_id", pharmacyId)
    .eq("period", period);
  if (error) throw error;
}

export type ReminderResult =
  | { ok: true; to: string }
  | { ok: false; pharmacyName: string; reason: "no-email" | "already-paid" | "nothing-owed" | "send-failed"; detail?: string };

export function reminderSubject(period: string): string {
  return `GetMed delivery invoice — ${monthLabel(period)}`;
}

/**
 * The reminder itself.
 *
 * Plain, short, and it states the figure. A chaser that makes somebody log
 * in to find out what they owe is a chaser that gets left for later.
 */
export function reminderBody(input: {
  pharmacyName: string;
  period: string;
  total: string;
  deliveredCount: number;
  failedCount: number;
  invoiceUrl: string;
  previousReminders: number;
}): string {
  const lines = [
    `Hello ${input.pharmacyName},`,
    "",
    input.previousReminders > 0
      ? `A reminder that your GetMed delivery invoice for ${monthLabel(input.period)} is still outstanding.`
      : `Your GetMed delivery invoice for ${monthLabel(input.period)} is ready.`,
    "",
    `Amount due: ${input.total}`,
    `Deliveries: ${input.deliveredCount}`,
  ];
  if (input.failedCount > 0) {
    lines.push(`Failed attempts billed: ${input.failedCount}`);
  }
  lines.push(
    "",
    `The full breakdown, every order on it, and a PDF are here:`,
    input.invoiceUrl,
    "",
    "If you have already paid, or something on the invoice does not look right, just reply to this email.",
    "",
    "Thank you,",
    "GetMed",
  );
  return lines.join("\n");
}

/**
 * Sends one pharmacy its reminder and records that it was sent.
 *
 * Refuses the three cases that would embarrass: no address to send to, a
 * month already marked paid, and a month with nothing owed. The send is
 * recorded only when it succeeded, so a failed send does not look like a
 * pharmacy that has been chased.
 */
export async function sendInvoiceReminder(
  db: ServiceClient,
  row: AdminInvoiceRow,
  deps: {
    sendEmail: (to: string, subject: string, text: string) => Promise<void>;
    invoiceUrl: (period: string) => string;
    formatCurrency: (n: number) => string;
  },
): Promise<ReminderResult> {
  if (row.paidAt) return { ok: false, pharmacyName: row.pharmacyName, reason: "already-paid" };
  if (row.total <= 0) return { ok: false, pharmacyName: row.pharmacyName, reason: "nothing-owed" };
  if (!row.email) return { ok: false, pharmacyName: row.pharmacyName, reason: "no-email" };

  try {
    await deps.sendEmail(
      row.email,
      reminderSubject(row.period),
      reminderBody({
        pharmacyName: row.pharmacyName,
        period: row.period,
        total: deps.formatCurrency(row.total),
        deliveredCount: row.deliveredCount,
        failedCount: row.failedCount,
        invoiceUrl: deps.invoiceUrl(row.period),
        previousReminders: row.reminderCount,
      }),
    );
  } catch (err) {
    return {
      ok: false,
      pharmacyName: row.pharmacyName,
      reason: "send-failed",
      detail: err instanceof Error ? err.message : undefined,
    };
  }

  const { error } = await db
    .from("pharmacy_invoices")
    .upsert(
      {
        pharmacy_id: row.pharmacyId,
        period: row.period,
        reminder_count: row.reminderCount + 1,
        reminder_last_sent_at: new Date().toISOString(),
        reminder_last_to: row.email,
      },
      { onConflict: "pharmacy_id,period" },
    );
  // The mail is already gone. Losing the record of it is worth a log, not a
  // reported failure that would have somebody send it a second time.
  if (error) console.error("[invoices] reminder sent but not recorded", error.message);

  return { ok: true, to: row.email };
}
