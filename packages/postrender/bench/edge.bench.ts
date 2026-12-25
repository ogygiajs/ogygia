// The edge half in front of origin, both in this process: the Cloudflare Worker half
// (edge/cloudflare-half.ts) over a Cache API kept in a map, its origin fetch answered by the real
// page store through core's real handle (the test harness's `app`), proven by its certificate pin
// header. Per visitor request the half strips the request, walks the nodes it learned
// (edge/walk.ts, keys from edge/key.ts, node answers from edge/wire.ts), asks origin under the key
// when the walk ends cold, learns the answer's chain and leaf, writes its log record, and plans
// its puts; origin proves the edge (mtls.ts), answers a node read or the page, and grants it for
// the edge. Pages vary by a cookie group, and by an experiment bucket the edge works out from the
// visitor id it mints. Then the evicts that purge the edge, the log batch that brings the half's
// records back as views, and the grant headers of the other CDN targets.
import { bench } from '@bench/heisenbench/bench';
import { facts_of } from '../../core/src/plugin/facts.ts';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import type { VaryOwner } from '../../core/src/plugin/vary.ts';
import { LOG_GAP_WINDOW_MS } from '../src/defaults.ts';
import { memory } from '../src/backends/memory.ts';
import { cloudflare as cloudflare_half } from '../src/edge/cloudflare-half.ts';
import { boundKey, edgeKey } from '../src/edge/key.ts';
import { node_url } from '../src/edge/wire.ts';
import { mtls } from '../src/mtls.ts';
import { INTERNALS, postrender, type Internals, type Postrender } from '../src/postrender.ts';
import { akamai as akamai_target } from '../src/targets/akamai.ts';
import { cloudflare as cloudflare_target } from '../src/targets/cloudflare.ts';
import { cloudfront as cloudfront_target } from '../src/targets/cloudfront.ts';
import { workers_cache } from '../src/targets/workers-cache.ts';
import type { EdgeTarget, KvOp } from '../src/types.ts';
import { app, html_page, type FakeEvent } from '../test/harness.ts';
import { inline_digest } from './digest.ts';

const T0 = Date.UTC(2026, 0, 1);
const PIN = 'ab'.repeat(32);

const idle = async (n = 8): Promise<void> => {
	for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
};

/** The owner of `c:`, read from the `c` cookie, which the edge reads from the same cookie. */
const group_of = (request: Request): string | undefined =>
	/(?:^|;\s*)c=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1];
const OWNER: VaryOwner = {
	prefix: 'c:',
	cookies: ['c'],
	recompute: group_of,
	carrier: () => ({ edge: [{ cookie: 'c' }] })
};

/** An experiment's bucket: the parity of the visitor id's first character (`control` without
 *  one), which the edge works out by the same program over `og-vid`, minting the id when absent.
 *  A `qa` cookie means "never from a shared cache". */
const parity = (id: string): string => (id === '' ? 'control' : String(id.charCodeAt(0) % 2));
const vid_of = (request: Request): string =>
	/(?:^|;\s*)og-vid=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1] ?? '';
const EXPERIMENT: VaryOwner = {
	prefix: 'e:',
	bypass: ['qa'],
	recompute: (request) => parity(vid_of(request)),
	carrier: () => ({
		edge: [{ pure: { kind: 'parity' }, key: { cookie: 'og-vid', mint: { days: 400 } } }]
	})
};

/** A CMS page body of `blocks` paragraphs. */
function article(title: string, blocks: number): string {
	const parts = [`<header><nav><a href="/">home</a></nav></header><main><h1>${title}</h1>`];
	for (let i = 0; i < blocks; i++)
		parts.push(`<p class="b">Block ${i} of ${title}: the text a story carries, and a link.</p>`);
	parts.push('</main><footer>footer</footer>');
	return parts.join('');
}

/** The `c` group of the request origin is answering now, as its owner recomputed it (origin
 *  answers one request at a time here). A page asks its owner, never the cookie header: a page
 *  that read the header itself would be refused as per visitor. */
