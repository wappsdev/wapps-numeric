// Decimal text to integer minor units, on digit strings. No float parsing is involved (no parseFloat, no Number(text)).
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
/** The longest `minorDigits` accepted. */
const MAX_MINOR_DIGITS = 18;
/** Digits in Number.MAX_SAFE_INTEGER: a magnitude with more significant digits is out of range. */
const MAX_SAFE_DIGITS = String(Number.MAX_SAFE_INTEGER).length;
// ASCII digits only. `$` without the `m` flag matches the end of the text alone, so a trailing newline is refused.
const DECIMAL = /^(-?)([0-9]+)(?:\.([0-9]*))?$/;
/**
 * A decimal string as integer minor units: an optional leading `-`, digits, an optional `.` with digits (`"1."` is
 * allowed). `".5"`, `"+1"`, `"-"`, the empty string, exponents, spaces and separators are refused. More decimals than
 * `minorDigits` round half to even on the magnitude, before the sign; `"-0.00"` is 0 (never -0). A result beyond
 * +-(2^53 - 1) is refused, and so is a `minorDigits` that is not an integer in 0..=18. A refusal is `null`.
 */
export function parseDecimalMinor(text, minorDigits) {
    if (typeof text !== "string")
        return null; // a JavaScript caller can pass anything; the package never throws
    if (!Number.isInteger(minorDigits) || minorDigits < 0 || minorDigits > MAX_MINOR_DIGITS)
        return null;
    const match = DECIMAL.exec(text);
    if (match === null)
        return null;
    const [, sign = "", whole = "", fraction = ""] = match;
    const kept = fraction.slice(0, minorDigits).padEnd(minorDigits, "0");
    const dropped = fraction.slice(minorDigits);
    const digits = (whole + kept).replace(/^0+/, "");
    if (digits.length > MAX_SAFE_DIGITS)
        return null;
    let magnitude = BigInt(digits === "" ? "0" : digits);
    if (magnitude > MAX_SAFE)
        return null;
    // Half to even on the dropped digits: the first one decides, unless it is a 5 with nothing after it but zeros.
    const first = dropped === "" ? 0 : dropped.charCodeAt(0) - 48;
    const beyond = /[1-9]/.test(dropped.slice(1));
    if (first > 5 || (first === 5 && (beyond || (magnitude & 1n) === 1n)))
        magnitude += 1n;
    if (magnitude > MAX_SAFE)
        return null;
    const value = Number(magnitude);
    return sign === "-" && value !== 0 ? -value : value;
}
