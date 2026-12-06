// Text normalization that must give the same string in TypeScript and Rust (and in Go, whose rules it pins). Both
// languages read one committed table (tables/text.txt, Go's unicode.ToLower and unicode.IsSpace at Unicode 15.0.0),
// never the runtime's own Unicode data: `toLowerCase` and `\s` differ between engines and between versions.

import { TEXT_TABLE } from "./text-table.js";

interface Tables {
  readonly lower: ReadonlyMap<number, number>;
  readonly space: ReadonlySet<number>;
}

let tables: Tables | undefined;

function load(): Tables {
  if (tables !== undefined) return tables;
  const lower = new Map<number, number>();
  const space = new Set<number>();
  for (const line of TEXT_TABLE.split("\n")) {
    const [kind, first, second] = line.split(" ");
    if (kind === "S") space.add(parseInt(first ?? "", 16));
    else if (kind === "L") lower.set(parseInt(first ?? "", 16), parseInt(second ?? "", 16));
  }
  tables = { lower, space };
  return tables;
}

/**
 * Go's `strings.ToLower` at Unicode 15.0.0: each code point on its own, by its simple one-to-one mapping, with no
 * context. U+0130 becomes a plain `i`, a capital sigma is always `σ` (never a final `ς`), and the letters added after
 * Unicode 15.0.0 stay as they are. A lone surrogate passes through. A value that is not a string gives `""`.
 */
export function lowerPinned(s: string): string {
  if (typeof s !== "string") return "";
  const { lower } = load();
  let out = "";
  for (const ch of s) {
    const to = lower.get(ch.codePointAt(0) ?? 0);
    out += to === undefined ? ch : String.fromCodePoint(to);
  }
  return out;
}

/**
 * Go's `strings.TrimSpace`: removes Go's `unicode.IsSpace` set at both ends. U+0085 is in the set; U+FEFF and U+180E
 * are not (`String.prototype.trim` differs on U+0085 and U+FEFF). A value that is not a string gives `""`.
 */
export function goTrim(s: string): string {
  if (typeof s !== "string") return "";
  const { space } = load();
  // Every member of the set is in the BMP, so a scan by UTF-16 code unit is exact.
  let start = 0;
  let end = s.length;
  while (start < end && space.has(s.charCodeAt(start))) start++;
  while (end > start && space.has(s.charCodeAt(end - 1))) end--;
  return s.slice(start, end);
}

/**
 * Go's `strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(s))), " ")`: trimmed, lower-cased by
 * `lowerPinned`, and every inner run of Go white space one space. A value that is not a string gives `""`.
 */
export function normalizeText(s: string): string {
  if (typeof s !== "string") return "";
  const { space } = load();
  const lowered = lowerPinned(goTrim(s));
  const words: string[] = [];
  let wordStart = -1;
  for (let i = 0; i < lowered.length; i++) {
    if (space.has(lowered.charCodeAt(i))) {
      if (wordStart >= 0) words.push(lowered.slice(wordStart, i));
      wordStart = -1;
    } else if (wordStart < 0) {
      wordStart = i;
    }
  }
  if (wordStart >= 0) words.push(lowered.slice(wordStart));
  return words.join(" ");
}
