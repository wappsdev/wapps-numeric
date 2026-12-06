// The text module against the shared vectors, against Go's own output for every Unicode scalar value, and against the
// committed table that the Rust crate reads too.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { goTrim, lowerPinned, normalizeText } from "../dist/index.js";
import { TEXT_TABLE } from "../dist/text-table.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function load(name: string): Json[] {
  const doc = JSON.parse(readFileSync(`${ROOT}vectors/${name}`, "utf8"));
  assert.ok(Array.isArray(doc.cases) && doc.cases.length > 0, `${name}: no cases`);
  return doc.cases;
}

test("lowerPinned vectors", () => {
  for (const c of load("lower_pinned.json")) assert.equal(lowerPinned(c.input), c.expect, JSON.stringify(c));
});

test("goTrim vectors", () => {
  for (const c of load("go_trim.json")) assert.equal(goTrim(c.input), c.expect, JSON.stringify(c));
});

test("normalizeText vectors", () => {
  for (const c of load("normalize_text.json")) assert.equal(normalizeText(c.input), c.expect, JSON.stringify(c));
});

// Go's own output, written by the Go program in tools/sources: the oracle of the exhaustive checks.
const go = JSON.parse(readFileSync(`${ROOT}tools/sources/go-task-hash.json`, "utf8")) as { lower: Record<string, string>; space: string[] };
const goLower = new Map(Object.entries(go.lower).map(([from, to]) => [parseInt(from, 16), parseInt(to, 16)]));
const goSpace = new Set(go.space.map((s) => parseInt(s, 16)));

test("every Unicode scalar value lower-cases, trims and normalizes as Go does", () => {
  assert.equal(goLower.size, 1433);
  assert.equal(goSpace.size, 25);
  let checked = 0;
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    checked++;
    const one = String.fromCodePoint(cp);
    const lowered = String.fromCodePoint(goLower.get(cp) ?? cp);
    const isSpace = goSpace.has(cp);
    if (lowerPinned(one) !== lowered) assert.fail(`lowerPinned of U+${cp.toString(16)}`);
    if (goTrim(`${one}x${one}`) !== (isSpace ? "x" : `${one}x${one}`)) assert.fail(`goTrim around U+${cp.toString(16)}`);
    if (goTrim(one) !== (isSpace ? "" : one)) assert.fail(`goTrim of U+${cp.toString(16)}`);
    if (normalizeText(one) !== (isSpace ? "" : lowered)) assert.fail(`normalizeText of U+${cp.toString(16)}`);
  }
  assert.equal(checked, 1_112_064);
});

test("the table in the TypeScript module is the committed table file", () => {
  assert.equal(TEXT_TABLE, readFileSync(`${ROOT}tables/text.txt`, "utf8"));
});

test("the table holds exactly Go's output", () => {
  const lower = new Map<number, number>();
  const space = new Set<number>();
  for (const line of TEXT_TABLE.split("\n")) {
    const [kind, a, b] = line.split(" ");
    if (kind === "L") lower.set(parseInt(a ?? "", 16), parseInt(b ?? "", 16));
    if (kind === "S") space.add(parseInt(a ?? "", 16));
  }
  assert.deepEqual(lower, goLower);
  assert.deepEqual(space, goSpace);
});

test("a lone surrogate passes through unchanged; a value that is not a string gives the empty string", () => {
  assert.equal(lowerPinned("A\ud800B"), "a\ud800b");
  assert.equal(goTrim(" \ud800 "), "\ud800");
  assert.equal(normalizeText("  A\ud800  B "), "a\ud800 b");
  for (const bad of [undefined, null, 1, 1n, {}, [], Symbol("x"), () => "x", new String("x")]) {
    assert.equal(lowerPinned(bad as string), "");
    assert.equal(goTrim(bad as string), "");
    assert.equal(normalizeText(bad as string), "");
  }
});
