// VIEWS (server/view.ts): the VIEW table, the view an owner is told at the request scope's end,
// the hole's `seen`, and the ingest of edge hits from the CDN's logs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { check, dead_fields, table } from '@ogygia/machine/testing';
import { facts_of } from '../src/plugin/facts.ts';
import { OwnerRegistry } from '../src/plugin/owners.ts';
import { end_request_scope, request_scope } from '../src/plugin/request-scope.ts';
import type { EdgeHit, VaryOwner, View } from '../src/plugin/vary.ts';
import { app_vary, browser_owner, request_origin } from '../src/server/request-model.ts';
import {
	note_seen,
	note_served_from_store,
	SEEN_MAX_BYTES,
	seen_field,
	seen_names,
	VIEW,
	VIEW_IDS_MAX,
	VIEW_ID_WINDOW_MS,
	ViewIngest,
	watch_view,
	type IngestDeps
} from '../src/server/view.ts';
import { set_vary_keyed } from '../src/plugin/reads.ts';
import { scope, STALE } from '@ogygia/machine';
import { app_stores } from '../src/server/app-stores.ts';
import { memory_backend } from '../src/server/vary-memory.ts';
import { MAX_KEY_CHARS, NO_CACHE, edgeKey, parseKey } from '../src/internal-edge-key.ts';

let warned: string[] = [];
beforeEach(() => {
	warned = [];
	vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
		warned.push(args.map(String).join(' '));
	});
});
afterEach(() => {
	vi.restoreAllMocks();
	set_vary_keyed(null);
});
const said = (code: string): number => warned.filter((w) => w.includes(code)).length;

type Told = { view: View; varies: Map<string, string | null> };

/** An owner of `f:` that recomputes its vary from the `f` cookie and records what it is told. */
function owner(told: Told[]): VaryOwner {
	return {
		prefix: 'f:',
		recompute: (request) => /(?:^|; )f=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1],
		viewed: (view, varies) => void told.push({ view, varies: new Map(varies) })
	};
}

const registry_of = (owners: VaryOwner[]) =>
	new OwnerRegistry({ owners, browser: browser_owner(), opted: true });

/** A request of `kind` as the handle sees it, answered with `status` and ended `ended`. */
function answered(
	o: {
		path?: string;
		headers?: Record<string, string>;
		method?: string;
		status?: number;
		ended?: 'body' | 'cancelled' | 'unread';
		event?: Record<string, unknown>;
	} = {}
) {
	const url = new URL(o.path ?? '/p', 'https://app.test');
	const request = new Request(url, { headers: o.headers ?? {}, method: o.method ?? 'GET' });
	const event = { url, request, isDataRequest: false, ...o.event };
	const end = () => {
		const facts = facts_of(request);
		facts.status = o.status ?? 200;
		facts.ended = o.ended ?? 'body';
		end_request_scope(request_scope(request));
	};
	return { request, event, end };
}

describe('the VIEW table', () => {
	it('a request is a view iff it is a document, answer, hole or fragment GET, 2xx or 304, not history or warm, not cancelled, and no bot', () => {
		check(VIEW, {
			'a view is one of the four kinds': (r) =>
				!('plan' in r) ||
				r.plan === 'none' ||
				['document', 'answer', 'hole', 'fragment'].includes(r.input.kind),
			'a view is a GET': (r) => !('plan' in r) || r.plan === 'none' || r.input.method === 'get',
			'a view is 2xx or 304': (r) =>
				!('plan' in r) || r.plan === 'none' || ['2xx', '304'].includes(r.input.status),
			'history and warm are never views': (r) =>
				!('plan' in r) || r.plan === 'none' || !['history', 'warm'].includes(r.input.purpose),
			'a crawler or monitor is bucketed like anyone, and its views are never exposures': (r) =>
				!('plan' in r) || r.plan === 'none' || !r.input.bot,
			'a cancelled answer is no view': (r) =>
				!('plan' in r) || r.plan === 'none' || r.input.ended !== 'cancelled',
			'a prefetch gives a view flagged prefetch': (r) =>
				!('plan' in r) ||
				r.plan === 'none' ||
				(r.plan === 'prefetch') === (r.input.purpose === 'prefetch'),
			'data, remote, lookup and sub are never views': (r) =>
				!('plan' in r) ||
				!['data', 'remote', 'lookup', 'sub'].includes(r.input.kind) ||
				r.plan === 'none'
		});
		expect(dead_fields(VIEW)).toEqual([]);
		expect(table(VIEW)).toMatchSnapshot();
	});
});

