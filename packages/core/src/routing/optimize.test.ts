import { strict as assert } from "node:assert";
import { test } from "node:test";
import { optimizeRoute, type CostMatrix, type RouteStop } from "./optimize.ts";

/** Straight-line cost between points, which is all the solver needs. */
function gridMatrix(points: { x: number; y: number }[]): CostMatrix {
  const n = points.length;
  const distanceM: number[][] = [];
  const durationS: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    distanceM.push([]);
    durationS.push([]);
    for (let j = 0; j < n; j += 1) {
      const d = Math.round(Math.hypot(points[i]!.x - points[j]!.x, points[i]!.y - points[j]!.y) * 1000);
      distanceM[i]!.push(d);
      durationS[i]!.push(Math.round(d / 10));
    }
  }
  return { distanceM, durationS };
}

/** Precedence, checked independently of the solver's own feasibility test. */
function precedenceHolds(order: string[], stops: RouteStop[]): boolean {
  const after = new Map(stops.map((s) => [s.id, s.after ?? null]));
  const seen = new Set<string>();
  for (const id of order) {
    const need = after.get(id);
    if (need && !seen.has(need)) return false;
    seen.add(id);
  }
  return true;
}

test("a parcel is never delivered before it is collected", () => {
  // Deliveries sit right next to the start and the pickups far away, so the
  // shortest route ignoring precedence would visit doorsteps first.
  const stops: RouteStop[] = [
    { id: "pA", kind: "pickup" },
    { id: "pB", kind: "pickup" },
    { id: "d1", kind: "delivery", after: "pA" },
    { id: "d2", kind: "delivery", after: "pA" },
    { id: "d3", kind: "delivery", after: "pB" },
  ];
  const m = gridMatrix([
    { x: 0, y: 0 },   // start
    { x: 9, y: 0 },   // pA — far
    { x: 10, y: 1 },  // pB — far
    { x: 1, y: 0 },   // d1 — next to the start
    { x: 1, y: 1 },   // d2
    { x: 2, y: 0 },   // d3
    { x: 0, y: 0 },   // end
  ]);
  const r = optimizeRoute(stops, m);
  assert.equal(r.order.length, 5);
  assert.ok(precedenceHolds(r.order, stops), `precedence broken: ${r.order.join(" → ")}`);
  assert.ok(r.order.indexOf("pA") < r.order.indexOf("d1"));
  assert.ok(r.order.indexOf("pB") < r.order.indexOf("d3"));
});

test("it interleaves pharmacies when that is shorter", () => {
  // Two clusters at right angles: each pharmacy sits beside its own
  // delivery. Collecting both before delivering either crosses between the
  // clusters twice instead of once.
  //
  // The assertion is on the behaviour, not on one sequence. Several orders
  // can be optimal at once, and a test that names one of them fails the day
  // a tie breaks the other way without anything being wrong.
  const stops: RouteStop[] = [
    { id: "pA", kind: "pickup" },
    { id: "pB", kind: "pickup" },
    { id: "d1", kind: "delivery", after: "pA" },
    { id: "d2", kind: "delivery", after: "pB" },
  ];
  const m = gridMatrix([
    { x: 0, y: 0 },  // start
    { x: 5, y: 0 },  // pA
    { x: 0, y: 7 },  // pB
    { x: 6, y: 0 },  // d1, beside pA
    { x: 0, y: 8 },  // d2, beside pB
    { x: 0, y: 0 },  // end
  ]);
  const r = optimizeRoute(stops, m);
  assert.ok(precedenceHolds(r.order, stops));

  const lastPickup = Math.max(r.order.indexOf("pA"), r.order.indexOf("pB"));
  const firstDelivery = Math.min(r.order.indexOf("d1"), r.order.indexOf("d2"));
  assert.ok(firstDelivery < lastPickup, `expected a delivery before the last pickup, got ${r.order.join(" → ")}`);

  // Strictly shorter than the best route that collects everything first.
  const bothFirst = optimizeRoute(stops, m).totalDistanceM;
  assert.ok(bothFirst < 27000, `interleaved route should beat ~27.5km of collect-all-first, got ${bothFirst}m`);
});

