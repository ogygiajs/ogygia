// The views receiver (§17.9): each target's log lines → core's edge hits, what is never a view,
// the records a delivery lost, and the share of proved misses whose record arrived.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postrender } from '../src/postrender.ts';
import { memory } from '../src/backends/memory.ts';
import { mtls } from '../src/mtls.ts';
import { logRecord, parseLogRecord, type LogFields } from '../src/edge/record.ts';
import {
	akamai_log,
	cloudflare_log,
	cloudfront_log,
	hit_of,
	LogGap,
	read_log_batch
} from '../src/views.ts';
import { CLOUDFRONT_LOG_FIELDS, LOG_GAP_WINDOW_MS } from '../src/defaults.ts';
import type { Bus, EdgeTarget, LogCaps } from '../src/types.ts';
import { app, html_page } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
const PIN = 'ab'.repeat(32);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'performance'] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const record = (f: Partial<LogFields>): string =>
	logRecord(
		{
			rid: 'r1',
			kind: 'page',
			cache: 'hit',
			depth: 0,
			vid: null,
			a: null,
			key: null,
			error: null,
			path: '/p',
			status: 200,
			ua: 'a browser',
			at: T0,
			...f
		},
		2_000
	);

/** One Workers Trace Events line: an invocation's `console.log` lines, the page record first. */
const invocation = (...records: string[]): string =>
	JSON.stringify({
		Outcome: 'ok',
		Logs: records.map((r) => ({ Level: 'log', Message: [r], TimestampMs: T0 }))
	});

const bus: Bus = { publish: async () => {}, subscribe() {} };
const target = (name: string, log: LogCaps): EdgeTarget =>
	({
		name,
		caps: {
			nodes: 'put',
			tags: { header: 'cache-tag', max: 100, maxTagBytes: 1024, maxHeaderBytes: 16_000 },
			purge: { perCall: 100, perSecond: 100, latencyMs: 1 },
			maxFillMs: 1000,
			freshness: 'cache-control',
			stale: { sie: true, swr: 'none' },
			esi: 'none',
			views: 'log',
			log,
			prefixPurge: false
		},
		grant: () => ({}),
		purge: async () => {}
	}) as EdgeTarget;

/** A store with one edge reading `log`, inside an app that served one page (so core's ingest is
 *  wired). */
async function store_with(log: LogCaps) {
	const s = postrender({
		backend: memory({ maxBytes: 1 << 20 }),
		bus,
		edges: [target('edge', log)],
		edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } })
	});
	const a = app({ postrender: s }, () => html_page('p'));
	await a.serve('/p');
	return { s, a };
}

