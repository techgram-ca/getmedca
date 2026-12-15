import assert from "node:assert/strict";
import { test } from "node:test";
import { businessDay, shiftDay } from "./format";

test("an evening here is still today, not tomorrow in UTC", () => {
  // 8pm Dec 14 in Toronto is 01:00 Dec 15 UTC. The board filed this under
  // the 15th and the admin portal under the 14th; the 14th is right.
  assert.equal(businessDay(new Date("2026-12-15T01:00:00Z")), "2026-12-14");
});

test("just before local midnight is still the same day", () => {
  assert.equal(businessDay(new Date("2026-12-15T04:59:00Z")), "2026-12-14");
});

test("local midnight starts the new day", () => {
  assert.equal(businessDay(new Date("2026-12-15T05:00:00Z")), "2026-12-15");
});

test("it holds across the clock change", () => {
  // EDT (UTC-4) in October, EST (UTC-5) in December.
  assert.equal(businessDay(new Date("2026-10-15T03:30:00Z")), "2026-10-14");
  assert.equal(businessDay(new Date("2026-10-15T04:30:00Z")), "2026-10-15");
});

test("it does not depend on the machine's own clock", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "Pacific/Kiritimati";
    assert.equal(businessDay(new Date("2026-12-15T01:00:00Z")), "2026-12-14");
  } finally {
    process.env.TZ = previous;
  }
});

test("stepping a day stays on the calendar, including over a month end", () => {
  assert.equal(shiftDay("2026-12-14", 1), "2026-12-15");
  assert.equal(shiftDay("2026-12-01", -1), "2026-11-30");
  assert.equal(shiftDay("2027-01-01", -1), "2026-12-31");
  assert.equal(shiftDay("2028-02-28", 1), "2028-02-29");
});

test("stepping over the clock change does not lose or repeat a day", () => {
  // A naive +24h would land on the 1st twice when the clocks go back.
  assert.equal(shiftDay("2026-11-01", 1), "2026-11-02");
  assert.equal(shiftDay("2026-11-02", -1), "2026-11-01");
});
