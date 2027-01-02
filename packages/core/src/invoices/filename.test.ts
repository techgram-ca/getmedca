import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceFileName } from "./summary";

test("names the file after the pharmacy, then the month", () => {
  assert.equal(
    invoiceFileName({ id: "2026-12", pharmacyName: "Pharmasave Erin Creek Pharmacy" }),
    "pharmasave-erin-creek-pharmacy-dec-2026.pdf",
  );
});

test("two pharmacies in the same month no longer collide", () => {
  const a = invoiceFileName({ id: "2026-12", pharmacyName: "Shoppers Maple" });
  const b = invoiceFileName({ id: "2026-12", pharmacyName: "Shoppers Vaughan" });
  assert.notEqual(a, b);
});

test("the same pharmacy in two months does not collide either", () => {
  assert.notEqual(
    invoiceFileName({ id: "2026-11", pharmacyName: "Shoppers Maple" }),
    invoiceFileName({ id: "2026-12", pharmacyName: "Shoppers Maple" }),
  );
});

test("strips what a filesystem would object to", () => {
  const n = invoiceFileName({ id: "2027-01", pharmacyName: "Guardian / St. Clair & Bathurst" });
  assert.equal(n, "guardian-st-clair-bathurst-jan-2027.pdf");
  assert.match(n, /^[a-z0-9.-]+$/);
});

test("a name that slugs away still yields a usable file", () => {
  assert.equal(invoiceFileName({ id: "2027-01", pharmacyName: "!!!" }), "invoice-jan-2027.pdf");
});

test("December is not pulled into the next year by the timezone", () => {
  // The period starts at local midnight on 1 December; read as UTC it is
  // still November, and read wrongly the year could slip too.
  assert.equal(invoiceFileName({ id: "2026-12", pharmacyName: "X" }), "x-dec-2026.pdf");
  assert.equal(invoiceFileName({ id: "2027-01", pharmacyName: "X" }), "x-jan-2027.pdf");
});
