/**
 * Go's `strings.ToLower` at Unicode 15.0.0: each code point on its own, by its simple one-to-one mapping, with no
 * context. U+0130 becomes a plain `i`, a capital sigma is always `σ` (never a final `ς`), and the letters added after
 * Unicode 15.0.0 stay as they are. A lone surrogate passes through. A value that is not a string gives `""`.
 */
export declare function lowerPinned(s: string): string;
/**
 * Go's `strings.TrimSpace`: removes Go's `unicode.IsSpace` set at both ends. U+0085 is in the set; U+FEFF and U+180E
 * are not (`String.prototype.trim` differs on U+0085 and U+FEFF). A value that is not a string gives `""`.
 */
export declare function goTrim(s: string): string;
/**
 * Go's `strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(s))), " ")`: trimmed, lower-cased by
 * `lowerPinned`, and every inner run of Go white space one space. A value that is not a string gives `""`.
 */
export declare function normalizeText(s: string): string;
