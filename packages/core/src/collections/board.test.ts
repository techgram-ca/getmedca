import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveCard, type DoorAnswer } from "./card.ts";
import { timeLeft } from "./state.ts";

const NOW = new Date("2027-01-01T12:00:00Z");
const DELIVERED = "2026-12-31T12:00:00Z";      // a day before NOW
const LONG_AGO = "2026-12-20T12:00:00Z";       // well past any 3-day window

const took: DoorAnswer = { collected: true, returnSubmittedAt: null, receivedAt: null, disputedAt: null, resolvedAt: null };
const refused: DoorAnswer = { ...took, collected: false };
const order = (status: string, extra: Partial<{ deliveredAt: string | null; failedAt: string | null }> = {}) => ({
  status, deliveredAt: null, failedAt: null, ...extra,
});

// ---------------------------------------------------------------------
// Before the door
// ---------------------------------------------------------------------

test("a request with nobody at the door yet is open, with no clock", () => {
  for (const s of ["pending", "accepted", "ready_for_delivery", "assigned", "picked_up", "out_for_delivery"]) {
    const c = deriveCard(order(s), null, NOW);
    assert.equal(c.status, "requested", s);
    assert.equal(c.settledAt, null);
    assert.equal(c.openUntil, null, "nothing should be counting down before the door");
  }
});

test("a failed trip stays open for three days from the failure", () => {
  const c = deriveCard(order("failed", { failedAt: DELIVERED }), null, NOW);
  assert.equal(c.status, "delivery_failed");
  assert.equal(c.settledAt, null);
  assert.equal(c.openUntil, "2027-01-03T12:00:00.000Z");
});

test("a failed trip nobody redid drops to settled once the window passes", () => {
  const c = deriveCard(order("failed", { failedAt: LONG_AGO }), null, NOW);
  assert.equal(c.status, "delivery_failed");
  assert.equal(c.settledAt, "2026-12-23T12:00:00.000Z");
  assert.equal(c.openUntil, null);
});

test("sending a failed order out again puts the request back where it started", () => {
  // The retry clears failed_at and returns the order to a pre-delivery
  // status, so nothing has to remember that it once went wrong.
  const c = deriveCard(order("assigned", { failedAt: null }), null, NOW);
  assert.equal(c.status, "requested");
  assert.equal(c.settledAt, null);
});

// ---------------------------------------------------------------------
// At the door — could not collect
// ---------------------------------------------------------------------

test("could not collect runs its three days from the door, not from a handover", () => {
  // Nothing was taken, so there is no handover to count from.
  const c = deriveCard(order("delivered", { deliveredAt: DELIVERED }), refused, NOW);
  assert.equal(c.status, "not_collected");
  assert.equal(c.openUntil, "2027-01-03T12:00:00.000Z");
  assert.equal(c.settledAt, null);
});

test("could not collect settles itself once the three days are up", () => {
  const c = deriveCard(order("delivered", { deliveredAt: LONG_AGO }), refused, NOW);
  assert.equal(c.status, "not_collected");
  assert.equal(c.settledAt, "2026-12-23T12:00:00.000Z");
});

// ---------------------------------------------------------------------
// At the door — collected
// ---------------------------------------------------------------------

test("collected and still in the car has no clock on it", () => {
  const c = deriveCard(order("delivered", { deliveredAt: DELIVERED }), took, NOW);
  assert.equal(c.status, "with_driver");
  assert.equal(c.openUntil, null, "the driver is not on a deadline; the pharmacy's starts at handover");
  assert.equal(c.settledAt, null);
});

test("handing it back starts the pharmacy's three days", () => {
  const c = deriveCard(order("delivered", { deliveredAt: DELIVERED }),
    { ...took, returnSubmittedAt: "2027-01-01T06:00:00Z" }, NOW);
  assert.equal(c.status, "returned");
  assert.equal(c.openUntil, "2027-01-04T06:00:00.000Z");
  assert.equal(c.settledAt, null);
});

test("silence for three days accepts it, and dates it at the moment it ran out", () => {
  const c = deriveCard(order("delivered", { deliveredAt: LONG_AGO }),
    { ...took, returnSubmittedAt: LONG_AGO }, NOW);
  assert.equal(c.status, "auto_accepted");
  assert.equal(c.settledAt, "2026-12-23T12:00:00.000Z");
});

test("a pharmacy confirming beats the clock and dates it by their answer", () => {
  const c = deriveCard(order("delivered", { deliveredAt: LONG_AGO }),
    { ...took, returnSubmittedAt: LONG_AGO, receivedAt: "2026-12-21T09:00:00Z" }, NOW);
  assert.equal(c.status, "confirmed");
  assert.equal(c.settledAt, "2026-12-21T09:00:00Z");
});

test("a query reopens it with no deadline — it waits on a person, not a clock", () => {
  const c = deriveCard(order("delivered", { deliveredAt: LONG_AGO }),
    { ...took, returnSubmittedAt: LONG_AGO, disputedAt: "2026-12-21T09:00:00Z" }, NOW);
  assert.equal(c.status, "disputed");
  assert.equal(c.openUntil, null);
  assert.equal(c.settledAt, null, "a query must not age out on its own");
});

