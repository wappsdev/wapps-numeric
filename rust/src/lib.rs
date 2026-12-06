//! Exact numeric helpers shared bit for bit with the TypeScript package `@wapps/numeric`.
//!
//! The same input gives the same output in both languages; `vectors/*.json` in the repository pin it. The crate
//! has no dependencies and builds for `wasm32-unknown-unknown`. See the repository README for the rules.

mod decimal;
mod float;
mod int;
mod text;

pub use decimal::parse_decimal_minor;
pub use float::{f32, f32_add, f32_div, f32_mul, f32_sub, print_f64, round_half_even_f64};
pub use int::{div_half_even, mul_div_half_even, to_safe_minor};
pub use text::{go_trim, lower_pinned, normalize_text};

/// The largest minor-unit amount both languages accept: `Number.MAX_SAFE_INTEGER` (2^53 - 1) in TypeScript.
pub const MAX_SAFE_MINOR: i64 = 9_007_199_254_740_991;
