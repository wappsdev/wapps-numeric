// Exact integer division. Both sides (this file and rust/src/int.rs) take values inside the i128 range and refuse
// everything else, so the same input gives the same output, including the refusals.

const I128_MIN = -(1n << 127n);
const I128_MAX = (1n << 127n) - 1n;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

const inI128 = (x: bigint): boolean => x >= I128_MIN && x <= I128_MAX;

/** n / d for d > 0, rounded half to even. The quotient is floored first, so a negative tie also moves to the even neighbour. */
function roundedQuotient(n: bigint, d: bigint): bigint {
  let quotient = n / d; // truncates toward zero
  let remainder = n % d;
  if (remainder < 0n) {
    quotient -= 1n;
    remainder += d;
  }
  // remainder is in [0, d): compare it with its complement instead of doubling it.
  const complement = d - remainder;
  if (remainder < complement) return quotient;
  if (remainder > complement) return quotient + 1n;
  return quotient + (quotient & 1n); // tie: an odd quotient moves up, an even one stays
}

/**
 * `n / d` rounded half to even (`-0.5` is 0, `-1.5` is -2, `-2.5` is -2). `null` when `d <= 0`, or when `n` or `d` is
 * outside the i128 range (the range of the Rust function), or not a `bigint` at all (a JavaScript caller can pass
 * anything; the package never throws).
 */
export function divHalfEven(n: bigint, d: bigint): bigint | null {
  if (typeof n !== "bigint" || typeof d !== "bigint") return null;
  if (d <= 0n || !inI128(n) || !inI128(d)) return null;
  return roundedQuotient(n, d);
}

/**
 * `a * b / d` rounded half to even, with the product exact. `null` when `d <= 0`, when an argument is outside the i128
 * range, or when `a * b` is (the range of the Rust function).
 */
export function mulDivHalfEven(a: bigint, b: bigint, d: bigint): bigint | null {
  if (typeof a !== "bigint" || typeof b !== "bigint" || typeof d !== "bigint") return null;
  if (d <= 0n || !inI128(a) || !inI128(b) || !inI128(d)) return null;
  const product = a * b;
  if (!inI128(product)) return null;
  return roundedQuotient(product, d);
}

/** `x` as a `number` when it is inside +-(2^53 - 1), else `null` (a refusal, never a rounded value). */
export function toSafeMinor(x: bigint): number | null {
  if (typeof x !== "bigint") return null; // a number is refused even when integral: money enters as a bigint
  if (x < -MAX_SAFE || x > MAX_SAFE) return null;
  return Number(x);
}
