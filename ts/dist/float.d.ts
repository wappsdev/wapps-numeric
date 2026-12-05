/**
 * The exact binary value of `x` rounded to an integer, ties to even (`2.5` is 2, `0.5` is 0, `-2.5` is -2; `2.675`
 * rounds by its binary value). The result keeps the sign of a zero (`-0.4` gives -0), as Rust's `round_ties_even`.
 * NaN and infinities come back unchanged.
 */
export declare function roundHalfEvenF64(x: number): number;
/**
 * The text of Rust's `format!("{}", x)` for an `f64`: the shortest digits that read back to the same double, in plain
 * positional notation (never an exponent, so `1e21` is `1000000000000000000000` and `1e-7` is `0.0000001`); an
 * integral value has no fraction (`1`, never `1.0`); `-0` is `-0`; `NaN`, `inf` and `-inf`.
 */
export declare function printF64(x: number): string;
