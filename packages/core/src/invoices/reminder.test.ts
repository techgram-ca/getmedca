import { test } from "node:test";
import assert from "node:assert/strict";
import { renderReminder, reminderPlaceholders, type ReminderFacts } from "./reminder";

const facts: ReminderFacts = {
  pharmacyName: "Pharmasave Erin Creek Pharmacy",
  amountDue: "$103.09",
  totalDeliveries: 8,
  failedCount: 1,
  billMonth: "December",
  billYear: "2026",
  invoiceLink: "https://pharmacy.getmed.ca/invoices/2026-12",
};

test("fills every placeholder it offers", () => {
  const body = reminderPlaceholders(facts).map((p) => p.key).join("\n");
  const r = renderReminder({ subject: "x", body }, facts);
  assert.deepEqual(r.missing, []);
  assert.ok(!/\[/.test(r.body), `something was left unfilled: ${r.body}`);
});

test("fills the subject as well as the body", () => {
  const r = renderReminder({ subject: "Invoice — [bill-month] [bill-year]", body: "" }, facts);
  assert.equal(r.subject, "Invoice — December 2026");
});

test("the amount and the count land as written", () => {
  const r = renderReminder(
    { subject: "", body: "Amount due: [amount-due]\nDeliveries: [total-deliveries]" },
    facts,
  );
  assert.equal(r.body, "Amount due: $103.09\nDeliveries: 8");
});

test("a misspelt placeholder is reported, not blanked", () => {
  const r = renderReminder({ subject: "", body: "You owe [amout-due]." }, facts);
  assert.deepEqual(r.missing, ["[amout-due]"]);
  // Left visible on purpose: a blank reads as a missing amount, which is
  // the one thing this email exists to state.
  assert.equal(r.body, "You owe [amout-due].");
});

test("case does not matter", () => {
  const r = renderReminder({ subject: "", body: "[Pharmacy-Name] / [AMOUNT-DUE]" }, facts);
  assert.equal(r.body, "Pharmasave Erin Creek Pharmacy / $103.09");
  assert.deepEqual(r.missing, []);
});

test("the same placeholder twice fills twice", () => {
  const r = renderReminder({ subject: "", body: "[bill-month] … [bill-month]" }, facts);
  assert.equal(r.body, "December … December");
});

test("a template using none of them is returned untouched", () => {
  const plain = "Hello,\n\nPlease settle your account.\n\nGetMed";
  const r = renderReminder({ subject: "Account", body: plain }, facts);
  assert.equal(r.body, plain);
  assert.deepEqual(r.missing, []);
});

test("each missing placeholder is reported once however often it appears", () => {
  const r = renderReminder({ subject: "[nope]", body: "[nope] [nope]" }, facts);
  assert.deepEqual(r.missing, ["[nope]"]);
});

test("square brackets that are not placeholders survive", () => {
  const r = renderReminder({ subject: "", body: "See note [1] below." }, facts);
  // [1] starts with a digit, which the pattern allows, so it is reported
  // rather than silently eaten — the admin can see it and decide.
  assert.equal(r.body, "See note [1] below.");
});

test("a zero count still renders as 0 rather than vanishing", () => {
  const r = renderReminder(
    { subject: "", body: "Failed: [failed-deliveries]" },
    { ...facts, failedCount: 0 },
  );
  assert.equal(r.body, "Failed: 0");
});
