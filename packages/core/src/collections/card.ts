import type { CollectionKind } from "@getmed/db/types";
import { autoAcceptsAt } from "./state";

/**
 * What a collection card says, worked out from plain facts.
 *
 * Separate from the query beside it because both apps render these in the
 * browser, and a module that can reach a database drags `net` and `tls`
 * into the client bundle with it. Nothing here touches a database or a
 * clock it was not handed, so the same rules decide what dispatch sees
 * and what a pharmacy sees.
 */

export type BoardStatus =
  /** The pharmacy asked. Nobody has been to the door yet — or the order
   *  was sent out again after a failed trip, which puts it back here. */
  | "requested"
  /** The trip failed, so nothing was collected. Open while it may be redone. */
  | "delivery_failed"
  /** The driver went and could not collect. The reason is the whole story. */
  | "not_collected"
  /** Collected and still in the car. */
  | "with_driver"
  /** Handed back; the pharmacy's three days to object are running. */
  | "returned"
  /** The pharmacy said they have it. */
  | "confirmed"
  /** Nobody objected in three days, so the clock said yes for them. */
  | "auto_accepted"
  | "disputed"
  | "resolved";

/**
 * One wording for these, on every screen that shows them.
 *
 * Here rather than in either app because dispatch and a pharmacy looking
 * at the same collection must not read different words for it. "Settled"
 * in particular has to mean the pharmacy has it or the clock ran out —
 * never merely that the driver did their part, which is what it would
 * drift into if each screen named these for itself.
 */
export const BOARD_STATUS_LABELS: Record<BoardStatus, string> = {
  requested: "Pharmacy requested",
  delivery_failed: "Delivery failed",
  not_collected: "Not collected",
  with_driver: "With driver",
  returned: "Returned",
  confirmed: "Confirmed",
  auto_accepted: "Auto-accepted",
  disputed: "Queried",
  resolved: "Resolved",
};

/** What each status is waiting on, said plainly under the countdown. */
export const BOARD_STATUS_WAITING_ON: Record<BoardStatus, string | null> = {
  requested: null,
  delivery_failed: "to redeliver",
  not_collected: "to query",
  with_driver: null,
  returned: "to confirm",
  confirmed: null,
  auto_accepted: null,
  disputed: null,
  resolved: null,
};

export type BoardTone = "brand" | "warning" | "danger" | "neutral" | "success" | "info";

export const BOARD_STATUS_TONES: Record<BoardStatus, BoardTone> = {
  requested: "info",
  delivery_failed: "danger",
  not_collected: "warning",
  with_driver: "warning",
  returned: "brand",
  confirmed: "success",
  auto_accepted: "neutral",
  disputed: "danger",
  resolved: "neutral",
};

/** Statuses whose card is closed by a clock rather than by anybody acting. */
export type CardPhase = {
  status: BoardStatus;
  /** When the window shuts. Null when nothing is counting down. */
  openUntil: string | null;
  /** When it stopped being open. Null while it still is. */
  settledAt: string | null;
};

/** Everything before a driver reaches the door. */
const PRE_DELIVERY = new Set([
  "pending", "accepted", "ready_for_delivery", "assigned", "picked_up", "out_for_delivery",
]);

/** What a driver said at the door, wherever it was recorded. */
export type DoorAnswer = {
  collected: boolean;
  returnSubmittedAt: string | null;
  receivedAt: string | null;
  disputedAt: string | null;
  resolvedAt: string | null;
};

/** Open until the deadline, settled the moment it passes. */
function closesAt(status: BoardStatus, until: string | null, now: Date): CardPhase {
  if (!until) return { status, openUntil: null, settledAt: null };
  return now.getTime() >= new Date(until).getTime()
    ? { status, openUntil: null, settledAt: until }
    : { status, openUntil: until, settledAt: null };
}

/**
 * Where one card stands, and whether a clock is still running on it.
 *
 * Driven by the order's own status first, so a failed trip that dispatch
 * sends out again lands back on "requested" without anything having to
 * remember that it once failed — the retry clears failed_at and the rest
 * follows.
 *
 * Three different things can close a card and only two write a timestamp:
 * a pharmacy confirming, an admin resolving, and a window simply running
 * out — which writes nothing, so its date is derived here or not at all.
 */
