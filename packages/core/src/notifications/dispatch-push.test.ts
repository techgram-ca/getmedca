import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchBody, dispatchPush, dispatchTitle } from "./dispatch-push.ts";

const facts = { reference: "A1B2C3", pharmacyName: "Queen West Pharmacy", driverName: "Sam", city: "Toronto" };

test("each step says who did it", () => {
  assert.equal(dispatchTitle("pending", facts), "New order placed");
  assert.equal(dispatchTitle("accepted", facts), "Order is accepted by Queen West Pharmacy");
  assert.equal(dispatchTitle("picked_up", facts), "Order is picked up by Sam from Queen West Pharmacy");
  assert.equal(dispatchTitle("out_for_delivery", facts), "Order is out for delivery by Sam");
  assert.equal(dispatchTitle("delivered", facts), "Order delivered by Sam");
});

test("a missing name never reads as a blank", () => {
  const bare = { reference: "A1B2C3" };
  assert.equal(dispatchTitle("accepted", bare), "Order is accepted by the pharmacy");
  assert.equal(dispatchTitle("delivered", bare), "Order delivered by a driver");
  // Whitespace is as empty as absent.
  assert.equal(dispatchTitle("delivered", { reference: "X", driverName: "  " }), "Order delivered by a driver");
});

test("every status has wording of its own", () => {
  const all = [
    "pending", "accepted", "ready_for_delivery", "assigned", "picked_up",
    "out_for_delivery", "delivered", "failed", "rejected", "cancelled", "timed_out",
  ] as const;
  const titles = all.map((s) => dispatchTitle(s, facts));
  assert.equal(new Set(titles).size, all.length);
  for (const t of titles) assert.ok(t.length > 0 && !t.includes("undefined"), t);
});

test("the reference is in the body, so the sentence is not what gets cut", () => {
  assert.ok(dispatchBody("delivered", facts).startsWith("A1B2C3"));
  assert.ok(!dispatchTitle("delivered", facts).includes("A1B2C3"));
  assert.equal(dispatchBody("delivered", facts), "A1B2C3 · Toronto");
  // The pharmacy is only repeated where the title has not already named it.
  assert.equal(dispatchBody("pending", facts), "A1B2C3 · Queen West Pharmacy · Toronto");
  assert.equal(dispatchBody("accepted", facts), "A1B2C3 · Toronto");
});

test("handling rides along at the end", () => {
  assert.equal(
    dispatchPush("assigned", { ...facts, handlingNote: "cold chain" }).body,
    "A1B2C3 · Queen West Pharmacy · Toronto · cold chain",
  );
});
