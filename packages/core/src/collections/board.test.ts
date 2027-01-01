import { test } from "node:test";
import assert from "node:assert/strict";
import { boardStatus } from "./board.ts";

test("a pharmacy's request shows before anyone has been", () => {
  // The half the collections table cannot answer: it has no row yet.
  assert.equal(boardStatus(null, null), "requested");
});

test("delivered with no answer is not the same as never asked", () => {
  assert.equal(boardStatus(null, "2026-12-30T21:54:00Z"), "no_answer");
});

test("a driver who went and could not collect keeps its own status", () => {
  // This is the one that was missing from the board entirely: the old
  // query only read rows where collected was true.
  assert.equal(boardStatus("not_collected", "2026-12-30T21:54:00Z"), "not_collected");
});

test("carrying, waiting and queried pass through unchanged", () => {
  assert.equal(boardStatus("with_driver", "2026-12-31T16:00:00Z"), "with_driver");
  assert.equal(boardStatus("waiting", "2026-12-29T19:00:00Z"), "waiting");
  assert.equal(boardStatus("disputed", "2026-12-24T19:00:00Z"), "disputed");
});

test("both ways of finishing read as settled", () => {
  assert.equal(boardStatus("accepted", "2026-12-22T19:00:00Z"), "settled");
  assert.equal(boardStatus("resolved", "2026-12-22T19:00:00Z"), "settled");
});

test("an outcome always wins over the delivery timestamp", () => {
  // A row exists, so the question was answered whatever the order says.
  assert.equal(boardStatus("with_driver", null), "with_driver");
});

// ---------------------------------------------------------------------
// When a collection stopped being open
// ---------------------------------------------------------------------

import { settledAt } from "./board.ts";

const open = { resolvedAt: null, receivedAt: null, returnSubmittedAt: null };

test("still with the driver has no settlement date", () => {
  assert.equal(settledAt(open), null);
});

test("handed back but still inside the three days is not settled", () => {
  const submitted = "2026-12-30T17:00:00.000Z";
  assert.equal(settledAt({ ...open, returnSubmittedAt: submitted }, new Date("2026-12-31T17:00:00Z")), null);
});

test("nobody objected for three days, so the clock settles it", () => {
  // No timestamp exists for this anywhere: it has to be derived, the same
  // way the status is, or the Settled tab cannot date it.
  const submitted = "2026-12-30T17:00:00.000Z";
  assert.equal(
    settledAt({ ...open, returnSubmittedAt: submitted }, new Date("2027-01-03T09:00:00Z")),
    "2027-01-02T17:00:00.000Z",
  );
});

test("a pharmacy confirming beats the clock", () => {
  assert.equal(
    settledAt(
      { resolvedAt: null, receivedAt: "2026-12-31T10:00:00.000Z", returnSubmittedAt: "2026-12-30T17:00:00.000Z" },
      new Date("2027-01-05T00:00:00Z"),
    ),
    "2026-12-31T10:00:00.000Z",
  );
});

test("an admin settling a query beats everything", () => {
  assert.equal(
    settledAt(
      { resolvedAt: "2027-01-04T12:00:00.000Z", receivedAt: "2026-12-31T10:00:00.000Z", returnSubmittedAt: "2026-12-30T17:00:00.000Z" },
      new Date("2027-01-05T00:00:00Z"),
    ),
    "2027-01-04T12:00:00.000Z",
  );
});

test("the settlement date does not drift as time passes", () => {
  // It is the moment the three days ran out, not the moment somebody looked.
  const submitted = "2026-12-30T17:00:00.000Z";
  const a = settledAt({ ...open, returnSubmittedAt: submitted }, new Date("2027-01-03T09:00:00Z"));
  const b = settledAt({ ...open, returnSubmittedAt: submitted }, new Date("2027-06-01T09:00:00Z"));
  assert.equal(a, b);
});
