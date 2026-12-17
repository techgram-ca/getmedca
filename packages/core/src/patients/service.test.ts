import { test } from "node:test";
import assert from "node:assert/strict";
import { patientPatch, personKey } from "./service.ts";

test("the same person typed two ways is one record", () => {
  assert.equal(personKey("BHUPINDER,VERMA", "4165551234"), personKey("bhupinder,verma", "4165551234"));
  assert.equal(personKey("  Pierina   Figliomeni ", "4165551234"), personKey("Pierina Figliomeni", "4165551234"));
  // A trailing space off a paste is not a different number.
  assert.equal(personKey("A B", " 4165551234 "), personKey("A B", "4165551234"));
});

test("a family sharing a mobile stays separate people", () => {
  // The reason the name is in the key at all. One record between them would
  // carry one date of birth, and that is what a counter checks a
  // prescription against.
  assert.notEqual(personKey("Amrit Kaur", "4165559999"), personKey("Jaspreet Kaur", "4165559999"));
});

test("the same name on two numbers stays two records", () => {
  // Common names are common. Without the number, every Singh in the city is
  // one patient.
  assert.notEqual(personKey("A Singh", "4165551111"), personKey("A Singh", "4165552222"));
});

test("no punctuation can shift the boundary between the two fields", () => {
  // Joining on a separator makes two different people share a key whenever
  // that character appears in a value: on a pipe, ("|b", "a") and
  // ("b", "a|") both read as a||b. These are the pairs that would collide.
  for (const [a, b] of [
    [["|b", "a"], ["b", "a|"]],
    [[",b", "a"], ["b", "a,"]],
    [['"', "x"], ["x", '"']],
  ] as const) {
    assert.notEqual(personKey(a[0], a[1]), personKey(b[0], b[1]), `${a} vs ${b}`);
  }
});

test("a field left out is not a field cleared", () => {
  // The form sends what it changed. If absent read as null, an edit that
  // only fixed a phone number would wipe the address off the record.
  const patch = patientPatch({ name: "A B", phone: "4165551234" });
  assert.deepEqual(patch, { name: "A B", phone: "4165551234" });
  assert.ok(!("address_line" in patch), "an untouched address is not mentioned");
  assert.ok(!("dob" in patch), "an untouched date of birth is not mentioned");
});

test("an empty string IS a field cleared", () => {
  // The other half of the rule: a pharmacist who deletes the address means
  // it, and the record has to follow.
  const patch = patientPatch({ name: "A B", phone: "4165551234", addressLine: "", notes: "   " });
  assert.equal(patch.address_line, null);
  assert.equal(patch.notes, null);
});

test("a patient still needs a name and a number", () => {
  assert.throws(() => patientPatch({ name: "  ", phone: "4165551234" }), /needs a name/);
  assert.throws(() => patientPatch({ name: "A B", phone: " " }), /needs a phone/);
});

test("values are trimmed and capped to their columns", () => {
  const patch = patientPatch({ name: "  A B  ", phone: " 416 ", notes: "x".repeat(2000) });
  assert.equal(patch.name, "A B");
  assert.equal(patch.phone, "416");
  assert.equal(patch.notes?.length, 1000);
});

test("consent is stamped when given and cleared when withdrawn", () => {
  const given = patientPatch({ name: "A B", phone: "4165551234", smsConsent: true });
  assert.ok(given.sms_consent_at, "a moment, not a flag");
  assert.ok(!Number.isNaN(Date.parse(given.sms_consent_at!)));

  const withdrawn = patientPatch({ name: "A B", phone: "4165551234", smsConsent: false });
  assert.equal(withdrawn.sms_consent_at, null);
});

test("saying nothing about consent is not withdrawing it", () => {
  // An order placed before this field existed, or any caller that simply
  // does not mention it, must leave what is on file alone. Writing null
  // here would silently revoke a consent nobody withdrew.
  const patch = patientPatch({ name: "A B", phone: "4165551234" });
  assert.ok(!("sms_consent_at" in patch), "untouched, not nulled");
});
