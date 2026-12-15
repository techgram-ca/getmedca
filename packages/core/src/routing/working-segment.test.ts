import assert from "node:assert/strict";
import { test } from "node:test";
import { workingSegment } from "./service";
import { NO_SERVICE } from "./optimize";

const flat = (s: number) => ({ pickupS: s, deliveryS: s });

const leg = (distanceM: number, durationS: number) => ({ distanceM, durationS });
const P = { kind: "pickup" };
const D = { kind: "delivery" };
const W = { kind: "waypoint" };

test("measures first pickup to last drop and ignores the commute at both ends", () => {
  // home -> P -> D -> D -> home. Only the three middle legs are work.
  const legs = [leg(5000, 600), leg(1000, 120), leg(2000, 240), leg(4000, 500)];
  const r = workingSegment([P, D, D], legs, true, NO_SERVICE);
  assert.equal(r.distanceM, 3000);
  assert.equal(r.durationS, 360);
});

test("with no start point the legs are not shifted", () => {
  const legs = [leg(1000, 120), leg(2000, 240), leg(4000, 500)];
  const r = workingSegment([P, D, D], legs, false, NO_SERVICE);
  assert.equal(r.distanceM, 3000);
  assert.equal(r.durationS, 360);
});

test("service time is added per stop in the segment, the last drop included", () => {
  const legs = [leg(5000, 600), leg(1000, 120), leg(2000, 240)];
  const r = workingSegment([P, D, D], legs, true, flat(240));
  // two legs at 240 each, plus the final drop
  assert.equal(r.durationS, 120 + 240 + 240 + 240 + 240);
});

test("a pickup and a delivery are charged their own times", () => {
  // P -> D -> D. The pickup and the middle drop are counted where they sit,
  // and the last drop is a delivery.
  const legs = [leg(5000, 600), leg(1000, 120), leg(2000, 240)];
  const r = workingSegment([P, D, D], legs, true, { pickupS: 600, deliveryS: 120 });
  assert.equal(r.durationS, 120 + 240 + 600 + 120 + 120);
  // The same stops with a longer counter visit cost exactly that much more.
  const slower = workingSegment([P, D, D], legs, true, { pickupS: 900, deliveryS: 120 });
  assert.equal(slower.durationS - r.durationS, 300);
});

test("a round with nothing left to collect measures from the first drop", () => {
  // Everything is already in the van: there is no pickup, and answering
  // zero would be the wrong answer to the right question.
  const legs = [leg(5000, 600), leg(1000, 120), leg(2000, 240), leg(4000, 500)];
  const r = workingSegment([D, D, D], legs, true, NO_SERVICE);
  assert.equal(r.distanceM, 3000);
});

test("a waypoint inside the segment is counted — the driver still drives it", () => {
  const legs = [leg(5000, 600), leg(1000, 120), leg(900, 90), leg(2000, 240), leg(4000, 500)];
  const r = workingSegment([P, W, D, D], legs, true, NO_SERVICE);
  assert.equal(r.distanceM, 1000 + 900 + 2000);
});

test("a waypoint after the last drop is commute, not work", () => {
  // P -> D is the work; D -> W and W -> home are the way back, however long.
  const legs = [leg(5000, 600), leg(1000, 120), leg(2000, 240), leg(9000, 900)];
  const r = workingSegment([P, D, W], legs, true, NO_SERVICE);
  assert.equal(r.distanceM, 1000);
});

test("nothing to deliver measures nothing", () => {
  assert.deepEqual(workingSegment([P, P], [leg(1, 1), leg(2, 2), leg(3, 3)], true, flat(240)), { distanceM: 0, durationS: 0 });
  assert.deepEqual(workingSegment([], [], true, flat(240)), { distanceM: 0, durationS: 0 });
});

test("one pickup and one drop is a single leg", () => {
  const r = workingSegment([P, D], [leg(5000, 600), leg(1500, 180), leg(4000, 480)], true, NO_SERVICE);
  assert.equal(r.distanceM, 1500);
  assert.equal(r.durationS, 180);
});

test("a short leg list does not throw or invent distance", () => {
  // Directions can come back with fewer legs than points if a chunk failed.
  const r = workingSegment([P, D, D], [leg(5000, 600)], true, NO_SERVICE);
  assert.equal(r.distanceM, 0);
});
