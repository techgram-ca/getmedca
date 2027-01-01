import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * A structural guard on the one rule that cost real money.
 *
 * deliverOrder used to write five things through five round trips, with
 * the status committed on the first. An order carrying three cents of
 * cash went out delivered and never billed, because the step recording
 * the collection threw and the billing below it never ran.
 *
 * It now commits all five in one statement. What must not come back is a
 * second write alongside that call: anything written separately is
 * outside the transaction again, and the bug returns in a quieter form.
 * Stubbing the whole function to prove this would need a fake for every
 * table it touches and would break on changes that have nothing to do
 * with billing, so the invariant is asserted against the source.
 */
const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "service.ts"), "utf8");

const body = (() => {
  const start = src.indexOf("export async function deliverOrder(");
  assert.notEqual(start, -1, "deliverOrder has been renamed — update this guard");
  const next = src.indexOf("\nexport ", start + 1);
  return src.slice(start, next === -1 ? undefined : next);
})();

test("the delivery is committed by the atomic statement", () => {
  assert.ok(
    body.includes('db.rpc("deliver_order_atomic"'),
    "deliverOrder no longer calls deliver_order_atomic. If the delivery has gone " +
      "back to writing its own rows, the status commits first and any later " +
      "failure can leave the order delivered and unbilled.",
  );
});

test("nothing that belongs in the transaction is written beside it", () => {
  for (const escaped of [
    'from("orders")',
    'from("order_events")',
    'from("proof_of_delivery")',
    'from("order_charges")',
    'from("collections")',
    "chargeDelivery(",
    "chargeRefrigeration(",
    "recordCollections(",
    "transition(db, order",
  ]) {
    assert.ok(
      !body.includes(escaped),
      `deliverOrder writes ${escaped} outside deliver_order_atomic. That write ` +
        `is not in the transaction, so it can fail on its own and leave the ` +
        `delivery half-recorded. Pass it to the statement instead.`,
    );
  }
});

test("the state machine is still checked before anything is written", () => {
  const guard = body.indexOf('canTransition("deliver"');
  const commit = body.indexOf('db.rpc("deliver_order_atomic"');
  assert.notEqual(guard, -1, "deliverOrder no longer checks canTransition");
  assert.ok(guard < commit, "the transition check must come before the commit");
});

test("notifications stay outside the transaction", () => {
  const commit = body.indexOf('db.rpc("deliver_order_atomic"');
  assert.ok(body.indexOf("notify(") > commit, "a message that cannot be unsent must not sit inside a rollback");
  assert.ok(body.indexOf("notifyDispatch(") > commit);
});
