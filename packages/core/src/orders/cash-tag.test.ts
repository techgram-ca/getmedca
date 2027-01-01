import { test } from "node:test";
import assert from "node:assert/strict";
import { cashTag, owesCash } from "./collection.ts";

test("a real amount gets a badge", () => {
  assert.equal(cashTag(12.5), "$12.50");
  assert.equal(cashTag("4.50"), "$4.50");
  assert.equal(cashTag(0.03), "$0.03");
});

test("zero is nothing, not a badge reading $0.00", () => {
  // The bug: a pharmacy typing 0 put "Collect $0.00" on the driver's card.
  assert.equal(cashTag(0), null);
  assert.equal(cashTag("0"), null);
  assert.equal(cashTag("0.00"), null);
  assert.equal(cashTag(-0), null);
});

test("nothing at all is nothing", () => {
  assert.equal(cashTag(null), null);
  assert.equal(cashTag(undefined), null);
  assert.equal(cashTag(""), null);
});

test("rubbish is nothing rather than NaN on a driver's screen", () => {
  assert.equal(cashTag("abc"), null);
  assert.equal(cashTag(Number.NaN), null);
  assert.equal(cashTag(Number.POSITIVE_INFINITY), null);
});

test("a negative amount is not a collection", () => {
  assert.equal(cashTag(-5), null);
});

test("cashTag and owesCash never disagree", () => {
  for (const v of [null, 0, "0", 0.01, 1, -1, 100000, "abc", ""]) {
    const n = v === null || v === "" ? null : Number(v);
    const owes = owesCash({ cash: Number.isFinite(n as number) ? (n as number) : null });
    assert.equal(cashTag(v) != null, owes, `disagreed on ${JSON.stringify(v)}`);
  }
});
