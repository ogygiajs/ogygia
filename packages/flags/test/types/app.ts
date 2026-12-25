// Every example of the flags spec, compiled against the package's own types (./api.ts re-exports
// them). Negatives at the end carry the error codes of §4.1's misuse table: ../type-harness.test.ts
// removes each directive and checks the code the compiler gives.
/* oxlint-disable typescript/no-meaningless-void-operator, eslint/no-unused-expressions -- the spec's examples as written: a void marks a value read for its type, a misuse is an expression on its own */
import {
	v,
	handle,
	STALE,
	flights,
	type Flights,
	type RequestEvent,
	type Handle,
	defineFlags,
	defineAdapter,
	overrides,
	carried,
	stored,
	type Adapter,
	type FlagEvent,
	type Query,
	type Declarer,
	type Flag,
	type Experiment,
	decidePure,
	readEntry,
	decidePureSource,
	type FlagProgram,
	testRequest,
	signedFor,
	splitOf,
	adapterContract,
	overrideCookie,
	checkCatalogs,
	checkSplit,
	type CatalogSnapshot,
	type PostrenderPlugin
} from './api';

declare function isBot(ua: string | null): boolean;
declare const env: Record<string, string | undefined>;
declare function sequence(...h: Handle[]): Handle;
declare function session(
	e: RequestEvent
): Promise<{ id: string; roles?: string[]; plan?: 'free' | 'pro' | 'enterprise' }>;
// §4.2 entries, as declared there
declare function openfeature(
	client: unknown,
	o: {
		name?: string;
		timeout?: number;
		needs?: 'none' | 'identity' | 'traits';
		handles?: readonly string[] | { prefix: string };
		values?: boolean;
		track?: boolean;
		changes?: boolean;
	}
): Adapter;
declare function ofrep(o: {
	url: string;
	name?: string;
	headers?: Record<string, string>;
	timeout?: number;
	handles?: readonly string[] | { prefix: string };
	poll?: number;
}): Adapter;
declare const OpenFeature: { getClient(): unknown };
// the postrender spec's surface, as §3.3 uses it
declare function postrender(o: {
	backend: unknown;
	fresh?: { ttl: number };
	edges?: readonly unknown[];
}): PostrenderPlugin & {
	evict(sel: { varies: readonly string[] } | { path: string }): Promise<unknown>;
};
declare function valkey(c: unknown): unknown;
declare function akamai(o: object): unknown;
declare const client: unknown;
declare const db: {
	query<R>(sql: string): Promise<R[]>;
	listen<T>(ch: string, o: { signal: AbortSignal }): AsyncIterable<T>;
};

// ── §6.3 CDP traits ──
type Traits = { segments?: string[]; country?: string };
export const cdpTraits = defineAdapter<Traits>({
	name: 'cdp',
	cookies: ['cdp_vid'],
	when: (event) => event.cookies.get('cdp_vid') !== undefined,
	context: {
		provides: ['segments', 'country'],
		timeout: 120,
		async run(_identity, io) {
			const res = await fetch(
				`${env.CDP_URL}/visitor/${encodeURIComponent(io.cookie('cdp_vid')!)}`,
				{ signal: io.signal }
			);
			if (res.status === 404) return {};
			if (!res.ok) throw new Error(`CDP answered ${res.status}`);
			const body = (await res.json()) as {
				audiences?: string[];
				properties?: { country?: string };
			};
			return { segments: body.audiences ?? [], country: body.properties?.country };
		}
	}
});

// ── §6.6 DB source ──
type Row = { name: string; variant: string };
let states: Flights<void, Row[]> | undefined;
export const dbFlags = defineAdapter({
	name: 'db',
	open(owner) {
		states = flights({
			run: () => db.query<Row>('select name, variant from flag_state'),
			keep: 5_000
		});
		owner.adopt(states);
	},
	decide: {
		needs: 'none',
		timeout: 50,
		handles: { prefix: 'ops/' },
		async run(queries, _ctx, io) {
			const rows = await states!.get(undefined, { signal: io.signal });
			if (rows === STALE) return {};
			const by = new Map(rows.map((r) => [r.name, r.variant]));
			return Object.fromEntries(queries.map((q) => [q.name, by.get(q.name)]));
		}
	},
	changes: {
		async *watch(owner) {
			for await (const names of db.listen<string[]>('flag_state_changed', { signal: owner.signal }))
				yield names;
		}
	}
});

