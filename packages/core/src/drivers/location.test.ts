import assert from "node:assert/strict";
import { test } from "node:test";
import { LOCATION_MIN_INTERVAL_MS, LOCATION_STALE_MS, isStale, plausibleFix, shouldRecord } from "./location.ts";

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

// Which fixes are worth believing.

test("a position in and around Ontario is taken", () => {
  assert.equal(plausibleFix({ lat: 43.6532, lng: -79.3832 }), true); // Toronto
  assert.equal(plausibleFix({ lat: 45.4215, lng: -75.6972 }), true); // Ottawa
});

test("nothing that cannot be a driver", () => {
  // 0,0 is the Atlantic, and it is what a phone with no fix reports often
  // enough that a pin would appear there.
  assert.equal(plausibleFix({ lat: 0, lng: 0 }), false);
  assert.equal(plausibleFix({ lat: 51.5, lng: -0.12 }), false); // London
  assert.equal(plausibleFix({ lat: Number.NaN, lng: -79.4 }), false);
});

// How old is too old to plan around.

test("a fresh fix is not stale", () => {
  assert.equal(isStale(ago(60_000)), false);
  assert.equal(isStale(ago(LOCATION_STALE_MS - 1_000)), false);
});

test("past the threshold, and with nothing at all, it is", () => {
  assert.equal(isStale(ago(LOCATION_STALE_MS + 1_000)), true);
  // A driver who has never reported is never current.
  assert.equal(isStale(null), true);
  assert.equal(isStale("not a date"), true);
});

// How often a phone's report is actually written.

test("the first report is always written", () => {
  assert.equal(shouldRecord(null), true);
});

test("a second report inside the interval is dropped", () => {
  assert.equal(shouldRecord(ago(5_000)), false);
  assert.equal(shouldRecord(ago(LOCATION_MIN_INTERVAL_MS - 1_000)), false);
});

test("once the interval has passed it is written again", () => {
  assert.equal(shouldRecord(ago(LOCATION_MIN_INTERVAL_MS + 1_000)), true);
});
