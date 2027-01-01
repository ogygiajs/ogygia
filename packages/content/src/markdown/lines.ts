/** A line break as markdown reads one: CRLF, a lone CR, or LF. */
export const LINE_BREAK_RE: RegExp = /\r\n|\r|\n/;

/** The source line (from 0) a rewrite's line `at` (from 0) came from, by its map `from` (one entry
 *  per written line). A line past the end came from the last line; a negative one names no line. */
export function mapped_line(from: readonly number[], at: number): number {
	return at < 0 ? at : from[Math.min(at, from.length - 1)]!;
}
