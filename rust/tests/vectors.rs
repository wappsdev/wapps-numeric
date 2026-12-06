//! Runs every case of ../vectors/*.json against the crate. A vectors file without a test here, or a test without a
//! file, or a file without cases, fails: a wrong path must never give a vacuous green.

use serde_json::Value;
use std::collections::BTreeSet;
use std::path::PathBuf;
use wapps_numeric::*;

const HANDLED: &[&str] = &[
    "div_half_even.json",
    "mul_div_half_even.json",
    "to_safe_minor.json",
    "parse_decimal_minor.json",
    "round_half_even_f64.json",
    "print_f64.json",
    "f32_convert.json",
    "f32_ops.json",
    "f32_chain.json",
    "lower_pinned.json",
    "go_trim.json",
    "normalize_text.json",
];

fn vectors_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../vectors")
}

fn load(name: &str) -> Vec<Value> {
    let path = vectors_dir().join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let doc: Value = serde_json::from_str(&text).unwrap();
    let cases = doc["cases"]
        .as_array()
        .unwrap_or_else(|| panic!("{name}: no cases array"))
        .clone();
    assert!(!cases.is_empty(), "{name}: zero cases");
    cases
}

/// An integer argument. A value outside i128 cannot be passed to the Rust function at all: the type refuses it, so
/// such a case must expect null.
fn big(v: &Value) -> Option<i128> {
    v.as_str().unwrap().parse().ok()
}

fn big_or_null(v: &Value) -> Option<i128> {
    if v.is_null() {
        None
    } else {
        Some(big(v).expect("an expected value must fit i128"))
    }
}

fn bits64(v: &Value) -> u64 {
    u64::from_str_radix(v["bits"].as_str().unwrap().trim_start_matches("0x"), 16).unwrap()
}

fn bits32(v: &Value) -> u32 {
    u32::from_str_radix(v["bits"].as_str().unwrap().trim_start_matches("0x"), 16).unwrap()
}

/// An f64 field: the text must be the crate's own printing of the bits, and read back to the same bits.
fn f64_field(v: &Value) -> f64 {
    let x = f64::from_bits(bits64(v));
    let text = v["text"].as_str().unwrap();
    assert_eq!(print_f64(x), text, "text of {}", v["bits"]);
    if x.is_finite() {
        assert_eq!(
            text.parse::<f64>().unwrap().to_bits(),
            x.to_bits(),
            "text {text} reads back to other bits"
        );
    }
    x
}

fn f32_field(v: &Value) -> f32 {
    let x = f32::from_bits(bits32(v));
    let text = v["text"].as_str().unwrap();
    assert_eq!(format!("{x}"), text, "text of {}", v["bits"]);
    if x.is_finite() {
        assert_eq!(
            text.parse::<f32>().unwrap().to_bits(),
            x.to_bits(),
            "text {text} reads back to other bits"
        );
    }
    x
}

fn same_f64(got: f64, want: f64, case: &Value) {
    if want.is_nan() {
        assert!(got.is_nan(), "{case}: got {got:?}, want NaN");
    } else {
        assert_eq!(got.to_bits(), want.to_bits(), "{case}: got {got:?}");
    }
}

fn same_f32(got: f32, want: f32, case: &Value) {
    if want.is_nan() {
        assert!(got.is_nan(), "{case}: got {got:?}, want NaN");
    } else {
        assert_eq!(got.to_bits(), want.to_bits(), "{case}: got {got:?}");
    }
}

#[test]
fn every_vectors_file_has_a_test_and_every_test_a_file() {
    let on_disk: BTreeSet<String> = std::fs::read_dir(vectors_dir())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.ends_with(".json"))
        .collect();
    let handled: BTreeSet<String> = HANDLED.iter().map(|s| s.to_string()).collect();
    assert_eq!(on_disk, handled);
}

#[test]
fn div_half_even_vectors() {
    for c in load("div_half_even.json") {
        let want = big_or_null(&c["expect"]);
        match (big(&c["n"]), big(&c["d"])) {
            (Some(n), Some(d)) => assert_eq!(div_half_even(n, d), want, "{c}"),
            _ => assert_eq!(want, None, "{c}: an argument outside i128 must expect null"),
        }
    }
}

#[test]
fn mul_div_half_even_vectors() {
    for c in load("mul_div_half_even.json") {
        let want = big_or_null(&c["expect"]);
        match (big(&c["a"]), big(&c["b"]), big(&c["d"])) {
            (Some(a), Some(b), Some(d)) => assert_eq!(mul_div_half_even(a, b, d), want, "{c}"),
            _ => assert_eq!(want, None, "{c}: an argument outside i128 must expect null"),
        }
    }
}

#[test]
fn to_safe_minor_vectors() {
    for c in load("to_safe_minor.json") {
        let want = big_or_null(&c["expect"]).map(|x| i64::try_from(x).unwrap());
        assert_eq!(to_safe_minor(big(&c["x"]).unwrap()), want, "{c}");
    }
}

