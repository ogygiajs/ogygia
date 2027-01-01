// The page store at origin, through core's real handle (the test harness's `app`, Kit's request
// store around each request): the `page` stage's lookup, the `response` stage's write and grant,
// and the store's own API around them. A site of n pages: each rendered and stored, then answered
// from the store, then a conditional request answered 304; pages that read keyed varies, walked
// node by node per visitor; a streamed page; a stored page with a hole stitched per serve; stale
// pages served while one refresh renders; a warm; the evicts, `explain` and `stats` an app runs
// between requests; the requests a store refuses or bypasses; two processes over one shared
// backend with a bus and a second region; and a kept remote query.
import { bench } from '@bench/heisenbench/bench';
import { facts_of } from '../../core/src/plugin/facts.ts';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import type { VaryOwner } from '../../core/src/plugin/vary.ts';
import { stream_note } from '../../core/src/internal-server.ts';
import { memory } from '../src/backends/memory.ts';
import { tiered } from '../src/backends/tiered.ts';
import {
	INTERNALS,
	postrender,
	WRITTEN_FLUSH_MS,
	type Internals,
	type Postrender,
	type RemoteQuery
} from '../src/postrender.ts';
import type { Backend, Bus } from '../src/types.ts';
import { app, html_page, type App, type FakeEvent } from '../test/harness.ts';
import { inline_digest } from './digest.ts';

const T0 = Date.UTC(2026, 0, 1);

/** Lets the writes and fan-outs a response left running settle. */
const idle = async (n = 5): Promise<void> => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

/** Every store a case made, closed when the case ends (its check timers and refresh queue). */
const opened: Postrender[] = [];

/** Runs one case with the wall clock at T0 until `set` moves it (the store's freshness reads
 *  `Date.now`), then closes the stores it made. */
async function clocked<T>(f: (set: (t: number) => void) => Promise<T>): Promise<T> {
	const real = Date.now;
	let now = T0;
	Date.now = () => now;
	try {
		return await inline_digest(async () => {
			const out = await f((t) => void (now = t));
			await idle(10);
			return out;
		});
	} finally {
		Date.now = real;
		for (const s of opened.splice(0))
			(s as Postrender & { [INTERNALS]: Internals })[INTERNALS].close();
	}
}

/** A CMS page body: a header, an article of `blocks` paragraphs, a footer (~`blocks` × 120 B). */
function article(path: string, blocks: number): string {
	const parts = [`<header><nav><a href="/">home</a> <a href="/news">news</a></nav></header>`];
	parts.push(`<main><h1>${path}</h1>`);
	for (let i = 0; i < blocks; i++)
		parts.push(`<p class="b">Block ${i} of ${path}: the text a story carries, and a link.</p>`);
	parts.push('</main><footer>footer</footer>');
	return parts.join('');
}

/** A store, closed with its case. */
const kept = (s: Postrender): Postrender => (opened.push(s), s);

const store = (o: Parameters<typeof postrender>[0] = {}): Postrender =>
	kept(postrender({ backend: memory({ maxBytes: 64 << 20 }), header: true, ...o }));

/** Owners of `x:` and `y:`, read from the request's `x-v` and `y-v` headers, each able to
 *  rebuild its value (as an app's header owners are). */
const header_owner = (prefix: string, header: string): VaryOwner => ({
	prefix,
	recompute: (request) => request.headers.get(header) ?? undefined,
	inputs: (_name, value) => ({ headers: { [header]: value } })
});
const OWNERS = [ownerHandle(header_owner('x:', 'x-v')), ownerHandle(header_owner('y:', 'y-v'))];

/** A page that reads both keyed varies, as a page whose header and body vary by visitor group. */
const reads_both = (event: FakeEvent): Response => {
	const x = event.request.headers.get('x-v');
	const y = event.request.headers.get('y-v');
	if (x !== null) facts_of(event.request).reads.vary('x:v', x);
	if (y !== null) facts_of(event.request).reads.vary('y:w', y);
	return html_page(article(`${event.url.pathname} x=${x} y=${y}`, 40));
};

const paths = (n: number): string[] =>
	Array.from({ length: n }, (_, i) => `/news/s${i % 8}/story-${i}`);