// ── §6.7 CMS adapter ──
const contentIdOf = (meta: Readonly<Record<string, unknown>> | undefined) =>
	typeof meta?.contentId === 'string' ? meta.contentId : undefined;
export const cmsAdapter = defineAdapter({
	name: 'cms',
	cookies: ['cms.tests.*'],
	decide: {
		local: true,
		needs: 'none',
		handles: (q) => q.kind === 'assignment' && q.name.startsWith('cms:') && !q.name.endsWith(':p'),
		run(queries, _ctx, io) {
			const out: Record<string, string | undefined> = {};
			for (const q of queries) {
				const id = contentIdOf(q.meta);
				const picked = id ? io.cookie(`cms.tests.${id}`) : undefined;
				if (picked && q.variants.includes(picked)) out[q.name] = picked;
			}
			return out;
		}
	},
	record: {
		run(d, io) {
			const id = contentIdOf(d.queryMeta);
			if (!id || !d.name.startsWith('cms:') || d.name.endsWith(':p') || d.by === 'override') return;
			if (io.cookie(`cms.tests.${id}`) !== d.variant)
				io.setCookie(`cms.tests.${id}`, d.variant, { maxAge: 30 * 86400, httpOnly: false });
		}
	},
	track: {
		batch: { max: 50 },
		async send(events, { signal, idempotencyKey }) {
			const mine: FlagEvent[] = events.filter((e) =>
				e.kind === 'track'
					? Object.keys(e.assignments).some((k) => k.startsWith('cms:'))
					: e.flag.startsWith('cms:')
			);
			if (!mine.length) return;
			const body = mine.map((e) =>
				e.kind === 'exposure'
					? {
							id: e.id,
							type: 'impression',
							data: {
								contentId: contentIdOf(e.queryMeta),
								variationId: e.variant,
								userId: e.identity.sub ?? e.identity.vid,
								ts: e.at
							}
						}
					: {
							id: e.id,
							type: 'conversion',
							data: { amount: e.value, userId: e.identity.sub ?? e.identity.vid }
						}
			);
			const res = await fetch(`${env.CMS_API}/api/v1/track`, {
				method: 'POST',
				headers: { 'idempotency-key': idempotencyKey },
				body: JSON.stringify({ events: body }),
				signal
			});
			if (!res.ok) throw new Error(`cms track answered ${res.status}`);
		}
	}
});

// ── §6.8 analytics ──
export const analytics = defineAdapter({
	name: 'analytics',
	track: {
		async send(events, { signal, idempotencyKey }) {
			const res = await fetch(`${env.ANALYTICS_URL}/v1/events`, {
				method: 'POST',
				headers: { 'idempotency-key': idempotencyKey },
				body: JSON.stringify(events),
				signal
			});
			if (!res.ok) throw new Error(`analytics answered ${res.status}`);
		}
	}
});

// ── §6.4 ──
const of = openfeature(OpenFeature.getClient(), {
	timeout: 150,
	needs: 'traits',
	handles: ['maintenance', 'checkout'],
	changes: true
});
const flagd = ofrep({
	url: env.FLAGD_URL!,
	timeout: 150,
	handles: { prefix: 'ops/' },
	poll: 30_000
});