let asked_group = '';
/** The bucket, likewise, when the site runs the experiment. */
let asked_bucket: string | null = null;

/** A page that reads the visitor's `c` group; under `/esi/`, with a hole the edge fills. */
function page(event: FakeEvent): Response {
	facts_of(event.request).reads.vary('c:x', asked_group);
	if (asked_bucket !== null) facts_of(event.request).reads.vary('e:bucket', asked_bucket);
	const p = event.url.pathname;
	const hole = p.startsWith('/esi/')
		? '<ogygia-region stitch="edge" endpoint="/__ogygia__?id=cart"><p>your cart</p></ogygia-region>'
		: '';
	return html_page(`${article(`${p} c=${asked_group}`, 30)}${hole}`);
}

interface Kept {
	status: number;
	headers: Headers;
	body: string;
}

/** A site behind the half: its store, and a visit through the edge. Installs the Worker's
 *  `caches` and `fetch`, and takes `console.log` (the half's records), until `close`. */
function site(o: { esi?: boolean; experiment?: boolean } = {}) {
	const purged: string[] = [];
	const target = {
		...cloudflare_target({
			zoneId: 'z',
			apiToken: 't',
			site: 'https://app.test',
			origin: 'app.test'
		}),
		purge: async (sel: { tags: readonly string[] } | { prefix: string }) =>
			void purged.push(...('tags' in sel ? sel.tags : [sel.prefix])),
		check: async () => ({ ok: true })
	} as EdgeTarget;
	const s: Postrender = postrender({
		backend: memory({ maxBytes: 64 << 20 }),
		bus: { publish: async () => {}, subscribe() {} },
		edges: [target],
		edgeOrigin: mtls({
			pins: [PIN],
			via: { header: 'x-cert', format: 'sha256-hex' }
		}),
		fresh: { ttl: 60 }
	});
	const owners = o.experiment
		? [ownerHandle(OWNER), ownerHandle(EXPERIMENT)]
		: [ownerHandle(OWNER)];
	const origin = app({ postrender: s, vary: { owners } }, page);
	const kept = new Map<string, Kept>();
	const records: string[] = [];
	const g = globalThis as unknown as Record<string, unknown>;
	const before = { caches: g.caches, fetch: g.fetch, log: console.log };
	g.caches = {
		default: {
			match: async (url: string) => {
				const k = kept.get(url);
				return k ? new Response(k.body, { status: k.status, headers: k.headers }) : undefined;
			},
			put: async (url: string, res: Response) => {
				kept.set(url, {
					status: res.status,
					headers: new Headers(res.headers),
					body: await res.text()
				});
			},
			delete: async (url: string) => kept.delete(url)
		}
	};
	g.fetch = async (request: Request) => {
		const headers: Record<string, string> = { 'x-cert': PIN };
		for (const [k, v] of request.headers) headers[k] = v;
		const url = new URL(request.url);
		asked_group = group_of(request) ?? '';
		asked_bucket = o.experiment ? parity(vid_of(request)) : null;
		const got = await origin.serve(`${url.pathname}${url.search}`, { headers });
		return new Response(got.body, got.response);
	};
	console.log = (line: unknown) => void records.push(String(line));
	const half = o.esi
		? cloudflare_half({
				origin: 'https://app.test',
				programs: {},
				esi: true,
				endpoint: '/__ogygia__'
			})
		: cloudflare_half({
				origin: 'https://app.test',
				programs: { parity: (_p, id) => parity(id) },
				strip: ['utm_source', 'utm_medium'],
				observe: (t) => void traces.push(t.cache)
			});
	const traces: string[] = [];
	let ray = 0;
	return {
		s,
		purged,
		records,
		traces,
		/** A subrequest edge's node read at origin: the canonical node URL, proven. */
		async node(url: string): Promise<number> {
			const got = await origin.serve(url, { headers: { 'x-cert': PIN } });
			return got.response.status + (got.response.headers.get('og-vary')?.length ?? 0);
		},
		async visit(path: string, cookie: string, method = 'GET'): Promise<number> {
			const pending: Promise<unknown>[] = [];
			const res = await half.fetch(
				new Request(`https://app.test${path}`, {
					method,
					headers: { cookie, 'cf-ray': `ray${ray++}` }
				}),
				{},
				{ waitUntil: (p: Promise<unknown>) => void pending.push(p) }
			);
			const body = await res.text();
			await idle();
			await Promise.all(pending);
			return body.length;
		},
		async close(): Promise<void> {
			const internals = (s as Postrender & { [INTERNALS]: Internals })[INTERNALS];
			await internals.purger()?.idle();
			internals.close();
			g.caches = before.caches;
			g.fetch = before.fetch;
			console.log = before.log;
		}
	};
}

