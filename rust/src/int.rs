//! Exact integer division. The TypeScript side takes the same i128 range and refuses everything outside it.

use crate::MAX_SAFE_MINOR;
use std::cmp::Ordering;

/// `n / d` for `d > 0`, rounded half to even. The quotient is floored first (`div_euclid`), so a negative tie also
/// moves to the even neighbour.
fn rounded_quotient(n: i128, d: i128) -> i128 {
    let quotient = n.div_euclid(d);
    let remainder = n.rem_euclid(d); // in [0, d)
                                     // Compare with the complement instead of doubling: `2 * remainder` can overflow for a large `d`.
    match remainder.cmp(&(d - remainder)) {
        Ordering::Less => quotient,
        Ordering::Greater => quotient + 1,
        Ordering::Equal => quotient + quotient.rem_euclid(2),
    }
}

/// `n / d` rounded half to even (`-0.5` is 0, `-1.5` is -2, `-2.5` is -2). `None` when `d <= 0`.
pub fn div_half_even(n: i128, d: i128) -> Option<i128> {
    if d <= 0 {
        return None;
    }
    Some(rounded_quotient(n, d))
}

/// `a * b / d` rounded half to even, with the product exact. `None` when `d <= 0` or when `a * b` does not fit i128
/// (the TypeScript function refuses the same products).
pub fn mul_div_half_even(a: i128, b: i128, d: i128) -> Option<i128> {
    if d <= 0 {
        return None;
    }
    Some(rounded_quotient(a.checked_mul(b)?, d))
}

/// `x` as an `i64` when it is inside +-(2^53 - 1), else `None`: the same limit as `toSafeMinor` in TypeScript.
pub fn to_safe_minor(x: i128) -> Option<i64> {
    let limit = i128::from(MAX_SAFE_MINOR);
    if (-limit..=limit).contains(&x) {
        Some(x as i64)
    } else {
        None
    }
}
