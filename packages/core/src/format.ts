/** Short human-friendly order reference (first 8 chars of the UUID, upper-cased). */
export function shortId(id: string): string {
  return id.replace(/-/g, "").slice(0, 8).toUpperCase();
}

export function formatCurrency(amount: number | null | undefined): string {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(amount ?? 0);
}

/** The business time zone. Every day boundary on every screen uses it. */
export const BUSINESS_ZONE = "America/Toronto";

export function formatDate(value: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = {}): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Toronto",
    ...opts,
  }).format(d);
}

/**
 * A day, with no time and no time zone applied to it.
 *
 * A date column comes back as "1993-07-04", which `new Date()` reads as
 * midnight UTC — and midnight UTC is the evening of the 3rd in Toronto. Sent
 * through a zone-aware formatter, a date of birth silently becomes the day
 * before, which nobody notices until a pharmacist is checking it against a
 * prescription.
 *
 * So a plain YYYY-MM-DD is formatted as the three numbers it is, never as an
 * instant. Anything else — a timestamp — still goes through the business
 * zone, because for those the zone is the whole point.
 */
export function formatDateOnly(value: string | Date | null | undefined): string {
  if (!value) return "—";
  if (typeof value === "string") {
    const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (plain) {
      return new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(Date.UTC(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3]))),
      );
    }
  }
  const d = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeZone: BUSINESS_ZONE }).format(d);
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters == null) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "—";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return `${h} h ${mins % 60} min`;
}

/** Normalise a Canadian phone number to E.164 (+1XXXXXXXXXX). Returns null when invalid. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

/**
 * The ten digits of a stored number, for putting back in a form field.
 *
 * Storage is +1XXXXXXXXXX; a field shows XXXXXXXXXX. Without this, loading a
 * saved number into a digits-only input either shows the country code as
 * part of the number or has it trimmed off by the length cap, and the person
 * editing is left correcting something they did not type.
 *
 * Anything that is not a Canadian mobile comes back as its digits, so a form
 * never silently empties a field it cannot parse.
 */
export function nationalDigits(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
  return digits;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `•••-•••-${digits.slice(-4)}`;
}

export function timeAgo(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  const diff = Math.max(0, Date.now() - d.getTime());
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.floor(hrs / 24);
  return `${days} d ago`;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/**
 * A pharmacy's public URL slug: its name followed by its postal code.
 *
 * Chains repeat a name in every city they are in, so the name alone collides —
 * three Toronto branches of the same chain all wanted `/p/shoppers-drug-mart`
 * and the loser got four characters of its UUID bolted on, which tells a
 * patient nothing. A postal code is unique to the address, so it both breaks
 * the tie and says which branch this is.
 *
 * Takes the full code when there is one, the forward sortation area when only
 * that parses, and nothing when the pharmacy has no usable postal code — a
 * name-only slug beats one ending in a stray fragment of an address.
 */
export function pharmacySlug(name: string, postalCode: string | null | undefined): string {
  const base = slugify(name).slice(0, 50).replace(/-+$/, "");
  const cleaned = (postalCode ?? "").replace(/[^a-z0-9]/gi, "").toLowerCase();
  const suffix = /^[a-z]\d[a-z]\d[a-z]\d$/.test(cleaned)
    ? cleaned
    : /^[a-z]\d[a-z]$/.test(cleaned.slice(0, 3))
      ? cleaned.slice(0, 3)
      : "";
  if (!base) return suffix;
  return suffix ? `${base}-${suffix}` : base;
}

export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  accepted: "Accepted",
  ready_for_delivery: "Ready for delivery",
  assigned: "Driver assigned",
  picked_up: "Picked up",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  failed: "Delivery failed",
  rejected: "Rejected",
  cancelled: "Cancelled",
  timed_out: "Timed out",
};

/**
 * What kind of order this is, in words.
 *
 * One place, because it was a `=== "transfer" ? … : …` in eight of them and
 * every one of those would have called an over-the-counter order a new
 * prescription.
 */
export function orderTypeLabel(type: string | null | undefined): string {
  if (type === "transfer") return "Prescription transfer";
  if (type === "otc") return "Over the counter";
  return "New prescription";
}

