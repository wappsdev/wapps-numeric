/**
 * A decimal string as integer minor units: an optional leading `-`, digits, an optional `.` with digits (`"1."` is
 * allowed). `".5"`, `"+1"`, `"-"`, the empty string, exponents, spaces and separators are refused. More decimals than
 * `minorDigits` round half to even on the magnitude, before the sign; `"-0.00"` is 0 (never -0). A result beyond
 * +-(2^53 - 1) is refused, and so is a `minorDigits` that is not an integer in 0..=18. A refusal is `null`.
 */
export declare function parseDecimalMinor(text: string, minorDigits: number): number | null;