test("the same round twice gives the same route", () => {
  const stops: RouteStop[] = Array.from({ length: 10 }, (_, i) =>
    i < 3
      ? { id: `p${i}`, kind: "pickup" as const }
      : { id: `d${i}`, kind: "delivery" as const, after: `p${i % 3}` },
  );
  const m = gridMatrix(Array.from({ length: 12 }, (_, i) => ({ x: (i * 7) % 11, y: (i * 5) % 13 })));
  const a = optimizeRoute(stops, m);
  const b = optimizeRoute(stops, m);
  assert.deepEqual(a.order, b.order, "a driver who taps twice must see the same route");
  assert.equal(a.totalDistanceM, b.totalDistanceM);
});

test("one pharmacy visited twice keeps each delivery behind its own pickup", () => {
  // What happens when a new order arrives from a pharmacy already left.
  const stops: RouteStop[] = [
    { id: "pA1", kind: "pickup" },
    { id: "d1", kind: "delivery", after: "pA1" },
    { id: "pA2", kind: "pickup" },
    { id: "d2", kind: "delivery", after: "pA2" },
  ];
  const m = gridMatrix([
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 0 },
  ]);
  const r = optimizeRoute(stops, m);
  assert.ok(precedenceHolds(r.order, stops));
  assert.ok(r.order.indexOf("pA2") < r.order.indexOf("d2"));
});

test("a waypoint is placed wherever it is cheapest and blocks nothing", () => {
  const stops: RouteStop[] = [
    { id: "pA", kind: "pickup" },
    { id: "d1", kind: "delivery", after: "pA" },
    { id: "handover", kind: "waypoint" },
  ];
  const m = gridMatrix([
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 0 },
  ]);
  const r = optimizeRoute(stops, m);
  assert.equal(r.order.length, 3);
  assert.ok(r.order.includes("handover"));
  assert.ok(precedenceHolds(r.order, stops));
});

test("the two distances measure different things", () => {
  const stops: RouteStop[] = [
    { id: "p", kind: "pickup" },
    { id: "d", kind: "delivery", after: "p" },
  ];
  // Start and end are 5km away from a 1km working stretch.
  const m = gridMatrix([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 0 }]);
  const r = optimizeRoute(stops, m);
  assert.equal(r.order.join(","), "p,d");
  assert.equal(r.workingDistanceM, 1000, "pickup to delivery only");
  assert.equal(r.totalDistanceM, 5000 + 1000 + 6000, "out, across, and back");
});

test("a delivery whose pickup is not on the round is named, not hidden", () => {
  const stops: RouteStop[] = [
    { id: "p", kind: "pickup" },
    { id: "orphan", kind: "delivery", after: "pGone" },
  ];
  const m = gridMatrix([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 0 }]);
  const r = optimizeRoute(stops, m);
  assert.deepEqual(r.order, ["p"]);
  assert.deepEqual(r.unplaceable, [{ id: "orphan", reason: "missing-pickup" }]);
});

test("an unmeasurable leg is impassable, not free", () => {
  // A null leg is the cheapest leg if treated as zero, so it would be
  // chosen every time and the route would be a lie.
  const stops: RouteStop[] = [{ id: "p", kind: "pickup" }, { id: "q", kind: "pickup" }];
  const m = gridMatrix([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 0 }]);
  for (let i = 0; i < 4; i += 1) {
    (m.distanceM[i] as (number | null)[])[2] = null;
    (m.distanceM[2] as (number | null)[])[i] = null;
  }
  const r = optimizeRoute(stops, m);
  assert.deepEqual(r.order, ["p"]);
  assert.deepEqual(r.unplaceable, [{ id: "q", reason: "unreachable" }]);
});