// ── §3.2 the instance ──
export const flags = defineFlags({
	id: 'main',
	traits: {
		segments: v.array(v.string()),
		country: { schema: v.pipe(v.string(), v.length(2)), from: { header: 'x-country' } },
		plan: v.picklist(['free', 'pro', 'enterprise'])
	},
	adapters: [
		overrides({
			allow: (e) => e.locals.user?.roles?.includes('qa') ?? false,
			as: true,
			secret: [env.FLAGS_SECRET]
		}),
		carried(),
		of,
		flagd,
		cmsAdapter,
		stored({ secret: [env.FLAGS_SECRET, env.FLAGS_SECRET_PREVIOUS] }),
		cdpTraits,
		analytics,
		dbFlags
	],
	holdout: { pct: 5 },
	budget: 400,
	checks: { sampleRatio: { min: 2000, p: 0.001 } },
	metrics: (m) => void m
});

export const maintenance = flags.flag('maintenance');
export const newSearch = flags.flag('new-search', 10, { sticky: true });
export const vipBanner = flags.flag('vip-banner', (c) =>
	c.traits.segments?.includes('vip') ? true : undefined
);
export const checkout = flags.flag(
	'checkout',
	{ classic: 80, express: 20 },
	{
		rule: (c) => (c.traits.plan === 'enterprise' ? 'classic' : undefined),
		value: v.object({ buttonText: v.string() }),
		fallback: { buttonText: 'Check out' }
	}
);
const home = flags.layer('home', { lanes: 100 });
export const hero = home.experiment('hero', {
	variants: { control: 50, bold: 50 },
	lanes: [0, 40],
	metrics: ['signup'],
	guardrails: ['bounce'],
	description: 'Hero copy test'
});
export const promo = home.experiment('promo-strip', {
	variants: { none: 50, strip: 50 },
	lanes: [40, 70],
	traffic: 50,
	schedule: { start: '2027-01-05T09:00Z', end: '2027-02-05T09:00Z' }
});

// §3.2 types table
const t1: Experiment<'control' | 'bold', never, 'main'> = hero;
const t2: Flag<'off' | 'on', never, true, 'main'> = newSearch;
const t3: Flag<'off' | 'on', never, false, 'main'> = vipBanner;
const t4: Flag<'classic' | 'express', { buttonText: string }, true, 'main'> = checkout;
void [t1, t2, t3, t4];

// ── §3.3 hooks ──
export const store = postrender({
	backend: valkey(client),
	fresh: { ttl: 3600 },
	edges: [akamai({})]
});
const auth: Handle = async ({ event, resolve }) => {
	event.locals.user = await session(event);
	return resolve(event);
};
export const hooks = sequence(
	auth,
	handle({
		visitor: (e) => ({
			sub: e.locals.user?.id,
			roles: e.locals.user?.roles,
			plan: e.locals.user?.plan,
			bot: isBot(e.request.headers.get('user-agent'))
		}),
		vary: { cookies: ['theme'], owners: [flags.owner] },
		postrender: store
	})
);

// ── §3.4 a page ──
export const load = async (event: RequestEvent) => {
	const { hero: h, newSearch: search } = await flags.read(event, { hero, newSearch });
	const hh: 'control' | 'bold' = h;
	const ss: boolean = search;
	return { hero: hh, search: ss };
};

// ── §3.5 track ──
export async function convert(e: RequestEvent, goal: 'signup' | 'purchase', value?: number) {
	await flags.track(e, goal, { value, assignments: [hero, checkout] });
	await flags.track(e, 'conversion', { value, assignments: 'active' });
}

// ── §7 experiments ──
export const checkoutCopy = flags.experiment('checkout-copy', {
	variants: { control: 50, short: 25, long: 25 },
	traffic: 20,
	eligible: (c) => c.traits.country !== undefined && c.traits.plan !== 'enterprise',
	schedule: { start: '2027-03-01T00:00Z', end: '2027-03-29T00:00Z' },
	metrics: ['purchase'],
	guardrails: ['refund', 'support-ticket'],
	revision: 0
});
const cc: Experiment<'control' | 'short' | 'long', never, 'main'> = checkoutCopy;
void cc;
const lab = flags.layer('lab', { lanes: 100, holdout: { pct: 10 } });
const free: readonly (readonly [number, number])[] = home.free();
void [lab, free];
export const planPage = flags.experiment('plan-page', {
	variants: { control: 50, annual: 50 },
	identity: 'user'
});
const pp: Experiment<'control' | 'annual', never, 'main'> = planPage;
const ppi: 'browser' | 'user' = planPage.identity;
void [pp, ppi];
export const sale = flags.flag('sale', 100, {
	schedule: { start: '2027-01-05T09:00Z', end: '2027-01-12T09:00Z' }
});

