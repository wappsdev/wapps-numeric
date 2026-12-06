// float32 helpers (a value that is not a number gives NaN, never a throw): every result is rounded to float32 at once, and so is every operand, so a value that is not yet a
// float32 is cast first, exactly as Rust's `as f32`. A double operation on two float32 values rounded to float32 is the
// float32 operation: a double holds at least 2 * 24 + 2 bits, so the double rounding cannot change the result.

/** `x` rounded to the nearest float32 (ties to even); overflow is an infinity. */
export function f32(x: number): number {
  return typeof x === "number" ? Math.fround(x) : NaN;
}

export function f32Add(a: number, b: number): number {
  return typeof a === "number" && typeof b === "number" ? Math.fround(Math.fround(a) + Math.fround(b)) : NaN;
}

export function f32Sub(a: number, b: number): number {
  return typeof a === "number" && typeof b === "number" ? Math.fround(Math.fround(a) - Math.fround(b)) : NaN;
}

export function f32Mul(a: number, b: number): number {
  return typeof a === "number" && typeof b === "number" ? Math.fround(Math.fround(a) * Math.fround(b)) : NaN;
}

export function f32Div(a: number, b: number): number {
  return typeof a === "number" && typeof b === "number" ? Math.fround(Math.fround(a) / Math.fround(b)) : NaN;
}