describe('the view at the request scope’s end', () => {
	it("a document's view tells the owner every vary of its own the request read, a read after the answer left included", () => {
		const told: Told[] = [];
		const registry = registry_of([owner(told)]);
		registry.install();
		const { request, event, end } = answered();
		app_vary(request, 'f:hero', 'bold');
		watch_view(event, registry, () => false);
		app_vary(request, 'f:late', 'a');
		app_vary(request, 'cookie:theme');
		expect(told).toEqual([]);
		end();
		expect(told).toHaveLength(1);
		expect([...told[0].varies]).toEqual([
			['f:hero', 'bold'],
			['f:late', 'a']
		]);
		expect(told[0].view).toMatchObject({
			kind: 'document',
			prefetch: false,
			status: 200,
			path: '/p',
			served: 'render',
			request
		});
		expect(told[0].view.id).toBeUndefined();
	});

	it("a hole's view leaves out the varies its capability's seen names, and carries the browser's view id", () => {
		const told: Told[] = [];
		const registry = registry_of([owner(told)]);
		registry.install();
		const { request, event, end } = answered({
			path: '/__ogygia__',
			headers: { 'x-ogygia-view': 'AbCdEfGh12345678' }
		});
		note_seen(request, ['f:hero']);
		app_vary(request, 'f:hero', 'bold');
		app_vary(request, 'f:cta', 'go');
		watch_view(event, registry, () => false);
		end();
		expect([...told[0].varies]).toEqual([['f:cta', 'go']]);
		expect(told[0].view).toMatchObject({ kind: 'hole', id: 'AbCdEfGh12345678' });
	});

	it('a view the page store answered from a leaf is served from the store', () => {
		const told: Told[] = [];
		const registry = registry_of([owner(told)]);
		const { request, event, end } = answered();
		note_served_from_store(request);
		app_vary(request, 'f:hero', 'bold');
		watch_view(event, registry, () => false);
		end();
		expect(told[0].view.served).toBe('store');
	});

	it("a region the region store kept is a part of the page: the page's view is still a render", async () => {
		const served = async (kind: 'region' | 'page'): Promise<View['served']> => {
			const told: Told[] = [];
			const registry = registry_of([owner(told)]);
			const { request, event, end } = answered();
			const store = app_stores().open<string>({
				name: `view-test-${kind}`,
				backend: memory_backend(),
				ttl: () => 60_000
			});
			const resource = { kind, id: `/kept-${kind}`, host: '' };
			const first = await store.get_in(resource, request, new AbortController().signal, scope());
			if (first === STALE || !('open' in first)) throw new Error('no ticket');
			await first.open.settle('kept', { perVisitor: null, varies: new Map() }, []);
			const again = await store.get_in(resource, request, new AbortController().signal, scope());
			expect(again).toMatchObject({ hit: 'kept' });
			app_vary(request, 'f:hero', 'bold');
			watch_view(event, registry, () => false);
			end();
			return told[0]!.view.served;
		};
		expect(await served('region')).toBe('render');
		expect(await served('page')).toBe('store');
	});

	it('a prefetch is a view flagged prefetch, by the router or by Sec-Purpose', () => {
		const both: Record<string, string>[] = [
			{ 'x-ogygia-purpose': 'prefetch' },
			{ 'sec-purpose': 'prefetch;prerender' }
		];
		for (const headers of both) {
			const told: Told[] = [];
			const registry = registry_of([owner(told)]);
			const { request, event, end } = answered({ headers });
			app_vary(request, 'f:hero', 'bold');
			watch_view(event, registry, () => false);
			end();
			expect(told[0].view.prefetch).toBe(true);
		}
	});

	it('no view for a crawler, a history restore, a warm request, a HEAD, a 5xx, a cancelled body, a remote call, a data request or a sub-request', () => {
		const cases: Parameters<typeof answered>[0][] = [
			{ headers: { 'x-ogygia-purpose': 'history' } },
			{ headers: { 'x-ogygia-purpose': 'warm' } },
			{ method: 'HEAD' },
			{ status: 503 },
			{ ended: 'cancelled' },
			{ event: { isRemoteRequest: true } },
			{ event: { isDataRequest: true } },
			{ event: { isSubRequest: true } }
		];
		for (const c of cases) {
			const told: Told[] = [];
			const registry = registry_of([owner(told)]);
			const { request, event, end } = answered(c);
			app_vary(request, 'f:hero', 'bold');
			watch_view(event, registry, () => false);
			end();
			expect(told, JSON.stringify(c)).toEqual([]);
		}
		const told: Told[] = [];
		const registry = registry_of([owner(told)]);
		const { request, event, end } = answered();
		app_vary(request, 'f:hero', 'bold');
		watch_view(event, registry, () => true);
		end();
		expect(told).toEqual([]);
	});

	it('a 304 is a view', () => {
		const told: Told[] = [];
		const registry = registry_of([owner(told)]);
		const { request, event, end } = answered({ status: 304, ended: 'unread' });
		app_vary(request, 'f:hero', 'bold');
		watch_view(event, registry, () => false);
		end();
		expect(told).toHaveLength(1);
	});

	it('with no owner that keeps views, nothing is watched', () => {
		const registry = registry_of([{ prefix: 'f:', recompute: () => 'x' }]);
		const { request, event } = answered();
		const defer = vi.spyOn(request_scope(request), 'defer');
		watch_view(event, registry, () => false);
		expect(defer).not.toHaveBeenCalled();
	});

	it('an owner whose viewed throws is said, and the request goes on', () => {
		const registry = registry_of([
			{
				prefix: 'f:',
				recompute: () => 'x',
				viewed: () => {
					throw new Error('sink down');
				}
			}
		]);
		const { request, event, end } = answered();
		app_vary(request, 'f:hero', 'bold');
		watch_view(event, registry, () => false);
		expect(end).not.toThrow();
		expect(said('plugin_hook_failed')).toBe(1);
	});
});

