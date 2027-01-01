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
