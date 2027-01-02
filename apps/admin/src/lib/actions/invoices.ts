"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@getmed/core/auth";
import { formatCurrency } from "@getmed/core/format";
import {
  buildInvoice, invoiceFileName, listAdminInvoices, markInvoicePaid, markInvoiceUnpaid,
  reminderFacts, reminderPlaceholders, renderInvoicePdf, renderReminder, sendInvoiceReminder,
  DEFAULT_REMINDER_SUBJECT, DEFAULT_REMINDER_BODY,
  type AdminInvoiceRow, type Placeholder, type ReminderResult,
} from "@getmed/core/invoices";
import { getPlatformSettings } from "@getmed/core/settings";
import { sendHtmlEmail, smtpConfigFromEnv, type EmailAttachment } from "@getmed/core/notifications";

export type InvoiceActionState = { ok: boolean; error?: string; message?: string };

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month");

const paidSchema = z.object({
  pharmacyId: z.string().uuid(),
  period: periodSchema,
  amount: z.number().min(0),
  note: z.string().trim().max(200).optional(),
});

/**
 * A readable sentence out of whatever was thrown.
 *
 * A ZodError's `message` is a JSON dump of its issues, and it reached the
 * reminder dialog verbatim — a wall of `"code": "invalid_format"` where an
 * admin expected to be told what was wrong. Same shape as the other admin
 * actions use.
 */
const reason = (e: unknown, fallback: string): string =>
  e instanceof z.ZodError ? (e.issues[0]?.message ?? fallback) : e instanceof Error ? e.message : fallback;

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
    return { ok: false, error: reason(e, "Could not mark it paid") };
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
    return { ok: false, error: reason(e, "Could not undo it") };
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
const PHARMACY_BASE = () => process.env.NEXT_PUBLIC_PHARMACY_URL ?? "https://pharmacy.getmed.ca";

const urlDeps = () => ({
  invoiceUrl: (p: string) => `${PHARMACY_BASE()}/invoices/${p}`,
  formatCurrency,
});

async function savedTemplate(db: Parameters<typeof getPlatformSettings>[0]) {
  const s = await getPlatformSettings(db);
  const row = s as unknown as { invoice_reminder_subject?: string | null; invoice_reminder_body?: string | null };
  return {
    subject: row.invoice_reminder_subject?.trim() || DEFAULT_REMINDER_SUBJECT,
    body: row.invoice_reminder_body?.trim() || DEFAULT_REMINDER_BODY,
  };
}

export type ReminderTemplate = { subject: string; body: string };

/** What the template editor opens on. */
export async function loadReminderTemplate(): Promise<ReminderTemplate & { placeholders: Placeholder[] }> {
  const { db } = await requireAdmin();
  const tpl = await savedTemplate(db);
  return {
    ...tpl,
    placeholders: reminderPlaceholders({
      pharmacyName: "Pharmasave Erin Creek Pharmacy",
      amountDue: formatCurrency(103.09),
      totalDeliveries: 8,
      failedCount: 1,
      billMonth: "December",
      billYear: "2026",
      invoiceLink: `${PHARMACY_BASE()}/invoices/2026-12`,
    }),
  };
}

const templateSchema = z.object({
  subject: z.string().trim().min(1, "The subject cannot be empty").max(200),
  body: z.string().trim().min(1, "The email cannot be empty").max(8000),
});

/** Saves the default. This is the only write; editing one send does not. */
export async function saveReminderTemplate(input: unknown): Promise<InvoiceActionState> {
  try {
    const d = templateSchema.parse(input);
    const { db } = await requireAdmin();
    const { error } = await db
      .from("platform_settings")
      .update({ invoice_reminder_subject: d.subject, invoice_reminder_body: d.body })
      .eq("id", 1);
    if (error) throw new Error(error.message);
    revalidatePath("/invoices");
    return { ok: true, message: "Template saved" };
  } catch (e) {
    return { ok: false, error: reason(e, "Could not save the template") };
  }
}

export type ReminderDraft =
  | { ok: true; to: string; subject: string; body: string; missing: string[]; pharmacyName: string }
  | { ok: false; error: string };

/**
 * The email for one pharmacy, rendered and ready to be reworded.
 *
 * Read from the database rather than from the row the browser is holding:
 * the figure in a chaser is not something to take from a form post, and a
 * pharmacy that paid while the page sat open should not be chased at all.
 */
