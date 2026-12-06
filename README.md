# wapps-numeric

One numeric core for every wapps project that computes in both TypeScript and Rust. The same input gives the same
output, bit for bit, in both languages. One repository holds both implementations and ONE set of test vectors. CI
fails when either side differs from the vectors.

- `rust/` is the crate `wapps-numeric` (std only, builds for `wasm32-unknown-unknown`).
- `ts/` holds the source of the npm package `@wapps/numeric` (ESM, no runtime dependencies, runs in Node and workerd).
- `vectors/*.json` are the shared test vectors. `tools/generate.mjs` writes them. `tables/text.txt` is the pinned text table.
- `docs/SPEC.md` is the specification. `docs/V0.2-TEXT.md` records the sources of the text module.

## The rules

These are the estate's numeric rules. Each project follows them; this repository implements the shared parts.

1. Money is integer minor units, never a float. In TypeScript a minor amount is a `number` inside
   `Number.MAX_SAFE_INTEGER`. Any intermediate that can pass 2^53 is computed in `bigint`. A result beyond the safe
   range is an explicit refusal. Non-integer input is refused at the boundary.
2. One rounding rule per purpose, implemented once per language here, pinned by the same vectors, negative ties
   included. Exact-integer rounding (`divHalfEven`) and float-to-integer rounding (`roundHalfEvenF64`) are different
   functions with different vectors.
3. Decimal text is parsed on digit strings (bigint), never with `parseFloat`, `Number()` or `str::parse::<f64>` on
   money.
4. Floats only where both sides do the same IEEE-754 basic operations (+ - * / sqrt) in the same order. No parity is
   assumed for exp, log, pow and trigonometry: those live only in Rust (wasm), and TypeScript calls them. Integer
   powers are written as repeated multiplication, never `**`, `Math.pow` or `powi`.
5. float32 data: both sides cast after EVERY operation, in the same order (`Math.fround` / `f32`).
6. Cross-language golden vectors exist for every numeric function a project ports. This repository's vectors cover
   the shared helpers. Each project keeps its own Rust-dumped goldens for its domain functions, written in the same
   string form.
7. Text that is hashed or compared across languages (case folding, normalisation) uses a pinned Unicode version or an
   explicit code-point table, kept pinned as long as stored values depend on it. (The text functions below pin it.)
8. Fixtures print numbers in one canonical form: shortest round-trip, and one rule for an integral f64 (`1`, never
   `1.0`). `printF64` is that form.
9. Each project has a "numeric gate" test: money paths refuse `parseFloat` and `Number(` (TypeScript) and `as f64` on
   `*_minor` values (Rust). A grep-level test is enough.

## Functions

The names are the same in both languages: camelCase in TypeScript, snake_case in Rust. A refusal is `null` in
TypeScript and `None` in Rust. Neither side throws or panics on any input: the Rust types keep the wrong kinds out, and
the TypeScript functions check their argument types at run time (a value that is not a `bigint`, a `string` or an integer
gives `null`; a value that is not a `number` gives `NaN`, and `printF64` prints `NaN`), so a JavaScript caller with `any`
or JSON data gets a refusal, never an exception.

| TypeScript | Rust | What it does |
|---|---|---|
| `divHalfEven(n: bigint, d: bigint): bigint \| null` | `div_half_even(n: i128, d: i128) -> Option<i128>` | `n / d` rounded half to even, floor based: `-0.5` is 0, `-1.5` is -2, `-2.5` is -2. Refused for `d <= 0`. |
| `mulDivHalfEven(a, b, d): bigint \| null` | `mul_div_half_even(a, b, d) -> Option<i128>` | `a * b / d` half to even, the product exact. For `amount * bps / 10000`. |
| `toSafeMinor(x: bigint): number \| null` | `to_safe_minor(x: i128) -> Option<i64>` | `x` when `abs(x) <= 2^53 - 1`, else a refusal. |
| `parseDecimalMinor(text: string, minorDigits: number): number \| null` | `parse_decimal_minor(text: &str, minor_digits: u32) -> Option<i64>` | Decimal text to minor units. See below. |
| `roundHalfEvenF64(x: number): number` | `round_half_even_f64(x: f64) -> f64` | The exact binary value of `x` rounded to an integer, ties to even. |
| `printF64(x: number): string` | `print_f64(x: f64) -> String` | Rust's `Display` for `f64`. See below. |
| `f32(x: number): number` | `f32(x: f64) -> f32` | Nearest float32, ties to even. |
| `f32Add`, `f32Sub`, `f32Mul`, `f32Div` | `f32_add`, `f32_sub`, `f32_mul`, `f32_div` | One float32 operation, rounded once. |
| `lowerPinned(s: string): string` | `lower_pinned(s: &str) -> String` | Go's `strings.ToLower` at Unicode 15.0.0, by a committed table. |
| `goTrim(s: string): string` | `go_trim(s: &str) -> &str` | Go's `strings.TrimSpace`: Go's `unicode.IsSpace` set at both ends. |
| `normalizeText(s: string): string` | `normalize_text(s: &str) -> String` | `strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(s))), " ")`. |