bench(
	'postrender serve: n pages stored, then each a hit, then a conditional 304',
	async ({ n }) =>
		clocked(async () => {
			const a = app({ postrender: store({ fresh: { ttl: 300, swr: 60, sie: 600 } }) }, (event) =>
				html_page(article(event.url.pathname, 40))
			);
			let bytes = 0;
			const etags: string[] = [];
			for (const p of paths(n)) {
				const first = await a.serve(p);
				etags.push(first.response.headers.get('etag') ?? '');
			}
			await idle();
			for (const p of paths(n)) bytes += (await a.serve(p)).body.length;
			const all = paths(n);
			for (let i = 0; i < all.length; i++) {
				const r = await a.serve(all[i]!, {
					headers: { 'if-none-match': `W/${etags[i]}` }
				});
				bytes += r.response.status;
			}
			return bytes + a.renders;
		}),
	{ setup: () => ({ n: 40 }), scale: (_ctx, k) => ({ n: 40 * k }) }
);

bench(
	'postrender serve: pages that read two keyed varies, walked per visitor group (store, then hit)',
	async ({ n }) =>
		clocked(async () => {
			let traced = 0;
			const a = app(
				{
					postrender: store({ observe: (t) => void (traced += t.walk.length) }),
					vary: { owners: OWNERS }
				},
				reads_both
			);
			const groups: Record<string, string>[] = [];
			for (const x of ['a', 'b', 'c'])
				for (const y of ['1', '2']) groups.push({ 'x-v': x, 'y-v': y });
			let bytes = 0;
			for (let round = 0; round < 2; round++) {
				for (let i = 0; i < n; i++) {
					const p = `/shop/item-${i % 10}`;
					bytes += (await a.serve(p, { headers: groups[i % groups.length]! })).body.length;
				}
				await idle();
			}
			return bytes + a.renders + traced;
		}),
	{ setup: () => ({ n: 60 }), scale: (_ctx, k) => ({ n: 60 * k }) }
);

/** A page whose shell leaves before its late part (a streamed page, as core marks one). */
function streamed_page(event: FakeEvent): Response {
	stream_note(event.request);
	const enc = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		start(c) {
			c.enqueue(enc.encode('<!doctype html><html><head><title>t</title></head><body>shell '));
			c.enqueue(enc.encode(`${article(event.url.pathname, 40)}</body></html>`));
			c.close();
		}
	});
	return new Response(body, {
		headers: { 'content-type': 'text/html; charset=utf-8' }
	});
}

bench(
	'postrender serve: n streamed pages kept whole once their stream closes, then served',
	async ({ n }) =>
		clocked(async () => {
			const a = app({ postrender: store() }, streamed_page);
			let bytes = 0;
			for (let round = 0; round < 2; round++) {
				for (let i = 0; i < n; i++) bytes += (await a.serve(`/live/${i}`)).body.length;
				await idle(8);
			}
			return bytes + a.renders;
		}),
	{ setup: () => ({ n: 20 }), scale: (_ctx, k) => ({ n: 20 * k }) }
);

/** A stored page with a hole stitched per serve (`stitch="serve"`). */
const HOLE =
	'<ogygia-region stitch="serve" endpoint="/__ogygia__?id=cart"><p>your cart</p></ogygia-region>';
const with_hole = (event: FakeEvent): Response =>
	html_page(`${article(event.url.pathname, 20)}${HOLE}${article('more', 20)}`);

bench(
	'postrender serve: n pages with a stitched hole, stored once and stitched on every serve',
	async ({ n }) =>
		clocked(async () => {
			const a = app({ postrender: store() }, with_hole);
			let bytes = 0;
			for (let round = 0; round < 3; round++) {
				for (let i = 0; i < n; i++) bytes += (await a.serve(`/account/${i}`)).body.length;
				await idle();
			}
			return bytes + a.renders;
		}),
	{ setup: () => ({ n: 20 }), scale: (_ctx, k) => ({ n: 20 * k }) }
);

bench(
	'postrender serve: n stale pages served inside swr while one refresh each renders, then hits',
	async ({ n }) =>
		clocked(async (set) => {
			const a = app(
				{
					postrender: store({ fresh: { ttl: 10, swr: 60 } }),
					vary: { owners: OWNERS }
				},
				reads_both
			);
			const headers = { 'x-v': 'a', 'y-v': '1' };
			for (let i = 0; i < n; i++) await a.serve(`/p/${i}`, { headers });
			await idle();
			set(T0 + 15_000);
			let bytes = 0;
			for (let i = 0; i < n; i++) bytes += (await a.serve(`/p/${i}`, { headers })).body.length;
			await idle(20);
			for (let i = 0; i < n; i++) bytes += (await a.serve(`/p/${i}`, { headers })).body.length;
			return bytes + a.renders;
		}),
	{ setup: () => ({ n: 20 }), scale: (_ctx, k) => ({ n: 20 * k }) }
);

