/**
 * The invoice chaser, as something an admin writes rather than something
 * a deploy changes.
 *
 * One template serves both paths. A month-end run sends it to everybody
 * unchanged; chasing one pharmacy opens the rendered result so it can be
 * reworded before it goes — a single awkward account is the whole reason
 * anyone wants to edit a chaser, and making that edit permanent would be
 * the wrong default.
 *
 * Placeholders are written in their finished form, `[amount-due]` rather
 * than a token, for the reason the outreach templates give: a template is
 * read by a person deciding whether it says the right thing, and a row of
 * opaque tokens cannot be read that way.
 */

export type ReminderFacts = {
  pharmacyName: string;
  /** Already formatted as money, because the template cannot do that itself. */
  amountDue: string;
  totalDeliveries: number;
  failedCount: number;
  /** "December", in the business's own timezone. */
  billMonth: string;
  billYear: string;
  invoiceLink: string;
};

export type Placeholder = { key: string; label: string; example: string };

/** Everything a template may use, in the order one is likely to want them. */
export function reminderPlaceholders(f: ReminderFacts): Placeholder[] {
  return [
    { key: "[pharmacy-name]", label: "Pharmacy name", example: f.pharmacyName },
    { key: "[amount-due]", label: "Amount due", example: f.amountDue },
    { key: "[total-deliveries]", label: "Total deliveries", example: String(f.totalDeliveries) },
    { key: "[failed-deliveries]", label: "Failed attempts billed", example: String(f.failedCount) },
    { key: "[bill-month]", label: "Bill month", example: f.billMonth },
    { key: "[bill-year]", label: "Bill year", example: f.billYear },
    { key: "[invoice-link]", label: "Link to the invoice", example: f.invoiceLink },
  ];
}

/** `[anything-here]`, so a misspelt placeholder can be spotted rather than sent. */
const PLACEHOLDER_PATTERN = /\[([a-z0-9][a-z0-9-]*)\]/gi;

export type Rendered = {
  subject: string;
  body: string;
  /**
   * Placeholders the template used and this could not fill: a typo, or one
   * that never existed. Reported rather than silently left in the text,
   * because `[amout-due]` reaching a pharmacy is worse than not sending.
   */
  missing: string[];
};

/**
 * Fills a template against one pharmacy's figures.
 *
 * Unknown placeholders are left exactly as written rather than blanked.
 * A blank reads as a missing amount — which is precisely the thing this
 * email exists to state — whereas the literal `[amout-due]` is obviously
 * a mistake to whoever is looking at the preview.
 */
export function renderReminder(
  template: { subject: string; body: string },
  facts: ReminderFacts,
): Rendered {
  const values = new Map(reminderPlaceholders(facts).map((p) => [p.key.toLowerCase(), p.example]));
  const missing = new Set<string>();

  const fill = (text: string) =>
    text.replace(PLACEHOLDER_PATTERN, (whole) => {
      const hit = values.get(whole.toLowerCase());
      if (hit === undefined) {
        missing.add(whole);
        return whole;
      }
      return hit;
    });

  return { subject: fill(template.subject), body: fill(template.body), missing: [...missing] };
}

/**
 * The wording that shipped, used when nothing has been saved.
 *
 * Kept here, beside the renderer, rather than in the action that sends:
 * migration 0072 seeds the settings row with this same text, and two
 * copies in two languages drift the first time one is edited. A database
 * restored from before that migration, or a settings row never written,
 * falls back to this rather than chasing a pharmacy with a blank email.
 */
export const DEFAULT_REMINDER_SUBJECT = "GetMed delivery invoice — [bill-month] [bill-year]";

export const DEFAULT_REMINDER_BODY = [
  "Hello [pharmacy-name],",
  "",
  "Your GetMed delivery invoice for [bill-month] [bill-year] is ready.",
  "",
  "Amount due: [amount-due]",
  "Deliveries: [total-deliveries]",
  "",
  "The full breakdown, every order on it, and a PDF are here:",
  "[invoice-link]",
  "",
  "If you have already paid, or something on the invoice does not look right, just reply to this email.",
  "",
  "Thank you,",
  "GetMed",
].join("\n");
