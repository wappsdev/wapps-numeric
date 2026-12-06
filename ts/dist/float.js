// f64 helpers that must agree with Rust bit for bit.
const TWO_52 = 4503599627370496;
/**
 * The exact binary value of `x` rounded to an integer, ties to even (`2.5` is 2, `0.5` is 0, `-2.5` is -2; `2.675`
 * rounds by its binary value). The result keeps the sign of a zero (`-0.4` gives -0), as Rust's `round_ties_even`.
 * NaN and infinities come back unchanged.
 */
export function roundHalfEvenF64(x) {
    if (typeof x !== "number")
        return NaN; // a value that is not a number is not a number
    // From 2^52 on every double is an integer already. This also returns NaN and the infinities.
    if (!(Math.abs(x) < TWO_52))
        return x;
    const truncated = Math.trunc(x); // keeps the sign of a zero
    const fraction = Math.abs(x - truncated); // exact below 2^52
    if (fraction < 0.5)
        return truncated;
    const away = truncated + (x < 0 ? -1 : 1);
    if (fraction > 0.5)
        return away;
    return truncated % 2 === 0 ? truncated : away;
}
const view = new DataView(new ArrayBuffer(8));
/**
 * The exact decimal expansion of a positive finite double as `[digits, exponent]`, value = digits * 10^exponent.
 */
function exactDecimal(x) {
    view.setFloat64(0, x);
    const bits = view.getBigUint64(0);
    const biased = Number((bits >> 52n) & 0x7ffn);
    const fraction = bits & ((1n << 52n) - 1n);
    const mantissa = biased === 0 ? fraction : fraction | (1n << 52n);
    const exponent2 = (biased === 0 ? 1 : biased) - 1075;
    // m * 2^e is an integer for e >= 0 and m * 5^-e / 10^-e otherwise.
    return exponent2 >= 0 ? [mantissa << BigInt(exponent2), 0] : [mantissa * 5n ** BigInt(-exponent2), exponent2];
}
/** The shortest digits that read back to `x`, as `[digits, exponent]` with no trailing zero in `digits`. */
function shortestDigits(x) {
    // The digit COUNT of the shortest round trip comes from the engine's `toExponential()`. The digits themselves are
    // rebuilt from the exact value: where two candidates of that length are equally close, Rust takes the larger and
    // the engine does not always.
    const [mantissa = ""] = x.toExponential().split("e");
    const count = mantissa.replace(".", "").length;
    const [exact, exactExponent] = exactDecimal(x);
    const length = exact.toString().length;
    let digits = exact;
    let exponent = exactExponent;
    if (length > count) {
        const drop = BigInt(length - count);
        const unit = 10n ** drop;
        const kept = exact / unit;
        const remainder = exact % unit;
        const up = remainder * 2n >= unit;
        const roundsTo = (candidate) => Number(`${candidate}e${exactExponent + length - count}`) === x;
        // The closest candidate can fall outside the rounding interval at the low edge of a binade; then the other one holds.
        const near = up ? kept + 1n : kept;
        const far = up ? kept : kept + 1n;
        digits = roundsTo(near) ? near : far;
        exponent = exactExponent + length - count;
    }
    let text = digits.toString();
    while (text.length > 1 && text.endsWith("0")) {
        text = text.slice(0, -1);
        exponent += 1;
    }
    return [text, exponent];
}
/**
 * The text of Rust's `format!("{}", x)` for an `f64`: the shortest digits that read back to the same double, in plain
 * positional notation (never an exponent, so `1e21` is `1000000000000000000000` and `1e-7` is `0.0000001`); an
 * integral value has no fraction (`1`, never `1.0`); `-0` is `-0`; `NaN`, `inf` and `-inf`.
 */
export function printF64(x) {
    if (typeof x !== "number" || Number.isNaN(x))
        return "NaN";
    if (x === Infinity)
        return "inf";
    if (x === -Infinity)
        return "-inf";
    const sign = x < 0 || Object.is(x, -0) ? "-" : "";
    if (x === 0)
        return `${sign}0`;
    const [digits, exponent] = shortestDigits(Math.abs(x));
    if (exponent >= 0)
        return sign + digits + "0".repeat(exponent);
    const point = digits.length + exponent; // digits before the decimal point
    if (point > 0)
        return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
    return `${sign}0.${"0".repeat(-point)}${digits}`;
}
