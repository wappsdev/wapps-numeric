// Generates vectors/*.json. Deterministic: same script, same bytes.
//
// Expected values come from exact arithmetic only (bigint integers and bigint rationals). Neither the Rust crate nor
// the TS package is the oracle, and this script never imports either. JS `Number`, `toString` and `Math.fround`
// appear only in cross-check assertions (`crossCheck*`) and to turn a hand-written literal into input bits.
//
// Run: node tools/generate.mjs           (writes vectors/)
//      node tools/generate.mjs --check   (fails when vectors/ differs from what the script produces)

import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "vectors");

// ---------------------------------------------------------------------------------------------------------------
// Exact integer helpers

const MAX_SAFE = 9007199254740991n;
const I128_MIN = -(1n << 127n);
const I128_MAX = (1n << 127n) - 1n;
const inI128 = (x) => x >= I128_MIN && x <= I128_MAX;

const bitLength = (x) => (x === 0n ? 0 : x.toString(2).length);
const isEven = (x) => (x & 1n) === 0n;

function floorDiv(a, b) {
  // b > 0
  const q = a / b;
  return a % b < 0n ? q - 1n : q;
}

/**
 * The integer nearest to num/den (den > 0), a tie going to the even integer. Defined by comparing the two distances,
 * not by remainder arithmetic, so it shares no step with the implementations.
 */
function nearestEven(num, den) {
  const lo = floorDiv(num, den);
  const distLo = num - lo * den;
  const distHi = (lo + 1n) * den - num;
  if (distLo < distHi) return lo;
  if (distLo > distHi) return lo + 1n;
  return isEven(lo) ? lo : lo + 1n;
}

// ---------------------------------------------------------------------------------------------------------------
// Deterministic random numbers: splitmix64.

