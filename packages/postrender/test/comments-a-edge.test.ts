import { describe, expect, it, vi } from 'vitest';
import { esi, esi_markup, onEnd } from '../src/edge/esi.ts';
import { logRecord, parseLogRecord } from '../src/edge/record.ts';
import { stripInbound } from '../src/edge/strip.ts';
import { walk, type EdgeNode, type EdgeRequest, type NodeRead } from '../src/edge/walk.ts';
import { parseMember, PROGRAM_MAX_BYTES, serializeMember } from '../src/edge/wire.ts';

const chunked = (...chunks: string[]): Response => {
	const enc = new TextEncoder();
	return new Response(
		new ReadableStream<Uint8Array>({
			start(ctl) {
				for (const c of chunks) ctl.enqueue(enc.encode(c));
				ctl.close();
			}
		})
	);
};

describe('the edge hole stitcher', () => {
	it('a hole whose markup arrives split across chunks is still stitched', async () => {
		const hole = esi_markup('<p>fallback</p>', '/__og/hole?a=1&b=2');
		const cut = hole.indexOf('remove>') + 2;
		const got = esi(
			chunked(`<main>${hole.slice(0, 5)}`, hole.slice(5, cut), hole.slice(cut), '</main>'),
			async () => new Response('<p>filled</p>')
		);
		expect(await got.text()).toBe('<main><p>filled</p></main>');
	});

	it('markup the store did not write whole is sent as it is', async () => {
		const got = esi(chunked('<p>a</p><esi:remove><p>b</p>'), async () => new Response('no'));
		expect(await got.text()).toBe('<p>a</p><esi:remove><p>b</p>');
	});

	it('text before a hole in the same chunk goes out first, then the include, then the rest', async () => {
		const hole = esi_markup('<p>fallback</p>', '/__og/hole');
		const got = esi(chunked(`<main>${hole}</main>`), async () => chunked('<p>fi', 'lled</p>'));
		expect(await got.text()).toBe('<main><p>filled</p></main>');
	});

	it('an include that rejects, or answers no body, keeps the hole’s fallback', async () => {
		const hole = esi_markup('<p>fallback</p>', '/__og/hole');
		const rejected = esi(chunked(`<main>${hole}</main>`), async () => {
			throw new Error('include failed');
		});
		expect(await rejected.text()).toBe('<main><p>fallback</p></main>');
		const empty = esi(chunked(`<main>${hole}</main>`), async () => null);
		expect(await empty.text()).toBe('<main><p>fallback</p></main>');
	});

	it('a response with no body is passed on as it is, and its end is told at once', () => {
		const res = new Response(null, { status: 204 });
		expect(esi(res, async () => null)).toBe(res);
		const told: string[] = [];
		expect(onEnd(res, (how) => told.push(how))).toBe(res);
		expect(told).toEqual(['end']);
	});
});

describe('the end of an edge response', () => {
	it('an end callback that throws is said, and the body still reaches the visitor whole', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const got = onEnd(chunked('<p>a</p>', '<p>b</p>'), () => {
			throw new Error('record broke');
		});
		expect(await got.text()).toBe('<p>a</p><p>b</p>');
		expect(errors.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
			'postrender_edge_failed'
		);
		errors.mockRestore();
	});

	it('a body that fails mid-read is told as left, and the visitor’s read fails too', async () => {
		const broken = new Response(
			new ReadableStream<Uint8Array>({
				pull(c) {
					c.error(new Error('reset'));
				}
			})
		);
		const told: string[] = [];
		const got = onEnd(broken, (how) => told.push(how));
		await expect(got.text()).rejects.toThrow('reset');
		expect(told).toEqual(['left']);
	});
});