describe('the views receiver', () => {
	it('a Workers Cache API lookup record is never ingested', async () => {
		const { s } = await store_with(cloudflare_log);
		const r = await s.views({
			target: 'edge',
			lines: [
				invocation(record({})),
				JSON.stringify({ ClientRequestSource: 'edgeWorkerCacheAPI', RayID: 'r1' })
			]
		});
		expect(r.records).toBe(1);
		expect(r.dropped).toEqual({ subrequest: 1 });
	});

	it('a visitor’s own http_requests line carries no record, and is not a second view', async () => {
		const { s } = await store_with(cloudflare_log);
		const r = await s.views({
			target: 'edge',
			lines: [invocation(record({})), JSON.stringify({ ClientRequestSource: 'eyeball' })]
		});
		expect(r.records).toBe(1);
		expect(r.dropped).toEqual({ no_record: 1 });
	});

	it('a hole record whose include fell back, or was refused, is never a view', async () => {
		const { s } = await store_with(cloudflare_log);
		const r = await s.views({
			target: 'edge',
			lines: [
				invocation(
					record({ n: 2 }),
					record({ rid: 'r1.i1', kind: 'hole', error: 'throw' }),
					record({ rid: 'r1.i2', kind: 'hole', error: 'include_refused' })
				)
			]
		});
		expect(r.records).toBe(1);
		expect(r.dropped).toEqual({ error: 2 });
		// (found, so not lost: the visitor saw the fallback)
		expect(r.lost).toBe(0);
	});

	it('an invocation that lost hole records past its log budget counts them as lost', async () => {
		const { s } = await store_with(cloudflare_log);
		const r = await s.views({
			target: 'edge',
			lines: [invocation(record({ n: 3 }), record({ rid: 'r1.i1', kind: 'hole' }))]
		});
		expect(r.records).toBe(2);
		expect(r.lost).toBe(2);
		expect(s.stats().views.edge!.lost).toBe(2);
	});

	it('a hole record whose page record is missing counts as one lost page record', async () => {
		const { s } = await store_with(cloudflare_log);
		const r = await s.views({
			target: 'edge',
			lines: [
				invocation(record({ rid: 'r9.i1', kind: 'hole' }), record({ rid: 'r9.i2', kind: 'hole' }))
			]
		});
		expect(r.records).toBe(2);
		expect(r.lost).toBe(1);
	});

	it('a delivery that lost its page record says so even when no record in it is a view', async () => {
		const { s } = await store_with(cloudflare_log);
		// (a whole delivery first: a loss is said once per streak of lossy deliveries)
		await s.views({ target: 'edge', lines: [invocation(record({ rid: 'r8' }))] });
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const r = await s.views({
			target: 'edge',
			lines: [invocation(record({ rid: 'r9.i1', kind: 'hole', error: 'throw' }))]
		});
		expect(r.records).toBe(0);
		expect(r.lost).toBe(1);
		expect(said.mock.calls.some((c) => c.some((a) => String(a).includes('view_record_lost')))).toBe(
			true
		);
	});

	it('a CloudFront real-time log line is one view, its fields from the log and its identity from the record', () => {
		const log = cloudfront_log(CLOUDFRONT_LOG_FIELDS);
		const line = (result: string, rec: string | null) =>
			[
				'1767225600.250',
				'shop.example.com',
				'/p',
				'200',
				'a%20browser',
				result,
				...(rec === null ? [] : [rec])
			].join('\t');
		const hit = log.parse(
			line(
				'Hit',
				record({
					rid: 'abc',
					vid: 'v1',
					path: undefined,
					ua: undefined,
					at: undefined,
					status: undefined
				})
			)
		);
		expect(hit).toEqual({
			ok: true,
			hit: {
				path: '/p',
				kind: 'page',
				purpose: null,
				secPurpose: null,
				status: 200,
				cache: 'hit',
				cookies: { 'og-vid': 'v1' },
				userAgent: 'a browser',
				at: 1767225600250,
				id: 'abc',
				host: 'shop.example.com'
			}
		});
		const miss = log.parse(line('Miss', record({ rid: 'abc' })));
		expect(miss.ok && miss.hit.cache).toBe('origin');
		expect(log.parse(line('Error', record({ rid: 'abc' })))).toEqual({ ok: false, drop: 'error' });
		expect(log.parse(line('Hit', null))).toEqual({ ok: false, drop: 'no_record' });
	});

	it('an Akamai DataStream line takes its id from the log: the record has none', () => {
		const line = (cacheStatus: number) =>
			JSON.stringify({
				reqId: 'd1',
				cacheStatus,
				reqPath: 'p',
				reqHost: 'shop.example.com',
				statusCode: 200,
				UA: 'a%20browser',
				reqTimeSec: '1767225600.5',
				customField: record({ rid: null, path: undefined, ua: undefined, at: undefined })
			});
		const hit = akamai_log.parse(line(1));
		expect(hit.ok && [hit.hit.id, hit.hit.path, hit.hit.cache, hit.hit.at]).toEqual([
			'd1',
			'/p',
			'hit',
			1767225600500
		]);
		const origin = akamai_log.parse(line(0));
		expect(origin.ok && origin.hit.cache).toBe('origin');
	});

	it('a line that is no view is dropped with why: no record, unparsed, or a bypass', () => {
		const unparsed = { ok: false, drop: 'unparsed' };
		expect(hit_of(null, {})).toEqual({ ok: false, drop: 'no_record' });
		expect(hit_of('og1&kind', {})).toEqual(unparsed);
		expect(hit_of(record({ cache: undefined }), {})).toEqual(unparsed);
		expect(hit_of(record({ cache: 'bypass' }), {})).toEqual({ ok: false, drop: 'bypass' });
		expect(hit_of(record({ rid: null }), {})).toEqual(unparsed);
		expect(parseLogRecord('og1&rid=%E0%A4%A')).toBeNull();
		expect(cloudflare_log.parse('a plain line')).toEqual(unparsed);
		expect(cloudflare_log.parse('{not json')).toEqual(unparsed);
		expect(cloudflare_log.parse(JSON.stringify({ Outcome: 'ok' }))).toEqual({
			ok: false,
			drop: 'no_record'
		});
		expect(akamai_log.parse('{not json')).toEqual(unparsed);
		expect(read_log_batch([record({})], undefined)).toEqual({
			hits: [],
			dropped: { unparsed: 1 },
			lost: 0
		});
	});

	it('an Akamai user agent with a stray % is kept as logged', () => {
		const hit = akamai_log.parse(
			JSON.stringify({
				reqId: 'd1',
				cacheStatus: 1,
				reqPath: '/p',
				UA: '100%real',
				reqTimeSec: '1767225600.5',
				customField: record({ rid: null, ua: undefined })
			})
		);
		expect(hit.ok && hit.hit.userAgent).toBe('100%real');
	});
});

