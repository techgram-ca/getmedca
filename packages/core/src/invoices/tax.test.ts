import assert from "node:assert/strict";
import { test } from "node:test";
import { HST_PERCENT, taxOn, withTax } from "./tax.ts";

test("thirteen per cent, to the cent", () => {
  assert.equal(HST_PERCENT, 13);
  assert.equal(taxOn(100), 13);
  assert.equal(taxOn(8), 1.04);
  // 149.99 * 0.13 is 19.4987, which is 19.50 on an invoice and not 19.4987.
  assert.equal(taxOn(149.99), 19.5);
});

test("tax is added on top of the charges, never carved out", () => {
  // A zone priced at $8 bills $8 plus tax: the pharmacy configured $8 and
  // sees $8 everywhere else in the product.
  assert.deepEqual(withTax(8), { subtotal: 8, tax: 1.04, total: 9.04 });
  assert.deepEqual(withTax(100), { subtotal: 100, tax: 13, total: 113 });
});

test("a month with nothing delivered owes nothing, tax included", () => {
  assert.deepEqual(withTax(0), { subtotal: 0, tax: 0, total: 0 });
});

test("the total is the rounded parts, so the invoice adds up as printed", () => {
  // Each line is shown to the cent, so the total has to be the sum of what
  // is on the page rather than of what is behind it.
  const { subtotal, tax, total } = withTax(33.33);
  assert.equal(tax, 4.33);
  assert.equal(total, 37.66);
  assert.equal(round(subtotal + tax), total);
});

const round = (n: number) => Math.round(n * 100) / 100;
