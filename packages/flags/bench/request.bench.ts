// The per-request work of flags, through core's own handle with the instance as its vary owner, as
// an app runs it. A page reads a dozen members (pure hashed flags, a layer's experiments, a rule
// over a trait, a config adapter's switch, a vendor's sticky experiments kept in og-a, a payload, a
// pick and a CMS assignment made by two blocks); the answer persists og-a and lists the decisions
// in a header; the view counts one exposure per member into a tracking sink and the sample-ratio
// check. Then: the store walk's recompute of a cached page's varies, a conversion tracked with the
// visitor's assignments, a QA visitor's forced request with its explain and QA link, a federation
// hop's forward chain answered from its carried varies, and an app's members declared as its
// modules do at load.
//
// Visitors are a deterministic crowd: half come back with a signed og-a, every eighth is signed in,
// every fourth is on the paid plan, every sixteenth opened a shared link with a stale `?og-exp`.
// The vendor answers in the same tick (no network).
import { bench } from '@bench/heisenbench/bench';
import type { RequestEvent } from '@sveltejs/kit';
import { handle, READ } from '@ogygia/core/server';
import { carried, defineAdapter, defineFlags, overrides, stored } from '../src/index.ts';
import { instance_of } from '../src/instance.ts';
import { ofrep } from '../src/ofrep.ts';
import { openfeature, type OpenFeatureClientLike } from '../src/openfeature.ts';
import { sign_qa } from '../src/overrides.ts';
import { encode, week_of } from '../src/stored.ts';
import type { Answers, FlagEvent, Query, StandardSchemaV1 } from '../src/types.ts';

const SECRET = 'bench-secret';
const NOW = Date.UTC(2027, 0, 20, 12);

/** A schema that takes any string. */
const text: StandardSchemaV1<unknown, string> = {
	'~standard': {
		version: 1,
		vendor: 'bench',
		validate: (v) => (typeof v === 'string' ? { value: v } : { issues: [{ message: 'a string' }] })
	}
};
/** A payload schema: an object with a `title`. */
const banner: StandardSchemaV1<unknown, { title: string }> = {
	'~standard': {
		version: 1,
		vendor: 'bench',
		validate: (v) =>
			typeof (v as { title?: unknown })?.title === 'string'
				? { value: v as { title: string } }
				: { issues: [{ message: 'a banner' }] }
	}
};

/** The names a remote vendor decides (so they are kept by record in og-a). */
const VENDOR = ['checkout-flow', 'pricing-copy', 'promo-banner'];

const VISITOR = new WeakMap<Request, { sub?: string; vid?: string; vary?: object } | undefined>();

/** One app's flags: the built-ins, a config switch, a remote vendor, a context adapter, a record
 *  step and a tracking sink. `qa`: who may force variants (default: the dev server only). */
