//! f64 and f32 helpers that must agree with the TypeScript package bit for bit.

/// The exact binary value of `x` rounded to an integer, ties to even (`2.5` is 2, `0.5` is 0, `-2.5` is -2). A zero
/// result keeps the sign of `x` (`-0.4` gives -0). NaN and the infinities come back unchanged.
pub fn round_half_even_f64(x: f64) -> f64 {
    x.round_ties_even()
}

/// The text of `format!("{}", x)`: the shortest digits that read back to the same double, in plain positional
/// notation (never an exponent, so `1e21` is `1000000000000000000000`), an integral value without a fraction (`1`,
/// never `1.0`), `-0` as `-0`, and `NaN`, `inf`, `-inf`.
pub fn print_f64(x: f64) -> String {
    format!("{x}")
}

/// `x` rounded to the nearest f32, ties to even; overflow is an infinity.
pub fn f32(x: f64) -> f32 {
    x as f32
}

pub fn f32_add(a: f32, b: f32) -> f32 {
    a + b
}

pub fn f32_sub(a: f32, b: f32) -> f32 {
    a - b
}

pub fn f32_mul(a: f32, b: f32) -> f32 {
    a * b
}

pub fn f32_div(a: f32, b: f32) -> f32 {
    a / b
}
