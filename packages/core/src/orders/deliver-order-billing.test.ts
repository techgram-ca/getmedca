import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * A structural guard, not a behavioural one.
 *
 * deliverOrder runs without a transaction: the status change commits on its
 * own line, and every step after it is a step in which an order can end up
 * delivered but never billed. That is not a theory — an order carrying a
 * collection went out unbilled because the step recording the collection
 * threw, and the billing two lines below it never ran. The money was only
 * found by reconciling a day's takings by hand.
 *
 * Stubbing the whole of deliverOrder to prove this would take a fake for
 * every table it touches, and would break on changes that have nothing to
 * do with billing. The invariant worth keeping is simply that nothing
 * fallible sits between the status and the charge, so that is what this
 * asserts, against the source itself.
 */
const src = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "service.ts"),
  "utf8",
);

const body = (() => {
  const start = src.indexOf("export async function deliverOrder(");
  assert.notEqual(start, -1, "deliverOrder has been renamed — update this guard");
  const next = src.indexOf("\nexport ", start + 1);
  return src.slice(start, next === -1 ? undefined : next);
})();

const at = (needle: string) => {
  const i = body.indexOf(needle);
  assert.notEqual(i, -1, `deliverOrder no longer contains ${needle} — update this guard`);
  return i;
};

test("delivery is billed before anything that can fail", () => {
  const charge = at("chargeDelivery(");
  for (const fallible of ["proof_of_delivery", "recordCollections(", "notify("]) {
    assert.ok(
      charge < at(fallible),
      `${fallible} runs before the billing in deliverOrder. There is no transaction ` +
        `here, so if it throws the order is already delivered and is never charged. ` +
        `Move the chargeDelivery/chargeRefrigeration pair back above it.`,
    );
  }
});

test("the status change still comes first, so nothing bills an undelivered order", () => {
  assert.ok(at('transition(db, order, "deliver"') < at("chargeDelivery("));
});
