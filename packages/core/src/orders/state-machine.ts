import type { OrderSource, OrderStatus } from "@getmed/db/types";

/**
 * `manager` is dispatch staff. Recorded separately from `admin` rather than
 * borrowed from it, because the order history is the record of who did a
 * thing, and "an admin assigned this" would be false of every assignment
 * once a dispatcher is doing them.
 */
export type Actor = "pharmacy" | "admin" | "driver" | "system" | "manager";

export type OrderAction =
  | "accept"
  | "reject"
  | "mark_ready"
  | "assign_driver"
  | "unassign_driver"
  | "pick_up"
  | "start_delivery"
  | "deliver"
  | "fail"
  | "cancel"
  | "time_out"
  | "return_to_delivery";

type Transition = { from: readonly OrderStatus[]; to: OrderStatus; actors: readonly Actor[] };

/**
 * Single source of truth for the order state machine (spec §4).
 * Lives in application code; RLS is for access control only.
 */
export const TRANSITIONS: Record<OrderAction, Transition> = {
  accept: { from: ["pending"], to: "accepted", actors: ["pharmacy"] },
  reject: { from: ["pending"], to: "rejected", actors: ["pharmacy"] },
  mark_ready: { from: ["accepted"], to: "ready_for_delivery", actors: ["pharmacy"] },
  assign_driver: { from: ["ready_for_delivery", "assigned"], to: "assigned", actors: ["admin", "manager"] },
  // Puts a delivery back in the ready queue. Only before pickup: once a
  // parcel is in a car it cannot be un-collected, and a record saying nobody
  // has it while a driver does is worse than no record.
  unassign_driver: { from: ["assigned"], to: "ready_for_delivery", actors: ["admin", "manager"] },
  pick_up: { from: ["assigned"], to: "picked_up", actors: ["driver"] },
  // Collecting a parcel and setting off with it are different moments, often
  // an hour apart while the driver works through the other counters. Only the
  // second is worth texting a patient about, so only the second is called
  // out for delivery.
  start_delivery: { from: ["picked_up"], to: "out_for_delivery", actors: ["driver"] },
  // From out_for_delivery alone, on purpose: a delivery that was never
  // started is one the patient was never told about, and the text is the
  // point of the step.
  deliver: { from: ["out_for_delivery"], to: "delivered", actors: ["driver"] },
  fail: { from: ["out_for_delivery"], to: "failed", actors: ["driver"] },
  // Pharmacy may cancel only AFTER accepting and BEFORE pickup.
  cancel: { from: ["accepted", "ready_for_delivery", "assigned"], to: "cancelled", actors: ["pharmacy"] },
  time_out: { from: ["pending"], to: "timed_out", actors: ["system"] },
  // A failed delivery can go out again: the pharmacy or an admin puts it back
  // in the ready queue, which clears the driver and starts a new attempt.
  return_to_delivery: { from: ["failed"], to: "ready_for_delivery", actors: ["pharmacy", "admin", "manager"] },
};

/**
 * Statuses at which the pharmacy has lost all write access (spec §4).
 *
 * `failed` is not among them: the one thing a pharmacy may still do is send the
 * order out again. Every other write is refused by the transition table, which
 * allows only `return_to_delivery` from `failed`.
 */
export const PHARMACY_LOCKED_STATUSES: readonly OrderStatus[] = [
  "picked_up",
  "out_for_delivery",
  "delivered",
  "rejected",
  "cancelled",
  "timed_out",
];

/**
 * A driver has it and it is not finished: on the counter waiting for them, in
 * their car, or on its way to the door.
 *
 * Named rather than written out, because every screen that asks "what is in
 * flight" wants the same three and the list grew by one the moment pickup and
 * setting off stopped being the same event.
 */
export const IN_FLIGHT_STATUSES: readonly OrderStatus[] = ["assigned", "picked_up", "out_for_delivery"];

/** In a driver's car, whether or not they have set off. */
export const IN_CAR_STATUSES: readonly OrderStatus[] = ["picked_up", "out_for_delivery"];