describe("the hole capability's seen", () => {
	const told: Told[] = [];
	const registry = registry_of([owner(told)]);

	it('is empty when the page has read no keyed vary, so the capability is as it was', () => {
		expect(seen_field(registry, new Map([['cookie:session', null]]))).toBe('');
		expect(seen_field(registry, new Map())).toBe('');
		expect(seen_field(null, new Map([['f:hero', 'bold']]))).toBe('');
	});

	it('names the varies the page had read by the mint, in read order', () => {
		const field = seen_field(
			registry,
			new Map<string, string | null>([
				['f:hero', 'bold'],
				['cookie:session', null],
				['f:cta', 'go']
			])
		);
		expect(seen_names(field)).toEqual(['f:hero', 'cookie:session', 'f:cta']);
	});

	it(`is cut at ${SEEN_MAX_BYTES} bytes, so a cut name is counted again, never lost`, () => {
		const reads = new Map<string, string | null>();
		for (let i = 0; i < 100; i++) reads.set(`f:flag-number-${i}`, 'v');
		const field = seen_field(registry, reads);
		expect(new TextEncoder().encode(field).length).toBeLessThanOrEqual(SEEN_MAX_BYTES);
		const names = seen_names(field);
		expect(names.length).toBeGreaterThan(0);
		expect(names.length).toBeLessThan(100);
		expect(names).toEqual([...reads.keys()].slice(0, names.length));
	});

	it('a name holding a newline reads back as other names, so its hole counts it again, never lost', () => {
		const field = seen_field(registry, new Map([['f:a\nb', 'v']]));
		expect(seen_names(field)).not.toContain('f:a\nb');
	});
});

