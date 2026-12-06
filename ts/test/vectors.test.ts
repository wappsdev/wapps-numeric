// Runs every case of ../../vectors/*.json against the built package. A vectors file without a test here, a test
// without a file, or a file without cases fails: a wrong path must never give a vacuous green.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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

const VECTORS = fileURLToPath(new URL("../../vectors/", import.meta.url));

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function load(name: string): Json[] {
  const doc = JSON.parse(readFileSync(VECTORS + name, "utf8"));
  assert.ok(Array.isArray(doc.cases), `${name}: no cases array`);
  assert.ok(doc.cases.length > 0, `${name}: zero cases`);
  return doc.cases;
}

const big = (v: string): bigint => BigInt(v);
const bigOrNull = (v: string | null): bigint | null => (v === null ? null : BigInt(v));

const scratch = new DataView(new ArrayBuffer(8));
function f64FromBits(bits: string): number {
  scratch.setBigUint64(0, BigInt(bits));
  return scratch.getFloat64(0);
}
function f64Bits(x: number): bigint {
  scratch.setFloat64(0, x);
  return scratch.getBigUint64(0);
}
function f32FromBits(bits: string): number {
  scratch.setUint32(0, Number(BigInt(bits)));
  return scratch.getFloat32(0);
}
function f32Bits(x: number): number {
  scratch.setFloat32(0, x);
  return scratch.getUint32(0);
}

/** An f64 field: the text must be the package's own printing of the bits, and read back to the same bits. */
function f64Field(v: Json): number {
  const x = f64FromBits(v.bits);
  assert.equal(printF64(x), v.text, `text of ${v.bits}`);
  if (Number.isFinite(x)) assert.equal(f64Bits(Number(v.text)), f64Bits(x), `text ${v.text} reads back to other bits`);
  return x;
}

/** An f32 field: there is no f32 printer here, so the text must read back to the same float32. */
function f32Field(v: Json): number {
  const x = f32FromBits(v.bits);
  if (Number.isFinite(x)) assert.equal(f32Bits(Number(v.text)), f32Bits(x), `text ${v.text} reads back to other bits`);
  else assert.equal(v.text, Number.isNaN(x) ? "NaN" : x > 0 ? "inf" : "-inf");
  return x;
}

function sameF64(got: number, want: number, c: Json): void {
  if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${JSON.stringify(c)}: got ${got}, want NaN`);
  else assert.equal(f64Bits(got), f64Bits(want), `${JSON.stringify(c)}: got ${got}`);
}

function sameF32(got: number, want: number, c: Json): void {
  if (Number.isNaN(want)) assert.ok(Number.isNaN(got), `${JSON.stringify(c)}: got ${got}, want NaN`);
  else assert.equal(f32Bits(got), f32Bits(want), `${JSON.stringify(c)}: got ${got}`);
}

const OPS: Record<string, (a: number, b: number) => number> = { add: f32Add, sub: f32Sub, mul: f32Mul, div: f32Div };

const HANDLED = [
  "div_half_even.json",
  "mul_div_half_even.json",
  "to_safe_minor.json",
  "parse_decimal_minor.json",
  "round_half_even_f64.json",
  "print_f64.json",
  "f32_convert.json",
  "f32_ops.json",
  "f32_chain.json",
  // The text vectors are run by text.test.ts.
  "lower_pinned.json",
  "go_trim.json",
  "normalize_text.json",
];

test("every vectors file has a test and every test a file", () => {
  const onDisk = readdirSync(VECTORS).filter((n) => n.endsWith(".json")).sort();
  assert.deepEqual(onDisk, [...HANDLED].sort());
});

test("divHalfEven vectors", () => {
  for (const c of load("div_half_even.json")) assert.equal(divHalfEven(big(c.n), big(c.d)), bigOrNull(c.expect), JSON.stringify(c));
});

test("mulDivHalfEven vectors", () => {
  for (const c of load("mul_div_half_even.json")) {
    assert.equal(mulDivHalfEven(big(c.a), big(c.b), big(c.d)), bigOrNull(c.expect), JSON.stringify(c));
  }
});

test("toSafeMinor vectors", () => {
  for (const c of load("to_safe_minor.json")) {
    const want = c.expect === null ? null : Number(c.expect);
    assert.ok(Object.is(toSafeMinor(big(c.x)), want), JSON.stringify(c));
  }
});

test("parseDecimalMinor vectors", () => {
  for (const c of load("parse_decimal_minor.json")) {
    const want = c.expect === null ? null : Number(c.expect);
    // Object.is: "-0.00" must be 0, never -0.
    assert.ok(Object.is(parseDecimalMinor(c.text, c.minorDigits), want), `${JSON.stringify(c)}: got ${parseDecimalMinor(c.text, c.minorDigits)}`);
  }
});

test("roundHalfEvenF64 vectors", () => {
  for (const c of load("round_half_even_f64.json")) sameF64(roundHalfEvenF64(f64Field(c.x)), f64Field(c.expect), c);
});

test("printF64 vectors", () => {
  for (const c of load("print_f64.json")) assert.equal(printF64(f64Field(c.x)), c.expect, JSON.stringify(c));
});

test("f32 conversion vectors", () => {
  for (const c of load("f32_convert.json")) sameF32(f32(f64Field(c.x)), f32Field(c.expect), c);
});

test("f32 operation vectors", () => {
  for (const c of load("f32_ops.json")) {
    const op = OPS[c.op];
    assert.ok(op, `unknown op ${c.op}`);
    sameF32(op(f32Field(c.a), f32Field(c.b)), f32Field(c.expect), c);
  }
});

test("f32 chain vectors", () => {
  for (const c of load("f32_chain.json")) {
    let cur = f32Field(c.start);
    assert.ok(c.steps.length > 0 && c.steps.length === c.expect.length);
    c.steps.forEach((step: Json, i: number) => {
      const op = OPS[step.op];
      assert.ok(op, `unknown op ${step.op}`);
      cur = op(cur, f32Field(step.arg));
      sameF32(cur, f32Field(c.expect[i]), c);
    });
  }
});
