import { describe, expect, it } from 'vitest';
import { page_history } from '../src/profiler/compare.ts';
import { slim_profile } from '../src/devtools/profile-store.ts';
import { profileDigest, type ProfileReport } from '../src/report.ts';
import { run_spread } from '../src/profiler/report.ts';
import { layer_cake, type SinkRow } from '../src/profiler/sink.ts';
import { request_rows } from '../src/profiler/ui/report-data.ts';
import type { RequestEntry } from '../src/profiler/report.ts';

const req = (ms: number): SinkRow => ({
	k: 'req',
	t: ms,
	path: '/',
	route: '/',
	ms,
	cpu: 0,
	wait: 0,
	status: 200
});

describe('one median across the profiler', () => {
	it('the dock, the history line, the digest and the report give an even run count the same median', () => {
		const runs = [10, 12, 30, 40];
		const dock = slim_profile({ id: 'a', created: 1, target: { page: '/', runs } } as never);
		const history = page_history([
			{ id: 'a', created: 1, trigger: 'page', page: '/', runs } as never
		]);
		const digest = profileDigest({ target: { page: '/', runs } } as unknown as ProfileReport);
		const report = run_spread(runs);
		expect(dock.render_ms).toBe(21);
		expect(history[0].points[0].median).toBe(21);
		expect(digest).toContain('render p50 ~21.00ms');
		expect(report?.median).toBe(21);
	});
});

describe('percentiles of a few requests', () => {
	it('a p95 of 20 or fewer requests is not simply the slowest one', () => {
		const cake = layer_cake([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(req));
		expect(cake[0].p95).toBeLessThan(10);
		expect(cake[0].p95).toBeGreaterThan(9);
		expect(cake[0].p50).toBe(5.5);
	});
});

describe('folded request rows', () => {
	it('whole-number counts stay whole numbers when an even run count has no single middle', () => {
		const entry = (inflight: number, net_count: number): RequestEntry => ({
			ts: 1,
			method: 'GET',
			path: '/',
			route: '/',
			status: 200,
			ms: 10,
			cpu_ms: 5,
			inflight,
			net_ms: 1,
			net_count
		});
		const [row] = request_rows([entry(1, 1), entry(2, 2), entry(1, 1), entry(2, 2)], true);
		expect(Number.isInteger(row.inflight)).toBe(true);
		expect(Number.isInteger(row.net_count)).toBe(true);
	});
});
