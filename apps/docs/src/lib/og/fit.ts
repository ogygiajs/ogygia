/** The title column's width on the share card, in pixels. */
const COLUMN = 824;
/** An average condensed lowercase glyph's advance, in ems, with a little room to spare. */
const ADVANCE = 0.34;
const LARGEST = 132;
const SMALLEST = 64;
/** The most summary text the card shows: three lines at its size. */
const SUMMARY_MAX = 150;

/** The share card title's font size, in pixels: as large as fits one line, down to a size where a
 *  long title wraps to two lines (three at most for the longest). */
export function title_size(title: string): number {
	const fits = Math.floor(COLUMN / (ADVANCE * Math.max(title.length, 1)));
	return Math.max(SMALLEST, Math.min(LARGEST, fits));
}

/** The text the card shows under its title: the summary's first sentence, cut at a word with `…`
 *  when even that is longer than three lines. */
export function short_summary(summary: string): string {
	const text = summary.trim().replace(/\s+/g, ' ');
	const first = /^(.+?[.!?])(?:\s|$)/.exec(text)?.[1] ?? text;
	if (first.length <= SUMMARY_MAX) return first;
	const cut = first.slice(0, SUMMARY_MAX - 1);
	const at = cut.lastIndexOf(' ');
	return `${(at > 0 ? cut.slice(0, at) : cut).replace(/[\s,;:]+$/, '')}…`;
}