#[test]
fn parse_decimal_minor_vectors() {
    for c in load("parse_decimal_minor.json") {
        let want = big_or_null(&c["expect"]).map(|x| i64::try_from(x).unwrap());
        // A minorDigits that u32 cannot hold (negative, fractional) is refused by the type, so the vector must say null.
        let digits = c["minorDigits"]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok());
        match digits {
            Some(m) => assert_eq!(
                parse_decimal_minor(c["text"].as_str().unwrap(), m),
                want,
                "{c}"
            ),
            None => assert_eq!(
                want, None,
                "{c}: minorDigits not a u32 but a value expected"
            ),
        }
    }
}

#[test]
fn round_half_even_f64_vectors() {
    for c in load("round_half_even_f64.json") {
        let x = f64_field(&c["x"]);
        let want = f64_field(&c["expect"]);
        same_f64(round_half_even_f64(x), want, &c);
    }
}

#[test]
fn print_f64_vectors() {
    for c in load("print_f64.json") {
        let x = f64_field(&c["x"]);
        assert_eq!(print_f64(x), c["expect"].as_str().unwrap(), "{c}");
    }
}

#[test]
fn f32_convert_vectors() {
    for c in load("f32_convert.json") {
        let x = f64_field(&c["x"]);
        let want = f32_field(&c["expect"]);
        same_f32(f32(x), want, &c);
    }
}

fn apply(op: &str, a: f32, b: f32) -> f32 {
    match op {
        "add" => f32_add(a, b),
        "sub" => f32_sub(a, b),
        "mul" => f32_mul(a, b),
        "div" => f32_div(a, b),
        other => panic!("unknown op {other}"),
    }
}

#[test]
fn f32_ops_vectors() {
    for c in load("f32_ops.json") {
        let got = apply(
            c["op"].as_str().unwrap(),
            f32_field(&c["a"]),
            f32_field(&c["b"]),
        );
        same_f32(got, f32_field(&c["expect"]), &c);
    }
}

#[test]
fn f32_chain_vectors() {
    for c in load("f32_chain.json") {
        let mut cur = f32_field(&c["start"]);
        let steps = c["steps"].as_array().unwrap();
        let expect = c["expect"].as_array().unwrap();
        assert_eq!(steps.len(), expect.len());
        assert!(!steps.is_empty());
        for (step, want) in steps.iter().zip(expect) {
            cur = apply(step["op"].as_str().unwrap(), cur, f32_field(&step["arg"]));
            same_f32(cur, f32_field(want), &c);
        }
    }
}

/// A text vector: `input` and `expect` are strings (JSON escapes decoded by serde_json).
fn text_cases(name: &str) -> Vec<(String, String, Value)> {
    load(name)
        .into_iter()
        .map(|c| {
            (
                c["input"].as_str().unwrap().to_string(),
                c["expect"].as_str().unwrap().to_string(),
                c,
            )
        })
        .collect()
}

#[test]
fn lower_pinned_vectors() {
    for (input, expect, c) in text_cases("lower_pinned.json") {
        assert_eq!(lower_pinned(&input), expect, "{c}");
    }
}

#[test]
fn go_trim_vectors() {
    for (input, expect, c) in text_cases("go_trim.json") {
        assert_eq!(go_trim(&input), expect, "{c}");
    }
}

#[test]
fn normalize_text_vectors() {
    for (input, expect, c) in text_cases("normalize_text.json") {
        assert_eq!(normalize_text(&input), expect, "{c}");
    }
}

/// Go's own output (written by the Go program in tools/sources), the oracle of the exhaustive checks.
fn go_tables() -> (std::collections::HashMap<u32, u32>, BTreeSet<u32>) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tools/sources/go-task-hash.json");
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let hex = |s: &str| u32::from_str_radix(s, 16).unwrap();
    let lower = doc["lower"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(from, to)| (hex(from), hex(to.as_str().unwrap())))
        .collect();
    let space = doc["space"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| hex(s.as_str().unwrap()))
        .collect();
    (lower, space)
}

#[test]
fn every_scalar_value_lower_cases_and_trims_as_go_does() {
    let (lower, space) = go_tables();
    assert_eq!((lower.len(), space.len()), (1433, 25));
    let mut checked = 0u32;
    for cp in 0..=0x10FFFFu32 {
        let Some(c) = char::from_u32(cp) else {
            continue;
        };
        checked += 1;
        let one = c.to_string();
        let lowered = char::from_u32(lower.get(&cp).copied().unwrap_or(cp))
            .unwrap()
            .to_string();
        assert_eq!(lower_pinned(&one), lowered, "lower_pinned of U+{cp:X}");
        let is_space = space.contains(&cp);
        let wrapped = format!("{c}x{c}");
        assert_eq!(
            go_trim(&wrapped),
            if is_space { "x" } else { wrapped.as_str() },
            "go_trim around U+{cp:X}"
        );
        assert_eq!(
            go_trim(&one),
            if is_space { "" } else { one.as_str() },
            "go_trim of U+{cp:X}"
        );
        assert_eq!(
            normalize_text(&one),
            if is_space { String::new() } else { lowered },
            "normalize_text of U+{cp:X}"
        );
    }
    assert_eq!(checked, 1_112_064);
}