describe('edge hits from the CDN’s logs', () => {
	const hit = (o: Partial<EdgeHit> = {}): EdgeHit => ({
		path: '/p',
		kind: 'page',
		purpose: null,
		secPurpose: null,
		status: 200,
		ogKey: 'l.%2Fp&f%3Ahero;x1a=bold',
		cache: 'hit',
		cookies: { 'og-vid': 'Q9abcdefgh' },
		userAgent: 'Mozilla/5.0',
		at: 1_700_000_000_000,
		id: `r${Math.random().toString(36).slice(2)}`,
		...o
	});
	/** The ingest over `owners`, with a page store whose walk is `walk`; `f` is the visitor's value. */
	function ingest_with(
		told: Told[],
		o: { walk?: IngestDeps['walk']; bot?: boolean; owners?: VaryOwner[] } = {}
	) {
		const registry = registry_of(o.owners ?? [owner(told)]);
		const seeded: { id: string; vid: string | undefined }[] = [];
		const ingest = new ViewIngest({
			registry: () => registry,
			bot: () => o.bot ?? false,
			walk: o.walk ?? (async () => null),
			seed: (_r, id, vid) => void seeded.push({ id, vid }),
			resource: (url) => url.pathname
		});
		return { ingest, seeded };
	}
	const cookie_f = (f: string) => ({ 'og-vid': 'Q9abcdefgh', f }) as EdgeHit['cookies'];

	it('an edge hit whose log record is delivered is exposed once, with only the varies origin recomputed equal', async () => {
		const told: Told[] = [];
		const { ingest, seeded } = ingest_with(told);
		const h = hit({ cookies: cookie_f('bold') });
		expect(await ingest.ingest([h])).toBe(1);
		expect(await ingest.ingest([h])).toBe(0);
		expect(told).toHaveLength(1);
		expect([...told[0].varies]).toEqual([['f:hero', 'bold']]);
		expect(told[0].view).toMatchObject({
			kind: 'document',
			served: 'edge',
			id: h.id,
			at: h.at,
			path: '/p',
			status: 200
		});
		expect(seeded).toEqual([{ id: h.id, vid: 'Q9abcdefgh' }]);
	});

	it('a record whose logged value origin does not recompute exposes nothing: a forged or stale og-key is never trusted', async () => {
		const told: Told[] = [];
		const { ingest } = ingest_with(told);
		expect(await ingest.ingest([hit({ cookies: cookie_f('plain') })])).toBe(0);
		expect(told).toEqual([]);
	});

	it('a miss origin already counted is skipped', async () => {
		const told: Told[] = [];
		const { ingest } = ingest_with(told);
		expect(await ingest.ingest([hit({ cache: 'origin', cookies: cookie_f('bold') })])).toBe(0);
		expect(await ingest.ingest([hit({ cache: 'stale', cookies: cookie_f('bold') })])).toBe(1);
	});

	it("a crawler's edge hit is bucketed like anyone, never exposed", async () => {
		const told: Told[] = [];
		const { ingest } = ingest_with(told, { bot: true });
		expect(await ingest.ingest([hit({ cookies: cookie_f('bold') })])).toBe(0);
	});

	it('an owner whose recompute throws exposes nothing of its vary, is said once, and the ingest goes on', async () => {
		const told: Told[] = [];
		const down: VaryOwner = {
			...owner(told),
			recompute: () => {
				throw new Error('the owner is down');
			}
		};
		const { ingest } = ingest_with(told, { owners: [down] });
		const hits = [hit({ cookies: cookie_f('bold') }), hit({ cookies: cookie_f('bold') })];
		expect(await ingest.ingest(hits)).toBe(0);
		expect(told).toHaveLength(0);
		expect(said('plugin_hook_failed')).toBe(1);
	});

	it('a record the CDN dropped is counted and said with view_record_lost, never a silent zero', async () => {
		const { ingest } = ingest_with([]);
		await ingest.ingest([], { lost: 2 });
		await ingest.ingest([], { lost: 1 });
		expect(said('view_record_lost')).toBe(1);
		await ingest.ingest([], { lost: 0 });
		await ingest.ingest([], { lost: 1 });
		expect(said('view_record_lost')).toBe(2);
	});

	it('a record whose og-a was cut to fit is said with view_record_truncated and skipped', async () => {
		const told: Told[] = [];
		const { ingest } = ingest_with(told);
		expect(await ingest.ingest([hit({ truncated: true, cookies: cookie_f('bold') })])).toBe(0);
		expect(said('view_record_truncated')).toBe(1);
	});

	it("a log record without og-key is exposed by origin's walk, and one for an unknown path says view_unwalkable", async () => {
		const told: Told[] = [];
		const walk: IngestDeps['walk'] = async (resource, request) =>
			resource.id === '/p'
				? {
						names: ['f:hero'],
						get: () => /f=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1]
					}
				: null;
		const { ingest } = ingest_with(told, { walk });
		expect(await ingest.ingest([hit({ ogKey: undefined, cookies: cookie_f('bold') })])).toBe(1);
		expect(await ingest.ingest([hit({ ogKey: undefined, path: '/q' })])).toBe(0);
		expect(said('view_unwalkable')).toBe(1);
	});

	it('a logged og-key that names other varies than the walk, or a vary no owner has, says view_key_mismatch', async () => {
		const told: Told[] = [];
		const walk: IngestDeps['walk'] = async () => ({ names: ['f:other'], get: () => 'x' });
		const { ingest } = ingest_with(told, { walk });
		expect(await ingest.ingest([hit({ cookies: cookie_f('bold') })])).toBe(1);
		expect(said('view_key_mismatch')).toBe(1);
		const { ingest: two } = ingest_with([], {});
		await two.ingest([hit({ ogKey: 'l.%2Fp&gone%3Ax;x1a=v' })]);
		expect(said('view_key_mismatch')).toBe(2);
	});

	it.each([
		['a lower-case escape', 'l.%2fp&f%3Ahero;x1a=bold'],
		['a hash outside [0-9a-z]{1,13}', 'l.%2Fp&f%3Ahero;xAB=bold'],
		['an empty hash', 'l.%2Fp&f%3Ahero;x=bold'],
		['a 14-character hash', 'l.%2Fp&f%3Ahero;x0123456789abcd=bold'],
		['an empty resource', 'l.&f%3Ahero;x1a=bold'],
		['an unescaped ; in a value', 'l.%2Fp&f%3Ahero;x1a=bo;ld'],
		['a key past MAX_KEY_CHARS', `l.%2Fp&f%3Ahero;x1a=bold&g%3Ax;x1a=${'a'.repeat(1_000)}`]
	])(
		'an og-key the page store never writes (%s) is no key: the record is read by origin’s walk',
		async (_what, ogKey) => {
			const told: Told[] = [];
			const { ingest } = ingest_with(told);
			expect(await ingest.ingest([hit({ ogKey, cookies: cookie_f('bold') })])).toBe(0);
			expect(told).toEqual([]);
			expect(said('view_unwalkable')).toBe(1);
		}
	);

	it('an include an edge assembled is a hole view', async () => {
		const told: Told[] = [];
		const { ingest } = ingest_with(told);
		await ingest.ingest([hit({ kind: 'hole', id: 'r1.i1', cookies: cookie_f('bold') })]);
		expect(told[0].view.kind).toBe('hole');
	});

	it('the ids it remembers are bounded and kept an hour', () => {
		expect(VIEW_ID_WINDOW_MS).toBe(3_600_000);
		expect(VIEW_IDS_MAX).toBe(100_000);
	});
});

