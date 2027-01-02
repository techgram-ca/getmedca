/**
 * Where one collected thing has got to.
 *
 * Cash and a prescription are tracked one row each, even for the same
 * order, and each walks this path on its own. They are carried in the
 * same car and handed over in the same breath, but a pharmacy can be sure
 * of the money and not of the paper, so a single state across the two
 * could only ever be wrong about one of them.
 *
 * Nothing here reads a database or a clock it was not given, so the same
 * rule decides what a driver sees, what a pharmacy sees and what dispatch
 * counts.
 */

/** How long a pharmacy has to answer before silence counts as yes. */
export const AUTO_ACCEPT_DAYS = 3;

const DAY_MS = 86_400_000;

export type CollectionFacts = {
  /** What the driver said at the door. */
  collected: boolean;
  /**
   * When the driver answered at the door.
   *
   * The clock on a "no" runs from here, the way the clock on a handover
   * runs from the return. Null only on rows written before the door
   * answer carried a time, which settle at once rather than opening a
   * window that could never close.
   */
  collectedAt: string | null;
  /** When the driver handed it back, if they have. */
  returnSubmittedAt: string | null;
  /** When the pharmacy said they had it. */
  receivedAt: string | null;
  disputedAt: string | null;
  resolvedAt: string | null;
};

export type CollectionState =
  /** The driver could not collect, and the pharmacy's three days are running. */
  | "not_collected"
  /** Nobody took it up inside three days, or the pharmacy said the driver was right. */
  | "not_collected_closed"
  | "with_driver"
  | "waiting"
  | "accepted"
  | "disputed"
  | "resolved";

/**
 * Worked out on every read rather than written by a nightly job.
 *
 * The three days are the only part of this nobody does deliberately, and
 * a job that runs them would be one more thing to watch: it can fail
 * silently, it can fire twice, and until it runs the truth and the stored
 * answer disagree. Deriving it means a return handed back on Friday reads
 * as accepted on Monday whether or not anything was running in between.
 */
export function collectionState(f: CollectionFacts, now: Date = new Date()): CollectionState {
  // An answer from the pharmacy outranks what happened at the door. This
  // used to sit below the "never collected" line, so a pharmacy querying a
  // driver's "they had no cash" changed nothing on any screen — which was
  // the half of the problem they could see.
  if (f.resolvedAt) return "resolved";
  if (f.disputedAt) return "disputed";

  // The driver came back with nothing. That is a claim about what happened
  // at the door, not a closed matter, so it gets the same three days as
  // money a pharmacy is owed: the pharmacy can take it up, and silence
  // closes it. It used to settle the instant it was said, which left the
  // driver's word as the last one and the pharmacy with nothing to press.
  if (!f.collected) {
    if (f.receivedAt) return "not_collected_closed";
    if (!f.collectedAt) return "not_collected_closed";
    return now.getTime() >= autoAcceptsAt(f.collectedAt).getTime() ? "not_collected_closed" : "not_collected";
  }

  if (f.receivedAt) return "accepted";
  if (!f.returnSubmittedAt) return "with_driver";
  return now.getTime() >= autoAcceptsAt(f.returnSubmittedAt).getTime() ? "accepted" : "waiting";
}

/** When silence becomes a yes. */
export function autoAcceptsAt(returnSubmittedAt: string): Date {
  return new Date(new Date(returnSubmittedAt).getTime() + AUTO_ACCEPT_DAYS * DAY_MS);
}

/**
 * Whole days left to answer, rounded up, so the last few hours still read
 * as "1 day left" rather than as none. Never negative.
 */
export function daysToAnswer(returnSubmittedAt: string, now: Date = new Date()): number {
  const left = autoAcceptsAt(returnSubmittedAt).getTime() - now.getTime();
  return left <= 0 ? 0 : Math.ceil(left / DAY_MS);
}

/** Whether a pharmacy saying yes or no to this would still mean anything. */
export function isOpen(state: CollectionState): boolean {
  return state === "with_driver" || state === "waiting" || state === "not_collected";
}

/** Whether it is still somewhere other than the pharmacy's own hands. */
export function isOutstanding(state: CollectionState): boolean {
  return (
    state === "with_driver" || state === "waiting" || state === "disputed" || state === "not_collected"
  );
}

/**
 * How long is left, in the coarsest units that still mean something.
 *
 * "2 days left" is no use to a pharmacy deciding whether to ring someone
 * this afternoon, and minutes are noise three days out, so the unit
 * follows the size of what remains. Null once the window has closed.
 */
export function timeLeft(deadline: string, now: Date = new Date()): string | null {
  const ms = new Date(deadline).getTime() - now.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const mins = Math.floor(ms / 60_000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${mins % 60}m`;
  return `${Math.max(1, mins)}m`;
}