function app_of(qa?: (event: RequestEvent) => boolean) {
	let sent = 0;
	const config = defineAdapter({
		name: 'config',
		decide: {
			local: true,
			request: false,
			needs: 'none',
			handles: ['maintenance'],
			run: (): Answers => ({ maintenance: false })
		}
	});
	const vendor = defineAdapter({
		name: 'vendor',
		cookies: ['vendor-uid'],
		when: (event) => !event.url.pathname.startsWith('/api/'),
		decide: {
			handles: VENDOR,
			run: async (queries: readonly Query[], ctx, io) => {
				const uid = io.cookie('vendor-uid') ?? ctx.identity.key.browser;
				const session = await io.once('vendor-session', async () => uid.length);
				const out: Record<string, unknown> = {};
				for (const q of queries) {
					const at = (uid.charCodeAt(uid.length - 1) + session) % q.variants.length;
					out[q.name] =
						q.name === 'promo-banner'
							? { variant: q.variants[at]!, value: { title: `t-${at}` }, reason: 'split' }
							: q.variants[at]!;
				}
				return out as Answers;
			}
		}
	});
	const profile = defineAdapter<{ segment: string; plan: string }>({
		name: 'profile',
		when: () => true,
		context: {
			provides: ['segment'],
			run: (identity) => ({ segment: identity.sub ? 'member' : 'guest' })
		}
	});
	const recorder = defineAdapter({
		name: 'recorder',
		cookies: ['og-x'],
		record: {
			run: (d, io) => {
				if (d.by === 'adapter' && io.cookie('og-x') !== d.variant)
					io.setCookie('og-x', d.variant, { maxAge: 3600 });
			}
		}
	});
	const sink = defineAdapter({
		name: 'sink',
		track: {
			batch: { max: 50, ms: 60_000 },
			send: (events: readonly FlagEvent[]) => {
				sent += events.length;
				return Promise.resolve();
			}
		}
	});
	const flags = defineFlags({
		id: 'main',
		traits: { segment: text, plan: { from: { cookie: 'plan' }, schema: text } },
		adapters: [
			overrides({ secret: SECRET, as: true, ...(qa ? { allow: qa } : {}) }),
			carried(),
			config,
			vendor,
			profile,
			recorder,
			sink,
			stored({ secret: SECRET })
		],
		holdout: { pct: 5 },
		header: 'x-flags',
		metrics: () => {},
		checks: { sampleRatio: { min: 16, p: 0.001 } }
	});
	const home = flags.layer('home', { lanes: 100, holdout: { pct: 2 } });
	const m = {
		hero: home.experiment('hero', {
			variants: { control: 50, bold: 25, quiz: 25 },
			lanes: [0, 40],
			metrics: ['signup']
		}),
		rail: home.experiment('rail', {
			variants: { off: 50, on: 50 },
			lanes: [40, 70],
			traffic: 80,
			schedule: { start: NOW - 86_400_000, end: NOW + 30 * 86_400_000 }
		}),
		maintenance: flags.flag('maintenance'),
		search: flags.flag('new-search', 50, { sticky: true }),
		vip: flags.flag('vip-banner', (c) => (c.traits.plan === 'paid' ? true : undefined)),
		layout: flags.flag(
			'layout',
			{ grid: 60, list: 40 },
			{ rule: (c) => (c.traits.segment === 'member' ? 'grid' : undefined) }
		),
		mine: flags.flag('mine', { a: 50, b: 50 }, { identity: 'user' }),
		checkout: flags.experiment('checkout-flow', { variants: { one: 50, two: 50 } }),
		pricing: flags.flag('pricing-copy', { plain: 50, bold: 50 }),
		promo: flags.flag(
			'promo-banner',
			{ none: 50, sale: 50 },
			{ value: banner, fallback: { title: 'none' } }
		)
	};
	const inst = instance_of(flags);
	// the members module the Vite plugin makes: one declaring module, already evaluated
	inst.set_members_loader(async () => ({ modules: { 'src/lib/flags.ts': async () => ({}) } }));
	const h = handle({
		vary: { owners: [flags.owner] },
		visitor: (event) => VISITOR.get(event.request)
	});
	return { flags, m, inst, h, sent: () => sent };
}
type App = ReturnType<typeof app_of>;

/** The CMS block's assignment, made per render from the entry it came with. */
function cms_of(app: App) {
	return app.flags.assignment({
		name: 'cms:hero-copy',
		variants: [
			{ id: 'a', weight: 50 },
			{ id: 'b', weight: 50 }
		]
	});
}

/** The og-a a returning visitor brings: a vendor's sticky experiment and an assignment. */
function og_a_of(i: number): string {
	const week = week_of(NOW);
	return encode(
		[
			{ name: 'checkout-flow', variant: i % 4 ? 'one' : 'two', revision: 0, week },
			{ name: 'cms:hero-copy', variant: 'b', revision: 0, week: week - 1 }
		],
		SECRET
	);
}

