import assert from "node:assert/strict";
import { test } from "node:test";
import { routeFinished, withAttachedParcels } from "./service";

const order = (id: string, status: string, pharmacy_id: string) => ({ id, status, pharmacy_id });

test("a pickup left out takes the parcels still on its counter with it", () => {
  const manifest = [
    order("a", "assigned", "P1"),
    order("b", "assigned", "P1"),
    order("c", "assigned", "P2"),
  ];
  const out = withAttachedParcels(["pickup:P1"], manifest);
  assert.deepEqual([...out].sort(), ["delivery:a", "delivery:b", "pickup:P1"]);
});

test("a parcel already in the car is not dragged out with its counter", () => {
  // Collected this morning, counter revisited for something else and then
  // dropped from the route. The bag is in the van; where it goes is the
  // driver's business and nothing to do with the pharmacy.
  const manifest = [order("a", "picked_up", "P1"), order("b", "assigned", "P1")];
  const out = withAttachedParcels(["pickup:P1"], manifest);
  assert.ok(!out.has("delivery:a"), "a collected parcel stays in the route");
  assert.ok(out.has("delivery:b"), "one still on the counter comes out");
});

test("an out-for-delivery parcel is never dragged out either", () => {
  const manifest = [order("a", "out_for_delivery", "P1")];
  const out = withAttachedParcels(["pickup:P1"], manifest);
  assert.deepEqual([...out], ["pickup:P1"]);
});

test("excluding a delivery does not exclude its counter", () => {
  // Deliberate: collecting a parcel today to deliver it tomorrow is a real
  // thing a driver does, so the pickup stays.
  const manifest = [order("a", "assigned", "P1")];
  const out = withAttachedParcels(["delivery:a"], manifest);
  assert.deepEqual([...out], ["delivery:a"]);
});

test("nothing excluded leaves nothing excluded", () => {
  assert.equal(withAttachedParcels([], [order("a", "assigned", "P1")]).size, 0);
});

test("a route nobody planned is never finished", () => {
  assert.equal(routeFinished(false, [{ seq: 1, kind: "delivery", live: false }]), false);
});

test("a route is finished once every routed stop is behind the driver", () => {
  assert.equal(
    routeFinished(true, [
      { seq: 1, kind: "pickup", live: false },
      { seq: 2, kind: "delivery", live: false },
    ]),
    true,
  );
});

test("one delivery still to make keeps the route alive", () => {
  assert.equal(
    routeFinished(true, [
      { seq: 1, kind: "delivery", live: false },
      { seq: 2, kind: "delivery", live: true },
    ]),
    false,
  );
});

test("a meeting point nobody ticked off does not keep the route alive", () => {
  assert.equal(
    routeFinished(true, [
      { seq: 1, kind: "delivery", live: false },
      { seq: 2, kind: "waypoint", live: true },
    ]),
    true,
  );
});

test("stops held out of the route do not keep it alive", () => {
  // They are still the driver's work, and they are still listed. They are
  // just not what this route was planned around.
  assert.equal(
    routeFinished(true, [
      { seq: 1, kind: "delivery", live: false },
      { seq: null, kind: "delivery", live: true },
    ]),
    true,
  );
});

test("a route planned around nothing is empty, not finished", () => {
  // A driver who excluded everything should be offered the planner again,
  // not told their route is complete.
  assert.equal(routeFinished(true, [{ seq: null, kind: "delivery", live: true }]), false);
  assert.equal(routeFinished(true, []), false);
});

test("a route of waypoints alone is not a route", () => {
  assert.equal(routeFinished(true, [{ seq: 1, kind: "waypoint", live: false }]), false);
});
