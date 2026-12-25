import assert from "node:assert/strict";
import { test } from "node:test";
import { dayStats, type DayRow } from "./dispatch";

const row = (over: Partial<DayRow> = {}): DayRow => ({
  pharmacyId: "rx1",
  status: "delivered",
  pickedUpAt: "2026-12-24T18:00:00Z",
  driverId: "asha",
  ...over,
});

test("a counter is done once nothing is left on it", () => {
  const s = dayStats([row(), row()], []);
  assert.equal(s.pickupsDone, 1);
  assert.equal(s.pickupsPending, 0);
});

test("one parcel still on the counter keeps the whole counter pending", () => {
  const s = dayStats([row(), row({ pickedUpAt: null, status: "ready_for_delivery" })], []);
  assert.equal(s.pickupsDone, 0);
  assert.equal(s.pickupsPending, 1);
});

test("done and pending divide the day's counters between them", () => {
  const s = dayStats(
    [row(), row({ pharmacyId: "rx2", pickedUpAt: null, status: "assigned" })],
    [],
  );
  assert.equal(s.pickupsDone, 1);
  assert.equal(s.pickupsPending, 1);
});

test("a cancelled order leaves no counter pending for ever", () => {
  // The bug this rule exists for: days long finished still showed pickups
  // outstanding, because a cancelled order never gets a pickup time.
  const s = dayStats([row(), row({ status: "cancelled", pickedUpAt: null })], []);
  assert.equal(s.pickupsPending, 0);
  assert.equal(s.pickupsDone, 1);
  assert.equal(s.deliveriesRaised, 1);
});

test("orders the pharmacy never released are not the day's work either", () => {
  for (const status of ["pending", "accepted", "rejected", "timed_out"] as const) {
    const s = dayStats([row({ status, pickedUpAt: null })], []);
    assert.equal(s.deliveriesRaised, 0, status);
    assert.equal(s.pickupsPending, 0, status);
  }
});

test("a failed delivery was still collected and still counts as raised", () => {
  const s = dayStats([row({ status: "failed" })], []);
  assert.equal(s.deliveriesRaised, 1);
  assert.equal(s.pickupsDone, 1);
});

test("delivered can run past raised, and money follows the delivered", () => {
  const s = dayStats([row()], [{ fee: 8.5, driverId: "asha" }, { fee: 12, driverId: "rohan" }]);
  assert.equal(s.deliveriesRaised, 1);
  assert.equal(s.deliveriesDone, 2);
  assert.equal(s.money, 20.5);
});

test("a driver who only collected still had a hand in the day", () => {
  const s = dayStats([row({ status: "picked_up", driverId: "rohan" })], []);
  assert.equal(s.drivers, 1);
});

test("the same driver collecting and delivering is one driver", () => {
  const s = dayStats([row()], [{ fee: 8.5, driverId: "asha" }]);
  assert.equal(s.drivers, 1);
});

test("an empty day is all zeros, not a negative", () => {
  assert.deepEqual(dayStats([], []), {
    pickupsDone: 0,
    pickupsPending: 0,
    deliveriesRaised: 0,
    deliveriesDone: 0,
    money: 0,
    drivers: 0,
  });
});
