import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collectionGaps,
  hasCollectionDuty,
  owesCash,
  resolveCollection,
  type CollectionDuty,
} from "./collection.ts";

const none: CollectionDuty = { cash: null, prescription: false };
const cashOnly: CollectionDuty = { cash: 42.5, prescription: false };
const both: CollectionDuty = { cash: 20, prescription: true };

test("a zero amount owes nothing", () => {
  assert.equal(owesCash({ cash: 0 }), false);
  assert.equal(owesCash({ cash: null }), false);
  assert.equal(owesCash({ cash: 0.01 }), true);
  assert.equal(hasCollectionDuty({ cash: 0, prescription: false }), false);
  assert.equal(hasCollectionDuty({ cash: 0, prescription: true }), true);
});

test("nothing owed stores nothing, whatever the client sent", () => {
  const record = resolveCollection(none, {
    cash: { collected: true, note: "took it" },
    prescription: { collected: false, note: "patient lost it" },
  });
  assert.deepEqual(record, {
    collected_cash: null,
    collected_cash_note: null,
    collected_prescription: null,
    collected_prescription_note: null,
  });
});

test("an unanswered question is null, not a no", () => {
  const record = resolveCollection(cashOnly, {});
  assert.equal(record.collected_cash, null);
  assert.equal(record.collected_prescription, null);
});

test("a reason is kept only against a no", () => {
  const record = resolveCollection(both, {
    cash: { collected: true, note: "  counted it  " },
    prescription: { collected: false, note: "  nobody could find it  " },
  });
  assert.equal(record.collected_cash, true);
  assert.equal(record.collected_cash_note, null);
  assert.equal(record.collected_prescription, false);
  assert.equal(record.collected_prescription_note, "nobody could find it");
});

test("a blank reason against a no is not a reason", () => {
  const record = resolveCollection(cashOnly, { cash: { collected: false, note: "   " } });
  assert.equal(record.collected_cash, false);
  assert.equal(record.collected_cash_note, null);
});

test("a long reason is cut to the column's length", () => {
  const record = resolveCollection(cashOnly, { cash: { collected: false, note: "x".repeat(400) } });
  assert.equal(record.collected_cash_note?.length, 300);
});

test("the screen asks about each duty, and why on a no", () => {
  assert.deepEqual(collectionGaps(none, {}), []);
  assert.deepEqual(collectionGaps(both, {}), [
    "Say whether you collected the cash",
    "Say whether you collected the prescription",
  ]);
  assert.deepEqual(
    collectionGaps(both, { cash: { collected: true, note: null }, prescription: { collected: false, note: null } }),
    ["Say why the prescription was not collected"],
  );
  assert.deepEqual(
    collectionGaps(both, {
      cash: { collected: false, note: "patient had no cash" },
      prescription: { collected: true, note: null },
    }),
    [],
  );
});
