/**
 * The profiler's one median and one percentile. Every view (the dock, the digest, the report, the
 * history line, the site view) reads its middle value and its tail through these two, so the same
 * runs show the same number everywhere.
 */

/**
 * The p-quantile of `xs` (`p` from 0 to 1), interpolated linearly between the two nearest ranks:
 * the common definition (NumPy's default, Excel's PERCENTILE.INC). `xs` need not be sorted and is
 * not changed. 0 when there are no values.
 */
export function percentile(xs: readonly number[], p: number): number {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	const h = (s.length - 1) * Math.min(1, Math.max(0, p));
	const lo = Math.floor(h);
	const hi = Math.min(s.length - 1, lo + 1);
	return s[lo] + (h - lo) * (s[hi] - s[lo]);
}

/** The middle of `xs`: the mean of the two middle values when the count is even. 0 when empty. */
export function median(xs: readonly number[]): number {
	return percentile(xs, 0.5);
}