/** Runs `f` with the wall clock at `t`. */
async function at<T>(t: number, f: () => Promise<T>): Promise<T> {
	const real = Date.now;
	Date.now = () => t;
	try {
		return await inline_digest(f);
	} finally {
		Date.now = real;
	}
}

const GROUPS = ['c=a', 'c=b', 'c=c', 'c=a; theme=dark', ''];

/** The experiment's pages, some with escapes a URL may spell either way, and their query
 *  strings: campaign parameters the edge strips, and listed ones in either order. */
const PROMOS = [
	'/promo/offer-1',
	'/promo/offer-2',
	'/promo/caf%c3%a9',
	'/promo/50%25-off',
	'/promo/a%7eb'
];
const QUERIES = ['', '?utm_source=mail&utm_medium=x', '?size=m&color=red', '?color=red&size=m'];

/** Visitors of the experiment: with an id, a new one (minted at the edge), one with a QA cookie. */
const VISITORS = [
	'c=a; og-vid=aaaaaaaaaaaaaaaaaaaaaa',
	'c=b; og-vid=bbbbbbbbbbbbbbbbbbbbbb',
	'c=a',
	'c=b; qa=1',
	'og-vid=cccccccccccccccccccccc'
];

bench(
	'edge half: n visits over 10 pages and 5 visitor groups, each walked at the edge (learned, then served from the edge)',
	async ({ n }) =>
		at(T0, async () => {
			const s = site();
			try {
				let bytes = 0;
				for (let round = 0; round < 2; round++)
					for (let i = 0; i < n; i++)
						bytes += await s.visit(
							`/news/story-${i % 10}`,
							GROUPS[i % GROUPS.length]!,
							i % 10 === 9 ? 'POST' : 'GET'
						);
				return bytes + s.records.length + s.traces.length;
			} finally {
				await s.close();
			}
		}),
	{ setup: () => ({ n: 30 }), scale: (_ctx, k) => ({ n: 30 * k }) }
);

bench(
	'edge half: n visits to pages with a hole the edge fills (ESI), learned then served',
	async ({ n }) =>
		at(T0, async () => {
			const s = site({ esi: true });
			try {
				let bytes = 0;
				for (let round = 0; round < 2; round++)
					for (let i = 0; i < n; i++)
						bytes += await s.visit(`/esi/story-${i % 5}`, GROUPS[i % GROUPS.length]!);
				return bytes + s.records.length;
			} finally {
				await s.close();
			}
		}),
	{ setup: () => ({ n: 20 }), scale: (_ctx, k) => ({ n: 20 * k }) }
);

bench(
	'edge half: n visits to pages in an experiment bucketed at the edge by visitor id (minted when absent), some with campaign query strings stripped',
	async ({ n }) =>
		at(T0, async () => {
			const s = site({ experiment: true });
			try {
				let bytes = 0;
				for (let round = 0; round < 2; round++)
					for (let i = 0; i < n; i++) {
						const q = QUERIES[i % QUERIES.length]!;
						bytes += await s.visit(
							`${PROMOS[i % PROMOS.length]}${q}`,
							VISITORS[i % VISITORS.length]!
						);
					}
				return bytes + s.records.length;
			} finally {
				await s.close();
			}
		}),
	{ setup: () => ({ n: 30 }), scale: (_ctx, k) => ({ n: 30 * k }) }
);