/** Visitor `i`'s request and event, as Kit hands them to the handle. */
function visit(
	i: number,
	o: { path?: string; cookies?: Record<string, string>; headers?: Record<string, string> } = {}
): { event: RequestEvent; request: Request } {
	const path = o.path ?? (i % 16 === 5 ? '/?og-exp=hero:bold' : '/');
	const cookies: Record<string, string> = { 'og-vid': `vid-${String(i).padStart(10, '0')}` };
	if (i % 2 === 0) cookies['og-a'] = og_a_of(i);
	if (i % 4 === 1) cookies.plan = 'paid';
	if (i % 3 === 0) cookies['vendor-uid'] = `u${i}`;
	Object.assign(cookies, o.cookies);
	const headers = new Headers({
		accept: 'text/html',
		'sec-fetch-mode': 'navigate',
		cookie: Object.entries(cookies)
			.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
			.join('; '),
		...o.headers
	});
	const url = new URL(`https://example.com${path}`);
	const request = new Request(url, { headers });
	VISITOR.set(request, i % 8 === 3 ? { sub: `user-${i}` } : undefined);
	const event = {
		request,
		url,
		params: {},
		route: { id: url.pathname },
		locals: {},
		platform: undefined,
		isDataRequest: false,
		isSubRequest: false,
		isRemoteRequest: false,
		cookies: {
			get: (name: string) => cookies[name],
			getAll: () => Object.entries(cookies).map(([name, value]) => ({ name, value })),
			set: () => {},
			delete: () => {},
			serialize: () => ''
		},
		fetch,
		getClientAddress: () => '127.0.0.1',
		setHeaders: () => {}
	};
	return { event: event as unknown as RequestEvent, request };
}

/** Serves `event` through the app's handle with `render` as the page, read to its end (the view). */
async function serve(
	app: { h: App['h'] },
	event: RequestEvent,
	render: () => Promise<number>
): Promise<number> {
	const res = await app.h({
		event,
		resolve: async () => {
			const n = await render();
			return new Response(`<p>${n}</p>`, {
				headers: { 'content-type': 'text/html', 'cache-control': 'public, s-maxage=600' }
			});
		}
	});
	return (await res.text()).length + res.headers.getSetCookie().length;
}

/** The page's render: every member read, two of them one by one, an assignment made by two blocks. */
async function render_page(app: App, event: RequestEvent): Promise<number> {
	const { flags, m } = app;
	const v = await flags.read(event, {
		...m,
		promo: m.promo.withValue,
		layoutClass: m.layout.pick({ grid: 'g', list: 'l' }),
		cms: cms_of(app)
	});
	const again = await flags.decisions(event, { cms: cms_of(app), hero: m.hero });
	// a component reads a member, its pick, its payload and an assignment on their own
	const read = (x: object) => (x as { [READ](e: object): Promise<unknown> })[READ](event);
	const one = [
		await read(m.maintenance),
		await read(m.layout.pick({ grid: 'g', list: 'l' })),
		await read(m.promo.withValue),
		await read(cms_of(app))
	];
	return Object.keys(v).length + again.hero.variant.length + one.length;
}

const crowd = (n: number, from = 0) => Array.from({ length: n }, (_, i) => from + i);

bench(
	'flags request: a page reading twelve members through the handle, per visitor',
	async ({ app, visitors }) => {
		let n = 0;
		for (const i of visitors) {
			const { event } = visit(i);
			n += await serve(app, event, () => render_page(app, event));
		}
		return n + app.sent();
	},
	{
		setup: () => ({ app: app_of(), visitors: crowd(40) }),
		scale: (_ctx, k) => ({ app: app_of(), visitors: crowd(40 * k) })
	}
);

/** Every vary a cached copy of the page was keyed by (the store walk recomputes each). */
function varies_of(app: App): string[] {
	const p = app.inst.prefix;
	return [
		...Object.values(app.m).map((x) => (x as { vary: string }).vary),
		`${p}promo-banner~v`,
		`${p}cms:hero-copy`
	];
}

bench(
	'flags store walk: a cached page recomputes its varies for each visitor before the render',
	async ({ app, visitors, varies }) => {
		let n = 0;
		for (const i of visitors) {
			const { event, request } = visit(i, { path: '/' });
			n += await serve(app, event, async () => {
				let k = 0;
				for (const vary of varies)
					k += (await app.inst.owner.recompute!(request, vary))?.length ?? 0;
				// a refresh render's inputs for a stored member, and an edge target's bypass list
				k += Object.keys(
					app.inst.owner.inputs!(`${app.inst.prefix}checkout-flow`, 'two')?.cookies ?? {}
				).length;
				return k + (app.inst.owner.bypass?.length ?? 0);
			});
		}
		return n;
	},
	{
		setup: () => {
			const app = app_of();
			// the CMS block rendered before: its assignment's spec is what a read leaves for the walk
			app.inst.assigned.set('cms:hero-copy', { sticky: true, revision: 0 });
			return { app, visitors: crowd(40, 1), varies: varies_of(app) };
		}
	}
);

