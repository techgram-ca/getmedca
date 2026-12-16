import { test } from "node:test";
import assert from "node:assert/strict";
import { personKey } from "./service.ts";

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
