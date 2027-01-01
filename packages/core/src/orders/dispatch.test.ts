import { strict as assert } from "node:assert";
import { test } from "node:test";
import { groupForDispatch, unassignedCount, type DispatchStop, type DispatchTask } from "./dispatch.ts";

const RX = { id: "ph1", name: "Bolton Family Pharmacy", address: "12 Queen St", lat: 43.8, lng: -79.7 };
const RX2 = { id: "ph2", name: "Vaughan Rx", address: "9 King St", lat: 43.9, lng: -79.5 };

let n = 0;
const stop = (
  over: Partial<DispatchStop> & { pharmacy?: DispatchTask["pharmacy"] } = {},
): DispatchStop & { pharmacy: DispatchTask["pharmacy"] } => ({
  orderId: `o${++n}`,
  reference: `R${n}`,
  patientName: "A Patient",
  address: "1 Main St",
  city: "Bolton",
  postalCode: "L7E 1A1",
  notes: null,
  driverNotes: null,
  zone: "zone1",
  status: "ready_for_delivery",
  lat: 43.8,
  lng: -79.7,
  handling: { refrigeration: false, narcotics: false, cash: null, prescription: false },
  bagNumber: null,
  driver: null,
  readyAt: "2026-12-12T09:00:00Z",
  price: 8.5,
  pharmacy: RX,
  ...over,
});

test("one pharmacy's deliveries become one pickup with many stops", () => {
  const tasks = groupForDispatch([stop(), stop(), stop()], "pharmacy");
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]!.stops.length, 3);
  assert.equal(tasks[0]!.pharmacy.name, "Bolton Family Pharmacy");
  assert.equal(tasks[0]!.driver, null);
});

test("two pharmacies never share a card", () => {
  const tasks = groupForDispatch([stop(), stop({ pharmacy: RX2 })], "pharmacy");
  assert.equal(tasks.length, 2);
});

test("five deliveries split two ways become two cards", () => {
  // The case from the brief: 2 to one driver, 3 to another, one pharmacy.
  const a = { id: "d1", name: "Yuvi" };
  const b = { id: "d2", name: "Ahmed" };
  const tasks = groupForDispatch(
    [
      stop({ driver: a, status: "assigned" }),
      stop({ driver: a, status: "assigned" }),
      stop({ driver: b, status: "assigned" }),
      stop({ driver: b, status: "assigned" }),
      stop({ driver: b, status: "assigned" }),
    ],
    "pharmacy-and-driver",
  );
  assert.equal(tasks.length, 2);
  const byDriver = Object.fromEntries(tasks.map((t) => [t.driver!.name, t.stops.length]));
  assert.deepEqual(byDriver, { Yuvi: 2, Ahmed: 3 });
  // Each card still has its one pickup.
  for (const t of tasks) assert.equal(t.pharmacy.id, "ph1");
});

test("the same five grouped for the unassigned queue stay one card", () => {
  const a = { id: "d1", name: "Yuvi" };
  const tasks = groupForDispatch([stop({ driver: a }), stop({ driver: a })], "pharmacy");
  assert.equal(tasks.length, 1);
});

test("a half-assigned run claims no driver", () => {
  // Grouped by pharmacy alone, one assigned stop must not put a driver's
  // name on a card that still has unassigned work in it.
  const tasks = groupForDispatch([stop({ driver: { id: "d1", name: "Yuvi" } }), stop()], "pharmacy");
  assert.equal(tasks[0]!.driver, null);
  assert.equal(unassignedCount(tasks[0]!), 1);
});

test("the oldest pickup is at the top", () => {
  const tasks = groupForDispatch(
    [
      stop({ readyAt: "2026-12-12T15:00:00Z" }),
      stop({ pharmacy: RX2, readyAt: "2026-12-12T07:00:00Z" }),
    ],
    "pharmacy",
  );
  assert.equal(tasks[0]!.pharmacy.id, "ph2", "the one waiting longest comes first");
});

test("stops within a card are ordered by postal code", () => {
  const tasks = groupForDispatch(
    [stop({ postalCode: "L7E 9Z9" }), stop({ postalCode: "L7E 1A1" }), stop({ postalCode: null })],
    "pharmacy",
  );
  assert.deepEqual(tasks[0]!.stops.map((s) => s.postalCode), ["L7E 1A1", "L7E 9Z9", null]);
});

test("a card with no stops cannot exist", () => {
  assert.deepEqual(groupForDispatch([], "pharmacy"), []);
});