bench(
	'flags track: a conversion with the visitor active assignments and two sticky members',
	async ({ app, visitors }) => {
		let n = 0;
		for (const i of visitors) {
			const { event } = visit(i, { path: '/checkout/done' });
			n += await serve(app, event, async () => {
				await app.flags.track(event, 'signup', { value: 1, assignments: 'active' });
				await app.flags.track(event, 'purchase', {
					value: 42,
					props: { plan: 'paid' },
					assignments: [app.m.checkout, cms_of(app)]
				});
				return 2;
			});
		}
		return n + app.sent();
	},
	{ setup: () => ({ app: app_of(), visitors: crowd(40) }) }
);

const QA_HEADER = 'x-qa-team';

bench(
	'flags QA: forced variants by link and by cookie, explained, and a QA link made',
	async ({ app, visitors, cookie }) => {
		let n = 0;
		for (const i of visitors) {
			const path =
				i % 3 === 0
					? '/?og-exp=hero:bold,layout:list&og-as=fresh'
					: i % 3 === 1
						? `/?og-qa=${encodeURIComponent(cookie)}`
						: '/';
			const { event } = visit(i, {
				path,
				headers: { [QA_HEADER]: '1' },
				cookies: i % 3 === 2 ? { 'og-exp': cookie } : {}
			});
			n += await serve(app, event, async () => {
				const k = await render_page(app, event);
				const ex = await app.flags.explain(event, { hero: app.m.hero, cms: cms_of(app) });
				const link = await app.flags.qaLink(event, {
					set: [app.m.hero.force('quiz'), app.m.layout.force('grid')],
					as: { holdout: false },
					ttl: '1h'
				});
				return k + (ex?.hero.trail.length ?? 0) + (link?.search.length ?? 0);
			});
		}
		return n;
	},
	{
		setup: () => ({
			app: app_of((event) => event.request.headers.get(QA_HEADER) === '1'),
			visitors: crowd(30),
			cookie: sign_qa(
				{ e: { hero: 'quiz' }, a: { traits: { plan: 'paid' } }, x: NOW + 3_600_000 },
				SECRET
			)
		})
	}
);

bench(
	'flags hop: a federation peer render answered from the root visitor carried varies',
	async ({ app, visitors }) => {
		let n = 0;
		for (const i of visitors) {
			const { event, request } = visit(i, { path: '/fragment/header' });
			const root = new Request(request.url, { headers: request.headers });
			const p = app.inst.prefix;
			VISITOR.set(root, {
				vid: `vid-${String(i).padStart(10, '0')}`,
				vary: { [`${p}hero`]: 'bold', [`${p}layout`]: 'list', [`${p}checkout-flow`]: 'two' }
			});
			n += await serve(app, event, async () => {
				app.inst.app.linkRequest(request, root, 'forward');
				return render_page(app, event);
			});
			// the root's request (on the shell) ends after its peer's answer
			app.inst.app.requestScope(root).close();
		}
		return n;
	},
	{ setup: () => ({ app: app_of(), visitors: crowd(30) }) }
);

/** The members a mid-size app declares across its modules: `n` groups of a flag, a variant flag
 *  with a payload, an experiment and an assignment, under a namespace and two layers. */
async function declare_app(n: number): Promise<number> {
	const app = app_of();
	const { flags } = app;
	const shop = flags.namespace('shop');
	const lanes = Math.max(100, n * 2);
	const a = flags.layer('a', { lanes, revision: 1 });
	const b = shop.layer('b', { lanes, identity: 'browser' });
	for (let i = 0; i < n; i++) {
		flags.flag(`f-${i}`, (i * 7) % 100, { sticky: i % 2 === 0, description: 'a rollout' });
		shop.flag(
			`v-${i}`,
			{ x: 30, y: 70 },
			{ value: banner, fallback: { title: 'x' }, revision: i % 3, owner: 'web' }
		);
		a.experiment(`e-${i}`, {
			variants: { control: 50, test: 50 },
			lanes: [i * 2, i * 2 + 1],
			schedule: { start: '2027-01-05T09:00Z', end: NOW + 86_400_000 },
			metrics: ['signup'],
			guardrails: ['latency']
		});
		b.flag(`l-${i}`, { off: 50, on: 50 }, { lanes: [i * 2, i * 2 + 2] } as never);
		shop.experiment(`s-${i}`, { variants: { a: 1, b: 1, c: 2 }, traffic: 50, holdout: false });
	}
	const info = await flags.catalog();
	const manifest = flags.edgeManifest();
	return info.length + Object.keys(manifest.flags).length + a.free().length;
}

