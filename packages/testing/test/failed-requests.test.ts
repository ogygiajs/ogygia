// The `failedRequests` budget line counts every failed request of a session, not those among the
// twelve slowest its report lists in `requests`.
import { expect, it } from 'vitest';
import { checkBudget, type OgygiaReport } from '../src/index.ts';

const request = (status: number) => ({ url: '/api', status, type: 'fetch', t: 0 });
const session = (o: { requests: object[]; failed?: object[] }): OgygiaReport =>
	({ kind: 'session', counts: {}, interactions: [], ...o }) as unknown as OgygiaReport;

it('a quick failed request outside the twelve slowest misses a failedRequests budget of 0', () => {
	const slowest = Array.from({ length: 12 }, () => request(200));
	const r = session({ requests: slowest, failed: [request(500), request(404)] });
	expect(checkBudget(r, { failedRequests: 0 })).toEqual([
		{ key: 'failedRequests', measured: 2, limit: 0, ok: false }
	]);
});

it("a report of a site's older engine, with no failed list, is counted from its requests", () => {
	const r = session({ requests: [request(200), request(500)] });
	expect(checkBudget(r, { failedRequests: 0 })[0]).toMatchObject({ measured: 1, ok: false });
});
