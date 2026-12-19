const ALPHA = 0.05;
const EXACT_MAX_RUNS_PER_SIDE = 20;
const Z_95_PERCENT_TWO_SIDED = 1.959964;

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
	if (!a.length || !b.length) return null;
	const cut =
		Math.max(a.length, b.length) <= EXACT_MAX_RUNS_PER_SIDE
			? exact_rank_cut(a.length, b.length)
			: normal_rank_cut(a, b);
	if (cut < 0) return null;
	const differences = new Float64Array(a.length * b.length);
	let at = 0;
	for (const x of a) for (const y of b) differences[at++] = y - x;
	differences.sort();
	const mid = differences.length >> 1;
	return {
		shift:
			differences.length % 2 ? differences[mid] : (differences[mid - 1] + differences[mid]) / 2,
		lo: differences[cut],
		hi: differences[differences.length - 1 - cut]
	};
}

function exact_rank_cut(m: number, n: number): number {
	const top = m * n;
	const counts = new Float64Array(top + 1);
	counts[0] = 1;
	for (let k = 1; k <= m; k++) {
		for (let i = top; i >= n + k; i--) counts[i] -= counts[i - n - k];
		for (let i = k; i <= top; i++) counts[i] += counts[i - k];
	}
	let total = 0;
	for (let u = 0; u <= top; u++) total += counts[u];
	let below = 0;
	for (let u = 0; u <= top; u++) {
		below += counts[u];
		if (below > (ALPHA / 2) * total) return u - 1;
	}
	return top;
}

function normal_rank_cut(a: readonly number[], b: readonly number[]): number {
	const m = a.length;
	const n = b.length;
	const all = Float64Array.from([...a, ...b]).sort();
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
	return Math.floor((m * n) / 2 - 0.5 - Z_95_PERCENT_TWO_SIDED * Math.sqrt(Math.max(0, variance)));
}