/** The same thing where there is room for two words. */
export function orderTypeShort(type: string | null | undefined): string {
  if (type === "transfer") return "Transfer";
  if (type === "otc") return "OTC";
  return "New Rx";
}

export function statusLabel(status: string): string {
  return ORDER_STATUS_LABELS[status] ?? status;
}

// ---------------------------------------------------------------------
// Date windows for list pages
// ---------------------------------------------------------------------

/**
 * Today, as the business reckons it, in `YYYY-MM-DD`.
 *
 * Not the server's today. These run on machines in UTC, where the day rolls
 * over at seven in the evening here — so a dispatcher opening the board
 * after dinner was shown tomorrow, empty, and a delivery completed that
 * evening was filed under the next day.
 *
 * `en-CA` is the locale that formats a date as `YYYY-MM-DD`, which is the
 * shape the board and the database both speak.
 */
export function businessDay(d: Date = new Date(), timeZone: string = BUSINESS_ZONE): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/**
 * How far ahead of UTC the zone is, in minutes, at a given instant.
 *
 * Read from Intl rather than carried as a constant, because the answer
 * changes twice a year: Toronto is 300 minutes behind UTC in January and
 * 240 in July, and a figure hard-coded from either one is wrong for half
 * the year.
 */
function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((x) => x.type === type)?.value);
  // Midnight comes back as hour 24 in some runtimes.
  const asIfUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return (asIfUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000;
}

/**
 * The instant at which a wall-clock time begins in the business's own zone.
 *
 * `new Date(Date.UTC(2026, 11, 1))` is midnight in London, which is seven in
 * the evening on the 30th of November here. Used to bound a month, that
 * silently moves the last five hours of every month into the next one's
 * invoice, and prints the period as starting the day before it does.
 *
 * Applied twice because the offset itself depends on the answer: the guess
 * is corrected with the offset in force at the guess, and that correction
 * can cross a daylight-saving boundary.
 */
export function zonedInstant(
  y: number, month: number, day: number, hour = 0, minute = 0, timeZone: string = BUSINESS_ZONE,
): Date {
  const wall = Date.UTC(y, month, day, hour, minute);
  let utc = wall - zoneOffsetMinutes(new Date(wall), timeZone) * 60000;
  utc = wall - zoneOffsetMinutes(new Date(utc), timeZone) * 60000;
  return new Date(utc);
}

/**
 * The year it is here — for a copyright line, which is the only place a bare
 * year appears. The server's year turns over five hours early, so on New
 * Year's Eve every footer announced the next year over dinner.
 */
export function businessYear(d: Date = new Date()): string {
  return businessDay(d).slice(0, 4);
}

/** The day `days` either side of a `YYYY-MM-DD`, staying a calendar day. */
export function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const moved = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

/**
 * The instant a `YYYY-MM-DD` begins here.
 *
 * Not `new Date("2026-12-18T00:00:00")`, which is midnight on whichever
 * machine reads it: UTC on a server, the visitor's own zone in a browser.
 * The same page would then load one window on the server and filter it
 * against a different one in the browser, and the two disagreed for five
 * hours every evening.
 */
export function startOfBusinessDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return zonedInstant(y!, (m ?? 1) - 1, d ?? 1);
}

/** How many days a list page loads before the user asks for more. */
export const DEFAULT_WINDOW_DAYS = 5;

/**
 * The window a list page loads by default: today and the previous four days,
 * inclusive. Lists filter inside what is loaded, so this is the only thing that
 * decides how much comes back from the server.
 */
export function defaultDateWindow(days = DEFAULT_WINDOW_DAYS, now = new Date()): { from: string; to: string } {
  const to = businessDay(now);
  return { from: shiftDay(to, -(Math.max(days, 1) - 1)), to };
}

/** Start of a `YYYY-MM-DD` day and start of the day after it, as ISO strings. */
export function dayBounds(from: string, to: string): { startIso: string; endIso: string } {
  return {
    startIso: startOfBusinessDay(from).toISOString(),
    endIso: startOfBusinessDay(shiftDay(to, 1)).toISOString(),
  };
}

/** True when a timestamp falls on the given day, as the business reckons days. */
export function isOnLocalDay(iso: string | null | undefined, day: string): boolean {
  if (!iso) return false;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return false;
  return businessDay(at) === day;
}