describe('log gaps', () => {
	it('the share of proved misses whose record arrived is measured once each leaves its window', () => {
		const gap = new LogGap();
		gap.miss('a');
		gap.miss('b-colo');
		gap.seen('a');
		expect(gap.matched()).toBe(null);
		vi.advanceTimersByTime(LOG_GAP_WINDOW_MS);
		expect(gap.matched()).toBe(0.5);
		expect(gap.short()).toBe(true);
	});

	it('a target whose records stop arriving says so, and its stats say how many arrived', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { s, a } = await store_with(cloudflare_log);
		// two proved misses the edge forwarded; only one's record arrives
		await a.serve('/p', { headers: { 'x-cert': PIN, 'og-rid': 'm1' } });
		await a.serve('/p', { headers: { 'x-cert': PIN, 'og-rid': 'm2' } });
		await s.views({ target: 'edge', lines: [invocation(record({ rid: 'm1', cache: 'origin' }))] });
		vi.advanceTimersByTime(LOG_GAP_WINDOW_MS);
		await s.views({ target: 'edge', lines: [] });
		expect(s.stats().views.edge!.matched).toBe(0.5);
		expect(
			warn.mock.calls.filter((c) => c.some((x) => String(x).includes('postrender_view_log_gap')))
		).toHaveLength(1);
	});
});

describe('the views receiver when core cannot take them', () => {
	it('hits core fails to ingest are counted dropped, and said', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const s = postrender({
			backend: memory({ maxBytes: 1 << 20 }),
			bus,
			edges: [target('edge', cloudflare_log)],
			edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } })
		});
		const setup = s.setup!.bind(s);
		s.setup = (a) => {
			vi.spyOn(a.views, 'ingest').mockImplementation(() => {
				throw new Error('core refused');
			});
			return setup(a);
		};
		const a = app({ postrender: s }, () => html_page('p'));
		await a.serve('/p');
		const r = await s.views({ target: 'edge', lines: [invocation(record({}))] });
		expect(r.dropped).toMatchObject({ core: 1 });
		expect(warn.mock.calls.flat().map(String).join('\n')).toContain('backend views: ingest failed');
	});
});
