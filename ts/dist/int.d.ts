/**
 * `n / d` rounded half to even (`-0.5` is 0, `-1.5` is -2, `-2.5` is -2). `null` when `d <= 0`, or when `n` or `d` is
 * outside the i128 range (the range of the Rust function), or not a `bigint` at all (a JavaScript caller can pass
 * anything; the package never throws).
 */
export declare function divHalfEven(n: bigint, d: bigint): bigint | null;
/**
 * `a * b / d` rounded half to even, with the product exact. `null` when `d <= 0`, when an argument is outside the i128
 * range, or when `a * b` is (the range of the Rust function).
 */
export declare function mulDivHalfEven(a: bigint, b: bigint, d: bigint): bigint | null;
/** `x` as a `number` when it is inside +-(2^53 - 1), else `null` (a refusal, never a rounded value). */
export declare function toSafeMinor(x: bigint): number | null;
