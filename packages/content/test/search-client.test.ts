// The on-device search client and its worker (#207): every query is answered or rejected, never left
// waiting. A fake Worker stands in for the browser's (the protocol between the two is what is under
// test); the worker module itself runs against a fake `self`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchClient } from '../src/site/search-client.ts';

type Message = Record<string, unknown>;

class FakeWorker {
	static last: FakeWorker | null = null;
	posted: Message[] = [];
	terminated = false;
	onmessage: ((e: MessageEvent) => void) | null = null;
	onerror: ((e: ErrorEvent) => void) | null = null;
	constructor() {
		FakeWorker.last = this;
	}
	postMessage(m: Message) {
		this.posted.push(m);
	}
	terminate() {
		this.terminated = true;
	}
	/** The worker answers. */
	answer(m: Message) {
		this.onmessage?.({ data: m } as MessageEvent);
	}
	crash(message: string) {
		this.onerror?.({ message } as ErrorEvent);
	}
	queries(): Message[] {
		return this.posted.filter((m) => m.type === 'query');
	}
}

/** Settles within `ms`, or says it is still waiting. */
const within = <T>(p: Promise<T>, ms = 200) =>
	Promise.race([
		p.then(
			(v) => ({ settled: 'resolved' as const, v }),
			(e: Error) => ({ settled: 'rejected' as const, v: e.message })
		),
		new Promise<{ settled: 'waiting'; v: null }>((r) =>
			setTimeout(() => r({ settled: 'waiting', v: null }), ms)
		)
	]);

