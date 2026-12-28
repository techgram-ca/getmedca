import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTO_ACCEPT_DAYS, collectionState, daysToAnswer, isOutstanding } from "./state";

const NOW = new Date("2026-12-28T15:00:00Z");
const facts = (over: Partial<Parameters<typeof collectionState>[0]> = {}) => ({
  collected: true,
  returnSubmittedAt: null,
  receivedAt: null,
  disputedAt: null,
  resolvedAt: null,
  ...over,
});

test("what the driver never took goes no further", () => {
  assert.equal(collectionState(facts({ collected: false }), NOW), "not_collected");
});

test("collected and not handed back is still with the driver", () => {
  assert.equal(collectionState(facts(), NOW), "with_driver");
});

test("handed back today is waiting on the pharmacy", () => {
  const f = facts({ returnSubmittedAt: "2026-12-28T09:00:00Z" });
  assert.equal(collectionState(f, NOW), "waiting");
});

test("silence past three days counts as yes", () => {
  const f = facts({ returnSubmittedAt: "2026-12-25T09:00:00Z" });
  assert.equal(collectionState(f, NOW), "accepted");
});

test("the deadline itself accepts, rather than waiting one more tick", () => {
  const submitted = "2026-12-25T15:00:00Z";
  assert.equal(collectionState(facts({ returnSubmittedAt: submitted }), NOW), "accepted");
});

test("a pharmacy can say yes before any driver hands it back", () => {
  // The bypass: nothing was submitted, and it is still theirs.
  const f = facts({ receivedAt: "2026-12-28T10:00:00Z" });
  assert.equal(collectionState(f, NOW), "accepted");
});

test("a dispute outranks the clock that would have accepted it", () => {
  const f = facts({ returnSubmittedAt: "2026-12-20T09:00:00Z", disputedAt: "2026-12-21T09:00:00Z" });
  assert.equal(collectionState(f, NOW), "disputed");
});

test("a settled dispute reads as settled, not as open", () => {
  const f = facts({
    returnSubmittedAt: "2026-12-20T09:00:00Z",
    disputedAt: "2026-12-21T09:00:00Z",
    resolvedAt: "2026-12-22T09:00:00Z",
  });
  assert.equal(collectionState(f, NOW), "resolved");
});

test("days left round up, so the last hours are not nothing", () => {
  assert.equal(daysToAnswer("2026-12-28T14:00:00Z", NOW), AUTO_ACCEPT_DAYS);
  // Two hours short of the deadline is still a day on the screen.
  assert.equal(daysToAnswer("2026-12-25T17:00:00Z", NOW), 1);
  // Two hours past it is none, not a negative.
  assert.equal(daysToAnswer("2026-12-25T13:00:00Z", NOW), 0);
  assert.equal(daysToAnswer("2026-12-20T09:00:00Z", NOW), 0);
});

test("outstanding is anything not yet in the pharmacy's hands", () => {
  assert.equal(isOutstanding("with_driver"), true);
  assert.equal(isOutstanding("waiting"), true);
  assert.equal(isOutstanding("disputed"), true);
  assert.equal(isOutstanding("accepted"), false);
  assert.equal(isOutstanding("not_collected"), false);
});
