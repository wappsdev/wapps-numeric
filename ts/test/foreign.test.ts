// Values a TypeScript type should keep out but a JavaScript caller can still pass (JSON, `any`, a mistake). Every
// function answers with a refusal (`null`) or NaN and never throws: the SPEC says the package never throws on any input.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  divHalfEven,
  f32,
  f32Add,
  f32Div,
  f32Mul,
  f32Sub,
  mulDivHalfEven,
  parseDecimalMinor,
  printF64,
  roundHalfEvenF64,
  toSafeMinor,
} from "../dist/index.js";

const NOT_BIGINT: unknown[] = [1, 0, -1, 1.5, NaN, Infinity, "1", "", "1n", true, null, undefined, {}, [], [1n], Symbol("x"), () => 1n, new Date(0)];
const NOT_STRING: unknown[] = [1, 0, 1.5, NaN, 1n, true, null, undefined, {}, [], ["1"], Symbol("x"), () => "1", new String("1")];
const NOT_NUMBER: unknown[] = ["1", "", "NaN", 1n, true, null, undefined, {}, [], [1], Symbol("x"), () => 1, new Number(1)];
const NOT_INTEGER: unknown[] = ["2", 1.5, NaN, Infinity, -Infinity, -1, 19, 1e308, 1n, true, null, undefined, {}, [], Symbol("x")];

test("integer functions refuse an argument that is not a bigint", () => {
  for (const bad of NOT_BIGINT) {
    assert.equal(divHalfEven(bad as bigint, 2n), null, String(typeof bad));
    assert.equal(divHalfEven(5n, bad as bigint), null, String(typeof bad));
    assert.equal(mulDivHalfEven(bad as bigint, 2n, 3n), null);
    assert.equal(mulDivHalfEven(2n, bad as bigint, 3n), null);
    assert.equal(mulDivHalfEven(2n, 3n, bad as bigint), null);
    assert.equal(toSafeMinor(bad as bigint), null);
  }
});

test("toSafeMinor refuses numbers, including integral ones", () => {
  assert.equal(toSafeMinor(1.5 as never), null);
  assert.equal(toSafeMinor(NaN as never), null);
  assert.equal(toSafeMinor(1 as never), null);
});

test("parseDecimalMinor refuses text that is not a string and a minorDigits that is not an integer in 0..=18", () => {
  for (const bad of NOT_STRING) assert.equal(parseDecimalMinor(bad as string, 2), null, String(typeof bad));
  for (const bad of NOT_INTEGER) assert.equal(parseDecimalMinor("1.5", bad as number), null, String(typeof bad));
  assert.equal(parseDecimalMinor("1.5", 0), 2);
  assert.equal(parseDecimalMinor("1.5", 18), null); // 1.5e18 is past 2^53 - 1
  assert.equal(parseDecimalMinor("0.5", 18), 500000000000000000 > Number.MAX_SAFE_INTEGER ? null : 0);
});

test("float functions answer NaN for a value that is not a number", () => {
  for (const bad of NOT_NUMBER) {
    assert.ok(Number.isNaN(roundHalfEvenF64(bad as number)), String(typeof bad));
    assert.equal(printF64(bad as number), "NaN");
    assert.ok(Number.isNaN(f32(bad as number)));
    for (const op of [f32Add, f32Sub, f32Mul, f32Div]) {
      assert.ok(Number.isNaN(op(bad as number, 1)));
      assert.ok(Number.isNaN(op(1, bad as number)));
    }
  }
});

test("a very long or odd string is refused or parsed, never thrown on", () => {
  assert.equal(parseDecimalMinor("9".repeat(1_000_000), 2), null);
  assert.equal(parseDecimalMinor("0".repeat(1_000_000) + "1", 0), 1);
  assert.equal(parseDecimalMinor("\u0000", 2), null);
  assert.equal(parseDecimalMinor("1.5", 2.0), 150);
});
