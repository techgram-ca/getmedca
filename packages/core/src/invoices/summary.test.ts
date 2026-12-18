import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBreakdown, monthBounds, monthId, type InvoiceLine } from "./summary.ts";

const line = (type: InvoiceLine["type"], fee: number, id = Math.random().toString()): InvoiceLine => ({
  orderId: id,
  deliveredAt: "2026-09-10T12:00:00Z",
  fee,
  type,
  kind: "delivery",
  attempt: 1,
  source: "online",
});

/** A trip that failed and was billed its share of the quoted fee. */
const failedLine = (type: InvoiceLine["type"], fee: number, attempt = 1): InvoiceLine => ({
  ...line(type, fee),
  kind: "failed_delivery",
  attempt,
});

test("groups deliveries by type in a fixed order", () => {
  const rows = buildBreakdown([line("zone2", 8), line("zone1", 5), line("zone1", 5), line("zone5", 20)]);
  assert.deepEqual(rows.map((r) => r.type), ["zone1", "zone2", "zone5"]);
  assert.equal(rows[0]!.count, 2);
  assert.equal(rows[0]!.subtotal, 10);
  assert.equal(rows[0]!.unitPrice, 5);
});

test("reports a unit price only when every order matched it", () => {
  const rows = buildBreakdown([line("zone5", 20), line("zone5", 35)]);
  assert.equal(rows[0]!.count, 2);
  assert.equal(rows[0]!.subtotal, 55);
  assert.equal(rows[0]!.unitPrice, null);
});

test("orders with no type are reported separately, never folded into a tier", () => {
  const rows = buildBreakdown([line("zone1", 5), line(null, 8)]);
  assert.deepEqual(rows.map((r) => r.type), ["zone1", "uncategorised"]);
  assert.equal(rows[1]!.label, "Uncategorised");
  assert.equal(rows[1]!.subtotal, 8);
});

test("empty period produces no rows", () => {
  assert.deepEqual(buildBreakdown([]), []);
});

test("month bounds cover one month in the business's own zone", () => {
  // Midnight on the 1st in Toronto, not in London. Bounded in UTC, the last
  // five hours of January were billed as February, and February's invoice
  // printed its period as starting on the 31st of January.
  const feb = monthBounds("2026-02")!;
  assert.equal(feb.start.toISOString(), "2026-02-01T05:00:00.000Z");
  assert.equal(feb.end.toISOString(), "2026-03-01T05:00:00.000Z");
  // Summer is an hour closer to UTC, so the offset cannot be a constant.
  assert.equal(monthBounds("2026-07")!.start.toISOString(), "2026-07-01T04:00:00.000Z");
  // A month the clocks change inside still starts and ends at local midnight.
  const march = monthBounds("2026-03")!;
  assert.equal(march.start.toISOString(), "2026-03-01T05:00:00.000Z");
  assert.equal(march.end.toISOString(), "2026-04-01T04:00:00.000Z");
  assert.equal(monthBounds("2026-13"), null);
});

test("a delivery late on the last evening belongs to the month it is still in", () => {
  // Nine in the evening on the 30th of November here is already the 1st of
  // December in UTC. The charge belongs on November's invoice.
  assert.equal(monthId(new Date("2026-12-01T02:00:00Z")), "2026-11");
  assert.equal(monthId(new Date("2026-12-01T05:00:00Z")), "2026-12");
});

test("failed attempts bill on their own row, not inside a delivery tier", () => {
  const rows = buildBreakdown([line("zone1", 5), line("zone1", 5), failedLine("zone1", 5)]);
  assert.deepEqual(rows.map((r) => r.type), ["zone1", "failed"]);
  // The delivery tier keeps its clean unit price.
  assert.equal(rows[0]!.count, 2);
  assert.equal(rows[0]!.subtotal, 10);
  assert.equal(rows[0]!.unitPrice, 5);
  assert.equal(rows[1]!.label, "Failed delivery attempts");
  assert.equal(rows[1]!.count, 1);
  assert.equal(rows[1]!.subtotal, 5);
});

test("a retried order bills once per attempt", () => {
  // Attempt 1 failed at half the fee, attempt 2 delivered at the full fee.
  const rows = buildBreakdown([failedLine("zone2", 4, 1), { ...line("zone2", 8), attempt: 2 }]);
  assert.deepEqual(rows.map((r) => r.type), ["zone2", "failed"]);
  assert.equal(rows.reduce((s, r) => s + r.subtotal, 0), 12);
});

test("failed attempts at differing rates report no unit price", () => {
  const rows = buildBreakdown([failedLine("zone1", 5), failedLine("zone2", 8)]);
  assert.equal(rows[0]!.type, "failed");
  assert.equal(rows[0]!.count, 2);
  assert.equal(rows[0]!.unitPrice, null);
});
