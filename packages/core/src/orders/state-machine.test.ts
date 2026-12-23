import { test } from "node:test";
import assert from "node:assert/strict";
import { ESCALATION_STATUSES, IN_CAR_STATUSES, IN_FLIGHT_STATUSES, TRANSITIONS, availableActions, canTransition, cancellationEscalates, canPrintReceipt, notesForDriver, pharmacyCanModify, pricingLock } from "./state-machine.ts";

test("pharmacy can accept/reject only from pending", () => {
  assert.equal(canTransition("accept", "pending", "pharmacy"), true);
  assert.equal(canTransition("reject", "pending", "pharmacy"), true);
  assert.equal(canTransition("accept", "accepted", "pharmacy"), false);
  assert.equal(canTransition("reject", "accepted", "pharmacy"), false);
});

test("pharmacy cancel only after accept, before pickup", () => {
  assert.equal(canTransition("cancel", "pending", "pharmacy"), false);
  assert.equal(canTransition("cancel", "accepted", "pharmacy"), true);
  assert.equal(canTransition("cancel", "assigned", "pharmacy"), true);
  assert.equal(canTransition("cancel", "picked_up", "pharmacy"), false);
});

test("pharmacy loses write access at picked_up", () => {
  assert.equal(pharmacyCanModify("assigned"), true);
  assert.equal(pharmacyCanModify("picked_up"), false);
  assert.equal(pharmacyCanModify("out_for_delivery"), false);
  assert.deepEqual(availableActions("picked_up", "pharmacy"), []);
  assert.deepEqual(availableActions("out_for_delivery", "pharmacy"), []);
});

test("driver flow", () => {
  assert.equal(canTransition("pick_up", "assigned", "driver"), true);
  assert.equal(canTransition("start_delivery", "picked_up", "driver"), true);
  assert.equal(canTransition("deliver", "out_for_delivery", "driver"), true);
  assert.equal(canTransition("fail", "out_for_delivery", "driver"), true);
  assert.equal(canTransition("deliver", "assigned", "driver"), false);
  assert.equal(canTransition("pick_up", "assigned", "pharmacy"), false);
});

test("a parcel in the car is not yet on its way, and cannot be delivered", () => {
  // The patient has not been told anything yet. Skipping the start would
  // put a doorbell before the text that says one is coming.
  assert.equal(canTransition("deliver", "picked_up", "driver"), false);
  assert.equal(canTransition("fail", "picked_up", "driver"), false);
  assert.equal(canTransition("start_delivery", "assigned", "driver"), false);
  assert.equal(canTransition("start_delivery", "out_for_delivery", "driver"), false);
  assert.equal(canTransition("start_delivery", "picked_up", "manager"), false);
  assert.deepEqual(availableActions("picked_up", "driver"), ["start_delivery"]);
});

test("the status groups say the same thing as the transitions", () => {
  // Every status a driver can still act from is in flight, and everything in
  // a car is in flight too. Written as a check rather than a comment because
  // the next status added will be added to one list and not the other.
  for (const s of IN_CAR_STATUSES) assert.ok(IN_FLIGHT_STATUSES.includes(s), s);
  assert.ok(IN_FLIGHT_STATUSES.includes("assigned"));
  assert.ok(!IN_CAR_STATUSES.includes("assigned"));
  assert.ok(!IN_FLIGHT_STATUSES.includes("delivered"));
  // Taking a delivery back is only possible before it is in a car.
  for (const s of IN_CAR_STATUSES) {
    assert.equal(canTransition("unassign_driver", s, "manager"), false, s);
  }
});

test("only system times out, only from pending", () => {
  assert.equal(canTransition("time_out", "pending", "system"), true);
  assert.equal(canTransition("time_out", "accepted", "system"), false);
  assert.equal(canTransition("time_out", "pending", "admin"), false);
});