test("a query that was resolved is settled, dated by the resolution", () => {
  const c = deriveCard(order("delivered", { deliveredAt: LONG_AGO }),
    { ...took, returnSubmittedAt: LONG_AGO, disputedAt: "2026-12-21T09:00:00Z", resolvedAt: "2026-12-28T16:00:00Z" }, NOW);
  assert.equal(c.status, "resolved");
  assert.equal(c.settledAt, "2026-12-28T16:00:00Z");
});

test("resolving outranks everything, including a dispute still on the row", () => {
  const c = deriveCard(order("delivered", { deliveredAt: LONG_AGO }),
    { collected: true, returnSubmittedAt: LONG_AGO, receivedAt: "2026-12-22T09:00:00Z",
      disputedAt: "2026-12-23T09:00:00Z", resolvedAt: "2026-12-29T09:00:00Z" }, NOW);
  assert.equal(c.status, "resolved");
});

// ---------------------------------------------------------------------
// Invariants the tabs depend on
// ---------------------------------------------------------------------

test("a settled card never also has a clock running", () => {
  const cases: [string, DoorAnswer | null][] = [
    ["failed", null], ["delivered", refused], ["delivered", took],
    ["delivered", { ...took, returnSubmittedAt: LONG_AGO }],
    ["delivered", { ...took, returnSubmittedAt: LONG_AGO, receivedAt: LONG_AGO }],
    ["delivered", { ...took, returnSubmittedAt: LONG_AGO, disputedAt: LONG_AGO }],
  ];
  for (const [status, a] of cases) {
    const c = deriveCard(order(status, { deliveredAt: LONG_AGO, failedAt: LONG_AGO }), a, NOW);
    assert.ok(!(c.settledAt && c.openUntil), `${status} held both a settle date and a deadline`);
  }
});

test("a settlement date never drifts with the moment it is read", () => {
  const o = order("delivered", { deliveredAt: LONG_AGO });
  const a = deriveCard(o, refused, new Date("2026-12-24T00:00:00Z"));
  const b = deriveCard(o, refused, new Date("2027-06-01T00:00:00Z"));
  assert.equal(a.settledAt, b.settledAt);
});

test("delivered with nothing recorded at the door reads as still requested", () => {
  // Only legacy rows reach this: a delivery now writes both in one go.
  const c = deriveCard(order("delivered", { deliveredAt: DELIVERED }), null, NOW);
  assert.equal(c.status, "requested");
});

// ---------------------------------------------------------------------
// The countdown a card prints
// ---------------------------------------------------------------------

test("the countdown reads in the units a person would use", () => {
  const at = (iso: string) => timeLeft("2027-01-04T06:00:00Z", new Date(iso));
  assert.equal(at("2027-01-02T03:00:00Z"), "2d 3h");
  assert.equal(at("2027-01-04T00:48:00Z"), "5h 12m");
  assert.equal(at("2027-01-04T05:48:00Z"), "12m");
});

test("a closed window counts down to nothing rather than to a negative", () => {
  assert.equal(timeLeft("2027-01-04T06:00:00Z", new Date("2027-01-05T00:00:00Z")), null);
  assert.equal(timeLeft("2027-01-04T06:00:00Z", new Date("2027-01-04T06:00:00Z")), null);
});

// ---------------------------------------------------------------------
// A pharmacy answering a collection the driver never made
//
// The "never collected" branch used to sit above the three answer checks,
// so a pharmacy pressing "That's right" wrote received_at and then watched
// the card stay exactly where it was. Pressing it again said the row was
// already settled, which was true of the database and not of the screen.
// ---------------------------------------------------------------------

test("the pharmacy agreeing with the driver settles the card", () => {
  const c = deriveCard(
    order("delivered", { deliveredAt: DELIVERED }),
    { ...refused, receivedAt: "2027-01-01T09:00:00Z" },
    NOW,
  );
  assert.equal(c.settledAt, "2027-01-01T09:00:00Z", "an answered card must leave Open");
  assert.equal(c.openUntil, null, "nothing is still counting down once it is answered");
});

test("querying it makes it a query rather than leaving it a door answer", () => {
  const c = deriveCard(
    order("delivered", { deliveredAt: DELIVERED }),
    { ...refused, disputedAt: "2027-01-01T09:00:00Z" },
    NOW,
  );
  assert.equal(c.status, "disputed");
  assert.equal(c.settledAt, null, "a query is not settled until somebody closes it");
});

test("an admin closing that query settles it", () => {
  const c = deriveCard(
    order("delivered", { deliveredAt: DELIVERED }),
    { ...refused, disputedAt: "2027-01-01T09:00:00Z", resolvedAt: "2027-01-02T09:00:00Z" },
    NOW,
  );
  assert.equal(c.status, "resolved");
  assert.equal(c.settledAt, "2027-01-02T09:00:00Z");
});

test("unanswered, it still runs its own three days and then settles", () => {
  const open = deriveCard(order("delivered", { deliveredAt: DELIVERED }), refused, NOW);
  assert.equal(open.status, "not_collected");
  assert.equal(open.settledAt, null, "still open a day after the door");

  const closed = deriveCard(order("delivered", { deliveredAt: LONG_AGO }), refused, NOW);
  assert.equal(closed.settledAt !== null, true, "settled once the three days are up");
});
