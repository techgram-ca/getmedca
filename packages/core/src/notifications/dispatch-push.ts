import type { OrderStatus } from "@getmed/db/types";

/**
 * What a dispatcher's phone says when an order moves.
 *
 * Written as sentences rather than as a status word and an id, because this
 * lands on a locked phone that nobody is going to unlock to work out what
 * "picked_up — A1B2C3" means. Who did the thing is the part that matters at
 * a glance: a manager seeing "picked up by Sam from Queen West" knows the
 * round is running without opening anything.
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

/** The headline, by where the order has got to. */
export function dispatchTitle(status: OrderStatus, facts: DispatchFacts): string {
  const pharmacy = someone(facts.pharmacyName, "the pharmacy");
  const driver = someone(facts.driverName, "a driver");
  switch (status) {
    case "pending":
      return "New order placed";
    case "accepted":
      return `Order is accepted by ${pharmacy}`;
    case "ready_for_delivery":
      return `Order is ready for a driver at ${pharmacy}`;
    case "assigned":
      return `Order is assigned to ${driver}`;
    case "picked_up":
      return `Order is picked up by ${driver} from ${pharmacy}`;
    case "out_for_delivery":
      return `Order is out for delivery by ${driver}`;
    case "delivered":
      return `Order delivered by ${driver}`;
    case "failed":
      return `Delivery failed — ${driver}`;
    case "rejected":
      return `Order rejected by ${pharmacy}`;
    case "cancelled":
      return `Order cancelled by ${pharmacy}`;
    case "timed_out":
      return `Order not accepted in time by ${pharmacy}`;
  }
}

/**
 * The second line: which order, and where it is going.
 *
 * The reference lives here rather than in the title so the sentence above is
 * never the thing that gets truncated on a narrow lock screen.
 */
export function dispatchBody(status: OrderStatus, facts: DispatchFacts): string {
  const parts = [facts.reference];
  // Before a driver has it, naming the pharmacy in the body repeats the
  // title; after, the destination is the useful half.
  if (status === "pending" || status === "assigned") {
    if (facts.pharmacyName) parts.push(facts.pharmacyName);
  }
  if (facts.city) parts.push(facts.city);
  if (facts.handlingNote) parts.push(facts.handlingNote);
  return parts.join(" · ");
}

export function dispatchPush(status: OrderStatus, facts: DispatchFacts): { title: string; body: string } {
  return { title: dispatchTitle(status, facts), body: dispatchBody(status, facts) };
}
