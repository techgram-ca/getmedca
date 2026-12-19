import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchBody, dispatchPush, dispatchTitle } from "./dispatch-push.ts";

const facts = { reference: "A1B2C3", pharmacyName: "Queen West Pharmacy", driverName: "Sam", city: "Toronto" };

test("the headline says what kind of thing happened, not the whole sentence", () => {
  assert.equal(dispatchTitle("pending", facts), "New order placed");
  assert.equal(dispatchTitle("ready_for_delivery", facts), "New order ready for assignment");
  assert.equal(dispatchTitle("assigned", facts), "New order assigned");
  assert.equal(dispatchTitle("picked_up", facts), "Order status updated");
  assert.equal(dispatchTitle("out_for_delivery", facts), "Order status updated");
  assert.equal(dispatchTitle("delivered", facts), "Order status updated");
});

test("a failure keeps a headline of its own", () => {
  assert.equal(dispatchTitle("failed", facts), "Delivery failed");
  assert.notEqual(dispatchTitle("failed", facts), dispatchTitle("delivered", facts));
});

test("before a driver, the body is the pharmacy and where it is going", () => {
  assert.equal(dispatchBody("ready_for_delivery", facts), "Queen West Pharmacy · Toronto");
  assert.equal(dispatchBody("pending", facts), "Queen West Pharmacy · Toronto");
});

test("after a driver, the body is the driver and where it has got to", () => {
  assert.equal(dispatchBody("assigned", facts), "Sam · Driver assigned · Toronto");
  assert.equal(dispatchBody("picked_up", facts), "Sam · Picked up · Toronto");
  assert.equal(dispatchBody("out_for_delivery", facts), "Sam · Out for delivery · Toronto");
  assert.equal(dispatchBody("delivered", facts), "Sam · Delivered · Toronto");
});

test("the order reference is not what a dispatcher reads on a lock screen", () => {
  for (const status of ["ready_for_delivery", "assigned", "picked_up", "delivered"] as const) {
    assert.ok(!dispatchTitle(status, facts).includes("A1B2C3"));
    assert.ok(!dispatchBody(status, facts).includes("A1B2C3"));
  }
});

test("a missing name never reads as a blank", () => {
  assert.equal(dispatchBody("delivered", { reference: "A1B2C3" }), "No driver · Delivered");
  // Whitespace is as empty as absent.
  assert.equal(dispatchBody("delivered", { reference: "X", driverName: "  " }), "No driver · Delivered");
  // With nothing at all to say, at least say which order.
  assert.equal(dispatchBody("ready_for_delivery", { reference: "A1B2C3" }), "A1B2C3");
});

test("handling rides along at the end", () => {
  assert.equal(
    dispatchPush("assigned", { ...facts, handlingNote: "cold chain" }).body,
    "Sam · Driver assigned · Toronto · cold chain",
  );
});
