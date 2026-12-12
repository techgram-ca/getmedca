"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@getmed/core/auth";
import { formatCurrency } from "@getmed/core/format";
import {
  listAdminInvoices, markInvoicePaid, markInvoiceUnpaid, sendInvoiceReminder,
  type ReminderResult,
} from "@getmed/core/invoices";
import { sendEmail } from "@getmed/core/notifications";

export type InvoiceActionState = { ok: boolean; error?: string; message?: string };

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month");

const paidSchema = z.object({
  pharmacyId: z.string().uuid(),
  period: periodSchema,
  amount: z.number().min(0),
  note: z.string().trim().max(200).optional(),
});

export async function markPaid(input: unknown): Promise<InvoiceActionState> {
  try {
    const d = paidSchema.parse(input);
    const { db, session } = await requireAdmin();
    await markInvoicePaid(db, {
      pharmacyId: d.pharmacyId,
      period: d.period,
      amount: d.amount,
      note: d.note,
      adminUserId: session.userId,
    });
    revalidatePath("/invoices");
    return { ok: true, message: "Marked paid" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not mark it paid" };
  }
}

export async function markUnpaid(pharmacyId: string, period: string): Promise<InvoiceActionState> {
  try {
    const d = z.object({ pharmacyId: z.string().uuid(), period: periodSchema }).parse({ pharmacyId, period });
    const { db } = await requireAdmin();
    await markInvoiceUnpaid(db, d.pharmacyId, d.period);
    revalidatePath("/invoices");
    return { ok: true, message: "No longer marked paid" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not undo it" };
  }
}

export type RemindSummary = {
  ok: boolean;
  sent: number;
  failures: { pharmacyName: string; reason: string }[];
  error?: string;
};

const REASONS: Record<string, string> = {
  "no-email": "no email address on file",
  "already-paid": "already marked paid",
  "nothing-owed": "nothing owed this month",
  "send-failed": "the email would not send",
};

/** Matches the outreach sender: enough for a month-end run, sent one at a time. */
const MAX_PER_BATCH = 50;

/**
 * Chases one pharmacy, or every unpaid one in the month.
 *
 * The rows are re-read here rather than taken from the browser: the amount
 * that goes in an email, and the fact that somebody still owes it, are not
 * things to accept from a form post. A row that was paid between the page
 * loading and the button being pressed is skipped rather than chased.
 *
 * Sent one at a time, like the outreach mailer, so a provider rate limit
 * does not turn half a billing run into bounces. Each send is recorded as it
 * goes, so a run that is cut short leaves an accurate history behind it.
 */
export async function sendReminders(period: string, pharmacyIds?: string[]): Promise<RemindSummary> {
  try {
    const d = z
      .object({ period: periodSchema, pharmacyIds: z.array(z.string().uuid()).max(MAX_PER_BATCH).optional() })
      .parse({ period, pharmacyIds });
    const { db } = await requireAdmin();

    const all = await listAdminInvoices(db, d.period);
    const wanted = d.pharmacyIds?.length ? all.filter((r) => d.pharmacyIds!.includes(r.pharmacyId)) : all;
    const targets = wanted.filter((r) => !r.paidAt && r.total > 0);
    if (targets.length > MAX_PER_BATCH) {
      return { ok: false, sent: 0, failures: [], error: `Send at most ${MAX_PER_BATCH} at a time — this would have been ${targets.length}.` };
    }

    const base = process.env.NEXT_PUBLIC_PHARMACY_URL ?? "https://pharmacy.getmed.ca";
    const results: ReminderResult[] = [];
    for (const row of targets) {
      results.push(
        await sendInvoiceReminder(db, row, {
          sendEmail,
          invoiceUrl: (p) => `${base}/invoices/${p}`,
          formatCurrency,
        }),
      );
    }

    revalidatePath("/invoices");
    return {
      ok: true,
      sent: results.filter((r) => r.ok).length,
      failures: results
        .filter((r): r is Extract<ReminderResult, { ok: false }> => !r.ok)
        .map((r) => ({ pharmacyName: r.pharmacyName, reason: REASONS[r.reason] ?? r.reason })),
    };
  } catch (e) {
    return { ok: false, sent: 0, failures: [], error: e instanceof Error ? e.message : "Could not send" };
  }
}