function makeRng(seed) {
  let state = BigInt(seed) & 0xffffffffffffffffn;
  const next64 = () => {
    state = (state + 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
    return z ^ (z >> 31n);
  };
  const bits = (n) => {
    let acc = 0n;
    let have = 0;
    while (have < n) {
      acc = (acc << 64n) | next64();
      have += 64;
    }
    return acc >> BigInt(have - n);
  };
  const below = (n) => bits(bitLength(n) + 64) % n; // bigint n > 0
  const int = (lo, hi) => Number(below(BigInt(hi - lo + 1))) + lo; // numbers, inclusive
  const pick = (list) => list[int(0, list.length - 1)];
  return { next64, bits, below, int, pick };
}

// ---------------------------------------------------------------------------------------------------------------
// Binary floating point formats, exact decode / encode through rationals.

const F64 = { name: "f64", ebits: 11, mbits: 52, bias: 1023, hexDigits: 16, maxDigits: 17 };
const F32 = { name: "f32", ebits: 8, mbits: 23, bias: 127, hexDigits: 8, maxDigits: 9 };

const hex = (bits, fmt) => "0x" + bits.toString(16).padStart(fmt.hexDigits, "0");
const parseHex = (s) => BigInt(s);

/** The class and exact value of a bit pattern. A finite value is `sign * mant * 2^exp` (mant integer, may be 0). */
function decode(bits, fmt) {
  const sign = bits >> BigInt(fmt.ebits + fmt.mbits) === 1n ? -1 : 1;
  const expField = Number((bits >> BigInt(fmt.mbits)) & ((1n << BigInt(fmt.ebits)) - 1n));
  const frac = bits & ((1n << BigInt(fmt.mbits)) - 1n);
  const allOnes = (1 << fmt.ebits) - 1;
  if (expField === allOnes) return frac === 0n ? { kind: "inf", sign } : { kind: "nan", sign };
  if (expField === 0) return { kind: "finite", sign, mant: frac, exp: 1 - fmt.bias - fmt.mbits, expField, normal: false };
  return {
    kind: "finite",
    sign,
    mant: (1n << BigInt(fmt.mbits)) | frac,
    exp: expField - fmt.bias - fmt.mbits,
    expField,
    normal: true,
  };
}

/** A finite decode as a positive rational [num, den] (the magnitude). */
function magnitude(d) {
  return d.exp >= 0 ? [d.mant << BigInt(d.exp), 1n] : [d.mant, 1n << BigInt(-d.exp)];
}

const NAN_BITS = (fmt) => (((1n << BigInt(fmt.ebits)) - 1n) << BigInt(fmt.mbits)) | (1n << BigInt(fmt.mbits - 1)); // quiet NaN
const INF_BITS = (fmt, sign) => ((sign < 0 ? 1n : 0n) << BigInt(fmt.ebits + fmt.mbits)) | (((1n << BigInt(fmt.ebits)) - 1n) << BigInt(fmt.mbits));
const ZERO_BITS = (fmt, sign) => (sign < 0 ? 1n << BigInt(fmt.ebits + fmt.mbits) : 0n);

/**
 * Round the exact value sign * num/den to the nearest float of `fmt`, ties to even; overflow gives infinity.
 * A result of zero keeps `sign` (IEEE: a value that underflows keeps its sign).
 */
function roundToFloat(sign, num, den, fmt) {
  if (num === 0n) return ZERO_BITS(fmt, sign);
  const emin = 1 - fmt.bias; // exponent of the smallest normal
  const mb = BigInt(fmt.mbits);
  // e such that 2^e <= num/den < 2^(e+1)
  let e = bitLength(num) - bitLength(den);
  const ge = (ex) => (ex >= 0 ? num >= den << BigInt(ex) : num << BigInt(-ex) >= den); // num/den >= 2^ex
  if (!ge(e)) e -= 1;
  if (e < emin) e = emin;
  // significand in units of 2^(e - mbits): num/den * 2^(mbits - e)
  const shift = fmt.mbits - e;
  let m = shift >= 0 ? nearestEven(num << BigInt(shift), den) : nearestEven(num, den << BigInt(-shift));
  if (m === 1n << (mb + 1n)) {
    m >>= 1n;
    e += 1;
  }
  if (e > fmt.bias) return INF_BITS(fmt, sign);
  const signBit = (sign < 0 ? 1n : 0n) << BigInt(fmt.ebits + fmt.mbits);
  if (m < 1n << mb) return signBit | m; // subnormal or zero (e === emin)
  return signBit | (BigInt(e + fmt.bias) << mb) | (m - (1n << mb));
}

/** Shortest round-trip decimal of a finite non-zero float: `{ digits, pow }` with value = digits * 10^pow. */
function shortestDigits(bits, fmt, tie = "up") {
  const d = decode(bits, fmt);
  const mb = BigInt(fmt.mbits);
  const m = d.mant;
  // Work in units of u = 2^(exp - 2): value = 4m, half the gap above = 2, half the gap below = 2, or 1 at the
  // lower end of a binade (m = 2^mbits on a normal number that is not the smallest normal).
  const upper = 4n * m + 2n;
  const lowerHalf = d.normal && m === 1n << mb && d.expField > 1 ? 1n : 2n;
  const lower = 4n * m - lowerHalf;
  const inclusive = isEven(m); // a tie between two floats goes to the even significand
  const u2 = d.exp - 2; // u = 2^u2
  // D * 10^p expressed as a fraction of u: [num, den]
  const inUnits = (D, p) => {
    const num = D * 10n ** BigInt(Math.max(p, 0)) * (u2 < 0 ? 1n << BigInt(-u2) : 1n);
    const den = 10n ** BigInt(Math.max(-p, 0)) * (u2 > 0 ? 1n << BigInt(u2) : 1n);
    return [num, den];
  };
  const inside = (D, p) => {
    const [num, den] = inUnits(D, p);
    const lo = lower * den;
    const hi = upper * den;
    return inclusive ? num >= lo && num <= hi : num > lo && num < hi;
  };
  // decimal exponent k with 10^k <= value < 10^(k+1)
  const cmpPow10 = (k) => {
    // sign of (value - 10^k)
    const [num, den] = inUnits(1n, k);
    return 4n * m * den - num; // value in units of u is 4m
  };
  let k = Math.floor(((d.exp + bitLength(m) - 1) * 30103) / 100000);
  while (cmpPow10(k) < 0n) k -= 1;
  while (cmpPow10(k + 1) >= 0n) k += 1;
  for (let n = 1; n <= fmt.maxDigits + 1; n++) {
    const p = k - n + 1;
    // floor(value / 10^p) and the next integer
    const [vnum, vden] = inUnits(1n, p); // 10^p in units of u as vnum/vden
    const lo = floorDiv(4n * m * vden, vnum); // value / 10^p = 4m / (vnum/vden)
    const exact = lo * vnum === 4n * m * vden;
    const cands = exact ? [lo] : [lo, lo + 1n];
    const good = cands.filter((D) => inside(D, p));
    if (good.length === 0) continue;
    let best = good[0];
    if (good.length === 2) {
      const dLo = 4n * m * vden - good[0] * vnum;
      const dHi = good[1] * vnum - 4n * m * vden;
      // An exact tie between two shortest candidates goes to the larger one (Rust's Dragon shortest mode, and V8,
      // round half up here; pinned by vectors, e.g. 0x4317da1f3c8973d3 = 1678438039706868.75).
      best = dLo < dHi ? good[0] : dLo > dHi ? good[1] : tie === "up" ? good[1] : good[0];
    }
    let pow = p;
    while (best % 10n === 0n) {
      best /= 10n;
      pow += 1;
    }
    return { digits: best.toString(), pow };
  }
  throw new Error(`no shortest digits for ${hex(bits, fmt)}`);
}

/** Rust's `Display` for floats: plain positional notation, never an exponent. */
function displayFloat(bits, fmt) {
  const d = decode(bits, fmt);
  if (d.kind === "nan") return "NaN";
  if (d.kind === "inf") return d.sign < 0 ? "-inf" : "inf";
  const sign = d.sign < 0 ? "-" : "";
  if (d.mant === 0n) return sign + "0";
  const { digits, pow } = shortestDigits(bits, fmt);
  if (pow >= 0) return sign + digits + "0".repeat(pow);
  const point = digits.length + pow;
  if (point > 0) return sign + digits.slice(0, point) + "." + digits.slice(point);
  return sign + "0." + "0".repeat(-point) + digits;
}

const floatField = (bits, fmt) => ({ text: displayFloat(bits, fmt), bits: hex(bits, fmt) });

/** The f64 bit pattern of a JS number literal. Input only: JS parsing is exact, and the expected values never use it. */
function f64Bits(x) {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  return dv.getBigUint64(0);
}
function f32BitsOf(x) {
  const dv = new DataView(new ArrayBuffer(4));
  dv.setFloat32(0, x);
  return BigInt(dv.getUint32(0));
}

/** The float of a decimal given exactly: `D * 10^p` rounded to `fmt`. */
function decimalToBits(sign, D, p, fmt) {
  return p >= 0 ? roundToFloat(sign, D * 10n ** BigInt(p), 1n, fmt) : roundToFloat(sign, D, 10n ** BigInt(-p), fmt);
}

// ---------------------------------------------------------------------------------------------------------------
// Cross-checks against JS built-ins. These only ever fail the generator; they never produce an expected value.

function crossCheckF64(bits) {
  const d = decode(bits, F64);
  if (d.kind !== "finite") return;
  const dv = new DataView(new ArrayBuffer(8));
  dv.setBigUint64(0, bits);
  const x = dv.getFloat64(0);
  const text = displayFloat(bits, F64);
  // JS must read our text back to the same double.
  if (f64Bits(Number(text)) !== bits) throw new Error(`text does not round trip: ${text} for ${hex(bits, F64)}`);
  // JS shortest digits must equal ours (same digits and exponent).
  const abs = Math.abs(x);
  if (abs === 0) return;
  const [mant, ex] = abs.toExponential().split("e");
  const jsDigits = mant.replace(".", "").replace(/0+$/, "") || "0";
  const jsPow = Number(ex) - (mant.replace(".", "").length - 1);
  const norm = (dg, pw) => {
    let pp = pw;
    let s = dg;
    while (s.length > 1 && s.endsWith("0")) {
      s = s.slice(0, -1);
      pp += 1;
    }
    return `${s}e${pp}`;
  };
  // V8 and Rust differ on an exact tie between two shortest candidates (Rust rounds up; V8 does either), so the
  // JS digits must equal ours under one of the two tie rules.
  const mine = ["up", "down"].map((tie) => {
    const r = shortestDigits(bits, F64, tie);
    return norm(r.digits, r.pow);
  });
  if (!mine.includes(norm(jsDigits, jsPow))) {
    throw new Error(`digits differ from JS for ${hex(bits, F64)}: oracle ${mine.join(" or ")}, JS ${abs.toExponential()}`);
  }
}

function crossCheckF32(bits) {
  const d = decode(bits, F32);
  if (d.kind !== "finite") return;
  const dv = new DataView(new ArrayBuffer(4));
  dv.setUint32(0, Number(bits));
  const x = dv.getFloat32(0);
  const text = displayFloat(bits, F32);
  if (f32BitsOf(Number(text)) !== bits) throw new Error(`f32 text does not round trip: ${text}`);
  if (Math.fround(x) !== x) throw new Error("not an f32");
}

// ---------------------------------------------------------------------------------------------------------------
// Integer vectors

const s = (x) => x.toString();
const orNull = (x) => (x === null ? null : s(x));

/** n / d to the nearest integer, a tie to the even one. null for d <= 0 or any value outside i128. */
function oracleDiv(n, d) {
  if (!inI128(n) || !inI128(d) || d <= 0n) return null;
  return nearestEven(n, d);
}
function oracleMulDiv(a, b, d) {
  if (!inI128(a) || !inI128(b) || !inI128(d) || d <= 0n) return null;
  if (!inI128(a * b)) return null;
  return nearestEven(a * b, d);
}

function divVectors() {
  const rng = makeRng(0xd1d);
  const hand = [];
  const add = (n, d, note) => hand.push({ n: BigInt(n), d: BigInt(d), note });
  // The SPEC examples: ties go to the even neighbour for negative n too.
  add(-1, 2, "-0.5 -> 0");
  add(-3, 2, "-1.5 -> -2");
  add(-5, 2, "-2.5 -> -2");
  add(1, 2, "0.5 -> 0");
  add(3, 2, "1.5 -> 2");
  add(5, 2, "2.5 -> 2");
  add(7, 2, "3.5 -> 4");
  add(-7, 2, "-3.5 -> -4");
  add(-9, 2, "-4.5 -> -4");
  add(0, 1);
  add(0, 7);
  add(7, 1);
  add(-7, 1);
  add(1, 3);
  add(2, 3);
  add(-1, 3);
  add(-2, 3);
  add(10, 4, "2.5 -> 2");
  add(-10, 4, "-2.5 -> -2");
  add(15, 10, "1.5 -> 2");
  add(25, 10, "2.5 -> 2");
  add(-25, 10, "-2.5 -> -2");
  add(-35, 10, "-3.5 -> -4");
  // Just below and just above .5, both signs.
  for (const [n, d] of [[499, 1000], [501, 1000], [-499, 1000], [-501, 1000], [1499, 1000], [1501, 1000], [-1499, 1000], [-1501, 1000]]) add(n, d, "near a tie");
  // The 2^53 edges.
  const p53 = 1n << 53n;
  for (const n of [p53 - 1n, p53, p53 + 1n, p53 + 2n, p53 + 3n, -(p53 - 1n), -p53, -(p53 + 1n), -(p53 + 3n)]) add(n, 2, "2^53 edge, d = 2");
  add(MAX_SAFE, 10);
  add(-MAX_SAFE, 10);
  add(MAX_SAFE * 100n + 50n, 100, "amount * 100 + half");
  // Refusals: d <= 0.
  for (const d of [0, -1, -2, -5, I128_MIN]) add(5, d, "d <= 0");
  add(0, 0, "d <= 0");
  // i128 boundaries, and a d large enough that 2 * remainder would overflow i128.
  add(I128_MAX, 1);
  add(I128_MIN, 1);
  add(I128_MAX, 2, "odd / 2: tie");
  add(I128_MIN, 2);
  add(I128_MAX, 3);
  add(I128_MIN, 3);
  add(I128_MAX, I128_MAX);
  add(I128_MIN, I128_MAX);
  add(I128_MAX - 1n, I128_MAX);
  add(I128_MAX, I128_MAX - 1n);
  add(I128_MAX, (1n << 126n) + 1n, "large d, remainder past 2^126");
  add(I128_MIN, (1n << 126n) + 1n);
  add(1n << 125n, 1n << 126n, "tie, d = 2^126: 0.5 -> 0");
  add(3n << 125n, 1n << 126n, "tie, d = 2^126: 1.5 -> 2");
  add(-(1n << 125n), 1n << 126n, "tie, d = 2^126: -0.5 -> 0");
  add(-(3n << 125n), 1n << 126n, "tie, d = 2^126: -1.5 -> -2");
  add(-(5n << 125n), 1n << 126n, "tie, d = 2^126: -2.5 -> -2");
  // Outside i128: refused.
  add(I128_MAX + 1n, 1, "n past i128");
  add(I128_MIN - 1n, 1, "n past i128");
  add(1, I128_MAX + 1n, "d past i128");
  add(I128_MAX + 1n, I128_MAX + 1n, "both past i128");
  // Random: every width, plus built ties.
  const cases = [...hand];
  for (let i = 0; i < 300; i++) {
    const nb = rng.int(1, 127);
    const db = rng.int(1, 127);
    let n = rng.bits(nb);
    if (rng.int(0, 1) === 1) n = -n;
    const d = rng.bits(db) + 1n;
    cases.push({ n, d, note: "random" });
  }
  for (let i = 0; i < 200; i++) {
    // n = (2k + 1) * h / ... : exactly halfway, d = 2h
    const h = rng.bits(rng.int(1, 60)) + 1n;
    let k = rng.bits(rng.int(1, 60));
    if (rng.int(0, 1) === 1) k = -k;
    cases.push({ n: k * 2n * h + h, d: 2n * h, note: "built tie" });
  }
  const out = cases.map((c) => ({ n: s(c.n), d: s(c.d), expect: orNull(oracleDiv(c.n, c.d)), ...(c.note !== "random" && c.note ? { note: c.note } : {}) }));
  // Hard asserts of the SPEC's literal examples (written by hand here, compared with the oracle).
  const expectHand = new Map([["-1/2", "0"], ["-3/2", "-2"], ["-5/2", "-2"], ["1/2", "0"], ["3/2", "2"], ["5/2", "2"]]);
  for (const c of out) {
    const key = `${c.n}/${c.d}`;
    if (expectHand.has(key) && c.expect !== expectHand.get(key)) throw new Error(`SPEC example ${key}: oracle ${c.expect}`);
  }
  for (const key of expectHand.keys()) if (!out.some((c) => `${c.n}/${c.d}` === key)) throw new Error(`missing SPEC example ${key}`);
  return out;
}

function mulDivVectors() {
  const rng = makeRng(0x3d1d);
  const cases = [];
  const add = (a, b, d, note) => cases.push({ a: BigInt(a), b: BigInt(b), d: BigInt(d), note });
  // amount * bps / 10000
  add(12345, 150, 10000, "1.5% of 123.45");
  add(100, 50, 10000, "0.5% of 1.00 = 0.5 -> 0");
  add(300, 50, 10000, "1.5 -> 2");
  add(500, 50, 10000, "2.5 -> 2");
  add(-100, 50, 10000, "-0.5 -> 0");
  add(-300, 50, 10000, "-1.5 -> -2");
  add(-500, 50, 10000, "-2.5 -> -2");
  add(-500, -50, 10000, "negative * negative: 2.5 -> 2");
  add(500, -50, 10000, "-2.5 -> -2");
  add(MAX_SAFE, 10000, 10000);
  add(-MAX_SAFE, 10000, 10000);
  add(MAX_SAFE, 9999, 10000);
  add(MAX_SAFE, 1, 2, "2^53 edge tie");
  add(MAX_SAFE + 2n, 1, 2);
  add(-(MAX_SAFE + 2n), 1, 2);
  // amount * 100 / d
  add(1234, 100, 7);
  add(-1234, 100, 7);
  add(5, 100, 200, "2.5 -> 2");
  add(-5, 100, 200, "-2.5 -> -2");
  add(7, 100, 200, "3.5 -> 4");
  add(0, 100, 7);
  add(100, 0, 7);
  // refusals: d <= 0
  add(5, 5, 0, "d = 0");
  add(5, 5, -3, "d < 0");
  // product past 2^53 and past 2^64 (needs wide arithmetic)
  add(MAX_SAFE, MAX_SAFE, 1);
  add(-MAX_SAFE, MAX_SAFE, 1);
  add(MAX_SAFE, MAX_SAFE, 10000);
  add(1n << 64n, 1n << 62n, 1n << 63n);
  // i128 product edges
  add(I128_MAX, 1, 1);
  add(I128_MIN, 1, 1);
  add(I128_MAX, 1, 2, "tie at the top");
  add(I128_MAX, -1, 1);
  add(1n << 64n, (1n << 63n) - 1n, 1, "product 2^127 - 2^64: fits");
  add(1n << 64n, 1n << 63n, 1, "product 2^127: refused");
  add(-(1n << 64n), 1n << 63n, 1, "product -2^127 = i128::MIN: fits");
  add(-(1n << 64n), 1n << 63n, 3);
  add(I128_MIN, -1, 1, "product 2^127: refused");
  add(I128_MAX, I128_MAX, 1, "refused");
  add(I128_MAX, 2, 4, "refused");
  add(I128_MAX + 1n, 1, 1, "a past i128");
  add(1, I128_MIN - 1n, 1, "b past i128");
  add(1, 1, I128_MAX + 1n, "d past i128");
  add(I128_MAX, 1, I128_MAX);
  add(1n << 100n, 1n << 20n, (1n << 120n) + 1n);
  for (let i = 0; i < 300; i++) {
    const widths = [rng.int(1, 80), rng.int(1, 80)];
    let a = rng.bits(widths[0]);
    let b = rng.bits(widths[1]);
    if (rng.int(0, 1) === 1) a = -a;
    if (rng.int(0, 1) === 1) b = -b;
    const d = rng.bits(rng.int(1, 100)) + 1n;
    cases.push({ a, b, d, note: "random" });
  }
  for (let i = 0; i < 150; i++) {
    // a * b = (2k + 1) * h exactly halfway when d = 2h and h divides a*b ... built: b = h, a = 2k + 1
    const h = rng.bits(rng.int(1, 40)) + 1n;
    let a = rng.bits(rng.int(1, 40)) * 2n + 1n;
    if (rng.int(0, 1) === 1) a = -a;
    cases.push({ a, b: h, d: 2n * h, note: "built tie" });
  }
  return cases.map((c) => ({ a: s(c.a), b: s(c.b), d: s(c.d), expect: orNull(oracleMulDiv(c.a, c.b, c.d)), ...(c.note !== "random" && c.note ? { note: c.note } : {}) }));
}

function toSafeVectors() {
  const xs = [
    [0n, "zero"],
    [1n],
    [-1n],
    [MAX_SAFE, "MAX_SAFE_INTEGER"],
    [-MAX_SAFE, "-MAX_SAFE_INTEGER"],
    [MAX_SAFE + 1n, "2^53: refused"],
    [-(MAX_SAFE + 1n), "-2^53: refused"],
    [MAX_SAFE + 2n],
    [-(MAX_SAFE + 2n)],
    [(1n << 63n) - 1n, "i64::MAX: refused"],
    [-(1n << 63n), "i64::MIN: refused"],
    [1n << 63n],
    [I128_MAX],
    [I128_MIN],
    [123456789012345n],
    [-123456789012345n],
  ];
  return xs.map(([x, note]) => ({ x: s(x), expect: x >= -MAX_SAFE && x <= MAX_SAFE ? s(x) : null, ...(note ? { note } : {}) }));
}

// ---------------------------------------------------------------------------------------------------------------
// parseDecimalMinor

const MAX_MINOR_DIGITS = 18;

/**
 * The grammar of the decimal text, checked one UTF-16 code unit at a time: `-`? digit+ (`.` digit*)?, digits being
 * ASCII 0-9 only. A character loop on purpose: the implementations use a regular expression and an iterator, and
 * this oracle shares neither.
 */
function splitDecimal(text) {
  let i = 0;
  let neg = "";
  if (text.length > 0 && text.charCodeAt(0) === 0x2d) {
    neg = "-";
    i = 1;
  }
  const isDigit = (c) => c >= 0x30 && c <= 0x39;
  let whole = "";
  while (i < text.length && isDigit(text.charCodeAt(i))) whole += text[i++];
  if (whole === "") return null;
  let frac = "";
  if (i < text.length && text.charCodeAt(i) === 0x2e) {
    i++;
    while (i < text.length && isDigit(text.charCodeAt(i))) frac += text[i++];
  }
  if (i !== text.length) return null; // anything else left: a second dot, a sign, a space, a letter, a newline...
  return { neg, whole, frac };
}

/** Exact rational reading of the decimal text; no digit-by-digit state shared with the implementations. */
function oracleParse(text, m) {
  if (!Number.isInteger(m) || m < 0 || m > MAX_MINOR_DIGITS) return null;
  const parts = splitDecimal(text);
  if (parts === null) return null;
  const { neg, whole, frac } = parts;
  // value = (whole.frac) = N / 10^f ; scaled = value * 10^m = N * 10^m / 10^f, rounded half to even on the magnitude
  const N = BigInt(whole + frac);
  const f = frac.length;
  const rounded = nearestEven(N * 10n ** BigInt(m), 10n ** BigInt(f));
  if (rounded > MAX_SAFE) return null;
  return neg === "-" && rounded !== 0n ? -rounded : rounded;
}

function parseVectors() {
  const rng = makeRng(0x9a85e);
  const cases = [];
  const add = (text, m, note) => cases.push({ text, m, note });
  const accept = [
    ["0", 2], ["1", 2], ["1.", 2, "a trailing dot is allowed"], ["-1.", 2], ["00", 2, "leading zeros are accepted"], ["007.50", 2, "leading zeros are accepted"], ["0001", 0, "leading zeros are accepted"], ["-007", 0, "leading zeros are accepted"], ["-000.50", 2, "leading zeros are accepted"], ["0.00", 2], ["-0.00", 2, '"-0.00" is 0, not -0'],
    ["-0", 2], ["-0.", 0], ["0.5", 2], ["123.45", 2], ["-123.45", 2], ["123.4", 2], ["123", 0], ["123.456", 3], ["12.3456", 4], ["1.5", 0],
    ["-1.5", 0], ["2.5", 0, "tie to even"], ["-2.5", 0], ["3.5", 0], ["0.5", 0, "0.5 -> 0"], ["-0.5", 0, "-0.5 -> 0, no negative zero"], ["1.4999", 0], ["1.5001", 0],
    ["1.005", 2, "tie, 100 is even: stays"], ["1.015", 2, "tie, 101 is odd: up"], ["1.025", 2], ["1.035", 2], ["-1.005", 2], ["-1.015", 2],
    ["1.0050", 2], ["1.0051", 2, "past the tie: up"], ["1.0049", 2], ["1.00500000000000000000000001", 2, "digits far past the tie"],
    ["1.00500000000000000000000000", 2, "zeros past the tie are still a tie"], ["-0.005", 2, "rounds to -0: result 0"], ["-0.015", 2], ["0.004", 2], ["0.006", 2], ["0.995", 2],
    ["0.994999", 2], ["0.9951", 2], ["9.995", 2], ["99.995", 2], ["0.5", 1], ["0.05", 1], ["0.15", 1], ["0.25", 1], ["0.35", 1],
    ["9.5", 0], ["10.5", 0], ["1.2345", 3], ["1.2355", 3], ["1.2350", 3], ["-1.2345", 3], ["-1.2355", 3],
    ["1.5", 4], ["1.23456789", 4], ["5", 4], ["0.0001", 4], ["0.00005", 4, "tie, 0 is even"], ["0.00015", 4], ["0.00025", 4],
    ["0", 0], ["0.", 0], ["100", 0], ["1.", 0],
    ["9007199254740991", 0, "MAX_SAFE_INTEGER"], ["-9007199254740991", 0], ["9007199254740992", 0, "2^53: refused"], ["-9007199254740992", 0, "refused"],
    ["9007199254740993", 0], ["90071992547409.91", 2, "MAX_SAFE_INTEGER minor"], ["-90071992547409.91", 2], ["90071992547409.92", 2, "past: refused"],
    ["-90071992547409.92", 2], ["90071992547409.915", 2, "rounds up past the limit: refused"], ["-90071992547409.915", 2, "refused"],
    ["90071992547409.905", 2, "tie, 990 is even: stays"], ["90071992547409.9149", 2], ["90071992547409.9151", 2, "refused"],
    ["90071992547409.9100001", 2], ["900719925474099.1", 1], ["900719925474099.2", 1], ["9007199254740.991", 3], ["9007199254740.992", 3],
    ["0.9007199254740991", 16], ["0.9007199254740992", 16], ["0.90071992547409915", 16, "tie up past the limit"], ["0.90071992547409905", 16],
    ["9.007199254740991", 15], ["9.007199254740992", 15], ["0.000000000000000001", 18], ["0.123456789012345678", 18], ["1.000000000000000000", 18], ["9.1", 18, "past MAX_SAFE"],
    ["0.0000000000000000005", 18, "tie, 0 even"], ["0.0000000000000000015", 18],
    ["000000000000000000000000000000000000000000000000000000000000001.5", 2, "long leading zeros"],
    ["0".repeat(400) + "5", 0], ["0".repeat(400), 2], ["0".repeat(400) + "." + "0".repeat(400), 2], ["-" + "0".repeat(400) + "." + "0".repeat(400), 2],
    ["1." + "0".repeat(400), 2], ["1." + "0".repeat(400) + "1", 0], ["0." + "0".repeat(400) + "1", 2], ["0.5" + "0".repeat(400), 0], ["0.5" + "0".repeat(400) + "1", 0], ["1.5" + "0".repeat(400) + "1", 0],
    ["1" + "0".repeat(400), 2, "400 digits: refused"], ["9".repeat(30), 0, "refused"], ["-" + "9".repeat(30), 0, "refused"],
    ["9".repeat(16), 0], ["9".repeat(17), 0],
  ];
  for (const [text, m, note] of accept) add(text, m, note);
  // Refused text (every case must give null for any m).
  const refuse = [
    ["", "empty"], ["-", "a sign alone"], [".", "a dot alone"], ["-.", "a sign and a dot"], [".5", "no whole part"], ["-.5", "no whole part, negative"], ["+1", "plus sign"], ["+", ""],
    ["1.2.3", "two dots"], ["1..2", ""], ["1..", ""], ["..", ""], ["--1", "two signs"], ["-+1", ""], ["+-1", ""], ["- 1", ""], ["-1-", ""], ["1-", ""],
    ["1e3", "exponent"], ["1E3", ""], ["1.5e2", ""], ["1e-3", ""], ["1e", ""], ["e3", ""], ["0x10", "hex"], ["0b1", ""], ["1_000", "separator"], ["1,000.00", "thousands separator"],
    ["1,5", "decimal comma"], ["1 000", ""], [" 1", "leading space"], ["1 ", "trailing space"], [" ", ""], ["1\n", "trailing newline"], ["\n1", ""], ["1\t", ""], ["1\r\n", ""],
    ["1 ", "no-break space"], [" 1", ""], ["1​", "zero-width space"], ["﻿1", "byte order mark"], ["−1", "Unicode minus"], ["－1", "fullwidth hyphen"],
    ["٣", "Arabic-Indic digit three"], ["١٢", "Arabic-Indic digits"], ["１２", "fullwidth digits"], ["1.２", ""], ["১", "Bengali digit"],
    ["1́", "combining mark"], ["1.5\u0000", "NUL"], ["\u0000", ""], ["NaN", ""], ["Infinity", ""], ["-Infinity", ""], ["inf", ""], ["null", ""], ["undefined", ""], ["abc", ""],
    ["1a", ""], ["a1", ""], ["1.5a", ""], ["1.a", ""], ["1.5.", ""], ["١٢٣", "Arabic digits"], ["1٫5", "Arabic decimal separator"], ["😀", "emoji"],
    ["()", ""], ["(1)", "accounting negative"], ["1/2", ""], ["$1", ""], ["1%", ""], ["TRY 1", ""],
  ];
  // (No lone-surrogate text: a Rust &str cannot hold one, so no vector can carry it to both sides.)
  for (const [text, note] of refuse) add(text, 2, note || undefined);
  // Bad minorDigits: refused whatever the text.
  add("1.5", 19, "minorDigits past 18");
  add("1", 19);
  add("0", 100);
  add("1.5", -1, "minorDigits below 0");
  add("1.5", 1.5, "minorDigits not an integer");
  // Random digit strings.
  for (let i = 0; i < 400; i++) {
    const m = rng.int(0, 5);
    const neg = rng.int(0, 3) === 0 ? "-" : "";
    const wholeLen = rng.int(1, 18);
    const fracLen = rng.int(0, 9);
    const digit = () => String(rng.int(0, 9));
    let whole = "";
    for (let j = 0; j < wholeLen; j++) whole += digit();
    let frac = "";
    for (let j = 0; j < fracLen; j++) frac += rng.int(0, 2) === 0 ? "0" : rng.int(0, 2) === 0 ? "5" : digit();
    const dot = fracLen > 0 || rng.int(0, 9) === 0 ? "." : "";
    cases.push({ text: neg + whole + dot + frac, m, note: undefined });
  }
  for (let i = 0; i < 150; i++) {
    // built ties and near-ties at m decimals
    const m = rng.int(0, 4);
    const base = rng.bits(rng.int(1, 50)).toString();
    const tail = ["5", "50", "500", "4999", "5001", "49", "51", "5000000001"][rng.int(0, 7)];
    const neg = rng.int(0, 2) === 0 ? "-" : "";
    const intPart = rng.int(0, 1) === 0 ? "0" : base;
    const frac = (rng.bits(m * 4).toString().padStart(m, "0").slice(0, m) || "") + tail;
    cases.push({ text: `${neg}${intPart}.${frac}`, m, note: "built near-tie" });
  }
  const out = cases.map((c) => {
    const e = oracleParse(c.text, c.m);
    return { text: c.text, minorDigits: c.m, expect: orNull(e), ...(c.note ? { note: c.note } : {}) };
  });
  // Hard asserts of the SPEC's literal rules.
  const must = (text, m, want) => {
    const got = oracleParse(text, m);
    if (orNull(got) !== want) throw new Error(`SPEC example parse(${JSON.stringify(text)}, ${m}): oracle ${got}, want ${want}`);
  };
  must("-0.00", 2, "0");
  must("1.", 2, "100");
  for (const bad of ["", "-", ".5", "+1", "1e3", " 1", "1 ", "1,000.00", "1.2.3"]) must(bad, 2, null);
  must("2.5", 0, "2");
  must("-2.5", 0, "-2");
  must("0.5", 0, "0");
  must("90071992547409.91", 2, "9007199254740991");
  must("90071992547409.915", 2, null);
  must("90071992547409.905", 2, "9007199254740990");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// roundHalfEvenF64

function oracleRoundF64(bits) {
  const d = decode(bits, F64);
  if (d.kind === "nan") return NAN_BITS(F64);
  if (d.kind === "inf") return bits;
  const [num, den] = magnitude(d);
  const r = nearestEven(num, den);
  return roundToFloat(d.sign, r, 1n, F64); // zero keeps the sign of the input
}

function f64Literals(list) {
  return list.map((x) => f64Bits(x));
}

function roundVectors() {
  const rng = makeRng(0x40d);
  const hand = f64Literals([
    0, -0, 0.1, -0.1, 0.4, -0.4, 0.49999999999999994, -0.49999999999999994, 0.5, -0.5, 0.5000000000000001, -0.5000000000000001, 0.6, -0.6, 1, -1, 1.4, 1.5, -1.5, 1.6,
    2.4, 2.5, -2.5, 2.6, 3.5, -3.5, 4.5, -4.5, 5.5, 1.4999999999999998, 2.5000000000000004, 2.675, -2.675, 0.285, 1.005, 100.5, 101.5, -100.5, -101.5, 1e15 + 0.5, 4503599627370495.5,
    -4503599627370495.5, 4503599627370494.5, 4503599627370496, 4503599627370497, 4503599627370498, 9007199254740991, 9007199254740992, 9007199254740994, 1e21, 1e22, 1.7976931348623157e308,
    -1.7976931348623157e308, 2.2250738585072014e-308, 5e-324, -5e-324, 1e-10, Infinity, -Infinity, NaN,
  ]);
  const bits = [...hand];
  // .5 ties around every power of two up to 2^53 and a few random halves
  for (let k = 0; k <= 52; k++) {
    const base = 1n << BigInt(k);
    bits.push(roundToFloat(1, 2n * base + 1n, 2n, F64), roundToFloat(-1, 2n * base - 1n, 2n, F64), roundToFloat(1, 2n * base - 1n, 2n, F64));
  }
  for (let i = 0; i < 400; i++) {
    // random: a random integer part and a fraction among tie-ish values
    const whole = rng.bits(rng.int(0, 52));
    const ties = [[1n, 2n], [1n, 4n], [3n, 4n], [1n, 3n], [2n, 3n], [499999n, 1000000n], [500001n, 1000000n], [1n, 2n], [1n, 2n]];
    const [fn, fd] = ties[rng.int(0, ties.length - 1)];
    const sign = rng.int(0, 1) === 1 ? -1 : 1;
    bits.push(roundToFloat(sign, whole * fd + fn, fd, F64));
  }
  for (let i = 0; i < 400; i++) {
    // fully random bit patterns, no NaN or infinity (those are in the hand list)
    let b = rng.bits(64);
    if (((b >> 52n) & 0x7ffn) === 0x7ffn) b ^= 1n << 62n;
    bits.push(b);
  }
  return bits.map((b) => {
    const out = oracleRoundF64(b);
    return { x: floatField(b, F64), expect: floatField(out, F64) };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// printF64

function printVectors() {
  const rng = makeRng(0x6f64);
  const bitsList = [];
  const hand = f64Literals([
    0, -0, NaN, Infinity, -Infinity, 1, -1, 0.5, 1.5, 100, 0.1, 0.2, 0.30000000000000004, 123456789, 1e-7, 1e-8, 9.99e-8, 1.5e-7, 1e-6, 1e-5, 0.0001, 0.001, 1e20, 1e21, 1e22, 1e23, 1.5e21,
    123456789012345680000, 1e100, 1e300, 1.7976931348623157e308, -1.7976931348623157e308, 2.2250738585072014e-308, 2.225073858507201e-308, 5e-324, -5e-324, 1e-323, 1.5e-323, 4.35, 2.675, 7.99,
    9007199254740991, 9007199254740992, 9007199254740993, 9007199254740994, 4503599627370496, 4503599627370497, 0.1 + 0.2, 1 / 3, 2 / 3, 100 / 3, 5e-5, 123.456, 1e15, 1e16, 1e17, 12345678901234567890,
  ]);
  bitsList.push(...hand);
  // every power of two (asymmetric rounding interval) and its two neighbours for a spread of them
  for (let k = -1074; k <= 1023; k++) {
    const bits = k >= -1022 ? (BigInt(k + 1023) << 52n) : 1n << BigInt(k + 1074);
    bitsList.push(bits);
    if ((k + 1074) % 5 === 0 || (k >= 50 && k <= 56)) {
      bitsList.push(bits + 1n);
      if (bits > 1n) bitsList.push(bits - 1n);
    }
  }
  // powers of ten
  for (let k = -330; k <= 310; k++) bitsList.push(decimalToBits(1, 1n, k, F64));
  // short decimals: D * 10^p
  for (let i = 0; i < 700; i++) {
    const D = rng.bits(rng.int(1, 27)) + 1n;
    const p = rng.int(-340, 300);
    const sign = rng.int(0, 3) === 0 ? -1 : 1;
    const b = decimalToBits(sign, D, p, F64);
    if (((b >> 52n) & 0x7ffn) !== 0x7ffn) bitsList.push(b);
  }
  // uniformly random bit patterns
  for (let i = 0; i < 1500; i++) {
    let b = rng.bits(64);
    if (((b >> 52n) & 0x7ffn) === 0x7ffn) b ^= 1n << 62n;
    bitsList.push(b);
  }
  // subnormals
  for (let i = 0; i < 200; i++) bitsList.push(rng.bits(rng.int(1, 52)) | (rng.int(0, 1) === 1 ? 1n << 63n : 0n));
  const seen = new Set();
  const cases = [];
  for (const b of bitsList) {
    if (seen.has(b)) continue;
    seen.add(b);
    crossCheckF64(b);
    const field = floatField(b, F64);
    cases.push({ x: field, expect: field.text });
  }
  // Hard asserts of literal expectations (Rust's Display, probed on this machine, written here by hand).
  const want = new Map([
    [f64Bits(0), "0"], [f64Bits(-0), "-0"], [f64Bits(NaN), "NaN"], [f64Bits(Infinity), "inf"], [f64Bits(-Infinity), "-inf"], [f64Bits(1), "1"], [f64Bits(1e-7), "0.0000001"],
    [f64Bits(1e21), "1000000000000000000000"], [f64Bits(1e23), "100000000000000000000000"], [f64Bits(5e-324), "0." + "0".repeat(323) + "5"], [f64Bits(0.1 + 0.2), "0.30000000000000004"],
  ]);
  for (const [b, text] of want) {
    const got = cases.find((c) => parseHex(c.x.bits) === b);
    if (got === undefined || got.expect !== text) throw new Error(`printF64 hand assert for ${hex(b, F64)}: got ${got?.expect}, want ${text}`);
  }
  return cases;
}

// ---------------------------------------------------------------------------------------------------------------
// float32

function f32Class(bits) {
  return decode(bits, F32);
}

/** IEEE result of an f32 operation on bit patterns (a, b already f32). Exact rationals; specials by IEEE rules. */
function oracleF32Op(op, a, b) {
  const x = f32Class(a);
  const y0 = f32Class(b);
  const y = op === "sub" ? { ...y0, sign: -y0.sign } : y0; // a - b = a + (-b)
  const effOp = op === "sub" ? "add" : op;
  const NAN = NAN_BITS(F32);
  if (x.kind === "nan" || y.kind === "nan") return NAN;
  const isZero = (v) => v.kind === "finite" && v.mant === 0n;
  const inf = (sign) => INF_BITS(F32, sign);
  if (effOp === "add") {
    if (x.kind === "inf" && y.kind === "inf") return x.sign === y.sign ? inf(x.sign) : NAN;
    if (x.kind === "inf") return inf(x.sign);
    if (y.kind === "inf") return inf(y.sign);
    if (isZero(x) && isZero(y)) return ZERO_BITS(F32, x.sign === y.sign ? x.sign : 1);
    const [xn, xd] = magnitude(x);
    const [yn, yd] = magnitude(y);
    const num = BigInt(x.sign) * xn * yd + BigInt(y.sign) * yn * xd;
    const den = xd * yd;
    if (num === 0n) return ZERO_BITS(F32, 1); // exact cancellation: +0 in round-to-nearest
    return roundToFloat(num < 0n ? -1 : 1, num < 0n ? -num : num, den, F32);
  }
  const sign = x.sign * y.sign;
  if (effOp === "mul") {
    if ((x.kind === "inf" && isZero(y)) || (y.kind === "inf" && isZero(x))) return NAN;
    if (x.kind === "inf" || y.kind === "inf") return inf(sign);
    const [xn, xd] = magnitude(x);
    const [yn, yd] = magnitude(y);
    return roundToFloat(sign, xn * yn, xd * yd, F32);
  }
  // div
  if (x.kind === "inf" && y.kind === "inf") return NAN;
  if (x.kind === "inf") return inf(sign);
  if (y.kind === "inf") return ZERO_BITS(F32, sign);
  if (isZero(y)) return isZero(x) ? NAN : inf(sign);
  const [xn, xd] = magnitude(x);
  const [yn, yd] = magnitude(y);
  return roundToFloat(sign, xn * yd, xd * yn, F32);
}

function f32Field(bits) {
  crossCheckF32(bits);
  const b = decode(bits, F32).kind === "nan" ? NAN_BITS(F32) : bits;
  return floatField(b, F32);
}

function f32ConvertVectors() {
  const rng = makeRng(0xf32c);
  const xs = f64Literals([
    0, -0, 1, -1, 0.1, -0.1, 0.5, 1.5, 3.4028234663852886e38, 3.4028235677973366e38, 3.4028235677973362e38, 3.402823567797337e38, 1e39, -1e39, 1.7976931348623157e308, Infinity, -Infinity, NaN,
    16777216, 16777217, 16777218, 16777219, 16777220, 33554433, 1e-45, 7e-46, 7.006492321624085e-46, 7.006492321624086e-46, 1e-46, -1e-46, 1.1754943508222875e-38, 1.1754942e-38, 5e-324,
    2.5, 1 / 3, 123456.789, 0.30000000000000004, 8388608.5, 8388609.5, 1.000000059604644775390625, 1.0000000596046448,
  ]);
  for (let i = 0; i < 200; i++) {
    let b = rng.bits(64);
    if (((b >> 52n) & 0x7ffn) === 0x7ffn) b ^= 1n << 62n;
    xs.push(b);
  }
  for (let i = 0; i < 100; i++) {
    // f64 values at an f32 tie: the midpoint of two adjacent f32
    const f = rng.bits(31);
    if (((f >> 23n) & 0xffn) === 0xffn) continue;
    const lo = decode(f, F32);
    const hi = decode(f + 1n, F32);
    if (hi.kind !== "finite") continue;
    const [ln, ld] = magnitude(lo);
    const [hn, hd] = magnitude(hi);
    const mid = roundToFloat(1, ln * hd + hn * ld, 2n * ld * hd, F64); // exactly representable in f64
    xs.push(mid, mid + 1n, mid - 1n);
  }
  return xs.map((b) => {
    const d = decode(b, F64);
    let out;
    if (d.kind === "nan") out = NAN_BITS(F32);
    else if (d.kind === "inf") out = INF_BITS(F32, d.sign);
    else {
      const [num, den] = magnitude(d);
      out = roundToFloat(d.sign, num, den, F32);
    }
    return { x: floatField(decode(b, F64).kind === "nan" ? NAN_BITS(F64) : b, F64), expect: f32Field(out) };
  });
}

const F32_NOTABLE = [0, -0, 1, -1, 0.1, 0.2, 0.3, 3, 10, 100, 1.5, 2.5, 0.01, 1.1, 16777216, 16777215, 8388608, 3.4028234663852886e38, -3.4028234663852886e38, 1.1754943508222875e-38, 1.401298464324817e-45, -1.401298464324817e-45, 1e-30, Infinity, -Infinity, NaN, 1e-20, 7, 0.07, 123.456];

function f32OpsVectors() {
  const rng = makeRng(0xf320);
  const notable = F32_NOTABLE.map((x) => f32BitsOf(x));
  const randomF32 = () => {
    const kind = rng.int(0, 5);
    if (kind === 0) return rng.bits(32);
    if (kind === 1) {
      // moderate magnitudes: exponent 100..154, so results do not all overflow or underflow
      return (rng.bits(1) << 31n) | (BigInt(rng.int(100, 154)) << 23n) | rng.bits(23);
    }
    if (kind === 2) return f32BitsOf(rng.int(0, 100000) / 100);
    if (kind === 3) return f32BitsOf(rng.int(-1000, 1000));
    if (kind === 4) return rng.pick(notable);
    return (rng.bits(1) << 31n) | rng.bits(23); // subnormal
  };
  const cases = [];
  for (const op of ["add", "sub", "mul", "div"]) {
    for (const a of notable) for (const b of notable) cases.push({ op, a, b });
    for (let i = 0; i < 300; i++) cases.push({ op, a: randomF32(), b: randomF32() });
  }
  return cases.map(({ op, a, b }) => ({ op, a: f32Field(a), b: f32Field(b), expect: f32Field(oracleF32Op(op, a, b)) }));
}

/** Chains: each step applies one f32 operation to the running value. Expected values are the exact step-by-step results. */
function f32ChainVectors() {
  const rng = makeRng(0xc4a1);
  const f = (x) => f32BitsOf(x);
  const hand = [
    { note: "0.1 added ten times (one float32 rounding per add)", start: f(0), steps: Array.from({ length: 10 }, () => ["add", f(0.1)]) },
    { note: "0.1 added a hundred times", start: f(0), steps: Array.from({ length: 100 }, () => ["add", f(0.1)]) },
    { note: "16777216 plus ones: stuck at 2^24", start: f(16777216), steps: Array.from({ length: 4 }, () => ["add", f(1)]) },
    { note: "compound growth: x = x * 1.01 - 0.5, twelve times", start: f(1000), steps: Array.from({ length: 12 }, () => [["mul", f(1.01)], ["sub", f(0.5)]]).flat() },
    { note: "price chain: ((19.99 * 3) - 5.5) / 1.18 * 0.9 + 0.07", start: f(19.99), steps: [["mul", f(3)], ["sub", f(5.5)], ["div", f(1.18)], ["mul", f(0.9)], ["add", f(0.07)]] },
    { note: "mix of large and small", start: f(1e8), steps: [["add", f(1)], ["sub", f(1e8)], ["mul", f(3.3)], ["div", f(0.7)]] },
    { note: "decay into the subnormal range", start: f(1e-30), steps: Array.from({ length: 12 }, () => ["mul", f(0.01)]) },
    { note: "overflow then recover to NaN", start: f(3e38), steps: [["mul", f(10)], ["sub", f(Infinity)], ["add", f(1)]] },
  ];
  const chains = [...hand];
  for (let i = 0; i < 40; i++) {
    const len = rng.int(3, 12);
    const start = f32BitsOf(rng.int(1, 100000) / 100);
    const steps = [];
    for (let j = 0; j < len; j++) steps.push([rng.pick(["add", "sub", "mul", "div"]), f32BitsOf(rng.int(1, 20000) / 100)]);
    chains.push({ note: "random", start, steps });
  }
  return chains.map((c) => {
    let cur = c.start;
    const trace = [];
    for (const [op, arg] of c.steps) {
      cur = oracleF32Op(op, cur, arg);
      trace.push(f32Field(cur));
    }
    return {
      ...(c.note === "random" ? {} : { note: c.note }),
      start: f32Field(c.start),
      steps: c.steps.map(([op, arg]) => ({ op, arg: f32Field(arg) })),
      expect: trace,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Text (module `text`): Go's unicode.ToLower and unicode.IsSpace at Unicode 15.0.0, read from Go's own output.
// The oracle is tools/sources/go-task-hash.json (written by Go, copied from royco), never an implementation here.

const GO = JSON.parse(readFileSync(join(ROOT, "tools/sources/go-task-hash.json"), "utf8"));
const GO_LOWER = new Map(Object.entries(GO.lower).map(([from, to]) => [parseInt(from, 16), parseInt(to, 16)]));
const GO_SPACE = new Set(GO.space.map((s) => parseInt(s, 16)));

/** The 55 letters that a newer Unicode lower-cases and Go (Unicode 15.0.0) leaves alone. */
const AFTER_UNICODE_15 = [0x1c89, 0xa7cb, 0xa7cc, 0xa7ce, 0xa7d2, 0xa7d4, 0xa7da, 0xa7dc];
for (let cp = 0x10d50; cp <= 0x10d65; cp++) AFTER_UNICODE_15.push(cp);
for (let cp = 0x16ea0; cp <= 0x16eb8; cp++) AFTER_UNICODE_15.push(cp);
if (AFTER_UNICODE_15.length !== 55) throw new Error("the list of letters after Unicode 15 must have 55 entries");
for (const cp of AFTER_UNICODE_15) if (GO_LOWER.has(cp)) throw new Error(`U+${cp.toString(16)} is in Go's table`);

const codePoints = (s) => Array.from(s, (c) => c.codePointAt(0));
const refLower = (s) => String.fromCodePoint(...codePoints(s).map((cp) => GO_LOWER.get(cp) ?? cp));
const refTrim = (s) => {
  const cps = codePoints(s);
  let from = 0;
  let to = cps.length;
  while (from < to && GO_SPACE.has(cps[from])) from++;
  while (to > from && GO_SPACE.has(cps[to - 1])) to--;
  return String.fromCodePoint(...cps.slice(from, to));
};
const refFields = (s) => {
  const words = [];
  let cur = [];
  for (const cp of codePoints(s)) {
    if (GO_SPACE.has(cp)) {
      if (cur.length > 0) words.push(String.fromCodePoint(...cur));
      cur = [];
    } else cur.push(cp);
  }
  if (cur.length > 0) words.push(String.fromCodePoint(...cur));
  return words;
};
const refNormalize = (s) => refFields(refLower(refTrim(s))).join(" ");

const isScalar = (cp) => cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff);
function randomScalar(rng) {
  for (;;) {
    const cp = rng.int(0, 5) === 0 ? rng.int(0, 0x10ffff) : rng.int(0, 0x24f);
    if (isScalar(cp)) return cp;
  }
}
function randomText(rng, pool) {
  const n = rng.int(0, 12);
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCodePoint(rng.int(0, 3) === 0 ? randomScalar(rng) : rng.pick(pool));
  return s;
}
/** A hand-written string: JSON escapes (\\uXXXX) are decoded, so invisible characters can be written visibly. */
const lit = (s) => JSON.parse(`"${s}"`);

function lowerVectors() {
  const rng = makeRng(0x70c4);
  const cases = [];
  for (const [from, to] of [...GO_LOWER].sort((a, b) => a[0] - b[0])) {
    cases.push({ input: String.fromCodePoint(from), expect: String.fromCodePoint(to), note: `U+${from.toString(16).toUpperCase()} changes` });
  }
  for (const cp of AFTER_UNICODE_15) cases.push({ input: String.fromCodePoint(cp), expect: String.fromCodePoint(cp), note: `U+${cp.toString(16).toUpperCase()} is a letter after Unicode 15: stays` });
  const hand = [
    "", "a", "Hello World", "HELLO", "\\u0130", "\\u0130STANBUL", "I", "\\u0131", "\\u03a3", "\\u0391\\u03a3", "\\u03a3\\u039f\\u03a6\\u0399\\u0391 \\u03a4\\u0395\\u03a3\\u03a4", "\\u03c2",
    "\\u00df", "\\u1e9e", "\\u01c4 \\u01c5 \\u01c6", "\\u212a", "\\u2126", "\\u212b", "\\u00c7\\u015e\\u011e\\u0130\\u00d6\\u00dc", "I\\u0307", "\\ud801\\udc00", "\\ud83d\\ude00 A", "caf\\u00e9 CAF\\u00c9",
    "A\\u0300", "ABC \\u0391\\u0392\\u0393 \\u0410\\u0411\\u0412", "\\u2160\\u2161", "\\u24b6", "\\uff21\\uff22", "\\u0000\\u007f", "ABC\\u0085DEF",
  ].map(lit);
  for (const s of hand) cases.push({ input: s, expect: refLower(s) });
  const pool = [...GO_LOWER.keys(), 0x41, 0x5a, 0x61, 0x7a, 0x20, 0x09, 0x0130, 0x03a3, 0x1c89, 0x10d50];
  for (let i = 0; i < 150; i++) {
    const cp = randomScalar(rng);
    cases.push({ input: String.fromCodePoint(cp), expect: refLower(String.fromCodePoint(cp)), note: GO_LOWER.has(cp) ? "random, changes" : "random, stays" });
  }
  for (let i = 0; i < 250; i++) {
    const s = randomText(rng, pool);
    cases.push({ input: s, expect: refLower(s) });
  }
  // Hard asserts of literal expectations (written by hand, compared with Go's table).
  const must = (input, want) => {
    if (refLower(lit(input)) !== lit(want)) throw new Error(`lowerPinned(${input}): Go table gives ${JSON.stringify(refLower(lit(input)))}, want ${want}`);
  };
  must("\\u0130", "i"); // not "i" plus a combining dot
  must("\\u0391\\u03a3", "\\u03b1\\u03c3"); // a final capital sigma is sigma, not final sigma
  must("\\u1c89", "\\u1c89");
  return cases;
}

function trimVectors() {
  const rng = makeRng(0x7125);
  const spaces = [...GO_SPACE].sort((a, b) => a - b);
  const cases = [];
  for (const cp of spaces) {
    const c = String.fromCodePoint(cp);
    const label = `U+${cp.toString(16).toUpperCase()}`;
    cases.push({ input: `${c}x${c}`, expect: "x", note: `${label} is trimmed` });
    cases.push({ input: c, expect: "", note: `${label} alone` });
    cases.push({ input: `a${c}b`, expect: `a${c}b`, note: `${label} inside stays` });
  }
  // Not spaces for Go: the look-alikes where JavaScript's trim() or \\s differs.
  for (const cp of [0x00, 0x1c, 0x1d, 0x1e, 0x1f, 0xad, 0x180e, 0x200b, 0x200c, 0x200d, 0x2060, 0x2800, 0x3164, 0xfeff, 0xfffd]) {
    const c = String.fromCodePoint(cp);
    cases.push({ input: `${c}x${c}`, expect: `${c}x${c}`, note: `U+${cp.toString(16).toUpperCase()} is not a space for Go` });
  }
  const hand = ["", " ", "x", " x ", "\\t\\n\\u000b\\f\\r x \\u0085\\u00a0", "\\u0085x\\u0085", "  a  b  ", "\\ufeffx\\ufeff", "\\u2003\\u3000x\\u2028\\u2029", "x\\u0085 y", "\\u00a0\\u00a0"].map(lit);
  for (const s of hand) cases.push({ input: s, expect: refTrim(s) });
  const pool = [...spaces, 0x41, 0x62, 0x20, 0xfeff, 0x200b, 0x180e, 0x130];
  for (let i = 0; i < 250; i++) {
    const s = randomText(rng, pool);
    cases.push({ input: s, expect: refTrim(s) });
  }
  return cases;
}

function normalizeVectors() {
  const rng = makeRng(0x4e0f);
  const cases = [];
  // Royco's vectors, with the text Go printed.
  for (const v of GO.vectors) {
    if (refNormalize(v.task) !== v.normalized) throw new Error(`reference disagrees with Go for ${JSON.stringify(v.task)}`);
    cases.push({ input: v.task, expect: v.normalized, note: "from Go (royco)" });
  }
  const hand = [
    "", "   ", "x", "  Deploy   the STAGING\\tserver\\n", "A\\u0085B", "a\\ufeffb", "a\\u180eb", "\\u0130STANBUL  \\u0130zmir", "\\u03a3\\u03a3 \\u03a3", " \\u00a0 a \\u2003 b \\u3000 ",
    "ONE\\r\\nTWO\\rTHREE", "Tab\\tseparated\\tvalues", "caf\\u00c9   CAF\\u00e9",
  ].map(lit);
  for (const s of hand) cases.push({ input: s, expect: refNormalize(s) });
  const pool = [...GO_SPACE, 0x41, 0x42, 0x61, 0x20, 0x20, 0x130, 0x3a3, 0xfeff, 0x1c89, 0x10d50, 0x1d7];
  for (let i = 0; i < 300; i++) {
    const s = randomText(rng, pool);
    cases.push({ input: s, expect: refNormalize(s) });
  }
  return cases;
}

// ---------------------------------------------------------------------------------------------------------------

const FILES = {
  "div_half_even.json": { function: "divHalfEven", doc: "n / d to the nearest integer, a tie to the even one; null for d <= 0 or an argument outside i128. Integers are strings.", cases: divVectors },
  "mul_div_half_even.json": { function: "mulDivHalfEven", doc: "a * b / d, half to even; null for d <= 0, an argument outside i128, or a * b outside i128. Integers are strings.", cases: mulDivVectors },
  "to_safe_minor.json": { function: "toSafeMinor", doc: "x as a safe integer, or null when |x| > 2^53 - 1. Integers are strings.", cases: toSafeVectors },
  "parse_decimal_minor.json": { function: "parseDecimalMinor", doc: "Decimal text to minor units; null for a refusal (bad text, |result| > 2^53 - 1, or minorDigits not an integer in 0..=18). minorDigits is a JSON number.", cases: parseVectors },
  "round_half_even_f64.json": { function: "roundHalfEvenF64", doc: "The exact binary value rounded to an integer, ties to even. A zero result keeps the sign of the input. NaN expects any NaN.", cases: roundVectors },
  "print_f64.json": { function: "printF64", doc: "Rust's Display for f64: shortest round-trip digits, plain positional notation (never an exponent), -0 is \"-0\", NaN, inf, -inf.", cases: printVectors },
  "f32_convert.json": { function: "f32", doc: "An f64 rounded to the nearest f32, ties to even; overflow is infinity. NaN expects any NaN.", cases: f32ConvertVectors },
  "f32_ops.json": { function: "f32Add f32Sub f32Mul f32Div", doc: "One f32 operation on two f32 values, rounded once. NaN expects any NaN.", cases: f32OpsVectors },
  "lower_pinned.json": { function: "lowerPinned", ascii: true, doc: "Lower case by Go's unicode.ToLower at Unicode 15.0.0: each code point on its own, no context. Strings are written with \\u escapes.", cases: lowerVectors },
  "go_trim.json": { function: "goTrim", ascii: true, doc: "Go's strings.TrimSpace: removes Go's unicode.IsSpace set at both ends (U+0085 is in, U+FEFF and U+180E are not).", cases: trimVectors },
  "normalize_text.json": { function: "normalizeText", ascii: true, doc: "Go's strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(s))), \" \"): trimmed, lower-cased, every inner run of Go white space one space.", cases: normalizeVectors },
  "f32_chain.json": { function: "f32Add f32Sub f32Mul f32Div", doc: "A chain of f32 operations; expect lists the value after each step. NaN expects any NaN.", cases: f32ChainVectors },
};

// JSON with every non-ASCII code unit written as a \\u escape, so that invisible characters stay visible in review.
const asciiJson = (value) => JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

const check = process.argv.includes("--check");
let stale = false;
mkdirSync(OUT, { recursive: true });
for (const [name, def] of Object.entries(FILES)) {
  const cases = def.cases();
  if (cases.length === 0) throw new Error(`${name}: no cases`);
  const text =
    "{\n" +
    `  "function": ${JSON.stringify(def.function)},\n` +
    `  "doc": ${JSON.stringify(def.doc)},\n` +
    `  "cases": [\n` +
    cases.map((c) => "    " + (def.ascii ? asciiJson(c) : JSON.stringify(c))).join(",\n") +
    "\n  ]\n}\n";
  const path = join(OUT, name);
  if (check) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== text) {
      console.error(`stale: vectors/${name}`);
      stale = true;
    }
  } else {
    writeFileSync(path, text);
    console.log(`${name}: ${cases.length} cases`);
  }
}
if (stale) process.exit(1);
