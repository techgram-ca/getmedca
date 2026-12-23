import type { ServiceClient } from "@getmed/db/service";

/**
 * A fix older than this is shown as stale rather than current.
 *
 * Fifteen minutes is about one stop: a driver who has done a delivery since
 * the fix was taken has moved, and a dispatcher should see that the pin is
 * a guess before they plan around it.
 */
export const LOCATION_STALE_MS = 15 * 60_000;

/** How often a phone's report is actually written. */
export const LOCATION_MIN_INTERVAL_MS = 60_000;

export type Fix = { lat: number; lng: number; accuracyM?: number | null };

/** Ontario and then some. A fix outside this is a bad read, not a driver. */
export function plausibleFix(fix: Fix): boolean {
  return (
    Number.isFinite(fix.lat) && Number.isFinite(fix.lng) &&
    fix.lat >= 41 && fix.lat <= 57 && fix.lng >= -96 && fix.lng <= -74
  );
}

export function isStale(at: string | null | undefined, now: number = Date.now()): boolean {
  if (!at) return true;
  const t = new Date(at).getTime();
  return !Number.isFinite(t) || now - t > LOCATION_STALE_MS;
}

/**
 * Should this report be written, given when the last one was?
 *
 * The phone offers a position far more often than a dispatcher can use one,
 * and every write is a round trip from a device on mobile data. One a minute
 * is already finer than the question being asked.
 */
export function shouldRecord(lastAt: string | null | undefined, now: number = Date.now()): boolean {
  if (!lastAt) return true;
  const t = new Date(lastAt).getTime();
  return !Number.isFinite(t) || now - t >= LOCATION_MIN_INTERVAL_MS;
}

/**
 * Records where a driver's phone says they are.
 *
 * Silent about everything that is not worth an error on a phone in a van:
 * a fix that cannot be real, or one that arrives sooner than the last plus
 * the minimum interval, is dropped and the caller is none the wiser. There
 * is nothing for a driver to do about either.
 */
export async function recordDriverLocation(db: ServiceClient, driverId: string, fix: Fix): Promise<boolean> {
  if (!plausibleFix(fix)) return false;

  const { data: driver } = await db
    .from("drivers")
    .select("last_location_at")
    .eq("id", driverId)
    .maybeSingle();
  if (!driver || !shouldRecord(driver.last_location_at)) return false;

  const accuracy = fix.accuracyM != null && Number.isFinite(fix.accuracyM) ? Math.round(fix.accuracyM) : null;
  const { error } = await db
    .from("drivers")
    .update({
      last_lat: fix.lat,
      last_lng: fix.lng,
      last_location_at: new Date().toISOString(),
      last_location_accuracy_m: accuracy,
    })
    .eq("id", driverId);
  return !error;
}
