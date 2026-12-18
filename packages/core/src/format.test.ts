import { test } from "node:test";
import assert from "node:assert/strict";
import { businessDay, dayBounds, defaultDateWindow, isOnLocalDay, normalizePhone, pharmacySlug, startOfBusinessDay } from "./format";

test("the default window is today and the four days before it", () => {
  const w = defaultDateWindow(5, new Date("2026-09-30T14:00:00Z"));
  assert.equal(w.to, "2026-09-30");
  assert.equal(w.from, "2026-09-26", "five days inclusive, not five days back");
});

test("the window is anchored to the day it is here, not in UTC", () => {
  // Half past eight on a September evening in Toronto is already the next
  // day in UTC. A board opened after dinner used to jump to tomorrow —
  // empty — and the day's own orders fell off the bottom of the window.
  const evening = new Date("2026-10-01T00:30:00Z");
  assert.equal(defaultDateWindow(5, evening).to, "2026-09-30");
  assert.equal(businessDay(evening), "2026-09-30");
});

test("the window covers whole local days, with the last day included", () => {
  const { startIso, endIso } = dayBounds("2026-09-26", "2026-09-30");
  // Midnight in Toronto, which is 04:00 UTC in the summer. The end is the
  // start of the following day, so an order placed at 23:59 on the last day
  // is inside the window — an `lte` on that date would miss it.
  assert.equal(startIso, "2026-09-26T04:00:00.000Z");
  assert.equal(endIso, "2026-10-01T04:00:00.000Z");
});

test("a single-day window is a whole day, including the ones that are not 24 hours", () => {
  const hours = (from: string, to: string) => {
    const { startIso, endIso } = dayBounds(from, to);
    return (new Date(endIso).getTime() - new Date(startIso).getTime()) / 3_600_000;
  };
  assert.equal(hours("2026-09-30", "2026-09-30"), 24);
  // The clocks go back on 1 November 2026 and forward on 8 March.
  assert.equal(hours("2026-11-01", "2026-11-01"), 25);
  assert.equal(hours("2026-03-08", "2026-03-08"), 23);
});

test("a timestamp is matched against the day it was here", () => {
  assert.equal(isOnLocalDay("2026-09-30T16:00:00Z", "2026-09-30"), true);
  assert.equal(isOnLocalDay("2026-09-30T16:00:00Z", "2026-09-29"), false);
  // Half past eight in the evening here, already tomorrow in UTC.
  assert.equal(isOnLocalDay("2026-10-01T00:30:00Z", "2026-09-30"), true);
  assert.equal(isOnLocalDay("2026-10-01T00:30:00Z", "2026-10-01"), false);
  assert.equal(isOnLocalDay(null, "2026-09-30"), false);
  assert.equal(isOnLocalDay("not a date", "2026-09-30"), false);
});

test("a day starts at midnight here, in either half of the year", () => {
  assert.equal(startOfBusinessDay("2026-01-05").toISOString(), "2026-01-05T05:00:00.000Z");
  assert.equal(startOfBusinessDay("2026-07-05").toISOString(), "2026-07-05T04:00:00.000Z");
});

test("a pharmacy slug carries its postal code, so one chain can have many branches", () => {
  // The case that prompted this: the same name in three places.
  assert.equal(pharmacySlug("Shoppers Drug Mart", "M5V 3A8"), "shoppers-drug-mart-m5v3a8");
  assert.equal(pharmacySlug("Shoppers Drug Mart", "L6P 1A1"), "shoppers-drug-mart-l6p1a1");
  assert.notEqual(
    pharmacySlug("Shoppers Drug Mart", "M5V 3A8"),
    pharmacySlug("Shoppers Drug Mart", "M5V 2T6"),
    "two branches in the same FSA must still differ",
  );
});

test("a postal code is normalised however it was typed", () => {
  for (const typed of ["M5V 3A8", "m5v3a8", "  M5V3A8 ", "m5v-3a8"]) {
    assert.equal(pharmacySlug("Rx Depot", typed), "rx-depot-m5v3a8", `${typed} should normalise`);
  }
});

test("an unusable postal code leaves the slug alone rather than appending rubbish", () => {
  assert.equal(pharmacySlug("Rx Depot", null), "rx-depot");
  assert.equal(pharmacySlug("Rx Depot", ""), "rx-depot");
  assert.equal(pharmacySlug("Rx Depot", "not a postcode"), "rx-depot");
  // Only the forward sortation area is usable, so that is what is used.
  assert.equal(pharmacySlug("Rx Depot", "M5V"), "rx-depot-m5v");
});

test("a very long name cannot push the postal code out of the slug", () => {
  const slug = pharmacySlug("The Greater Metropolitan Community Pharmacy and Wellness Dispensary of Ontario", "M5V 3A8");
  assert.ok(slug.endsWith("-m5v3a8"), `postal code missing from ${slug}`);
  assert.ok(slug.length <= 60, `slug too long: ${slug.length}`);
  assert.ok(!slug.includes("--"), "no doubled separator where the name was cut");
});

test("a Canadian mobile is stored one way, however it is typed", () => {
  // Every form writes +1XXXXXXXXXX, so the same person entered at a counter
  // and entered on an order is one record rather than two.
  for (const typed of [
    "4165551234",
    "416 555 1234",
    "(416) 555-1234",
    "416-555-1234",
    "416.555.1234",
    "+1 416 555 1234",
    "1-416-555-1234",
    "  4165551234  ",
  ]) {
    assert.equal(normalizePhone(typed), "+14165551234", typed);
  }
});

test("anything that is not ten digits is refused, not guessed at", () => {
  for (const bad of ["", "416555123", "41655512345", "2-416-555-1234", "abc", "+44 20 7946 0000"]) {
    assert.equal(normalizePhone(bad), null, bad);
  }
});
