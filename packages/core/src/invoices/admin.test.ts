import assert from "node:assert/strict";
import { test } from "node:test";
import { isClosedMonth, monthLabel, reminderBody, reminderSubject, summarise, type AdminInvoiceRow } from "./admin";

const row = (over: Partial<AdminInvoiceRow> = {}): AdminInvoiceRow => ({
  pharmacyId: "p1",
  pharmacyName: "Test Pharmacy",
  email: "billing@example.com",
  period: "2025-04",
  deliveredCount: 10,
  failedCount: 0,
  subtotal: 125,
  tax: 16.25,
  total: 141.25,
  paidAt: null,
  paymentNote: null,
  amountPaid: null,
  reminderCount: 0,
  reminderLastSentAt: null,
  closed: true,
  ...over,
});

test("a month is open until the moment it ends here, not in UTC", () => {
  assert.equal(isClosedMonth("2025-04", new Date("2025-04-30T23:59:59Z")), false);
  // April ends at midnight in Toronto, which is four in the morning UTC.
  // Those four hours are still April's business: closing the month at
  // midnight UTC declared it settled while deliveries were still going out.
  assert.equal(isClosedMonth("2025-04", new Date("2025-05-01T00:00:00Z")), false);
  assert.equal(isClosedMonth("2025-04", new Date("2025-05-01T03:59:59Z")), false);
  assert.equal(isClosedMonth("2025-04", new Date("2025-05-01T04:00:00Z")), true);
  assert.equal(isClosedMonth("2025-04", new Date("2025-04-01T04:00:00Z")), false);
});

test("a malformed period is never treated as closed", () => {
  assert.equal(isClosedMonth("2025-13"), false);
  assert.equal(isClosedMonth("nonsense"), false);
  assert.equal(monthLabel("nonsense"), "nonsense");
});

test("the month label does not drift with the machine's time zone", () => {
  // A UTC month start is the previous evening in Toronto; naive formatting
  // would label the April invoice "March".
  const previous = process.env.TZ;
  process.env.TZ = "America/Toronto";
  try {
    assert.equal(monthLabel("2025-04"), "April 2025");
  } finally {
    process.env.TZ = previous;
  }
});

test("outstanding is billed minus what was actually settled", () => {
  const t = summarise([row({ total: 100 }), row({ pharmacyId: "p2", total: 50, paidAt: "x", amountPaid: 50 })]);
  assert.equal(t.billed, 150);
  assert.equal(t.paid, 50);
  assert.equal(t.outstanding, 100);
  assert.equal(t.pharmacies, 2);
  assert.equal(t.unpaidPharmacies, 1);
});

test("a month that grew after it was paid still shows the difference owed", () => {
  // Marked paid at $400; a late failed-attempt charge took it to $430.
  const t = summarise([row({ total: 430, paidAt: "x", amountPaid: 400 })]);
  assert.equal(t.paid, 400);
  assert.equal(t.outstanding, 30);
});

test("a paid row with no recorded amount falls back to its total", () => {
  const t = summarise([row({ total: 125, paidAt: "x", amountPaid: null })]);
  assert.equal(t.outstanding, 0);
});

test("money sums to cents, not to floating-point dust", () => {
  const t = summarise([row({ total: 0.1 }), row({ pharmacyId: "p2", total: 0.2 })]);
  assert.equal(t.billed, 0.3);
});

test("a pharmacy owing nothing is not counted as unpaid", () => {
  const t = summarise([row({ total: 0 })]);
  assert.equal(t.unpaidPharmacies, 0);
});

test("the first notice reads as a notice and the next as a chase", () => {
  const first = reminderBody({
    pharmacyName: "Test", period: "2025-04", total: "$125.00",
    deliveredCount: 10, failedCount: 0, invoiceUrl: "https://x/invoices/2025-04", previousReminders: 0,
  });
  assert.match(first, /is ready/);
  assert.doesNotMatch(first, /still outstanding/);

  const second = reminderBody({
    pharmacyName: "Test", period: "2025-04", total: "$125.00",
    deliveredCount: 10, failedCount: 0, invoiceUrl: "https://x/invoices/2025-04", previousReminders: 1,
  });
  assert.match(second, /still outstanding/);
});

test("the reminder states the figure and links the breakdown", () => {
  const body = reminderBody({
    pharmacyName: "Test", period: "2025-04", total: "$125.00",
    deliveredCount: 10, failedCount: 2, invoiceUrl: "https://x/invoices/2025-04", previousReminders: 0,
  });
  assert.match(body, /\$125\.00/);
  assert.match(body, /https:\/\/x\/invoices\/2025-04/);
  assert.match(body, /Failed attempts billed: 2/);
});

test("no failed attempts means no line about them", () => {
  const body = reminderBody({
    pharmacyName: "Test", period: "2025-04", total: "$125.00",
    deliveredCount: 10, failedCount: 0, invoiceUrl: "https://x", previousReminders: 0,
  });
  assert.doesNotMatch(body, /Failed attempts/);
});

test("the subject names the month a human would recognise", () => {
  assert.equal(reminderSubject("2025-04"), "GetMed delivery invoice — April 2025");
});