bench(
	'flags declare: an app defines its flags, makes its handle and declares its members as they grow',
	({ n }) => declare_app(n),
	{ setup: () => ({ n: 10 }), scale: (_ctx, k) => ({ n: 10 * k }) }
);

/** The flags an OFREP endpoint answers: a boolean, a declared string, a variant with a payload,
 *  and one in error (the floor decides it). */
const OFREP_BODY = JSON.stringify({
	flags: [
		{ key: 'of-dark', value: true, reason: 'TARGETING_MATCH', variant: 'on' },
		{ key: 'of-tier', value: 'gold', reason: 'SPLIT' },
		{ key: 'of-card', value: { cols: 3 }, variant: 'wide', reason: 'SPLIT' },
		{ key: 'of-broken', errorCode: 'PARSE_ERROR', reason: 'ERROR' }
	]
});

/** An app's own OpenFeature client, answering from memory in the same tick. */
function client_of(): OpenFeatureClientLike {
	return {
		getBooleanDetails: async (key, fallback, ctx) => ({
			value: key === 'ofc-beta' ? String(ctx?.targetingKey ?? '').length % 2 === 0 : fallback,
			reason: 'TARGETING_MATCH'
		}),
		getStringDetails: async (key, fallback) =>
			key === 'ofc-plan'
				? { value: 'pro', variant: 'pro', reason: 'SPLIT' }
				: { value: fallback, reason: 'DEFAULT' },
		getObjectDetails: async (key) => ({ value: { key }, reason: 'STATIC' }),
		track: () => {}
	};
}

/** An app whose flags two vendors decide: an OFREP endpoint (one bulk POST per chain, answered by
 *  a stand-in fetch) and an OpenFeature client, with values and track forwarded. */
function vendors_app() {
	const fetch_ = (async () =>
		new Response(OFREP_BODY, {
			headers: { 'content-type': 'application/json', etag: '"v1"' }
		})) as typeof fetch;
	const flags = defineFlags({
		id: 'vendors',
		adapters: [
			ofrep({
				url: 'https://flags.example.com/',
				handles: { prefix: 'of-' },
				headers: { authorization: 'Bearer x' },
				fetch: fetch_
			}),
			openfeature(client_of(), { handles: { prefix: 'ofc-' }, values: true, track: true }),
			stored({ secret: SECRET })
		]
	});
	const m = {
		dark: flags.flag('of-dark'),
		tier: flags.flag('of-tier', { basic: 50, gold: 50 }),
		card: flags.flag('of-card', { narrow: 50, wide: 50 }),
		broken: flags.flag('of-broken', { a: 50, b: 50 }),
		beta: flags.flag('ofc-beta'),
		plan: flags.flag('ofc-plan', { free: 50, pro: 50 }),
		layout: flags.flag('ofc-layout', { list: 50, grid: 50 })
	};
	instance_of(flags).set_members_loader(async () => ({ modules: {} }));
	const h = handle({ vary: { owners: [flags.owner] } });
	return { flags, m, h };
}

bench(
	'flags vendors: a page decided by an OFREP endpoint and an OpenFeature client, per visitor',
	async ({ app, visitors }) => {
		let n = 0;
		for (const i of visitors) {
			const { event } = visit(i, { path: '/' });
			n += await serve(app, event, async () => {
				const v = await app.flags.read(event, app.m);
				if (i % 4 === 0) await app.flags.track(event, 'signup', { value: 1 });
				return Object.keys(v).length;
			});
		}
		return n;
	},
	{
		setup: () => ({ app: vendors_app(), visitors: crowd(40) }),
		scale: (_ctx, k) => ({ app: vendors_app(), visitors: crowd(40 * k) })
	}
);