bench(
	'origin: the node reads of a subrequest edge for n pages (root, an unknown walk, a swapped URL), proven by the pin',
	async ({ n }) =>
		at(T0, async () => {
			const s = site();
			try {
				for (let i = 0; i < 10; i++) await s.visit(`/news/story-${i}`, 'c=a');
				let seen = 0;
				for (let i = 0; i < n; i++) {
					const path = `/news/story-${i % 10}`;
					const root = await boundKey(edgeKey('n', path, [], []));
					seen += await s.node(node_url('/__ogygia__', root, path));
					const deep = await boundKey(edgeKey('n', path, [['c:x', 'zz']], ['h0']));
					seen += await s.node(node_url('/__ogygia__', deep, path));
					if (i % 5 === 0)
						seen += await s.node(
							`/__ogygia__/postrender/node?path=${encodeURIComponent(path)}&key=${encodeURIComponent(root)}`
						);
				}
				return seen;
			} finally {
				await s.close();
			}
		}),
	{ setup: () => ({ n: 30 }), scale: (_ctx, k) => ({ n: 30 * k }) }
);

bench(
	'edge half: evicts that purge the edge by tag, then the log batch of the visits read back as views',
	async ({ n }) =>
		at(T0, async () => {
			const s = site();
			try {
				for (let i = 0; i < n; i++) await s.visit(`/news/story-${i % 10}`, GROUPS[i % 3]!);
				let resources = 0;
				for (let i = 0; i < 10; i += 3)
					resources += (await s.s.evict({ path: `/news/story-${i}` })).resources;
				resources += (await s.s.evict({ prefix: '/news' })).resources;
				resources += (await s.s.evict({ varies: ['c:x'] })).resources;
				await idle();
				const lines = s.records.map((r) =>
					JSON.stringify({
						Outcome: 'ok',
						Logs: [{ Level: 'log', Message: [r], TimestampMs: T0 }]
					})
				);
				lines.push(
					JSON.stringify({
						ClientRequestSource: 'edgeWorkerCacheAPI',
						RayID: 'r1'
					})
				);
				const views = await s.s.views({ target: 'cloudflare', lines });
				const stats = s.s.stats();
				return resources + views.records + s.purged.length + Object.keys(stats.purges).length;
			} finally {
				await s.close();
			}
		}),
	{ setup: () => ({ n: 30 }), scale: (_ctx, k) => ({ n: 30 * k }) }
);

bench(
	'edge half: a log batch that lost half its records, read once the proved misses it should name have aged out of their window, says the gap',
	async ({ n }) =>
		at(T0, async () => {
			const s = site();
			try {
				for (let i = 0; i < n; i++) await s.visit(`/news/story-${i}`, GROUPS[i % 3]!);
				// The window is on the monotonic clock: a timer past it ages every miss into the judged share.
				await new Promise((r) => setTimeout(r, LOG_GAP_WINDOW_MS + 1));
				const lines = s.records
					.filter((_, i) => i % 2 === 0)
					.map((r) =>
						JSON.stringify({
							Outcome: 'ok',
							Logs: [{ Level: 'log', Message: [r], TimestampMs: T0 }]
						})
					);
				const views = await s.s.views({ target: 'cloudflare', lines });
				const taken = s.s.stats().views['cloudflare'];
				return views.records + views.lost + Math.round((taken?.matched ?? 1) * 1000);
			} finally {
				await s.close();
			}
		}),
	{ setup: () => ({ n: 20 }), scale: (_ctx, k) => ({ n: 20 * k }) }
);

/** A CloudFront app's origin: its target's KeyValueStore kept in a map, with an ETag that moves on
 *  every write. */