export function deriveCard(
  o: { status: string; deliveredAt: string | null; failedAt: string | null },
  answer: DoorAnswer | null,
  now: Date = new Date(),
): CardPhase {
  if (PRE_DELIVERY.has(o.status)) return { status: "requested", openUntil: null, settledAt: null };

  // A failed trip collected nothing, and stays in view while it could be
  // redone rather than disappearing the moment it goes wrong.
  if (o.status === "failed") {
    return closesAt("delivery_failed", o.failedAt ? autoAcceptsAt(o.failedAt).toISOString() : null, now);
  }

  // Delivered with nothing recorded from the door at all. Only legacy rows
  // reach this now: a delivery writes its answers in the same transaction.
  if (!answer) return { status: "requested", openUntil: null, settledAt: null };

  // An answer outranks what happened at the door, whichever way the door
  // went. These used to sit below the "nothing was taken" line, so a
  // pharmacy pressing "That's right" on such a card wrote its answer and
  // then watched the card stay exactly where it was — and pressing again
  // was told it was already settled, which was true of the database and
  // not of the screen. The same ordering bug as collectionState's, in the
  // module that mirrors it.
  if (answer.resolvedAt) return { status: "resolved", openUntil: null, settledAt: answer.resolvedAt };
  if (answer.disputedAt) return { status: "disputed", openUntil: null, settledAt: null };

  // Nothing was taken, so there is no handover to wait on. The window runs
  // from the door instead, giving the pharmacy the same three days to take
  // it up as they get for money they are owed — and agreeing with the
  // driver closes it early, exactly as confirming money does.
  if (!answer.collected) {
    if (answer.receivedAt) return { status: "not_collected", openUntil: null, settledAt: answer.receivedAt };
    return closesAt("not_collected", o.deliveredAt ? autoAcceptsAt(o.deliveredAt).toISOString() : null, now);
  }

  if (answer.receivedAt) return { status: "confirmed", openUntil: null, settledAt: answer.receivedAt };
  if (!answer.returnSubmittedAt) return { status: "with_driver", openUntil: null, settledAt: null };

  const auto = autoAcceptsAt(answer.returnSubmittedAt).toISOString();
  return now.getTime() >= new Date(auto).getTime()
    ? { status: "auto_accepted", openUntil: null, settledAt: auto }
    : { status: "returned", openUntil: auto, settledAt: null };
}

/** Whether a card belongs on the Open tab. Settled is everything else. */
export function isOpenCard(item: { settledAt: string | null }): boolean {
  return item.settledAt === null;
}

export type HandoverStep = { from: string | null; to: string | null; at: string };

export type BoardItem = {
  /** One order can owe cash and a prescription; each is its own card. */
  id: string;
  orderId: string;
  reference: string;
  kind: CollectionKind;
  amount: number | null;
  status: BoardStatus;
  pharmacyId: string;
  pharmacyName: string;
  patientName: string;
  address: string;
  /** The order's own status, so a card says where the delivery got to. */
  orderStatus: string;
  /** When the pharmacy asked, which is the order being raised. */
  requestedAt: string;
  /** When the trip ended, either way. Null while it has not. */
  deliveryAt: string | null;
  deliveryOutcome: "delivered" | "failed" | null;
  /** Who is carrying it now, or who is due to. */
  driverId: string | null;
  driverName: string | null;
  /** Who took it at the door, when that is somebody else. Never moves. */
  collectedById: string | null;
  collectedByName: string | null;
  /** What the driver typed at the door: the reason it was not collected,
   *  or whatever they noted about handing it over. */
  note: string | null;
  disputeNote: string | null;
  /**
   * How an admin closed a query.
   *
   * Carried here because the pharmacy that raised the query is the one
   * waiting on the answer, and they were being shown their own note back
   * with nothing beside it — the outcome lived only on the admin's screen.
   */
  resolution: string | null;
  /** When the window shuts. Null when nothing is counting down. */
  openUntil: string | null;
  /** When it stopped being open. Null while it still is. */
  settledAt: string | null;
  handovers: HandoverStep[];
};