/** A site of n stored pages and its store. */
async function stored_site(n: number): Promise<{ a: App; s: Postrender }> {
	const s = store();
	const a = app({ postrender: s, vary: { owners: OWNERS } }, reads_both);
	for (const p of paths(n)) await a.serve(p, { headers: { 'x-v': 'a', 'y-v': '1' } });
	await idle();
	return { a, s };
}

bench(
	'postrender evict: by path, by prefix, by tag, by vary, by build, then all; explain and stats between',
	async ({ n }) =>
		clocked(async () => {
			const { a, s } = await stored_site(n);
			const ps = paths(n);
			let resources = 0;
			const explained = await s.explain(
				new Request(`https://app.test${ps[1]}`, {
					headers: { 'x-v': 'a', 'y-v': '1' }
				})
			);
			resources += explained.walk.length;
			for (let i = 0; i < n; i += 4) resources += (await s.evict({ path: ps[i]! })).resources;
			resources += (await s.evict({ prefix: '/news/s1' })).resources;
			resources += (await s.evict({ tags: ['og.o.app'] }, { wait: 'regions' })).resources;
			resources += (await s.evict({ varies: ['x:v'] })).resources;
			resources += (await s.evict({ build: 'old-build' })).resources;
			resources += (await s.evict({ host: 'app.test' })).resources;
			const stats = s.stats();
			resources += Object.keys(stats.routes).length;
			for (const p of ps.slice(0, 4)) await a.serve(p, { headers: { 'x-v': 'a', 'y-v': '1' } });
			await idle();
			resources += (await s.evict('all')).resources;
			return resources + (s.stats().store?.entries ?? 0);
		}),
	{ setup: () => ({ n: 40 }), scale: (_ctx, k) => ({ n: 40 * k }) }
);

bench(
	'postrender serve: pages written over three flush intervals, each interval merged into the build index of written pages',
	async ({ n }) =>
		clocked(async () => {
			const a = app({ postrender: store() }, (event) => html_page(article(event.url.pathname, 20)));
			let bytes = 0;
			for (let round = 0; round < 3; round++) {
				for (let i = 0; i < n; i++)
					bytes += (await a.serve(`/news/r${round}/story-${i}`)).body.length;
				await idle();
				// The index merges at most once a flush interval, on the monotonic clock: a timer past
				// it makes the next round's first write merge (the second merge folds in the first's).
				await new Promise((r) => setTimeout(r, WRITTEN_FLUSH_MS + 1));
			}
			return bytes + a.renders;
		}),
	{ setup: () => ({ n: 20 }), scale: (_ctx, k) => ({ n: 20 * k }) }
);

bench(
	'postrender warm: n paths rendered into the store ahead of visitors, then served as hits',
	async ({ n }) =>
		clocked(async () => {
			const s = store();
			const a = app({ postrender: s }, (event) => html_page(article(event.url.pathname, 40)));
			await a.serve('/');
			const warmed = await s.warm({
				from: paths(n),
				host: 'app.test',
				concurrency: 4
			});
			let bytes = 0;
			for (const p of paths(n)) bytes += (await a.serve(p)).body.length;
			return bytes + warmed.rendered + warmed.skipped.length;
		}),
	{ setup: () => ({ n: 20 }), scale: (_ctx, k) => ({ n: 20 * k }) }
);

/** What a site's pages answer, by path: the forms a store refuses beside the ones it keeps. */
function mixed(event: FakeEvent): Response {
	const p = event.url.pathname;
	if (p.startsWith('/cookie/')) return html_page(article(p, 10), { 'set-cookie': 'seen=1' });
	if (p.startsWith('/private/')) return html_page(article(p, 10), { 'cache-control': 'private' });
	if (p.startsWith('/gone/')) return new Response('not found', { status: 404 });
	if (p.startsWith('/moved/'))
		return new Response(null, {
			status: 308,
			headers: { location: p.replace('/moved/', '/') }
		});
	if (p.startsWith('/visitor/')) {
		event.request.headers.get('cookie');
		facts_of(event.request).reads.vary('cookie:theme');
	}
	return html_page(article(p, 10));
}