describe('SearchClient: a query is answered or rejected, never left waiting', () => {
	beforeEach(() => vi.stubGlobal('Worker', FakeWorker));
	afterEach(() => vi.unstubAllGlobals());

	it('a query the worker answers', async () => {
		const s = new SearchClient({ base: '/docs' });
		const w = FakeWorker.last!;
		w.answer({ type: 'ready' });
		const q = s.query('install');
		const { id } = w.queries()[0] as { id: number };
		w.answer({ type: 'result', id, hits: [{ href: '/docs/install' }] });
		expect(await within(q)).toEqual({ settled: 'resolved', v: [{ href: '/docs/install' }] });
	});

	it('a query the worker fails: rejected with the worker’s message', async () => {
		const s = new SearchClient();
		const w = FakeWorker.last!;
		w.answer({ type: 'ready' });
		const q = s.query('install');
		const { id } = w.queries()[0] as { id: number };
		w.answer({ type: 'error', id, message: 'query failed' });
		expect(await within(q)).toEqual({ settled: 'rejected', v: 'query failed' });
	});

	it('the index fails to load: the queries waiting on it, and a term before the retry, are rejected', async () => {
		const s = new SearchClient();
		const w = FakeWorker.last!;
		const early = s.query('install');
		const ready = s.ready.catch((e: Error) => e.message);
		w.answer({ type: 'error', message: 'search index failed to load (404)' });
		expect(await ready).toBe('search index failed to load (404)');
		expect(await within(early)).toEqual({
			settled: 'rejected',
			v: 'search index failed to load (404)'
		});
		expect(await within(s.query('again'))).toEqual({
			settled: 'rejected',
			v: 'search index failed to load (404)'
		});
	});

	it('the worker crashes: waiting queries, and a term before the retry, are rejected', async () => {
		const s = new SearchClient();
		const w = FakeWorker.last!;
		w.answer({ type: 'ready' });
		const waiting = s.query('install');
		w.crash('worker died');
		expect((await within(waiting)).settled).toBe('rejected');
		expect((await within(s.query('again'))).settled).toBe('rejected');
	});

	it('the worker crashes: the next term starts a new worker, loads the index again, and is answered (#2283)', async () => {
		const s = new SearchClient({ base: '/docs' });
		const first = FakeWorker.last!;
		first.answer({ type: 'ready' });
		first.crash('worker died');
		await new Promise((r) => setTimeout(r, 10));
		const q = s.query('install');
		const second = FakeWorker.last!;
		expect(second).not.toBe(first);
		expect(first.terminated).toBe(true);
		expect(second.posted[0]).toEqual({ type: 'load', url: '/docs/search.json' });
		second.answer({ type: 'ready' });
		const { id } = second.queries()[0] as { id: number };
		second.answer({ type: 'result', id, hits: [{ href: '/docs/install' }] });
		expect(await within(q)).toEqual({ settled: 'resolved', v: [{ href: '/docs/install' }] });
	});

	it('the index fails to load once: the next term loads it again and is answered (#2287)', async () => {
		const s = new SearchClient();
		const first = FakeWorker.last!;
		first.answer({ type: 'error', message: 'search index failed to load (503)' });
		await s.ready.catch(() => {});
		await new Promise((r) => setTimeout(r, 10));
		const q = s.query('install');
		const second = FakeWorker.last!;
		expect(second).not.toBe(first);
		second.answer({ type: 'ready' });
		const { id } = second.queries()[0] as { id: number };
		second.answer({ type: 'result', id, hits: [{ href: '/install' }] });
		expect(await within(q)).toEqual({ settled: 'resolved', v: [{ href: '/install' }] });
	});

	it('a crashed worker’s late messages change nothing: the new worker’s load still answers', async () => {
		const s = new SearchClient();
		const first = FakeWorker.last!;
		first.crash('worker died');
		await new Promise((r) => setTimeout(r, 10));
		const q = s.query('install');
		const second = FakeWorker.last!;
		first.answer({ type: 'error', message: 'late failure' });
		first.crash('late crash');
		second.answer({ type: 'ready' });
		const { id } = second.queries()[0] as { id: number };
		second.answer({ type: 'result', id, hits: [] });
		expect(await within(q)).toEqual({ settled: 'resolved', v: [] });
		expect(await within(s.query('again'))).toEqual({ settled: 'waiting', v: null });
	});

	it('loads that keep failing are tried again no faster than the backoff: a term in the wait is refused at once', async () => {
		const s = new SearchClient();
		FakeWorker.last!.answer({ type: 'error', message: 'down (1)' });
		await new Promise((r) => setTimeout(r, 10));
		void s.query('a').catch(() => {});
		const second = FakeWorker.last!;
		second.answer({ type: 'error', message: 'down (2)' });
		// the second failure in a row waits before the next try: this term starts no worker
		await new Promise((r) => setTimeout(r, 10));
		expect(await within(s.query('b'))).toEqual({ settled: 'rejected', v: 'down (2)' });
		expect(FakeWorker.last).toBe(second);
	});

	it('a worker that loads, then crashes before answering a query, waits longer each time', async () => {
		const s = new SearchClient();
		FakeWorker.last!.answer({ type: 'ready' });
		FakeWorker.last!.crash('crashed (1)');
		await new Promise((r) => setTimeout(r, 10));
		void s.query('a').catch(() => {});
		const second = FakeWorker.last!;
		second.answer({ type: 'ready' });
		second.crash('crashed (2)');
		await new Promise((r) => setTimeout(r, 10));
		// no query was answered since the first crash: this one waits, so the term starts no worker
		expect(await within(s.query('b'))).toEqual({ settled: 'rejected', v: 'crashed (2)' });
		expect(FakeWorker.last).toBe(second);
	});

	it('a crash after a query was answered starts again at once', async () => {
		const s = new SearchClient();
		const first = FakeWorker.last!;
		first.answer({ type: 'error', message: 'down (1)' });
		await new Promise((r) => setTimeout(r, 10));
		const q = s.query('a');
		const second = FakeWorker.last!;
		second.answer({ type: 'ready' });
		second.answer({ type: 'result', id: (second.queries()[0] as { id: number }).id, hits: [] });
		await q;
		second.crash('crashed');
		await new Promise((r) => setTimeout(r, 10));
		void s.query('b').catch(() => {});
		expect(FakeWorker.last).not.toBe(second);
	});

	it('a Worker that cannot start (a CSP refuses it) rejects the query and is tried again after the wait', async () => {
		let starts = 0;
		vi.stubGlobal(
			'Worker',
			class {
				constructor() {
					starts++;
					throw new Error('refused by CSP');
				}
			}
		);
		const s = new SearchClient();
		expect(
			await s.ready.then(
				() => 'ready',
				(e: Error) => e.message
			)
		).toBe('refused by CSP');
		await new Promise((r) => setTimeout(r, 10));
		const q = s.query('a');
		expect(q).toBeInstanceOf(Promise);
		expect(await within(q)).toEqual({ settled: 'rejected', v: 'refused by CSP' });
		expect(starts).toBe(2);
		// the second failure in a row waits: a term now is refused without trying
		expect(await within(s.query('b'))).toEqual({ settled: 'rejected', v: 'refused by CSP' });
		expect(starts).toBe(2);
	});

	it('destroy(): waiting queries and later ones are rejected, the worker ends', async () => {
		const s = new SearchClient();
		const w = FakeWorker.last!;
		w.answer({ type: 'ready' });
		const waiting = s.query('install');
		s.destroy();
		expect(w.terminated).toBe(true);
		expect((await within(waiting)).settled).toBe('rejected');
		expect((await within(s.query('again'))).settled).toBe('rejected');
	});

	it('destroy() twice is the same as once (a manual destroy, then the palette’s unmount)', () => {
		const s = new SearchClient();
		s.destroy();
		expect(() => s.destroy()).not.toThrow();
	});

	it('a client destroyed, or failed, before its index loads leaves no unhandled rejection when nothing awaits ready', async () => {
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);
		try {
			new SearchClient().destroy();
			new SearchClient();
			FakeWorker.last!.crash('worker died');
			await new Promise((r) => setTimeout(r, 20));
			expect(unhandled).not.toHaveBeenCalled();
		} finally {
			process.off('unhandledRejection', unhandled);
		}
	});

	it('an empty query is [] at once, in any state', async () => {
		const s = new SearchClient();
		s.destroy();
		expect(await s.query('  ')).toEqual([]);
	});
});

