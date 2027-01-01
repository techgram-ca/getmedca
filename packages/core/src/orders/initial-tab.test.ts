import { test } from "node:test";
import assert from "node:assert/strict";
import { initialDispatchTab } from "./dispatch.ts";

const c = (o: Partial<Parameters<typeof initialDispatchTab>[0]> = {}) =>
  ({ unassigned: 0, assigned: 0, onRoad: 0, completed: 0, ...o });

test("anything waiting for a driver wins, on any day", () => {
  assert.equal(initialDispatchTab(c({ unassigned: 2, assigned: 9, completed: 9, onRoad: 9 }), true), "unassigned");
  assert.equal(initialDispatchTab(c({ unassigned: 1 }), false), "unassigned");
});

test("nothing to assign but a round in progress lands on assigned", () => {
  assert.equal(initialDispatchTab(c({ assigned: 3, completed: 9 }), true), "assigned");
  assert.equal(initialDispatchTab(c({ assigned: 3 }), false), "assigned");
});

test("on today, a van on the road is enough to land on assigned", () => {
  // Its own section carries the day: the Assigned list can be empty and
  // the tab still has something to show.
  assert.equal(initialDispatchTab(c({ onRoad: 2, completed: 5 }), true), "assigned");
});

test("on any other day a van on the road must not steer the tab", () => {
  // The on-road card only renders on today, so Assigned would be wholly
  // empty here: no rows for that day, and no card either.
  assert.equal(initialDispatchTab(c({ onRoad: 2, completed: 5 }), false), "completed");
  assert.equal(initialDispatchTab(c({ onRoad: 2 }), false), "completed");
});

test("with the queue clear, the day's record is the answer", () => {
  assert.equal(initialDispatchTab(c({ completed: 4 }), true), "completed");
  assert.equal(initialDispatchTab(c({ completed: 4 }), false), "completed");
});

test("a day with nothing on it at all still opens on its record", () => {
  // Not Unassigned: that tab says every ready delivery has a driver,
  // which on a day that had no deliveries is not true of anything.
  assert.equal(initialDispatchTab(c(), false), "completed");
  assert.equal(initialDispatchTab(c(), true), "completed");
});

test("the tab it picks is never one it was told is empty, bar the last resort", () => {
  for (const u of [0, 2]) for (const a of [0, 2]) for (const r of [0, 2]) for (const f of [0, 2])
    for (const today of [true, false]) {
      const counts = { unassigned: u, assigned: a, onRoad: r, completed: f };
      const tab = initialDispatchTab(counts, today);
      if (tab === "unassigned") assert.ok(u > 0, JSON.stringify(counts));
      if (tab === "assigned") assert.ok(a > 0 || (today && r > 0), JSON.stringify(counts));
    }
});
