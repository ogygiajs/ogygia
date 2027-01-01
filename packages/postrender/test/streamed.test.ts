// Streamed pages (§17.5): the first answer is never granted, the settled bytes of a stream that
// closed whole are kept, and a stream whose visitor left is stopped and kept nowhere.
import { pbkdf2 } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORED_DOCUMENT_META } from '../../core/src/plugin/index.ts';
import { stream_note } from '../../core/src/internal-server.ts';
import { postrender, type PostrenderTrace } from '../src/postrender.ts';
import { memory } from '../src/backends/memory.ts';
import { app, type FakeEvent } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
const idle = async (n = 8) => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

/** A page whose headers leave before its late part: the shell, then `late` once `go` resolves. */
function stream_page(
	event: FakeEvent,
	late: string,
	o: { go?: Promise<void>; card?: boolean } = {}
): Response {
	stream_note(event.request);
	const enc = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async start(c) {
			c.enqueue(enc.encode('<!doctype html><html><head><title>t</title></head><body>shell '));
			await o.go;
			if (o.card) stream_note(event.request, 'stream_card');
			c.enqueue(enc.encode(`${late}</body></html>`));
			c.close();
		}
	});
	return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

/** Runs `f` while more hashing jobs than the threadpool has threads keep it full, as on a loaded runner. */
async function on_busy_threadpool<T>(f: () => Promise<T>): Promise<T> {
	let busy = true;
	const hog = () =>
		pbkdf2('x', 'y', 100_000, 32, 'sha256', () => {
			if (busy) hog();
		});
	for (let i = 0; i < 16; i++) hog();
	try {
		return await f();
	} finally {
		busy = false;
	}
}

const store = (o: Parameters<typeof postrender>[0] = {}) =>
	postrender({ backend: memory({ maxBytes: 1 << 20 }), header: true, ...o });

/**
 * A page store that says each outcome in `said`, and `landed(k)`, which settles once `k` pages are
 * in its backend. A stored outcome is said when the write starts; the next request sees the page
 * only once the write lands.
 */
function watched(o: Parameters<typeof postrender>[0] = {}) {
	const said: PostrenderTrace[] = [];
	const backend = memory({ maxBytes: 1 << 20 });
	let puts = 0;
	let waits: { k: number; done: () => void }[] = [];
	const put: typeof backend.put = async (...args) => {
		const kept = await backend.put(...args);
		puts++;
		for (const w of waits) if (puts >= w.k) w.done();
		waits = waits.filter((w) => puts < w.k);
		return kept;
	};
	const plugin = store({ ...o, backend: { ...backend, put }, observe: (t) => void said.push(t) });
	const landed = (k = 1): Promise<void> =>
		puts >= k ? Promise.resolve() : new Promise((done) => void waits.push({ k, done }));
	return { plugin, said, landed };
}

