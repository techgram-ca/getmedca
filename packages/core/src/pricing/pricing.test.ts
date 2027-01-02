import { test } from "node:test";
import assert from "node:assert/strict";
import { DELIVERY_ZONES, FIXED_ZONES, defaultZonePrices, zoneLabel } from "./index.ts";
import { DEFAULT_SETTINGS } from "../settings";

test("Zone 5 is offered but carries no configured price", () => {
  assert.equal(DELIVERY_ZONES.length, 5);
  assert.equal(FIXED_ZONES.includes("zone5" as never), false, "Zone 5 is priced per km, never from a fixed table");
  assert.deepEqual(FIXED_ZONES, ["zone1", "zone2", "zone3", "zone4"]);
});

test("labels cover every zone and fall back for missing ones", () => {
  assert.equal(zoneLabel("zone1"), "Zone 1 · Local");
  assert.equal(zoneLabel("zone2"), "Zone 2 · Nearby");
  assert.equal(zoneLabel("zone3"), "Zone 3 · Regional");
  assert.equal(zoneLabel("zone4"), "Zone 4 · Extended");
  assert.equal(zoneLabel("zone5"), "Zone 5 · Remote");
  assert.equal(zoneLabel(null), "Not set");
});

test("defaults are read as numbers even when the driver returns strings", () => {
  // Spread over the real defaults rather than spelled out in full: this is
  // about one string fee being coerced, and a literal listing every column
  // broke every time the settings row gained one.
  const prices = defaultZonePrices({
    ...DEFAULT_SETTINGS,
    default_zone1_fee: "4.50" as unknown as number,
  });
  assert.deepEqual(prices, { zone1: 4.5, zone2: 8, zone3: 12, zone4: 18 });
});