test("a failed delivery can be sent out again by the pharmacy or an admin", () => {
  assert.equal(canTransition("return_to_delivery", "failed", "pharmacy"), true);
  assert.equal(canTransition("return_to_delivery", "failed", "admin"), true);
  // Not the driver's call, and not a way to revive any other terminal status.
  assert.equal(canTransition("return_to_delivery", "failed", "driver"), false);
  assert.equal(canTransition("return_to_delivery", "cancelled", "pharmacy"), false);
  assert.equal(canTransition("return_to_delivery", "rejected", "admin"), false);
  assert.equal(canTransition("return_to_delivery", "delivered", "admin"), false);
});

test("sending a failed order out again is the ONLY thing the pharmacy may do to it", () => {
  assert.deepEqual(availableActions("failed", "pharmacy"), ["return_to_delivery"]);
  assert.equal(canTransition("cancel", "failed", "pharmacy"), false);
  assert.equal(canTransition("mark_ready", "failed", "pharmacy"), false);
  assert.equal(canTransition("accept", "failed", "pharmacy"), false);
});

test("a re-queued order picks the normal flow back up", () => {
  // return_to_delivery lands on ready_for_delivery, where admin assigns again.
  assert.equal(canTransition("assign_driver", "ready_for_delivery", "admin"), true);
});

test("the pharmacy's row actions are exactly what it may do", () => {
  // The quick-update select is built from availableActions, so these are what a
  // pharmacy can move an order to without opening it.
  assert.deepEqual(availableActions("pending", "pharmacy"), ["accept", "reject"]);
  assert.deepEqual(availableActions("accepted", "pharmacy"), ["mark_ready", "cancel"]);
  assert.deepEqual(availableActions("ready_for_delivery", "pharmacy"), ["cancel"]);
  assert.deepEqual(availableActions("delivered", "pharmacy"), [], "a delivered order offers nothing");
});

test("dispatch can take a delivery back off a driver before pickup", () => {
  assert.equal(canTransition("unassign_driver", "assigned", "admin"), true);
  assert.equal(canTransition("unassign_driver", "assigned", "manager"), true);
});

test("a collected parcel cannot be un-collected", () => {
  // The bag is in a car. Clearing the driver would leave a record saying
  // nobody has it while somebody does; moving it to another driver is the
  // only honest option, and that keeps the status.
  assert.equal(canTransition("unassign_driver", "picked_up", "admin"), false);
  assert.equal(canTransition("unassign_driver", "picked_up", "manager"), false);
});

test("nobody unassigns a delivery that was never assigned, or one already finished", () => {
  for (const from of ["pending", "accepted", "ready_for_delivery", "delivered", "failed", "cancelled", "rejected", "timed_out"] as const) {
    assert.equal(canTransition("unassign_driver", from, "admin"), false, from);
  }
});

test("only dispatch unassigns — not the pharmacy, the driver or the clock", () => {
  assert.equal(canTransition("unassign_driver", "assigned", "pharmacy"), false);
  assert.equal(canTransition("unassign_driver", "assigned", "driver"), false);
  assert.equal(canTransition("unassign_driver", "assigned", "system"), false);
});

test("unassigning lands back in the ready queue, where it can be assigned again", () => {
  assert.equal(TRANSITIONS.unassign_driver.to, "ready_for_delivery");
  assert.equal(canTransition("assign_driver", TRANSITIONS.unassign_driver.to, "manager"), true);
});

test("both ways out of an assigned delivery are offered to dispatch", () => {
  const admin = availableActions("assigned", "admin");
  assert.ok(admin.includes("assign_driver"));
  assert.ok(admin.includes("unassign_driver"));
  assert.deepEqual(availableActions("assigned", "manager"), admin);
});

test("a pickup happens from 'assigned', never from the ready queue", () => {
  // Collecting used to query orders with status 'ready_for_delivery' AND a
  // driver on them, which is a pair no order ever holds: assigning one moves
  // it to 'assigned'. Every "Pick up all" found an empty counter. The query
  // reads this list now, so the two cannot drift apart again.
  assert.deepEqual([...TRANSITIONS.pick_up.from], ["assigned"]);
  assert.equal(canTransition("pick_up", "assigned", "driver"), true);
  assert.equal(canTransition("pick_up", "ready_for_delivery", "driver"), false);
});