test("service time is added per stop, and only to the clock", () => {
  const stops: RouteStop[] = [{ id: "p", kind: "pickup" }, { id: "d", kind: "delivery", after: "p" }];
  const m = gridMatrix([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 0 }]);
  const plain = optimizeRoute(stops, m);
  const withService = optimizeRoute(stops, m, { service: { pickupS: 240, deliveryS: 240 } });
  assert.equal(withService.totalDistanceM, plain.totalDistanceM, "parking adds no kilometres");
  assert.equal(withService.totalDurationS, plain.totalDurationS + 480, "four minutes at each of two stops");
});

test("a counter and a door are charged their own times", () => {
  // Two pickups and two drops. Changing only the pharmacy figure must move
  // the estimate by exactly two of them, and leave the distance alone.
  const stops: RouteStop[] = [
    { id: "p1", kind: "pickup" },
    { id: "p2", kind: "pickup" },
    { id: "d1", kind: "delivery", after: "p1" },
    { id: "d2", kind: "delivery", after: "p2" },
  ];
  const m = gridMatrix([
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 0 },
  ]);
  const base = optimizeRoute(stops, m, { service: { pickupS: 300, deliveryS: 120 } });
  const slowerCounters = optimizeRoute(stops, m, { service: { pickupS: 600, deliveryS: 120 } });
  assert.equal(slowerCounters.totalDurationS - base.totalDurationS, 600, "five minutes more at each of two counters");
  assert.equal(slowerCounters.totalDistanceM, base.totalDistanceM, "standing still adds no kilometres");

  const slowerDoors = optimizeRoute(stops, m, { service: { pickupS: 300, deliveryS: 180 } });
  assert.equal(slowerDoors.totalDurationS - base.totalDurationS, 120, "one minute more at each of two doors");

  // Zero means plan on driving alone, which is what the old default did.
  const none = optimizeRoute(stops, m);
  assert.equal(base.totalDurationS - none.totalDurationS, 300 * 2 + 120 * 2);
});

test("a long round still finishes quickly and stays legal", () => {
  // No cap on stops, so the shape of the cost has to be known rather than
  // assumed: 120 stops is well past a realistic day.
  const pickups = 12;
  const deliveries = 108;
  const stops: RouteStop[] = [
    ...Array.from({ length: pickups }, (_, i) => ({ id: `p${i}`, kind: "pickup" as const })),
    ...Array.from({ length: deliveries }, (_, i) => ({
      id: `d${i}`, kind: "delivery" as const, after: `p${i % pickups}`,
    })),
  ];
  const m = gridMatrix(Array.from({ length: stops.length + 2 }, (_, i) => ({
    x: (i * 37) % 97, y: (i * 61) % 89,
  })));
  const began = Date.now();
  const r = optimizeRoute(stops, m);
  const took = Date.now() - began;
  assert.equal(r.order.length, stops.length);
  assert.ok(precedenceHolds(r.order, stops), "precedence must hold at any size");
  assert.ok(took < 15000, `took ${took}ms`);
  console.log(`      (120 stops optimized in ${took}ms)`);
});

// ---------------- where straight-line ordering was misled ----------------

import { detourRatio, isMisleadingLeg } from "./optimize.ts";

test("a leg much longer by road than it looks is flagged", () => {
  // A kilometre apart on the map, eight by road: something is in the way.
  assert.equal(isMisleadingLeg(8000, 1000), true);
  assert.equal(detourRatio(8000, 1000), 8);
});

test("ordinary city driving is not a barrier", () => {
  // One-way systems and block structure put most legs around 1.2-1.4.
  assert.equal(isMisleadingLeg(1300, 1000), false);
  assert.equal(isMisleadingLeg(2400, 1000), false);
});

test("short legs are never flagged, however lopsided", () => {
  // Round the corner and back: a big ratio over a tiny distance is noise,
  // not a ravine, and flagging it would train the driver to ignore flags.
  assert.equal(isMisleadingLeg(900, 100), false);
  assert.equal(detourRatio(900, 100), null);
});

test("a leg that was never measured says nothing", () => {
  assert.equal(detourRatio(0, 5000), null);
  assert.equal(isMisleadingLeg(0, 5000), false);
});