/**
 * What an order still owes the driver carrying it.
 *
 * A parcel on a counter owes both trips: someone has to collect it and
 * someone has to deliver it. Once it is in the van it owes only the door.
 * Delivered, failed or called off, it owes nothing.
 *
 * Deliveries are counted per parcel, because each is its own door.
 * Pickups are counted per counter by whoever is asking, because five
 * parcels at one pharmacy is one stop to drive to, not five.
 */
export function outstandingWork(status: OrderStatus): { pickup: boolean; delivery: boolean } {
  if (status === "assigned") return { pickup: true, delivery: true };
  if (IN_CAR_STATUSES.includes(status)) return { pickup: false, delivery: true };
  return { pickup: false, delivery: false };
}

export const TERMINAL_STATUSES: readonly OrderStatus[] = ["delivered", "failed", "rejected", "cancelled", "timed_out"];

/** Statuses that converge on the admin escalation pattern. */
export const ESCALATION_STATUSES: readonly OrderStatus[] = ["rejected", "cancelled", "timed_out", "failed"];

/**
 * Whether a pharmacy cancelling this order leaves a patient for GetMed.
 *
 * Escalation means someone has to ring a patient who is expecting a delivery
 * and has nobody else to ask. That is true of an order placed on the public
 * site, and of one GetMed raised itself after a phone call — in both the
 * patient's only relationship is with us.
 *
 * It is not true of an order the pharmacy typed in. That patient is the
 * pharmacy's own, often standing at their counter, and the pharmacy that
 * cancelled is the one who will tell them. Raising it to an admin queues a
 * call that nobody needs to make, and a queue full of those is a queue the
 * real ones get lost in.
 */
export function cancellationEscalates(source: OrderSource): boolean {
  return source !== "manual";
}

/**
 * Statuses at which a delivery slip is worth printing.
 *
 * From the moment the bag is packed. Before that the pharmacy has not been
 * asked whether it is cold, controlled, or carrying money to collect, so a
 * slip printed then would be silent about exactly the things it exists to
 * say. An order that never got that far — rejected, cancelled, timed out —
 * has no bag to put one in.
 */
export const RECEIPT_STATUSES: readonly OrderStatus[] = [
  "ready_for_delivery", "assigned", "picked_up", "out_for_delivery", "delivered", "failed",
];

export function canPrintReceipt(status: OrderStatus): boolean {
  return RECEIPT_STATUSES.includes(status);
}

/**
 * What an admin should know before changing an order's delivery zone.
 *
 * Not a lock. The zone can be corrected at any point in an order's life,
 * because the reason to correct it — somebody picked the wrong one — does
 * not expire when the driver picks the parcel up. What changes with the
 * status is the consequence, and that is worth saying out loud: on a
 * delivered order the charge has already been raised, so a new price
 * rewrites what the pharmacy is invoiced.
 */
export type PricingNote = "billed" | "collected" | "unbilled" | "unaccepted" | null;

export function pricingNote(status: OrderStatus): PricingNote {
  if (status === "delivered" || status === "failed") return "billed";
  if (status === "picked_up" || status === "out_for_delivery") return "collected";
  if (status === "cancelled" || status === "rejected" || status === "timed_out") return "unbilled";
  if (status === "pending") return "unaccepted";
  // accepted, ready_for_delivery, assigned: nothing has happened that a
  // change to the price would disturb.
  return null;
}

export function canTransition(action: OrderAction, from: OrderStatus, actor: Actor): boolean {
  const t = TRANSITIONS[action];
  return t.from.includes(from) && t.actors.includes(actor);
}

export function pharmacyCanModify(status: OrderStatus): boolean {
  return !PHARMACY_LOCKED_STATUSES.includes(status);
}

export function isTerminal(status: OrderStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Actions a given actor may perform from a given status (for UI affordances). */
export function availableActions(status: OrderStatus, actor: Actor): OrderAction[] {
  return (Object.keys(TRANSITIONS) as OrderAction[]).filter((a) => canTransition(a, status, actor));
}