describe('streamed pages', () => {
	it('a streamed page that closed whole is stored after its request scope ended, and its first answer is never granted', async () => {
		let n = 0;
		const w = watched();
		const a = app({ postrender: w.plugin }, (event) => stream_page(event, `late ${++n}`));
		const first = await a.serve('/s');
		expect(first.response.headers.get('x-ogygia-postrender')).toBe('refused:streamed');
		expect(first.response.headers.get('cache-control') ?? '').not.toMatch(/public|s-maxage/);
		expect(first.body).toContain('shell late 1');
		expect(first.body).toContain(STORED_DOCUMENT_META);
		await w.landed(1);
		const second = await a.serve('/s');
		expect(second.response.headers.get('x-ogygia-postrender')).toBe('hit');
		expect(second.body).toBe(first.body);
		expect(second.response.headers.get('content-length')).toBe(null);
		expect(second.response.headers.get('etag')).toMatch(/^"/);
		expect(n).toBe(1);
		expect(w.said.map((t) => t.outcome)).toEqual(['stored', 'hit']);
	});

	it('a stream an error card went out in is never kept', async () => {
		let n = 0;
		const a = app({ postrender: store() }, (event) =>
			stream_page(event, `late ${++n}`, { card: true, go: new Promise((r) => setTimeout(r, 5)) })
		);
		await a.serve('/s');
		await idle();
		const again = await a.serve('/s');
		expect(again.response.headers.get('x-ogygia-postrender')).toBe('refused:streamed');
		expect(n).toBe(2);
	});

	it('a stream whose visitor left is stopped, and nothing is kept', async () => {
		let n = 0;
		const go = Promise.withResolvers<void>();
		const w = watched();
		const a = app({ postrender: w.plugin }, (event) =>
			stream_page(event, `late ${++n}`, n === 1 ? { go: go.promise } : {})
		);
		const left = await a.serve('/s', { unread: true });
		const reader = left.response.body!.getReader();
		await reader.read();
		await reader.cancel();
		go.resolve();
		await idle();
		expect(w.said.map((t) => [t.outcome, t.code])).toEqual([['refused', 'stream_left']]);
		const next = await a.serve('/s');
		expect(next.response.headers.get('x-ogygia-postrender')).toBe('refused:streamed');
		expect(n).toBe(2);
	});

	it('a stream whose page body fails mid-read fails the visitor’s read too, is told as cut, and nothing is kept', async () => {
		let n = 0;
		const w = watched();
		const enc = new TextEncoder();
		const a = app({ postrender: w.plugin }, (event) => {
			n++;
			stream_note(event.request);
			const body = new ReadableStream<Uint8Array>({
				pull(c) {
					c.enqueue(enc.encode('<!doctype html><html><head></head><body>shell '));
					c.error(new Error('render broke'));
				}
			});
			return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
		});
		const first = await a.serve('/s', { unread: true });
		const reader = first.response.body!.getReader();
		await expect(
			(async () => {
				for (;;) if ((await reader.read()).done) return;
			})()
		).rejects.toThrow('render broke');
		await idle();
		expect(w.said.map((t) => [t.outcome, t.code])).toEqual([['refused', 'cut']]);
		const next = await a.serve('/s', { unread: true });
		expect(next.response.headers.get('x-ogygia-postrender')).toBe('refused:streamed');
		expect(n).toBe(2);
	});

	it('a streamed page whose last bytes are a cut-off character ends with a replacement character, and is kept whole', async () => {
		const w = watched();
		const enc = new TextEncoder();
		const a = app({ postrender: w.plugin }, (event) => {
			stream_note(event.request);
			const body = new ReadableStream<Uint8Array>({
				start(c) {
					c.enqueue(enc.encode('<!doctype html><html><head></head><body>end '));
					c.enqueue(new Uint8Array([0xe2]));
					c.close();
				}
			});
			return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
		});
		const first = await a.serve('/s');
		expect(first.body.endsWith('end \uFFFD')).toBe(true);
		await w.landed(1);
		const second = await a.serve('/s');
		expect(second.response.headers.get('x-ogygia-postrender')).toBe('hit');
		expect(second.body).toBe(first.body);
	});

	it('a streamed page whose leaf expired is stored again by the next whole stream', async () => {
		let n = 0;
		const w = watched({ fresh: { ttl: 10, sie: 0 } });
		const a = app({ postrender: w.plugin }, (event) => stream_page(event, `late ${++n}`));
		await a.serve('/s');
		await w.landed(1);
		vi.setSystemTime(T0 + 11_000);
		await a.serve('/s');
		await w.landed(2);
		const hit = await a.serve('/s');
		expect(hit.response.headers.get('x-ogygia-postrender')).toBe('hit');
		expect(hit.body).toContain('late 2');
	});

	it('on a busy threadpool, a streamed page whose leaf expired is stored again by the next whole stream', async () => {
		let n = 0;
		const w = watched({ fresh: { ttl: 10, sie: 0 } });
		const a = app({ postrender: w.plugin }, (event) => stream_page(event, `late ${++n}`));
		await on_busy_threadpool(async () => {
			await a.serve('/s');
			await w.landed(1);
			vi.setSystemTime(T0 + 11_000);
			await a.serve('/s');
			await w.landed(2);
			const hit = await a.serve('/s');
			expect(hit.response.headers.get('x-ogygia-postrender')).toBe('hit');
			expect(hit.body).toContain('late 2');
		});
	});

	it('a streamed page that read something per visitor after its headers left is not kept', async () => {
		let n = 0;
		const { facts_of } = await import('../../core/src/plugin/facts.ts');
		const a = app({ postrender: store() }, (event) => {
			const go = Promise.resolve().then(() => facts_of(event.request).reads.vary('cookie:who'));
			return stream_page(event, `late ${++n}`, { go });
		});
		await a.serve('/s');
		await idle();
		await a.serve('/s');
		expect(n).toBe(2);
	});
});