export async function draftReminder(period: string, pharmacyId: string): Promise<ReminderDraft> {
  try {
    const d = z.object({ period: periodSchema, pharmacyId: z.string().uuid() }).parse({ period, pharmacyId });
    const { db } = await requireAdmin();
    const row = (await listAdminInvoices(db, d.period)).find((r) => r.pharmacyId === d.pharmacyId);
    if (!row) return { ok: false, error: "That pharmacy has no invoice for this month." };
    if (row.paidAt) return { ok: false, error: `${row.pharmacyName} is already marked paid for this month.` };
    if (row.total <= 0) return { ok: false, error: `${row.pharmacyName} owes nothing this month.` };
    if (!row.email) return { ok: false, error: `${row.pharmacyName} has no email address on file.` };

    const rendered = renderReminder(await savedTemplate(db), reminderFacts(row, urlDeps()));
    return {
      ok: true,
      to: row.email,
      subject: rendered.subject,
      body: rendered.body,
      missing: rendered.missing,
      pharmacyName: row.pharmacyName,
    };
  } catch (e) {
    return { ok: false, error: reason(e, "Could not prepare the email") };
  }
}

/** Where the mail leaves from, and how. Mirrors outreach, same mailbox. */
function transport() {
  const smtp = smtpConfigFromEnv();
  return {
    smtp,
    from: process.env.INVOICE_FROM_EMAIL ?? process.env.OUTREACH_FROM_EMAIL ?? undefined,
    replyTo: process.env.INVOICE_REPLY_TO_EMAIL ?? process.env.OUTREACH_REPLY_TO_EMAIL ?? undefined,
  };
}

function attachmentFor(db: Parameters<typeof buildInvoice>[0], row: AdminInvoiceRow) {
  return async (): Promise<EmailAttachment | null> => {
    const inv = await buildInvoice(db, row.pharmacyId, row.period);
    if (!inv) return null;
    const bytes = await renderInvoicePdf(inv);
    return { filename: invoiceFileName(inv), content: new Uint8Array(bytes), contentType: "application/pdf" };
  };
}

const sendOneSchema = z.object({
  period: periodSchema,
  pharmacyId: z.string().uuid(),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20000),
  attachPdf: z.boolean(),
});

/**
 * Chases one pharmacy with the words an admin just approved.
 *
 * The subject and body come from the dialog, because rewording one chaser
 * is the entire reason that dialog exists. Everything else — who it goes
 * to, whether they still owe it — is read here, so an edited email cannot
 * be aimed somewhere it was not drafted for.
 */
export async function sendOneReminder(input: unknown): Promise<RemindSummary> {
  try {
    const d = sendOneSchema.parse(input);
    const { db } = await requireAdmin();
    const row = (await listAdminInvoices(db, d.period)).find((r) => r.pharmacyId === d.pharmacyId);
    if (!row) return { ok: false, sent: 0, failures: [], error: "That pharmacy has no invoice for this month." };

    const r = await sendInvoiceReminder(
      db,
      row,
      { subject: d.subject, body: d.body },
      {
        sendEmail: sendHtmlEmail,
        ...transport(),
        attachment: d.attachPdf ? attachmentFor(db, row) : undefined,
      },
    );
    revalidatePath("/invoices");
    return r.ok
      ? { ok: true, sent: 1, failures: [] }
      : { ok: true, sent: 0, failures: [{ pharmacyName: r.pharmacyName, reason: REASONS[r.reason] ?? r.reason }] };
  } catch (e) {
    return { ok: false, sent: 0, failures: [], error: reason(e, "Could not send") };
  }
}

/**
 * Chases every unpaid pharmacy in the month, with the saved template.
 *
 * No editing here, deliberately: a month-end run is one decision about
 * many pharmacies, and a run that paused on each to be reworded is a run
 * nobody finishes.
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
export async function sendReminders(
  period: string,
  pharmacyIds?: string[],
  attachPdf = true,
): Promise<RemindSummary> {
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

    const tpl = await savedTemplate(db);
    const deps = urlDeps();
    const post = transport();
    const results: ReminderResult[] = [];
    for (const row of targets) {
      const rendered = renderReminder(tpl, reminderFacts(row, deps));
      results.push(
        await sendInvoiceReminder(db, row, rendered, {
          sendEmail: sendHtmlEmail,
          ...post,
          attachment: attachPdf ? attachmentFor(db, row) : undefined,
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
    return { ok: false, sent: 0, failures: [], error: reason(e, "Could not send") };
  }
}
