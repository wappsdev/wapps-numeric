// float32 helpers: every result is rounded to float32 at once, and so is every operand, so a value that is not yet a
// float32 is cast first, exactly as Rust's `as f32`. A double operation on two float32 values rounded to float32 is the
// float32 operation: a double holds at least 2 * 24 + 2 bits, so the double rounding cannot change the result.

/** `x` rounded to the nearest float32 (ties to even); overflow is an infinity. */
export function f32(x: number): number {
  return Math.fround(x);
}

export function f32Add(a: number, b: number): number {
  return Math.fround(Math.fround(a) + Math.fround(b));
}

export function f32Sub(a: number, b: number): number {
  return Math.fround(Math.fround(a) - Math.fround(b));
}

export function f32Mul(a: number, b: number): number {
  return Math.fround(Math.fround(a) * Math.fround(b));
}

export function f32Div(a: number, b: number): number {
  return Math.fround(Math.fround(a) / Math.fround(b));
}