describe('the og-key grammar (internal-edge-key.ts), which the page store writes and the ingest reads', () => {
	it('reads back every key edgeKey writes, and no other spelling', () => {
		const key = 'l.%2Fp&f%3Ahero;x1a=bold&g%3Ax;xzz=a%3Bb';
		expect(
			edgeKey(
				'l',
				'/p',
				[
					['f:hero', 'bold'],
					['g:x', 'a;b']
				],
				['1a', 'zz']
			)
		).toBe(key);
		expect(parseKey(key)).toEqual({
			kind: 'l',
			resource: '/p',
			walk: [
				['f:hero', 'bold'],
				['g:x', 'a;b']
			],
			hashes: ['1a', 'zz']
		});
		expect(parseKey('n.%2Fp')).toEqual({ kind: 'n', resource: '/p', walk: [], hashes: [] });
		expect(parseKey('l.~AAAAAAAAAAAAAAAAAAAAAA')).toEqual({
			kind: 'l',
			hashed: 'AAAAAAAAAAAAAAAAAAAAAA'
		});
		expect(parseKey(NO_CACHE)).toBe('bypass');
		expect(parseKey('x.%2Fp')).toBeNull();
		expect(parseKey('l.%2Fp&bad')).toBeNull();
		expect(parseKey('l.~short')).toBeNull();
		expect(parseKey('l.%2Fp&f%3Ahero;x1a=%E0%A4%A')).toBeNull();
	});

	it.each([
		['a lower-case escape', 'l.%2fp&f%3Ahero;x1a=bold'],
		['a hash outside [0-9a-z]{1,13}', 'l.%2Fp&f%3Ahero;xAB=bold'],
		['an empty hash', 'l.%2Fp&f%3Ahero;x=bold'],
		['a 14-character hash', 'l.%2Fp&f%3Ahero;x0123456789abcd=bold'],
		['an empty resource', 'l.&f%3Ahero;x1a=bold'],
		['an unescaped ; in a value', 'l.%2Fp&f%3Ahero;x1a=bo;ld']
	])('refuses a key edgeKey never writes: %s', (_what, key) => {
		expect(parseKey(key)).toBeNull();
	});

	it(`refuses a key longer than ${MAX_KEY_CHARS} characters, which a tier keeps only hashed`, () => {
		const long = edgeKey('l', '/p', [['g:x', 'a'.repeat(MAX_KEY_CHARS)]], ['1a']);
		expect(long.length).toBeGreaterThan(MAX_KEY_CHARS);
		expect(parseKey(long)).toBeNull();
		const fits = edgeKey('l', '/p', [['g:x', 'a'.repeat(MAX_KEY_CHARS - 20)]], ['1a']);
		expect(parseKey(fits)).not.toBeNull();
	});

	it('imports nothing, so an edge bundle takes it without core’s server code', () => {
		const src = readFileSync(new URL('../src/internal-edge-key.ts', import.meta.url), 'utf8');
		expect(src).not.toMatch(/^\s*(?:import|export)\b[^;]*\bfrom\s*['"]/m);
	});
});

describe('chains', () => {
	it("the chain id is the edge's og-rid only when the edge proof holds", () => {
		const a = new Request('https://app.test/p', { headers: { 'og-rid': 'edge-1' } });
		facts_of(a).edgeProof = true;
		expect(request_origin(a).id).toBe('edge-1');
		const b = new Request('https://app.test/p', { headers: { 'og-rid': 'edge-1' } });
		expect(request_origin(b).id).not.toBe('edge-1');
	});
});
