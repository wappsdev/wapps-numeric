//! Decimal text to integer minor units, on digit strings. No float parsing is involved.

use crate::MAX_SAFE_MINOR;

/// The longest `minor_digits` accepted.
const MAX_MINOR_DIGITS: u32 = 18;

/// A decimal string as integer minor units: an optional leading `-`, digits, an optional `.` with digits (`"1."` is
/// allowed). `".5"`, `"+1"`, `"-"`, the empty string, exponents, spaces and separators are refused. More decimals than
/// `minor_digits` round half to even on the magnitude, before the sign; `"-0.00"` is 0. A result beyond
/// +-(2^53 - 1) is refused, and so is a `minor_digits` above 18. A refusal is `None`.
pub fn parse_decimal_minor(text: &str, minor_digits: u32) -> Option<i64> {
    if minor_digits > MAX_MINOR_DIGITS {
        return None;
    }
    let places = minor_digits as usize;
    let (negative, body) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let (whole, fraction) = body.split_once('.').unwrap_or((body, ""));
    let plain = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty() || !plain(whole) || !plain(fraction) {
        return None;
    }
    let (kept, dropped) = fraction.split_at(fraction.len().min(places));
    let limit = MAX_SAFE_MINOR as u64;
    let mut magnitude: u64 = 0;
    let digits = whole
        .bytes()
        .chain(kept.bytes())
        .map(|b| b - b'0')
        .chain(std::iter::repeat_n(0, places - kept.len()));
    for digit in digits {
        magnitude = magnitude.checked_mul(10)?.checked_add(u64::from(digit))?;
        if magnitude > limit {
            return None;
        }
    }
    // Half to even on the dropped digits: the first decides, unless it is a 5 with nothing after it but zeros.
    let first = dropped.bytes().next().map_or(0, |b| b - b'0');
    let beyond = dropped.bytes().skip(1).any(|b| b != b'0');
    if first > 5 || (first == 5 && (beyond || magnitude % 2 == 1)) {
        magnitude += 1;
        if magnitude > limit {
            return None;
        }
    }
    let value = magnitude as i64;
    Some(if negative { -value } else { value })
}
