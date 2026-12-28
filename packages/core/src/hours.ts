export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type DayHours = { open: string; close: string; closed?: boolean };
export type WeeklyHours = Partial<Record<DayKey, DayHours>>;

export const DAY_KEYS: DayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export const DAY_LABELS: Record<DayKey, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/**
 * What the signup form starts a pharmacy on, and falls back to.
 *
 * Signup asks for hours, but it asks with these already filled in: a form
 * that opens on seven closed days is one where clicking through leaves a
 * pharmacy live and shut all week. It is also the fallback at submission
 * for a row that somehow reached the end with nothing set.
 *
 * Weekdays and Saturday nine to six, Sunday closed.
 */
export const SIGNUP_DEFAULT_HOURS: WeeklyHours = {
  mon: { open: "09:00", close: "18:00" },
  tue: { open: "09:00", close: "18:00" },
  wed: { open: "09:00", close: "18:00" },
  thu: { open: "09:00", close: "18:00" },
  fri: { open: "09:00", close: "18:00" },
  sat: { open: "09:00", close: "18:00" },
  sun: { open: "09:00", close: "18:00", closed: true },
};

export const DEFAULT_HOURS: WeeklyHours = {
  mon: { open: "09:00", close: "18:00" },
  tue: { open: "09:00", close: "18:00" },
  wed: { open: "09:00", close: "18:00" },
  thu: { open: "09:00", close: "18:00" },
  fri: { open: "09:00", close: "18:00" },
  sat: { open: "10:00", close: "16:00" },
  sun: { open: "10:00", close: "16:00", closed: true },
};

function torontoNow(now = new Date()): { day: DayKey; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === "weekday")?.value.toLowerCase().slice(0, 3) as DayKey;
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return { day: weekday, minutes: hour * 60 + minute };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function isOpenNow(hours: unknown, now = new Date()): { open: boolean; label: string } {
  const weekly = (hours ?? {}) as WeeklyHours;
  const { day, minutes } = torontoNow(now);
  const today = weekly[day];
  if (!today || today.closed) return { open: false, label: "Closed today" };
  const start = toMinutes(today.open);
  const end = toMinutes(today.close);
  if (minutes >= start && minutes < end) return { open: true, label: `Open until ${formatTime(today.close)}` };
  if (minutes < start) return { open: false, label: `Opens at ${formatTime(today.open)}` };
  return { open: false, label: "Closed now" };
}

/** How long before closing still counts as "about to close". */
export const CLOSING_SOON_MINUTES = 60;

/**
 * Whether a counter is worth driving to right now.
 *
 * Open or closed is not enough for someone deciding what to do next: a
 * pharmacy that shuts in twenty minutes is open, and is also the one to go
 * to first. So the in-between case is named, and the label says when it
 * shuts rather than making anyone work it out.
 */
export function pharmacyStatus(
  hours: unknown,
  now = new Date(),
): { state: "open" | "closing" | "closed"; label: string } {
  const weekly = (hours ?? {}) as WeeklyHours;
  const { day, minutes } = torontoNow(now);
  const today = weekly[day];
  if (!today || today.closed) return { state: "closed", label: "Closed today" };
  const start = toMinutes(today.open);
  const end = toMinutes(today.close);
  if (minutes < start) return { state: "closed", label: `Opens ${formatTime(today.open)}` };
  if (minutes >= end) return { state: "closed", label: "Closed" };
  const left = end - minutes;
  if (left <= CLOSING_SOON_MINUTES) {
    return { state: "closing", label: left <= 1 ? "Closing now" : `Closes in ${left} min` };
  }
  return { state: "open", label: `Open until ${formatTime(today.close)}` };
}

export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const hour = h ?? 0;
  const suffix = hour >= 12 ? "PM" : "AM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${String(m ?? 0).padStart(2, "0")} ${suffix}`;
}
