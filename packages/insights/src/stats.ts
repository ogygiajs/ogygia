/** The middle of `xs`: the mean of the two middle values when the count is even. 0 when empty.
 *  `xs` need not be sorted and is not changed. */
export function median(xs: readonly number[]): number {
	if (!xs.length) return 0;
	const s = Float64Array.from(xs).sort();
	const mid = s.length >> 1;
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