describe('SearchClient: a worker is never ended while it still loads its code (#2841)', () => {
	beforeEach(() => vi.stubGlobal('Worker', FakeWorker));
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('a client destroyed while its worker still loads leaves the worker alone until it has loaded, then ends it', () => {
		const s = new SearchClient();
		const w = FakeWorker.last!;
		s.destroy();
		expect(w.terminated).toBe(false);
		w.answer({ type: 'up' });
		expect(w.terminated).toBe(true);
	});

	it('a destroyed client’s rejections do not wait for its worker to load', async () => {
		const s = new SearchClient();
		const w = FakeWorker.last!;
		const waiting = s.query('install');
		s.destroy();
		expect((await within(waiting)).settled).toBe('rejected');
		expect((await within(s.ready)).settled).toBe('rejected');
		expect(w.terminated).toBe(false);
		w.answer({ type: 'up' });
		expect(w.terminated).toBe(true);
	});

	it('a worker that never loads still ends: on its error', () => {
		const s = new SearchClient();
		const w = FakeWorker.last!;
		s.destroy();
		w.crash('could not load');
		expect(w.terminated).toBe(true);
	});

	it('a worker that never answers is ended anyway once the 10 s cap runs out, though still loading (a known limit: WebKit can break then)', () => {
		vi.useFakeTimers();
		const s = new SearchClient();
		const w = FakeWorker.last!;
		s.destroy();
		vi.advanceTimersByTime(9_999);
		expect(w.terminated).toBe(false);
		vi.advanceTimersByTime(1);
		expect(w.terminated).toBe(true);
	});

	it('a new client after a destroy starts its own worker: the one being ended gets no query', async () => {
		const s = new SearchClient();
		const old = FakeWorker.last!;
		s.destroy();
		const next = new SearchClient();
		const w = FakeWorker.last!;
		expect(w).not.toBe(old);
		const q = next.query('install');
		w.answer({ type: 'ready' });
		w.answer({ type: 'result', id: (w.queries()[0] as { id: number }).id, hits: [] });
		expect(await within(q)).toEqual({ settled: 'resolved', v: [] });
		expect(old.queries()).toEqual([]);
		expect(old.terminated).toBe(false);
		old.answer({ type: 'ready' });
		expect(old.terminated).toBe(true);
		expect(w.terminated).toBe(false);
	});

	it('a worker that crashes before it loads is ended at once, and the retry starts its own worker: the old one gets no query', async () => {
		const s = new SearchClient();
		const old = FakeWorker.last!;
		old.crash('could not load');
		await new Promise((r) => setTimeout(r, 10));
		const q = s.query('install');
		const w = FakeWorker.last!;
		expect(w).not.toBe(old);
		w.answer({ type: 'up' });
		w.answer({ type: 'ready' });
		w.answer({ type: 'result', id: (w.queries()[0] as { id: number }).id, hits: [] });
		expect(await within(q)).toEqual({ settled: 'resolved', v: [] });
		expect(old.queries()).toEqual([]);
		expect(old.terminated).toBe(true);
		expect(w.terminated).toBe(false);
	});
});

