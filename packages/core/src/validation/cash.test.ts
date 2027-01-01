import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeCashInput, CASH_MAX } from "./cash.ts";

const keep = (s: string) => assert.equal(sanitizeCashInput(s), s);
const drop = (s: string) => assert.equal(sanitizeCashInput(s), null, `should have refused ${JSON.stringify(s)}`);

test("real amounts are kept", () => { for (const s of ["0", "0.00", "3", "3.00", "0.03", "25.5", "9999.99", "10000", "10000.00"]) keep(s); });
test("clearing the box is allowed — it means nothing to collect", () => keep(""));
test("letters and words are refused outright", () => { for (const s of ["abc", "3a", "a3", "12.5x", "$3", "three"]) drop(s); });
test("no minus", () => { for (const s of ["-1", "-0.01", "-"]) drop(s); });
test("no plus, no exponent — what type=number let through", () => { for (const s of ["+1", "1e3", "1E3", "Infinity", "NaN"]) drop(s); });
test("at most two decimals", () => { drop("1.234"); drop("0.001"); keep("1.23"); });
test("one decimal point only", () => { drop("1.2.3"); drop(".."); });
test("nothing over ten thousand", () => { drop("10000.01"); drop("10001"); drop("99999"); keep(String(CASH_MAX)); });
test("halfway-typed numbers pass so the box is usable", () => { keep("."); keep("1."); keep("0."); });
test("no spaces or separators", () => { for (const s of [" 1", "1 ", "1,000", "1 000"]) drop(s); });