bench(
	'postrender serve: a mix of requests the store refuses or bypasses beside ones it keeps, each traced',
	async ({ n }) =>
		clocked(async () => {
			let traced = 0;
			const a = app(
				{
					postrender: store({
						observe: () => {
							traced++;
						}
					})
				},
				mixed
			);
			const asks: [string, Parameters<App['serve']>[1]][] = [
				['/cookie/', {}],
				['/private/', {}],
				['/gone/', {}],
				['/moved/', {}],
				['/visitor/', { headers: { cookie: 'theme=dark' } }],
				['/kept/', { headers: { authorization: 'Bearer token' } }],
				['/kept/', { method: 'POST' }],
				['/kept/', {}],
				['/list/?utm_source=x', {}],
				['/kept/', { kind: 'data' }]
			];
			let status = 0;
			for (let i = 0; i < n; i++) {
				const [prefix, o] = asks[i % asks.length]!;
				status += (await a.serve(`${prefix}${i}`, o)).response.status;
			}
			await idle();
			return status + traced;
		}),
	{ setup: () => ({ n: 60 }), scale: (_ctx, k) => ({ n: 60 * k }) }
);

/** One bus between the processes of one app, in this process. */
function local_bus(): Bus {
	const subs = new Set<(m: string) => void>();
	return {
		publish: async (m) => {
			for (const on of subs) on(m);
		},
		subscribe(on, owner) {
			subs.add(on);
			owner.defer(() => subs.delete(on));
		}
	};
}

bench(
	'postrender serve: two processes, each a memory tier over one shared backend, a bus and a second region; evicts reach both',
	async ({ n }) =>
		clocked(async () => {
			const base = memory({ maxBytes: 64 << 20 });
			const shared: Backend = { ...base, caps: { ...base.caps, shared: true } };
			const bus = local_bus();
			const region = memory({ maxBytes: 64 << 20 });
			const procs = [0, 1].map(() => {
				const s = kept(
					postrender({
						backend: tiered([memory({ maxBytes: 8 << 20 }), shared]),
						bus,
						regions: [region],
						header: true
					})
				);
				return {
					s,
					a: app({ postrender: s }, (event) => html_page(article(event.url.pathname, 40)))
				};
			});
			let bytes = 0;
			for (const p of paths(n)) bytes += (await procs[0]!.a.serve(p)).body.length;
			await idle();
			for (const p of paths(n)) bytes += (await procs[1]!.a.serve(p)).body.length;
			for (const p of paths(n)) bytes += (await procs[1]!.a.serve(p)).body.length;
			let resources = 0;
			const ps = paths(n);
			for (let i = 0; i < n; i += 5)
				resources += (await procs[0]!.s.evict({ path: ps[i]! }, { wait: 'regions' })).resources;
			resources += (await procs[1]!.s.evict('all', { wait: 'regions' })).resources;
			await idle();
			return bytes + resources;
		}),
	{ setup: () => ({ n: 30 }), scale: (_ctx, k) => ({ n: 30 * k }) }
);

/** A remote `query` as Kit leaves it after its init: its id stamped on `__`. */
const remote_query = (id: string): RemoteQuery =>
	Object.assign((a: never) => a, { __: { id, type: 'query' } });

bench(
	'postrender serve: a kept remote query called with n payloads, each stored then served from the store (a fifth answer an error, never kept)',
	async ({ n }) =>
		clocked(async () => {
			const a = app(
				{
					postrender: store({
						remote: [{ fn: remote_query('abc123/getProduct'), keep: true, fresh: { ttl: 60 } }]
					})
				},
				(event) =>
					new Response(
						JSON.stringify(
							event.url.searchParams.get('payload')?.startsWith('E')
								? { type: 'error', status: 500, error: 'the product service failed' }
								: { type: 'result', result: `${event.url.searchParams.get('payload')}` }
						),
						{
							headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' }
						}
					)
			);
			let bytes = 0;
			for (let round = 0; round < 2; round++) {
				for (let i = 0; i < n; i++)
					bytes += (
						await a.serve(`/_app/remote/abc123/getProduct?payload=${i % 5 === 4 ? 'E' : 'P'}${i}`, {
							kind: 'remote'
						})
					).body.length;
				await idle();
			}
			return bytes + a.renders;
		}),
	{ setup: () => ({ n: 30 }), scale: (_ctx, k) => ({ n: 30 * k }) }
);
