//! Text normalization that must give the same string in Rust and TypeScript (and in Go, whose rules it pins).
//! Both languages read one committed table (`tables/text.txt`: Go's `unicode.ToLower` and `unicode.IsSpace` at
//! Unicode 15.0.0), never this crate's Unicode data: `char::to_lowercase` follows the Rust version and differs
//! from Go (it maps U+0130 to two code points and knows letters added after Unicode 15.0.0).

use std::sync::OnceLock;

const TABLE: &str = include_str!("../../tables/text.txt");

struct Tables {
    /// `(from, to)`, sorted by `from`.
    lower: Vec<(u32, u32)>,
    /// Sorted.
    space: Vec<u32>,
}

fn tables() -> &'static Tables {
    static TABLES: OnceLock<Tables> = OnceLock::new();
    TABLES.get_or_init(|| {
        let hex = |part: Option<&str>| {
            u32::from_str_radix(part.expect("table field"), 16).expect("table hex")
        };
        let mut tables = Tables {
            lower: Vec::new(),
            space: Vec::new(),
        };
        for line in TABLE.lines() {
            let mut parts = line.split(' ');
            match parts.next() {
                Some("S") => tables.space.push(hex(parts.next())),
                Some("L") => {
                    let from = hex(parts.next());
                    tables.lower.push((from, hex(parts.next())));
                }
                _ => {} // comments and the version line
            }
        }
        tables
    })
}

fn is_space(c: char) -> bool {
    tables().space.binary_search(&(c as u32)).is_ok()
}

fn lower_char(c: char) -> char {
    let lower = &tables().lower;
    match lower.binary_search_by_key(&(c as u32), |&(from, _)| from) {
        Ok(i) => char::from_u32(lower[i].1).unwrap_or(c),
        Err(_) => c,
    }
}

/// Go's `strings.ToLower` at Unicode 15.0.0: each code point on its own, by its simple one-to-one mapping, with no
/// context. U+0130 becomes a plain `i`, a capital sigma is always `σ` (never a final `ς`), and the letters added after
/// Unicode 15.0.0 stay as they are.
pub fn lower_pinned(s: &str) -> String {
    s.chars().map(lower_char).collect()
}

/// Go's `strings.TrimSpace`: removes Go's `unicode.IsSpace` set at both ends. U+0085 is in the set; U+FEFF and
/// U+180E are not.
pub fn go_trim(s: &str) -> &str {
    s.trim_matches(is_space)
}

/// Go's `strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(s))), " ")`: trimmed, lower-cased by
/// `lower_pinned`, and every inner run of Go white space one space.
pub fn normalize_text(s: &str) -> String {
    let lowered = lower_pinned(go_trim(s));
    lowered
        .split(is_space)
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}