test("assigning a driver lands on exactly the status a pickup starts from", () => {
  assert.ok(TRANSITIONS.pick_up.from.includes(TRANSITIONS.assign_driver.to));
});

// A pharmacy cancelling: whose patient is left waiting.

test("an order placed on the public site escalates — the patient has only us", () => {
  assert.equal(cancellationEscalates("online"), true);
});

test("an order GetMed raised itself escalates — we made that promise", () => {
  assert.equal(cancellationEscalates("staff"), true);
});

test("an order the pharmacy typed in does not — they will tell their own patient", () => {
  assert.equal(cancellationEscalates("manual"), false);
});

test("cancelled stays an escalation status, so a failure elsewhere still raises one", () => {
  // The rule lives at the cancel call site, not in the status list: a
  // delivery that fails is GetMed's whatever the order's source.
  assert.ok(ESCALATION_STATUSES.includes("cancelled"));
  assert.ok(ESCALATION_STATUSES.includes("failed"));
});

// What stops the delivery price changing, and what to say about it.

test("a price can still be set while the order is waiting on a driver", () => {
  assert.equal(pricingLock("accepted"), null);
  assert.equal(pricingLock("ready_for_delivery"), null);
  assert.equal(pricingLock("assigned"), null);
});

test("once a driver has it, the price is what the drive happened at", () => {
  assert.equal(pricingLock("picked_up"), "collected");
  assert.equal(pricingLock("out_for_delivery"), "collected");
  assert.equal(pricingLock("delivered"), "collected");
  // Collected, driven, and brought back: the drive still happened.
  assert.equal(pricingLock("failed"), "collected");
});

test("an order no driver ever touched is not 'collected'", () => {
  // The bug this replaces: every locked status claimed a driver had
  // collected the order, including ones that never left the pharmacy.
  assert.equal(pricingLock("cancelled"), "undelivered");
  assert.equal(pricingLock("rejected"), "undelivered");
  assert.equal(pricingLock("timed_out"), "undelivered");
});

test("before a pharmacy accepts it, the price is not an admin's to change", () => {
  assert.equal(pricingLock("pending"), "unaccepted");
});

// When a delivery slip is worth printing.

test("the slip is offered from the moment the bag is packed", () => {
  assert.equal(canPrintReceipt("ready_for_delivery"), true);
  assert.equal(canPrintReceipt("assigned"), true);
  assert.equal(canPrintReceipt("out_for_delivery"), true);
  // Reprinting a delivered order's slip is still useful: the driver's note
  // is on it, and that is only written at the door.
  assert.equal(canPrintReceipt("delivered"), true);
  assert.equal(canPrintReceipt("failed"), true);
});

test("not before the pharmacy has been asked about cold, controlled and cash", () => {
  // Those answers are written when the order is marked ready, and a slip
  // silent about them is worse than no slip.
  assert.equal(canPrintReceipt("pending"), false);
  assert.equal(canPrintReceipt("accepted"), false);
});

test("nothing that never became a parcel", () => {
  assert.equal(canPrintReceipt("rejected"), false);
  assert.equal(canPrintReceipt("cancelled"), false);
  assert.equal(canPrintReceipt("timed_out"), false);
});

// Which orders may print a note to the driver.

test("a pharmacist's note for the driver goes on the slip", () => {
  assert.equal(notesForDriver("manual", "Two bags, both go together"), "Two bags, both go together");
  assert.equal(notesForDriver("staff", "Knock loudly"), "Knock loudly");
});

test("a patient's allergies never reach the paper in their bag", () => {
  // The public order form writes "Allergies or notes" into the same column.
  assert.equal(notesForDriver("online", "Penicillin, sulfa drugs"), null);
});

test("an empty note is nothing to print either way", () => {
  assert.equal(notesForDriver("manual", null), null);
  assert.equal(notesForDriver("online", null), null);
});
