import assert from "node:assert/strict";
import { test } from "node:test";
import type { DriverRouteRow } from "@getmed/db/types";
import { remainingWork, roundAsRead, routeFinished, slotIntoRound, withAttachedParcels } from "./service";
import type { ServiceTimes } from "./optimize";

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

// What a round reads as once it is cleared or finished. A cleared round
// used to keep the line it had been drawn with and the distance it had
// been measured at, so the map drew yesterday's route over today's pins.

const round = (over: Partial<DriverRouteRow> = {}): DriverRouteRow =>
  ({
    id: "r1",
    driver_id: "d1",
    day: "2026-12-23",
    start_label: null, start_lat: null, start_lng: null,
    end_label: "Home", end_lat: 43.7, end_lng: -79.4,
    total_distance_m: 41_000, total_duration_s: 4_200,
    working_distance_m: 38_000, working_duration_s: 3_900,
    planned_distance_m: 36_500, planned_duration_s: 3_700,
    reordered_at: null,
    end_confirmed_at: "2026-12-23T12:00:00Z",
    ordered_by: "road",
    path: [[-79.4, 43.7], [-79.38, 43.65]],
    optimized_at: "2026-12-23T12:05:00Z",
    created_at: "2026-12-23T11:00:00Z",
    updated_at: "2026-12-23T12:05:00Z",
    ...over,
  }) satisfies DriverRouteRow as DriverRouteRow;

test("a sorted round that is still being driven is read exactly as stored", () => {
  const r = round();
  assert.equal(roundAsRead(r, false), r);
});

test("a cleared round has no line and no distance left to show", () => {
  // Clearing nulls optimized_at. Everything that described the old shape
  // has to go with it, or the map keeps drawing it.
  const r = roundAsRead(round({ optimized_at: null }), false);
  assert.equal(r.path, null);
  assert.equal(r.planned_distance_m, null);
  assert.equal(r.working_distance_m, null);
  assert.equal(r.total_distance_m, null);
  assert.equal(r.planned_duration_s, null);
});

test("a finished round reads the same way, so the driver comes back to a clean screen", () => {
  const r = roundAsRead(round(), true);
  assert.equal(r.path, null);
  assert.equal(r.optimized_at, null);
  assert.equal(r.reordered_at, null);
  assert.equal(r.working_distance_m, null);
});

test("clearing never touches where the driver finishes", () => {
  // The home address is a standing answer, not part of the round.
  const r = roundAsRead(round({ optimized_at: null }), false);
  assert.equal(r.end_label, "Home");
  assert.equal(r.end_lat, 43.7);
  assert.equal(r.end_confirmed_at, "2026-12-23T12:00:00Z");
});

// What is left of a round, as stops come off it.

const times: ServiceTimes = { pickupS: 120, deliveryS: 180 };
const leg = (kind: string, m: number | null, sec: number | null) => ({
  kind,
  legDistanceM: m,
  legDurationS: sec,
});

test("the leg into the first stop left is not counted", () => {
  // The driver is partway along it already.
  const left = remainingWork([leg("delivery", 5000, 600), leg("delivery", 2000, 300)], times);
  assert.equal(left?.distanceM, 2000);
  assert.equal(left?.durationS, 300 + 180 + 180);
});

test("a round shrinks as its stops come off", () => {
  const whole = [leg("pickup", 1000, 120), leg("delivery", 3000, 400), leg("delivery", 2000, 300)];
  const start = remainingWork(whole, times)!;
  const later = remainingWork(whole.slice(2), times)!;
  assert.ok(later.distanceM < start.distanceM, "fewer stops, shorter drive");
  assert.ok(later.durationS < start.durationS, "fewer stops, less time");
  assert.equal(later.distanceM, 0, "one stop left is one arrival, and its leg is under way");
  assert.equal(later.durationS, 180, "only the time at that last door");
});

test("nothing left to do is no distance and no time", () => {
  assert.deepEqual(remainingWork([], times), { distanceM: 0, durationS: 0 });
});

test("a round planned before legs were kept reports nothing rather than too little", () => {
  assert.equal(remainingWork([leg("delivery", 1000, 100), leg("delivery", null, null)], times), null);
});

test("time at the stops is counted for every stop that is left", () => {
  const left = remainingWork([leg("pickup", 0, 0), leg("pickup", 0, 0), leg("delivery", 0, 0)], times);
  assert.equal(left?.durationS, 120 + 120 + 180);
});

// Reordering a round that is partly behind the driver.

test("a driver's order goes into the places their own stops held", () => {
  // Stop 1 is delivered, so the driver only sees 2 and 3 and swaps them.
  assert.deepEqual(slotIntoRound(["s1", "s2", "s3"], ["s3", "s2"]), ["s1", "s3", "s2"]);
});

test("finished stops keep their places, wherever they sit", () => {
  // Delivered out of order: s2 is behind them, s1 and s3 are not.
  assert.deepEqual(slotIntoRound(["s1", "s2", "s3"], ["s3", "s1"]), ["s3", "s2", "s1"]);
});

test("a round nobody has started is just the order they chose", () => {
  assert.deepEqual(slotIntoRound(["s1", "s2", "s3"], ["s3", "s1", "s2"]), ["s3", "s1", "s2"]);
});

test("every stop in the round is still named exactly once", () => {
  const round = ["s1", "s2", "s3", "s4", "s5"];
  const out = slotIntoRound(round, ["s5", "s3"]);
  assert.equal(out.length, round.length, "the renumber has to cover the whole round");
  assert.deepEqual([...out].sort(), [...round].sort(), "no stop lost, none invented");
});