function cloudfront_site() {
	const base = memory({ maxBytes: 1 << 20 });
	const lease = { ...base, caps: { ...base.caps, shared: true, atomicCompare: true } };
	const kv = new Map<string, string>();
	let etag = 0;
	const target = {
		...cloudfront_target({
			distributionId: 'E1',
			credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
			behaviors: ['*'],
			tagHeader: 'og-cf-tags',
			kvsArn: 'arn:aws:cloudfront::123456789012:key-value-store/kv',
			lease
		}),
		describe: async () => ({ etag: String(etag), bytes: 0 }),
		update: async (ops: readonly KvOp[], at: string) => {
			if (at !== String(etag)) return 'stale' as const;
			for (const op of ops)
				if ('put' in op) kv.set(op.put, op.value);
				else kv.delete(op.delete);
			etag++;
			return 'ok' as const;
		},
		purge: async () => {},
		check: async () => ({ ok: true }) as const
	} as EdgeTarget;
	const s: Postrender = postrender({
		name: 'shop',
		backend: memory({ maxBytes: 64 << 20 }),
		bus: { publish: async () => {}, subscribe() {} },
		edges: [target],
		edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } }),
		fresh: { ttl: 60 }
	});
	const origin = app(
		{ postrender: s, vary: { owners: [ownerHandle(OWNER), ownerHandle(EXPERIMENT)] } },
		page
	);
	return { s, kv, origin };
}

bench(
	'origin: n answers of a CloudFront app, each publishing its walk to the KeyValueStore by route (one route group, every fifth page an exception), then the store at rest',
	async ({ n }) =>
		at(T0, async () => {
			const { s, kv, origin } = cloudfront_site();
			const internals = (s as Postrender & { [INTERNALS]: Internals })[INTERNALS];
			try {
				let bytes = 0;
				for (let round = 0; round < 2; round++)
					for (let i = 0; i < n; i++) {
						asked_group = i % 2 === 0 ? 'a' : 'b';
						asked_bucket = i % 5 === 4 ? parity(String(i)) : null;
						const got = await origin.serve(`/product/${i % 20}`, {
							headers: { cookie: `c=${asked_group}` },
							route: '/product/[id]'
						});
						bytes += got.body.length;
					}
				await internals.published();
				const published = s.stats().published['cloudfront'];
				return bytes + kv.size + (published?.keys ?? 0);
			} finally {
				asked_bucket = null;
				internals.close();
			}
		}),
	{ setup: () => ({ n: 30 }), scale: (_ctx, k) => ({ n: 30 * k }) }
);

/** The CDN targets whose edge halves are not run here, each wired as an app would. */
function targets(): EdgeTarget[] {
	const base = memory({ maxBytes: 1 << 20 });
	const lease = { ...base, caps: { ...base.caps, shared: true, atomicCompare: true } };
	return [
		akamai_target({
			purge: { host: 'akab.example.com', clientToken: 'c', clientSecret: 's', accessToken: 'a' },
			tier: 'dynamic',
			maxFillMs: 30_000
		}),
		cloudfront_target({
			distributionId: 'E1',
			credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
			behaviors: ['*'],
			tagHeader: 'og-cf-tags',
			kvsArn: 'arn:aws:cloudfront::123456789012:key-value-store/kv',
			lease
		}),
		workers_cache({ purgeOrigin: 'https://purge.example.com', endpoint: '/__ogygia__' })
	] as EdgeTarget[];
}

bench(
	'edge targets: the grant headers of n answers for each CDN target (tags, lifetime, ESI)',
	({ ts, n }) => {
		let bytes = 0;
		for (let i = 0; i < n; i++)
			for (const t of ts) {
				const h = t.grant({
					resource: { kind: 'page', id: `/news/story-${i}`, host: 'app.test' },
					until: Infinity,
					tags: [`og.r.${i}`, 'og.p.%2Fnews', 'og.o.app', 'og.b.b1', `og.v.c${i % 3}`],
					node: i % 4 === 0,
					esi: i % 5 === 0,
					aging: 'put',
					life: { ttl: 60 + (i % 7), swr: 0, sie: 600 }
				} as never);
				for (const v of Object.values(h)) bytes += v.length;
			}
		return bytes;
	},
	{ setup: () => ({ ts: targets(), n: 200 }), scale: (ctx, k) => ({ ts: ctx.ts, n: 200 * k }) }
);
