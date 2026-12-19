import { test } from "node:test";
import assert from "node:assert/strict";
import { describeEvent, type OrderEventLike } from "./events.ts";

const event = (over: Partial<OrderEventLike>): OrderEventLike => ({
  action: "pick_up",
  actor_role: "driver",
  actor_id: "d1",
  actor_name: "Sam Patel",
  subject_name: null,
  to_status: null,
  note: null,
  ...over,
});

test("an assignment names both the dispatcher and the driver", () => {
  assert.equal(
    describeEvent(event({ action: "assign_driver", actor_role: "manager", actor_name: "Dan Mercer", subject_name: "Priya Shah" })),
    "Assigned to Priya Shah by Dan Mercer",
  );
});

test("an admin is marked as one; a dispatcher is just themselves", () => {
  assert.equal(
    describeEvent(event({ action: "assign_driver", actor_role: "admin", actor_name: "Rita Fox", subject_name: "Priya Shah" })),
    "Assigned to Priya Shah by Rita Fox (admin)",
  );
  assert.ok(!describeEvent(event({ action: "assign_driver", actor_role: "manager", actor_name: "Dan Mercer", subject_name: "P" })).includes("admin"));
});

test("the driver who did it is named", () => {
  assert.equal(describeEvent(event({ action: "pick_up" })), "Picked up by driver Sam Patel");
  assert.equal(describeEvent(event({ action: "deliver" })), "Delivered by driver Sam Patel");
});

test("each step of a handover reads as itself", () => {
  assert.equal(
    describeEvent(event({ action: "handover_requested", subject_name: "Priya Shah" })),
    "Handover to Priya Shah raised by driver Sam Patel",
  );
  assert.equal(
    describeEvent(event({ action: "handover_accepted", actor_name: "Priya Shah" })),
    "Handover accepted by driver Priya Shah",
  );
  assert.equal(
    describeEvent(event({ action: "handover_rejected", actor_name: "Priya Shah" })),
    "Handover rejected by driver Priya Shah",
  );
  assert.equal(
    describeEvent(event({ action: "handover_cancelled", actor_role: "manager", actor_name: "Dan Mercer", subject_name: "Priya Shah" })),
    "Handover to Priya Shah cancelled by Dan Mercer",
  );
});

test("a row written before names were stored still reads as a sentence", () => {
  assert.equal(describeEvent(event({ action: "pick_up", actor_name: null })), "Picked up by the driver");
  assert.equal(
    describeEvent(event({ action: "assign_driver", actor_role: "manager", actor_name: null, subject_name: null })),
    "Assigned to a driver by dispatch",
  );
});

test("an action nobody has written wording for is still legible", () => {
  const line = describeEvent(event({ action: "some_new_thing", to_status: "delivered" }));
  assert.equal(line, "Some new thing → Delivered by driver Sam Patel");
  assert.ok(!line.includes("undefined"));
});
