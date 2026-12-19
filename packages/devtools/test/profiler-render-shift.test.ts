import { describe, expect, it } from 'vitest';
import { compare_reports } from '../src/profiler/compare.ts';
import { analyze } from '../src/profiler/analyze.ts';

const frame = (functionName: string) => ({
	functionName,
	url: '',
	lineNumber: 0,
	columnNumber: 0,
	scriptId: '0'
});
const analysis = analyze({
	startTime: 0,
	endTime: 100_000,
	nodes: [
		{ id: 1, callFrame: frame('(root)'), children: [2] },
		{ id: 2, callFrame: frame('(idle)') }
	],
	samples: [2],
	timeDeltas: [100_000]
} as never);

const ledger_line = {
	file: 'src/lib/a.ts',
	line: 3,
	code: 'const x = work();',
	cpu_ms: 4000,
	lib_ms: 0,
	alloc_bytes: 0,
	retained_bytes: 0
};

function rep(id: string, runs: number[], ledger: unknown[] = []) {
	return {
		meta: {
			id,
			created: 1,
			trigger: 'page',
			page: '/',
			duration_ms: 1000,
			runs,
			sample_interval_us: 500,
			requests: [],
			node: 'v'
		},
		analysis,
		findings: [],
		ledger
	} as never;
}

const same = (a: number[], b: number[]) =>
	compare_reports(rep('a', a), rep('b', b)).render_same !== undefined;

function seeded_random(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function runs_of(next: () => number, n: number, mean: number, noise: number): number[] {
	return Array.from({ length: n }, () => {
		const z = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
		return Math.max(0.1, mean * (1 + noise * z));
	});
}

describe('compare: is the render really the same', () => {
	it('a render 40 % slower in every one of 50 runs is not called the same', () => {
		const a = Array.from({ length: 50 }, (_, i) => 20 + (i % 10) * 0.2 + (i % 17 === 0 ? 14 : 0));
		const b = a.map((x) => x * 1.4);
		expect(same(a, b)).toBe(false);
	});

	it('a 30 % slowdown over 10 runs a side, with 10 % noise, is caught in most trials', () => {
		const next = seeded_random(2958);
		let caught = 0;
		const trials = 200;
		for (let i = 0; i < trials; i++)
			if (!same(runs_of(next, 10, 20, 0.1), runs_of(next, 10, 26, 0.1))) caught++;
		expect(caught / trials).toBeGreaterThan(0.9);
	});

	it('two sets of runs of one unchanged render are called the same in most trials', () => {
		const next = seeded_random(5829);
		let called_same = 0;
		const trials = 200;
		for (let i = 0; i < trials; i++)
			if (same(runs_of(next, 10, 20, 0.1), runs_of(next, 10, 20, 0.1))) called_same++;
		expect(called_same / trials).toBeGreaterThan(0.88);
	});

	it('with 3 runs a side, too few for a rank test, the spread of the runs still decides', () => {
		expect(same([10, 11, 12], [10.5, 11.5, 12.5])).toBe(true);
		expect(same([10, 11, 12], [20, 21, 22])).toBe(false);
	});

	it('a steady 1 % shift of a deterministic render is still the same, a steady 5 % shift is not', () => {
		const a = Array.from({ length: 30 }, (_, i) => 20 + (i * 0.04) / 29);
		expect(
			same(
				a,
				a.map((x) => x * 1.01)
			)
		).toBe(true);
		expect(
			same(
				a,
				a.map((x) => x * 1.05)
			)
		).toBe(false);
	});

	it('a CPU line new in a 40 % slower render keeps its verdict instead of reading shifted', () => {
		const a = Array.from({ length: 50 }, (_, i) => 20 + (i % 10) * 0.2 + (i % 17 === 0 ? 14 : 0));
		const slower = compare_reports(
			rep('a', a),
			rep(
				'b',
				a.map((x) => x * 1.4),
				[ledger_line]
			)
		);
		expect(slower.lines.map((l) => l.status)).toEqual(['new']);
		const unchanged = compare_reports(rep('a', a), rep('b', [...a].reverse(), [ledger_line]));
		expect(unchanged.lines.map((l) => l.status)).toEqual(['shifted']);
	});
});