### Pinned behaviour

- **Integer range.** `divHalfEven` and `mulDivHalfEven` accept values inside the i128 range on both sides.
  A TypeScript `bigint` outside that range, or a product `a * b` outside it, is refused, so both sides refuse the
  same inputs. (Rust `div_half_even` compares the remainder with its complement, so a very large `d` cannot overflow.)
- **`parseDecimalMinor`.** Accepted: an optional leading `-`, ASCII digits (leading zeros are fine: `"007.50"` is
  750 at two digits), an optional `.` with ASCII digits (`"1."` is allowed). Refused: `".5"`, `"-.5"`, `"+1"`, `"-"`, `""`, `"1.2.3"`, exponents, spaces, a trailing newline,
  thousands separators, non-ASCII digits. More decimals than `minorDigits` round half to even on the magnitude,
  before the sign. `"-0.00"` is `0` (never `-0`). A result beyond +-(2^53 - 1) is refused, also when rounding up
  causes it. `minorDigits` must be an integer in `0..=18`, else the call is refused.
  The limit is 2^53 - 1 on both sides on purpose: an `i64`-based Rust parser (such as the old
  `Money::parse_decimal`) accepts up to 2^63 - 1, so a project migrating from it will refuse amounts it took before.
  Such an amount cannot be held by a TypeScript `number` anyway.
