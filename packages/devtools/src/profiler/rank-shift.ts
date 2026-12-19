/**
 * Did one set of runs really move against another? A rank test, not the runs' range: the range of n
 * runs grows with n, so a rule built on it hides a bigger change the more runs there are.
 */

const ALPHA = 0.05;
/** the most runs a side for which the U distribution is counted exactly */
const EXACT_MAX = 20;
/** z for a two-sided 95 % interval */
const Z = 1.959964;

/**
 * How far `b` sits from `a`: the Hodges–Lehmann shift (the median of every b − a difference) and its
 * 95 % confidence interval from the Mann–Whitney U distribution (Moses' interval). The distribution
 * is counted exactly when neither side has more than 20 runs, and above that it is the normal
 * approximation with the tie correction. An interval that holds 0 is the rank test failing to tell
 * the two apart at 5 %. `null` when the runs are too few for any 95 % interval, i.e. fewer than 40
 * orderings of the two sides (3 runs a side has 20): no rank test can reject there.
 */
export function shift_interval(
	a: readonly number[],
	b: readonly number[]
): { shift: number; lo: number; hi: number } | null {
	const m = a.length;
	const n = b.length;
	if (!m || !n) return null;
	const cut = Math.max(m, n) <= EXACT_MAX ? exact_cut(m, n) : normal_cut(a, b);
	if (cut < 0) return null;
	const d: number[] = [];
	for (const x of a) for (const y of b) d.push(y - x);
	d.sort((x, y) => x - y);
	const mid = d.length >> 1;
	return {
		shift: d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2,
		lo: d[cut],
		hi: d[d.length - 1 - cut]
	};
}

/** The largest u with P(U ≤ u) ≤ α/2 under no shift, counted from U's generating function (the
 *  Gaussian binomial [m+n choose m]); -1 when even P(U = 0) is above it. */
function exact_cut(m: number, n: number): number {
	const top = m * n;
	const c = Array.from({ length: top + 1 }, (): number => 0);
	c[0] = 1;
	for (let k = 1; k <= m; k++) {
		for (let i = top; i >= n + k; i--) c[i] -= c[i - n - k];
		for (let i = k; i <= top; i++) c[i] += c[i - k];
	}
	const total = c.reduce((s, x) => s + x, 0);
	let below = 0;
	for (let u = 0; u <= top; u++) {
		below += c[u];
		if (below > (ALPHA / 2) * total) return u - 1;
	}
	return top;
}

/** The same cut from the normal approximation, its variance corrected for ties and a half step of
 *  continuity correction. */
function normal_cut(a: readonly number[], b: readonly number[]): number {
	const m = a.length;
	const n = b.length;
	const all = [...a, ...b].sort((x, y) => x - y);
	const big = all.length;
	let ties = 0;
	for (let i = 0; i < big;) {
		let j = i;
		while (j < big && all[j] === all[i]) j++;
		const t = j - i;
		ties += t * t * t - t;
		i = j;
	}
	const variance = ((m * n) / 12) * (big + 1 - ties / (big * (big - 1)));
	return Math.floor((m * n) / 2 - 0.5 - Z * Math.sqrt(Math.max(0, variance)));
}
