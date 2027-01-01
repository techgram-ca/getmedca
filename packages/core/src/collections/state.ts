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
  /** When the driver handed it back, if they have. */
  returnSubmittedAt: string | null;
  /** When the pharmacy said they had it. */
  receivedAt: string | null;
  disputedAt: string | null;
  resolvedAt: string | null;
};

export type CollectionState =
  | "not_collected"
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
  // The driver never had it, so none of the rest of this ever applies. The
  // reason beside it is the whole of its story, and it is the pharmacy's
  // to chase with the patient.
  if (!f.collected) return "not_collected";
  if (f.resolvedAt) return "resolved";
  if (f.disputedAt) return "disputed";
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
  return state === "with_driver" || state === "waiting";
}

/** Whether it is still somewhere other than the pharmacy's own hands. */
export function isOutstanding(state: CollectionState): boolean {
  return state === "with_driver" || state === "waiting" || state === "disputed";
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
