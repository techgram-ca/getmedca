import { strict as assert } from "node:assert";
import { test } from "node:test";
import { generateInitialPassword } from "./password.ts";

test("it is shaped to be read aloud", () => {
  const p = generateInitialPassword();
  assert.match(p, /^[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}$/);
  assert.equal(p.length, 19);
  // Comfortably past the ten the account forms ask for.
  assert.ok(p.replace(/-/g, "").length >= 10);
});

test("nothing in it can be misheard or misread", () => {
  // 0/O and 1/l/I are the pairs that cost a second phone call.
  for (let i = 0; i < 400; i += 1) {
    assert.ok(!/[0O1lI]/.test(generateInitialPassword()), "ambiguous character");
  }
});

test("two of them are never the same", () => {
  const seen = new Set(Array.from({ length: 500 }, () => generateInitialPassword()));
  assert.equal(seen.size, 500);
});

test("no character is favoured over another", () => {
  // Rejection sampling exists so a modulo over 256 does not make the first
  // few letters likelier. A biased generator shows up here as a lopsided
  // spread; a fair one sits near the mean.
  const counts = new Map<string, number>();
  const draws = 4000;
  for (let i = 0; i < draws; i += 1) {
    for (const c of generateInitialPassword().replace(/-/g, "")) {
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  const total = draws * 16;
  const expected = total / 57;
  const worst = Math.max(...[...counts.values()].map((n) => Math.abs(n - expected) / expected));
  assert.ok(counts.size === 57, `every character should appear, saw ${counts.size}`);
  assert.ok(worst < 0.25, `most skewed character was ${(worst * 100).toFixed(1)}% off the mean`);
});