// ── §8 personalization ──
export const banner = flags.flag(
	'banner',
	{ none: 0, de: 0, vip: 0 },
	{
		sticky: false,
		rule: (c) =>
			c.traits.segments?.includes('vip') ? 'vip' : c.traits.country === 'DE' ? 'de' : 'none'
	}
);
export async function blocksFor(
	event: RequestEvent,
	entry: { id: string; variations?: Record<string, { id: string; testRatio: number }> }
) {
	const vs = Object.values(entry.variations ?? {});
	const test = vs.length
		? flags.assignment({
				name: `cms:${entry.id}`,
				variants: [
					{ id: entry.id, weight: 0.5 },
					...vs.map((x) => ({ id: x.id, weight: x.testRatio }))
				],
				meta: { contentId: entry.id }
			})
		: undefined;
	const got = await flags.read(event, { test });
	const g: string | undefined = got.test;
	return g;
}

// ── §12.8 held region pick, §13 router readables ──
declare function region<P>(c: unknown, p: P): { region: P };
const heroPick = hero.pick({ control: region(null, {}), bold: region(null, { cta: 'Go' }) });
export const heroRegion = async (e: RequestEvent) => (await flags.read(e, { r: heroPick })).r;
const gate: import('./api').Readable<boolean> = newSearch;
void gate;

// ── §14.1 packaged flags ──
export const checkoutFlags = <I extends string>(d: Declarer<Record<string, unknown>, I>) => ({
	hero: d.experiment('hero', { variants: { control: 50, bold: 50 } }),
	checkoutV2: d.flag('checkout-v2', 20, { sticky: true })
});
const x = checkoutFlags(flags.namespace('@x/checkout'));
export const pkgRead = async (e: RequestEvent) =>
	(await flags.read(e, { h: x.hero, c: x.checkoutV2 })).h;

declare const snapshot: CatalogSnapshot;
// §7.3 / #115: a user layer
const people = flags.layer('people', { identity: 'user' });
export const pricing = people.experiment('pricing', { variants: { a: 50, b: 50 }, lanes: [0, 50] });
const keepOf: 'hash' | 'record' = hero.keep;
void keepOf;
// ── §16 QA, §17 explain ──
export async function qa(event: RequestEvent) {
	const url = await flags.qaLink(event, {
		set: [hero.force('bold')],
		as: { traits: { segments: ['vip'] }, fresh: true },
		path: '/checkout',
		ttl: '24h'
	});
	const ex = await flags.explain(event, { hero });
	return [
		url,
		ex?.hero.trail,
		(await flags.catalog())[0]?.keep,
		flags.edgeManifest().flags
	] as const;
}

// ── §10 pure ──
declare const prog: FlagProgram;
export const edgeSide = (ogA: string | undefined, vid: string) =>
	readEntry(ogA, 'hero', 3, Date.now()) ?? decidePure(prog, vid, Date.now());
export const pureText: string = decidePureSource;

