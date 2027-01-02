import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTO_ACCEPT_DAYS, collectionState, daysToAnswer, isOpen, isOutstanding } from "./state";

const NOW = new Date("2026-12-28T15:00:00Z");
const facts = (over: Partial<Parameters<typeof collectionState>[0]> = {}) => ({
  collected: true,
  collectedAt: null,
  returnSubmittedAt: null,
  receivedAt: null,
  disputedAt: null,
  resolvedAt: null,
  ...over,
});

test("a door answer with no time on it settles rather than opening a clock nothing closes", () => {
  assert.equal(collectionState(facts({ collected: false, collectedAt: null }), NOW), "not_collected_closed");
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
  // A driver's "could not collect" is outstanding while its three days
  // run, and settled only once they have.
  assert.equal(isOutstanding("not_collected"), true);
  assert.equal(isOutstanding("not_collected_closed"), false);
});


// ---------------------------------------------------------------------
// "The driver says they could not collect"
//
// This used to end the matter the moment it was said: the row settled on
// the spot, the driver's own screen filed it away, and the pharmacy was
// shown a card with nothing to press. The driver's word was the last one
// on a claim about money, which is the one place it should not be.
// ---------------------------------------------------------------------

const AT_DOOR = "2026-12-27T09:00:00Z";
const missed = (over = {}) => facts({ collected: false, collectedAt: AT_DOOR, ...over });

test("a driver's no is open while the three days run", () => {
  assert.equal(collectionState(missed(), NOW), "not_collected");
});

test("and the driver still sees it as outstanding, not filed away", () => {
  assert.equal(isOutstanding(collectionState(missed(), NOW)), true);
});

test("the pharmacy can still answer it while it is open", () => {
  assert.equal(isOpen(collectionState(missed(), NOW)), true);
});

test("three days of silence closes it", () => {
  const after = new Date(new Date(AT_DOOR).getTime() + AUTO_ACCEPT_DAYS * 86_400_000 + 1000);
  assert.equal(collectionState(missed(), after), "not_collected_closed");
  assert.equal(isOutstanding(collectionState(missed(), after)), false);
});

test("the last minute before the deadline is still open", () => {
  const just = new Date(new Date(AT_DOOR).getTime() + AUTO_ACCEPT_DAYS * 86_400_000 - 60_000);
  assert.equal(collectionState(missed(), just), "not_collected");
});

test("the pharmacy agreeing closes it early", () => {
  assert.equal(
    collectionState(missed({ receivedAt: "2026-12-27T10:00:00Z" }), NOW),
    "not_collected_closed",
  );
});

test("the pharmacy querying it makes it a query, not a closed matter", () => {
  // The whole point: before this, a query on a not-collected row changed
  // nothing anybody could see.
  assert.equal(collectionState(missed({ disputedAt: "2026-12-27T10:00:00Z" }), NOW), "disputed");
  assert.equal(isOutstanding("disputed"), true);
});

test("a query outlives the three days rather than being closed by them", () => {
  const after = new Date(new Date(AT_DOOR).getTime() + AUTO_ACCEPT_DAYS * 86_400_000 + 1000);
  assert.equal(collectionState(missed({ disputedAt: "2026-12-27T10:00:00Z" }), after), "disputed");
});

test("an admin resolving it ends it whatever the door said", () => {
  assert.equal(
    collectionState(missed({ disputedAt: "2026-12-27T10:00:00Z", resolvedAt: "2026-12-29T10:00:00Z" }), NOW),
    "resolved",
  );
});

test("none of this moved what happens to money that was collected", () => {
  assert.equal(collectionState(facts(), NOW), "with_driver");
  assert.equal(collectionState(facts({ returnSubmittedAt: "2026-12-27T09:00:00Z" }), NOW), "waiting");
  assert.equal(collectionState(facts({ receivedAt: "2026-12-27T09:00:00Z" }), NOW), "accepted");
});