describe('the log record at its last cut', () => {
	it('drops trailing fields before rid, kind and vid, and never passes a cap smaller than those', () => {
		const f = {
			rid: 'r'.repeat(20),
			kind: 'page',
			depth: 3,
			vid: 'v'.repeat(22),
			a: null,
			key: null,
			error: null,
			path: '/p',
			status: 200,
			ua: 'u'.repeat(40)
		} as const;
		const out = logRecord(f, 80);
		expect(out.length).toBeLessThanOrEqual(80);
		expect(parseLogRecord(out)).toMatchObject({ rid: f.rid, kind: 'page', vid: f.vid });
		for (const cap of [10, 30, 45])
			expect(logRecord({ ...f, rid: '%'.repeat(20) }, cap).length).toBeLessThanOrEqual(cap);
		expect(logRecord({ ...f, rid: '%'.repeat(20) }, 45)).not.toMatch(/%[0-9A-F]?$/);
	});
});

it('an inbound request with a body keeps its body once its og- headers are stripped', async () => {
	const stripped = stripInbound(
		new Request('https://example.com/hook?utm_source=x', {
			method: 'POST',
			headers: { 'og-key': 'l.forged', 'content-type': 'text/plain' },
			body: 'hello'
		}),
		['utm_*']
	);
	expect(stripped.headers.get('og-key')).toBeNull();
	expect(new URL(stripped.url).search).toBe('');
	expect(await stripped.text()).toBe('hello');
});

const request = (cookies: Record<string, string>): EdgeRequest => ({
	host: 'example.com',
	path: '/p',
	resource: '/p',
	cookie: (n) => cookies[n],
	header: () => undefined
});

const chain = (nodes: readonly NodeRead[]) => {
	let ids = 0;
	let step = 0;
	return {
		now: 0,
		random: () => `minted${String(++ids).padStart(16, '0')}`,
		nodes: { get: async () => nodes[step++] ?? null }
	};
};

describe("the edge walk's values", () => {
	const echo = (_p: unknown, key: string) => (key === '' ? 'control' : key);

	it('one og-vid is minted per walk, however many nodes read it', async () => {
		const node = (name: string): EdgeNode => ({
			name,
			sources: [{ pure: { kind: 'echo' }, key: { cookie: 'og-vid', mint: { days: 30 } } }],
			hash: name,
			bypass: []
		});
		const w = await walk(request({}), chain([node('a'), node('b'), 'leaf']), {
			programs: { echo },
			maxWalk: 4
		});
		expect(w.walk[0]![1]).toBe(w.walk[1]![1]);
		expect(w.vid?.minted).toBe(true);
	});

	it('an absent og-vid with no mint rule is the empty key, so the program answers control as origin does', async () => {
		const n: EdgeNode = {
			name: 'f',
			sources: [{ pure: { kind: 'echo' }, key: { cookie: 'og-vid' } }],
			hash: 'h',
			bypass: []
		};
		const w = await walk(request({}), chain([n, 'leaf']), { programs: { echo }, maxWalk: 4 });
		expect(w.walk).toEqual([['f', 'control']]);
	});

	it('an entry source that reads nothing falls through to the next source, and an absent cookie reads as empty', async () => {
		const n: EdgeNode = {
			name: 'e',
			sources: [{ cookie: 'og-a', entry: 'e', revision: 1 }, { cookie: 'theme' }],
			hash: 'h',
			bypass: []
		};
		const w = await walk(request({}), chain([n, 'leaf']), {
			programs: {},
			entries: { 'og-a': () => undefined },
			maxWalk: 4
		});
		expect(w).toMatchObject({ walk: [['e', '']], complete: true, usedEntry: false });
	});
});

it('a vary whose name or program cannot be written is sent bare, with no edge source', () => {
	for (const m of [
		serializeMember('vär', [{ cookie: 'c' }]),
		serializeMember('v', [
			{ pure: { kind: 'p', big: 'x'.repeat(PROGRAM_MAX_BYTES) }, key: { cookie: 'k' } }
		])
	]) {
		expect(parseMember(m)?.sources ?? []).toEqual([]);
	}
});