// ── §20 testing ──
export async function tests() {
	const t = testRequest(flags, {
		browser: 'v1',
		cookies: { 'og-a': signedFor({ hero: 'bold' }, 'test-secret') },
		answers: { openfeature: { hero: 'control' } }
	});
	await flags.read(t.event, { hero });
	const d = t.decisions()[0]?.by;
	const vr = t.varies().get('flag@main:hero');
	const st = testRequest(flags, { browser: 'v1', now: Date.parse('2027-01-05T09:00Z') - 60_000 });
	await flags.read(st.event, { promo });
	const cc2 = st.headers().get('cache-control');
	const qa2 = testRequest(flags, { browser: 'v1', qa: { as: { holdout: true } } });
	const trail = qa2.explained()[0]?.trail;
	const mine = defineFlags({ id: 'mine', adapters: [stored({ secret: 's' })] });
	const a = mine.flag('a', { x: 50, y: 50 });
	const sp: Record<'x' | 'y', number> = splitOf(a, ['v1']);
	const ck: string = overrideCookie([hero.force('bold')], 's');
	const drift = await checkCatalogs(flags);
	const kinds: (
		| 'missing-at-vendor'
		| 'undeclared-variant'
		| 'never-answered'
		| 'adapter-failed'
	)[] = drift.map((x) => x.kind);
	const moved = await checkSplit(flags, snapshot);
	const signedIn = testRequest(flags, { browser: 'v1', visitor: { sub: 'u1' } });
	const bot = testRequest(flags, { browser: 'v1', visitor: { bot: true } });
	return [d, vr, cc2, trail, sp, ck, kinds, moved, signedIn, bot];
}
const q: Query = {
	name: 'cms:a1',
	kind: 'assignment',
	variants: ['a1', 'v2'],
	revision: 0,
	sticky: true,
	holdout: false,
	identity: 'browser',
	meta: { contentId: 'a1' }
};
adapterContract(cmsAdapter, {
	queries: [q],
	cookies: { 'cms.tests.a1': 'v2' },
	expect: { 'cms:a1': 'v2' },
	sink: (req) =>
		req.headers.has('idempotency-key')
			? new Response(null, { status: 200 })
			: new Response(null, { status: 400 })
});

// ════ negatives: §4.1's misuse table ════
const other = defineFlags({ id: 'other', adapters: [] });
const otherFlag = other.flag('x');
export async function negatives(e: RequestEvent) {
	// @ts-expect-error TS2339 — a Promise has no member `hero`
	flags.read(e, { hero }).hero;
	// @ts-expect-error TS2349 — a flag is not callable
	if (hero(e)) return;
	// @ts-expect-error TS2322 — vipBanner is not sticky (#70)
	await flags.track(e, 'x', { assignments: [vipBanner] });
	// @ts-expect-error TS2339 — no `value`, no `withValue` (#71)
	await flags.read(e, { x: hero.withValue });
	// @ts-expect-error TS2322 — another instance's member (#80)
	await flags.read(e, { otherFlag });
	// @ts-expect-error TS2345 — `id` is required (#88; tc23 names TS2741, which this TypeScript reports as TS2345 for an argument)
	defineFlags({ adapters: [] });
	// @ts-expect-error TS2339 — no owner hooks on Flags (#89)
	flags.persist(e.request);
	// @ts-expect-error TS2339 — the owner handle is opaque (#89)
	flags.owner.persist(e.request);
	// @ts-expect-error TS2345 — an adapter with no capability (#100)
	defineAdapter({ name: 'x' });
	// @ts-expect-error TS2322 — a forced variant of another instance
	await flags.qaLink(e, { set: [otherFlag.force('on')] });
	// @ts-expect-error TS2345 — not a variant
	hero.force('blue');
	// @ts-expect-error TS2769 — identity is 'browser' or 'user'; no overload matches
	flags.flag('w', 10, { identity: 'device' });
	// @ts-expect-error TS2322 — a 'browser' layer's member cannot be 'user' (#115)
	home.experiment('u', { variants: { c: 1, t: 1 }, lanes: [70, 80], identity: 'user' });
	// @ts-expect-error TS2322 — 'stored' is gone; 'active' includes hashed arms (#109)
	await flags.track(e, 'buy', { assignments: 'stored' });
	// @ts-expect-error TS2345 — a layer member needs `lanes` (#94)
	home.experiment('y', { variants: { a: 50, b: 50 } });
	// @ts-expect-error TS2769 — a schedule is a time (ISO or ms), not a Date object; no overload matches
	flags.flag('z', 10, { schedule: { start: new Date() } });
}