describe('the search worker: a failed query is answered with its id', () => {
	let posted: Message[] = [];
	const self_fake = {
		onmessage: null as ((e: MessageEvent) => Promise<void>) | null,
		postMessage: (m: Message) => posted.push(m)
	};

	beforeEach(() => {
		posted = [];
		vi.resetModules();
		vi.stubGlobal('self', self_fake);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('the worker says it is up once its code has loaded, before it loads any index', async () => {
		await import('../src/site/search-worker.ts');
		expect(posted).toEqual([{ type: 'up' }]);
	});

	it('the index failed to build: a query is answered `error` with ITS id', async () => {
		vi.stubGlobal('fetch', async () => new Response('nope', { status: 404 }));
		await import('../src/site/search-worker.ts');
		await self_fake.onmessage!({ data: { type: 'load', url: '/search.json' } } as MessageEvent);
		expect(posted.at(-1)).toMatchObject({ type: 'error' });
		await self_fake.onmessage!({ data: { type: 'query', id: 7, q: 'x' } } as MessageEvent);
		expect(posted.at(-1)).toMatchObject({ type: 'error', id: 7 });
	});

	it('the index failed to download once: the next query downloads it again and is answered', async () => {
		const doc = {
			id: 'install',
			slug: 'install',
			anchor: '',
			title: 'Install',
			section: 'Start',
			heading: '',
			text: 'Run the installer.'
		};
		let fetches = 0;
		vi.stubGlobal('fetch', async () =>
			++fetches === 1 ? new Response('busy', { status: 503 }) : Response.json([doc])
		);
		await import('../src/site/search-worker.ts');
		await self_fake.onmessage!({ data: { type: 'load', url: '/search.json' } } as MessageEvent);
		expect(posted.at(-1)).toMatchObject({ type: 'error' });
		expect((posted.at(-1) as { message: string }).message).toContain(
			'content_search_index_fetch_failed'
		);
		await self_fake.onmessage!({ data: { type: 'query', id: 8, q: 'install' } } as MessageEvent);
		expect(fetches).toBe(2);
		expect(posted.at(-1)).toMatchObject({ type: 'result', id: 8 });
		expect((posted.at(-1) as { hits: { title: string }[] }).hits[0]).toMatchObject({
			title: 'Install'
		});
	});

	it('a newer load replaces the index a waiting query was going to read: it is answered from the new one', async () => {
		const doc = (title: string) => ({
			id: title,
			slug: title,
			anchor: '',
			title,
			section: 'Start',
			heading: '',
			text: 'Run the installer.'
		});
		let release_old!: () => void;
		vi.stubGlobal('fetch', async (url: string) => {
			if (url === '/old.json') await new Promise<void>((r) => (release_old = r));
			return Response.json([doc(url === '/old.json' ? 'Old' : 'New')]);
		});
		await import('../src/site/search-worker.ts');
		const old_load = self_fake.onmessage!({
			data: { type: 'load', url: '/old.json' }
		} as MessageEvent);
		const query = self_fake.onmessage!({
			data: { type: 'query', id: 9, q: 'installer' }
		} as MessageEvent);
		await self_fake.onmessage!({ data: { type: 'load', url: '/new.json' } } as MessageEvent);
		release_old();
		await Promise.all([old_load, query]);
		const result = posted.find((m) => (m as { id?: number }).id === 9) as {
			hits: { title: string }[];
		};
		expect(result.hits.map((h) => h.title)).toEqual(['New']);
	});
});