- **`roundHalfEvenF64`.** NaN and infinities come back unchanged. A zero result keeps the sign of the input
  (`-0.4` gives `-0`, as Rust's `round_ties_even`).
- **`printF64`.** It prints what Rust's `format!("{}", x)` prints, which never uses an exponent: `1e21` is
  `1000000000000000000000`, `1e-7` is `0.0000001`, `5e-324` is `0.` followed by 323 digits ending in 5. An integral
  value has no fraction (`1`, never `1.0`). `-0` prints `-0`. NaN prints `NaN`, the infinities `inf` and `-inf`.
  This differs from JavaScript's `String(x)` above 1e21 and below 1e-6, and for `-0`. When two shortest candidates
  are exactly equally close, Rust takes the larger one; so does this package (V8 does not always).
- **float32.** TypeScript values are doubles that hold a float32. The helpers cast the operands and the result with
  `Math.fround`, so any double is accepted and the answer is the Rust `f32` answer.
- **float32 from Rust.** Rust callers make an f32 only with `f32(x_f64)` or `x_f64 as f32`, the same one rounding from a
  double that `Math.fround` does. Never use an `f32` literal or `"...".parse::<f32>()` for a value that TypeScript
  holds as a double: they round the decimal text straight to f32, and that can differ from rounding through the double
  (the text `1.0000000596046447753906251` is just above the midpoint between two f32 values, so `parse::<f32>()` rounds it
  up; read as a double it becomes the midpoint exactly, and `f32(x_f64)` then ties down to the even neighbour, `1`).
- **NaN.** Vectors compare NaN as "any NaN": the sign and payload of a NaN differ between CPUs.

### Text (v0.2)

`lowerPinned`, `goTrim` and `normalizeText` give the same string in TypeScript, Rust and Go. They exist for text that is
hashed or compared across languages (royco's task hash is the first user), so they follow Go, not the host runtime.

- **One committed table.** `tables/text.txt` holds Go's `unicode.ToLower` (the 1,433 code points that change) and Go's
  `unicode.IsSpace` set (25 code points), at Unicode 15.0.0. `tools/generate-text-table.mjs` writes it once from Go's own
  output (`tools/sources/go-task-hash.json`, written by the Go program next to it, copied unchanged from royco). Rust
  reads the file with `include_str!`; TypeScript reads the same text from the generated module `ts/src/text-table.ts`.
  Neither side uses the runtime's Unicode data: no `char::to_lowercase`, no `toLowerCase`, no `\s`, no `trim()`.
- **Pinned to Unicode 15.0.0 for as long as stored values depend on it.** Letters that a newer Unicode lower-cases and Go
  15.0.0 does not (55 of them: U+1C89, U+A7CB, U+A7CC, U+A7CE, U+A7D2, U+A7D4, U+A7DA, U+A7DC, U+10D50..U+10D65,
  U+16EA0..U+16EB8) stay unchanged. To move to a newer Unicode, change the table and say so in the release notes: every
  stored hash that depends on it changes.
- **Go's rules, not JavaScript's.** Each code point is lower-cased on its own: U+0130 becomes a plain `i` (JavaScript
  gives `i` plus U+0307), and a capital sigma is always `σ` (JavaScript gives `ς` at the end of a word). U+0085 is white
  space and U+FEFF and U+180E are not (JavaScript's `\s` and `trim()` are the other way round).
- **Lone surrogates.** A Rust `&str` cannot hold one; TypeScript passes it through unchanged. A value that is not a
  string gives `""` in TypeScript.
- **What is not here.** The SHA-256 step (`taskHash`) and `tasksByHash` stay in royco. They would add a hash dependency
  to a std-only crate, and every project has SHA-256 already (`crypto.subtle`, a hash crate). What must be shared is the
  text that goes into the hash: `normalizeText`. Royco's twelve task vectors are in `vectors/normalize_text.json` with the
  normalized text Go printed, so royco keeps checking its own digests against `normalizeText`.
- **Tests.** Both suites check every Unicode scalar value (1,112,064) against Go's output, and the shared vectors
  (`lower_pinned.json`: every changed code point and the 55 letters; `go_trim.json`: the whole space set and look-alikes;
  `normalize_text.json`). A TypeScript test checks that its module holds exactly the text of `tables/text.txt`.
- The Rust crate reads `../../tables/text.txt` from the repository, so it builds from a git checkout (the supported way)
  but is not meant for `cargo package`.

## Using it

Pin a git tag. The repository is private, so the machine needs git access to `wappsdev/wapps-numeric`.

### npm

```sh
npm install github:wappsdev/wapps-numeric#v0.1.0
```

```ts
import { divHalfEven, parseDecimalMinor, printF64 } from "@wapps/numeric";
```

npm cannot install a package from a subdirectory of a git repository, so the repository root is the package
(`package.json` at the root, name `@wapps/numeric`). The compiled JavaScript and the type declarations in `ts/dist/`
are committed, so an install needs no build and no install script. CI fails when `ts/dist/` is not what `npm run
build` writes. The package has no runtime dependencies and uses no Node API.

### cargo

```toml
wapps-numeric = { git = "https://github.com/wappsdev/wapps-numeric", tag = "v0.1.0" }
```

Cargo finds the crate in `rust/` by its name. The crate has no dependencies. (`serde_json` is a dev-dependency used by
the tests only; it is not resolved for a consumer, and `Cargo.lock` of a consumer does not list it.) The repository is
private, so cargo needs git access. This works with the https URL above when git has credentials for github.com (checked
with the GitHub CLI credential helper); if your cargo cannot read them, set `CARGO_NET_GIT_FETCH_WITH_CLI=true` so cargo
calls the `git` program. The crate needs Rust 1.82 or newer (`round_ties_even`, `repeat_n`); CI builds with the current
stable toolchain only.

## Vectors

`vectors/*.json` hold `{ function, doc, cases }`. Integers are strings (a JSON number loses digits past 2^53); a
refusal is `null`. Every float is `{ "text": "...", "bits": "0x..." }`: the shortest round-trip text (Rust `Display`
form) AND the exact bits, so a printing difference can never hide a value difference. Both test suites check the text
as well as the bits.

`tools/generate.mjs` writes them. Expected values come from exact bigint and rational arithmetic only; neither
implementation is the oracle, and the script imports neither. It is deterministic (a seeded generator), so
`node tools/generate.mjs --check` fails when `vectors/` is not what the script writes. Hand-written cases are listed in
the script next to the random ones.

Each test suite fails when `vectors/` holds a file it does not handle, or a file has no cases.

## Development

```sh
node tools/generate.mjs        # rewrite vectors/
node tools/generate-text-table.mjs   # rewrite tables/text.txt and ts/src/text-table.ts
npm ci && npm test             # build ts/dist, typecheck, run the vector tests (Node 24)
cargo test --manifest-path rust/Cargo.toml
cargo build --manifest-path rust/Cargo.toml --target wasm32-unknown-unknown --release
```

After a change in `ts/src/`, run `npm run build` and commit `ts/dist/` with it.

## Releasing

Change the version in `package.json` and `rust/Cargo.toml`, rebuild `ts/dist/`, wait for green CI on `main`, then tag
`vX.Y.Z` and push the tag. Consumers pin the tag.
