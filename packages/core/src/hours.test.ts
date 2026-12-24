import assert from "node:assert/strict";
import { test } from "node:test";
import { pharmacyStatus } from "./hours.ts";

// Toronto is UTC-5 in January, so 14:00Z is 9am there.
const toronto = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 0, 5, (h ?? 0) + 5, m ?? 0));
};
const nineToFive = { mon: { open: "09:00", close: "17:00" } };

test("a counter in the middle of its day is open, and says until when", () => {
  const s = pharmacyStatus(nineToFive, toronto("12:00"));
  assert.equal(s.state, "open");
  assert.equal(s.label, "Open until 5:00 PM");
});

test("the last hour before closing is called out, with how long is left", () => {
  const s = pharmacyStatus(nineToFive, toronto("16:20"));
  assert.equal(s.state, "closing");
  assert.equal(s.label, "Closes in 40 min");
});

test("an hour out exactly is already closing soon", () => {
  assert.equal(pharmacyStatus(nineToFive, toronto("16:00")).state, "closing");
  assert.equal(pharmacyStatus(nineToFive, toronto("15:59")).state, "open");
});

test("after the shutters come down it is closed, not closing", () => {
  const s = pharmacyStatus(nineToFive, toronto("17:00"));
  assert.equal(s.state, "closed");
  assert.equal(s.label, "Closed");
});

test("before opening it says when to come back", () => {
  assert.deepEqual(pharmacyStatus(nineToFive, toronto("08:00")), {
    state: "closed",
    label: "Opens 9:00 AM",
  });
});

test("a day marked closed, and a day with no hours at all, both read closed today", () => {
  assert.equal(pharmacyStatus({ mon: { open: "09:00", close: "17:00", closed: true } }, toronto("12:00")).label, "Closed today");
  assert.equal(pharmacyStatus({}, toronto("12:00")).label, "Closed today");
  assert.equal(pharmacyStatus(null, toronto("12:00")).state, "closed");
});
