import { test } from "node:test";
import assert from "node:assert/strict";
import { collectionRowsFor } from "./service.ts";
import type { OrderRow } from "@getmed/db/types";

const order = (cash: number | null, script: boolean) =>
  ({ cash_to_collect: cash, collect_prescription: script }) as OrderRow;
const answered = (cash: boolean | null, script: boolean | null, note: string | null = null) => ({
  collected_cash: cash,
  collected_cash_note: note,
  collected_prescription: script,
  collected_prescription_note: null,
});

test("an order owing nothing produces no rows", () => {
  assert.deepEqual(collectionRowsFor(order(null, false), answered(null, null)), []);
});

test("a zero is not a collection", () => {
  // The bug: a pharmacy typing 0 made a row asking the driver to account
  // for money nobody was owed — and that row is what broke the billing.
  assert.deepEqual(collectionRowsFor(order(0, false), answered(true, null)), []);
  assert.deepEqual(collectionRowsFor(order(0, false), answered(false, null)), []);
});

test("cash collected becomes one row", () => {
  assert.deepEqual(collectionRowsFor(order(25, false), answered(true, null)), [
    { kind: "cash", amount: 25, collected: true, note: null },
  ]);
});

test("cash refused at the door is still a row, with its reason", () => {
  assert.deepEqual(collectionRowsFor(order(0.03, false), answered(false, null, "typo")), [
    { kind: "cash", amount: 0.03, collected: false, note: "typo" },
  ]);
});

test("an unanswered question records nothing rather than a no", () => {
  assert.deepEqual(collectionRowsFor(order(25, false), answered(null, null)), []);
  assert.deepEqual(collectionRowsFor(order(null, true), answered(null, null)), []);
});

test("cash and a prescription settle as two separate rows", () => {
  const rows = collectionRowsFor(order(40, true), answered(true, true));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.kind), ["cash", "prescription"]);
  assert.equal(rows[1]!.amount, null, "a prescription carries no amount");
});

test("a prescription alone does not invent a cash row", () => {
  assert.deepEqual(collectionRowsFor(order(null, true), answered(null, true)), [
    { kind: "prescription", amount: null, collected: true, note: null },
  ]);
});

test("a long reason is trimmed rather than rejected at the door", () => {
  const rows = collectionRowsFor(order(10, false), answered(false, null, "x".repeat(500)));
  assert.equal(rows[0]!.note!.length, 300);
});
