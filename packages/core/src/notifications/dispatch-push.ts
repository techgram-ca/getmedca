import type { OrderStatus } from "@getmed/db/types";
import { statusLabel } from "../format";

/**
 * What a dispatcher's phone says when an order moves.
 *
 * Short headlines: something new needs a driver, something has been given
 * one, or something has moved on. The detail lives on the second line. A
 * lock screen gives these two short lines and the phone already
 * says which app they came from, so a title that repeats the app or spells
 * out a sentence is a title that gets truncated before it says anything.
 *
 * Pure, so the wording can be read and tested without a database, a push
 * service or an order.
 */
export type DispatchFacts = {
  /** The short order reference, already shortened. */
  reference: string;
  pharmacyName?: string | null;
  driverName?: string | null;
  city?: string | null;
  /** Cold chain, narcotics, cash — appended to the body when present. */
  handlingNote?: string | null;
};

const someone = (name: string | null | undefined, fallback: string) => name?.trim() || fallback;

/** Before a driver has it, the pharmacy and the destination are what dispatch acts on. */
function waiting(status: OrderStatus): boolean {
  return status === "pending" || status === "accepted" || status === "ready_for_delivery";
}

/** The headline, by where the order has got to. */
export function dispatchTitle(status: OrderStatus, _facts: DispatchFacts): string {
  switch (status) {
    case "pending":
      return "New order placed";
    case "accepted":
      return "Order accepted";
    case "ready_for_delivery":
      return "New order ready for assignment";
    case "assigned":
      return "New order assigned";
    // The one event dispatch has to act on rather than note, so it keeps a
    // headline of its own: buried under "status updated" it costs the
    // minutes that decide whether the parcel goes out again today.
    case "failed":
      return "Delivery failed";
    case "rejected":
      return "Order rejected";
    case "cancelled":
      return "Order cancelled";
    case "timed_out":
      return "Order not accepted in time";
    default:
      return "Order status updated";
  }
}

/**
 * The second line: who and what, in the fewest words that still answer it.
 *
 * Before a driver: the pharmacy to chase and the city it is going to.
 * After: the driver carrying it and where it has got to — which is what a
 * dispatcher glancing at a locked phone wants, and which the order
 * reference never told them.
 */
export function dispatchBody(status: OrderStatus, facts: DispatchFacts): string {
  const parts: string[] = [];
  if (waiting(status)) {
    if (facts.pharmacyName) parts.push(facts.pharmacyName);
    if (facts.city) parts.push(facts.city);
  } else {
    parts.push(someone(facts.driverName, "No driver"));
    parts.push(statusLabel(status));
    if (facts.city) parts.push(facts.city);
  }
  if (facts.handlingNote) parts.push(facts.handlingNote);
  // Nothing to say about it but which one it is.
  return parts.length ? parts.join(" · ") : facts.reference;
}

export function dispatchPush(status: OrderStatus, facts: DispatchFacts): { title: string; body: string } {
  return { title: dispatchTitle(status, facts), body: dispatchBody(status, facts) };
}
