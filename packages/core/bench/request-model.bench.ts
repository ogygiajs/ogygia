// The request model on the request path: a handle made with `vary`, `visitor`, `vid` and a page
// store (`ogygia.handle({ … })`), and the requests it answers. Each request passes the owner
// registry (which vary is keyed, its carrier, whether the request is credentialed, the listed
// query), the reads its render made (a listed cookie and header, a plugin owner's vary, the
// visitor, the browser id, a hole minted on the page), then the answer path once: the owners'
// persist lines and headers, the verdict (`cache-control`, `Vary`, the RFC 9213 fields, `og-vary`),
// and the view its owners are told at the request scope's end. Then what a page store asks of the
// owners as it refreshes pages, the edge hits a CDN log hands the view ingest (walked in the page
// store, recomputed by the owners), and the handle made again, as a dev reload makes it.
//
// A shop's catalogue: 40 requests a round (documents, router answers, prefetches, a federated
// fragment), cookies as a browser sends them (the browser id, a session, analytics, a currency),
// one plugin owner keying a hero experiment on the browser id (a program an edge runs) and on a
// header, and a page store whose banner owner reads the same value for everyone.
import { bench } from '@bench/heisenbench/bench';
import type { RequestEvent } from '@sveltejs/kit';
import { handle, readable, READ, visitor } from '../src/hooks.ts';
import { stream_note } from '../src/internal-server.ts';
import { edgeKey } from '../src/internal-edge-key.ts';
import { facts_of } from '../src/plugin/facts.ts';
import type { PostrenderPlugin, ServerApp } from '../src/plugin/index.ts';
import { current_registry, ownerHandle } from '../src/plugin/owners.ts';
import type { Carrier, EdgeHit, VaryEntry, VaryOwner } from '../src/plugin/vary.ts';
import { app_stores } from '../src/server/app-stores.ts';
import { KitRequestStore } from '../src/server/kit-request-store.ts';
import { mint_region_capability, mint_server_region } from '../src/server/region-endpoint.ts';
import { region_sign } from '../src/server/hmac.ts';
import { signing_key } from '../src/server/signing-key.ts';
import { islands_endpoint } from '../src/server/endpoint.ts';
import { set_server_regions } from '../test/_stubs/server.server-manifest.ts';
import { answer as answer_now, DEFAULT_VID } from '../src/server/request-model.ts';
import { vary_key } from '../src/server/vary-key.ts';
import { source_hash } from '../src/server/vary-member.ts';
import { memory_backend } from '../src/server/vary-memory.ts';
import {
	note_fragment,
	note_seen,
	PAGE_STORE_NAME,
	seen_field,
	seen_names
} from '../src/server/view.ts';

const HOST = 'shop.example.com';
const VID = 'b1c2d3e4f5a6b7c8d9e0';
const SEGMENTS = ['control', 'wide', 'tall'];
const CAN_CHANGE_AT = Date.now() + 3_600_000;
const SECRET = 'a bench secret, thirty-two bytes long';
const MINT = { days: 30, requires: { cookie: 'consent', value: 'yes' } } as const;

/** The experiment's carrier: a bucket program over the browser id an edge mints, then the header. */
const EXP_CARRIER: Carrier = {
	edge: [
		{
			pure: { kind: 'bucket', salt: 'hero', split: [50, 25, 25] },
			key: { cookie: 'og-vid', mint: { days: 30 } }
		},
		{ header: 'x-seg' }
	]
};

/** What the bench's owner was wired with, and what it was told. */
interface OwnerState {
	app: ServerApp<unknown> | null;
	owner: VaryOwner | null;
	exposures: number;
}

/** A plugin owner keying `exp:<name>` on the `x-seg` header: it persists a first visit record, adds
 *  a Server-Timing field, keeps views, and can make the inputs of each value. */
function experiment_owner(state: OwnerState): VaryOwner {
	const owner: VaryOwner = {
		prefix: 'exp:',
		cookies: ['og-a', 'og-ov*'],
		bypass: ['og-ov'],
		recompute: (request) => Headers.prototype.get.call(request.headers, 'x-seg') ?? 'control',
		carrier: () => EXP_CARRIER,
		changesAt: () => CAN_CHANGE_AT,
		inputs: (_name, value) => ({ headers: { 'x-seg': value } }),
		persist: (request) =>
			(Headers.prototype.get.call(request.headers, 'cookie') ?? '').includes('og-a=')
				? []
				: [
						{
							name: 'og-a',
							value: '1',
							maxAge: 86_400,
							httpOnly: true,
							sameSite: 'lax',
							path: '/products.html',
							why: 'first_visit_record'
						}
					],
		headers: (_request, varies) => ({ 'server-timing': `exp;desc="${varies.size}"` }),
		viewed: (_view, varies) => {
			state.exposures += varies.size;
		},
		wire(app) {
			state.app = app;
		}
	};
	state.owner = owner;
	return owner;
}

/** The page store as the handle takes it: a plugin that brings an owner whose value is the same
 *  for every request at one time (a scheduled banner). */
function page_store(): PostrenderPlugin {
	return {
		name: 'page-store',
		owners: [
			{
				prefix: 'banner:',
				recompute: () => 'winter',
				carrier: () => ({ same: true }),
				changesAt: () => CAN_CHANGE_AT
			}
		]
	};
}

type Shape =
	| 'keyed'
	| 'visitor'
	| 'first'
	| 'withdrawn'
	| 'credentialed'
	| 'prefetch'
	| 'answer'
	| 'granted'
	| 'proved'
	| 'plain'
	| 'fragment';
const SHAPES: readonly Shape[] = [
	'keyed',
	'visitor',
	'first',
	'withdrawn',
	'credentialed',
	'prefetch',
	'answer',
	'granted',
	'proved',
	'plain',
	'fragment'
];

/** A browser's cookie header for a request of `shape`. */
function cookie_of(shape: Shape, i: number): string {
	const parts = ['_ga=GA1.2.3456', 'currency=EUR'];
	if (shape !== 'first' && shape !== 'plain') parts.push(`og-vid=${VID}${i % 10}`);
	if (shape !== 'withdrawn') parts.push('consent=yes');
	if (shape === 'visitor') parts.push(`session=s${i}`);
	if (shape === 'credentialed') parts.push('cart=abc');
	if (shape !== 'first') parts.push('og-a=1');
	return parts.join('; ');
}

const path_of = (i: number) => `/products/${i % 12}`;
const segment_of = (i: number) => SEGMENTS[i % SEGMENTS.length]!;

/** A Kit event for a request of `shape`, its cookies read from its header as Kit reads them. */
function event_of(shape: Shape, i: number): RequestEvent {
	const query = shape === 'keyed' ? '?sort=price&page=2' : shape === 'answer' ? '?utm=mail' : '';
	const url = new URL(`https://${HOST}${path_of(i)}${query}`);
	const headers: Record<string, string> = {
		accept: 'text/html',
		'accept-language': i % 2 ? 'de' : 'en',
		cookie: cookie_of(shape, i),
		'x-seg': segment_of(i),
		'x-ogygia-view': `view-${i}-abcdefgh`
	};
	if (shape === 'credentialed') headers.authorization = 'Bearer t';
	if (shape === 'prefetch') headers['sec-purpose'] = 'prefetch';
	if (shape === 'answer') headers['x-ogygia-spa'] = '1';
	const request = new Request(url, { headers });
	const jar = new Map(
		headers.cookie!.split('; ').map((part) => part.split('=') as [string, string])
	);
	return {
		url,
		request,
		getClientAddress: () => '203.0.113.7',
		cookies: {
			get: (name: string) => jar.get(name),
			getAll: () => [...jar].map(([name, value]) => ({ name, value })),
			set() {},
			delete() {},
			serialize: () => ''
		},
		route: { id: '/products/[id]' },
		params: { id: String(i % 12) },
		isDataRequest: false,
		isSubRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {}
	} as unknown as RequestEvent;
}

const GRANT = {
	sMaxage: 600,
	swr: 60,
	sie: 300,
	until: CAN_CHANGE_AT,
	headers: { 'cdn-cache-control': 'max-age=600' },
	tags: ['og.v.hero']
};

/** What a page of `shape` reads while it renders, as its loads and the page store read it. */
function render(shape: Shape, event: RequestEvent, i: number, state: OwnerState): void {
	const app = state.app!;
	const request = event.request;
	const facts = facts_of(request);
	// the page store watches the request's reads as it starts, and asks before it looks a page up
	app.observeReads(event);
	app.credentialed(request);
	app.listedQuery(event.url);
	app.vary(request, 'banner:top', 'winter');
	if (shape === 'granted') {
		facts.grant = GRANT;
		facts.edgeTarget = true;
		return;
	}
	app.vary(request, 'exp:hero', segment_of(i));
	if (shape === 'proved') {
		// an edge in front keyed it on the experiment, over a proved connection
		facts.grant = GRANT;
		facts.edgeTarget = true;
		facts.edgeProof = true;
		facts.edge = {
			varies: new Map([['exp:hero', segment_of(i)]]),
			sources: new Map([['exp:hero', source_hash('exp:hero', EXP_CARRIER, MINT)]]),
			resource: path_of(i)
		};
		return;
	}
	event.cookies.get('currency'); // listed: keyed on its value
	request.headers.get('accept-language'); // listed: keyed on its value
	// a hole on the page, minted after the reads: its capability names the varies the page read
	KitRequestStore.run(event, () => mint_region_capability('cards', ''));
	if (shape === 'fragment') note_fragment(request, path_of(i));
	if (shape === 'visitor') visitor(event);
	if (shape === 'first' || shape === 'withdrawn') app.browserId(request);
	if (shape === 'credentialed') event.cookies.get('_ga'); // inert: said once
	if (shape === 'keyed') app.persisted(request);
}

const headers_of = (shape: Shape): Record<string, string> =>
	shape === 'granted' || shape === 'proved'
		? { 'content-type': 'text/html', vary: 'Cookie, Accept-Encoding' }
		: {
				'content-type': 'text/html',
				'cache-control': 'public, max-age=60, s-maxage=600',
				'surrogate-control': 'max-age=600, stale-if-error=60'
			};

interface Served {
	serve: ReturnType<typeof handle>;
	state: OwnerState;
	events: RequestEvent[];
	shapes: Shape[];
}

function served(n: number): Served {
	const state: OwnerState = { app: null, owner: null, exposures: 0 };
	const serve = handle({
		secret: SECRET,
		vary: {
			cookies: ['currency'],
			headers: ['accept-language'],
			query: ['sort', 'page'],
			inert: ['_ga*', 'consent'],
			owners: [ownerHandle(experiment_owner(state))]
		},
		// (the session cookie, or an older one whose name carries its version)
		visitor: (event) => {
			const session =
				event.cookies.get('session') ??
				event.cookies.getAll().find((c) => c.name.startsWith('session_'))?.value;
			return session === undefined ? null : { sub: session };
		},
		vid: MINT,
		postrender: page_store()
	});
	const shapes = Array.from({ length: n }, (_, i) => SHAPES[i % SHAPES.length]!);
	return { serve, state, events: shapes.map((shape, i) => event_of(shape, i)), shapes };
}

const quiet = async <T>(work: () => Promise<T>): Promise<T> => {
	const warn = console.warn;
	console.warn = () => {};
	try {
		return await work();
	} finally {
		console.warn = warn;
	}
};

/** Wires the owner: the handle's first request. */
const wire = (s: Served) =>
	s.serve({
		event: event_of('plain', 999),
		resolve: async () => new Response('ok')
	} as never);

bench(
	'request model: 44 catalogue requests through the handle, each answered once (persist, verdict, owner headers, view)',
	({ serve, state, events, shapes, ...s }) =>
		quiet(async () => {
			await wire({ serve, state, events, shapes, ...s });
			const app = state.app!;
			let bytes = 0;
			for (let i = 0; i < events.length; i++) {
				const shape = shapes[i]!;
				const event = events[i]!;
				const response = await serve({
					event,
					resolve: async (seen: RequestEvent) => {
						render(shape, seen, i, state);
						return new Response('<!doctype html><p>ok</p>', { headers: headers_of(shape) });
					}
				} as never);
				// a load that reads the experiment after the answer's public headers left
				if (shape === 'granted') app.vary(event.request, 'exp:late', segment_of(i));
				bytes += (await response.text()).length;
				// a browser id asked for after its answer left
				if (shape === 'plain') app.browserId(event.request);
				for (const [name, value] of response.headers) bytes += name.length + value.length;
			}
			return bytes + state.exposures;
		}),
	{ setup: () => served(44), scale: (_ctx, k) => served(44 * k) }
);

bench(
	'request model: what a page store asks of the app for each page it refreshes (inputs, recompute, lifetimes, edge members, a capability)',
	(s) =>
		quiet(async () => {
			await wire(s);
			const app = s.state.app!;
			let n = 0;
			for (const event of s.events) {
				const request = event.request;
				for (const name of [
					'cookie:currency',
					'header:accept-language',
					'exp:hero',
					'banner:top'
				]) {
					const got = await app.recompute(request, name);
					n += got.value?.length ?? 0;
					n += Object.keys(app.inputs(name, got.value ?? 'x') ?? {}).length;
					n += app.changesAt(name, got.value ?? 'x') === Infinity ? 0 : 1;
					n += app.edgeMember(name)?.member.length ?? 0;
				}
				n += app.inputs('cookie:unlisted', 'x') === undefined ? 1 : 0;
				n += app.requestOrigin(request).id.length;
				n += app.visitor(request) === undefined ? 0 : 1;
				n += app.reads(request).varies.size;
				n += app.eventOf(request) === undefined ? 0 : 1;
				// a federation forward made on its behalf: its own request, linked to this one
				const forward = new Request(`https://peer.example.com${event.url.pathname}`);
				app.linkRequest(forward, request, 'forward', { sub: 'u1', vid: `${VID}x` });
				n += app.browserId(forward)?.length ?? 0;
				n += app.visitor(forward) === undefined ? 0 : 1;
				// a hole the store mints on the page, opened as its request comes back
				const message = (exp: string) => `cards|${event.url.pathname}|${exp}`;
				const cap = app.capability.mint(message);
				const hole = new URL(
					`https://${HOST}/__ogygia__/x?exp=${cap.exp}&sig=${cap.sig}&k=${cap.k}`
				);
				n += app.capability.open({ ...event, url: hole } as RequestEvent, message).ok ? 1 : 0;
				n += app.verify('m', app.sign('m')) ? 1 : 0;
			}
			n += app.building() ? 1 : 0;
			n += app.deny('sig').status;
			app.warn('the page store fell back to rendering');
			n += (await app.stores.evict({ tags: ['og.v.retired'] })).length;
			n += (await app.varyChanged(s.state.owner!, ['exp:hero'])) === undefined ? 1 : 0;
			app.lateState(s.events[0]!.request, s.state.owner!, 'og-a rewritten');
			return n;
		}),
	{ setup: () => served(40) }
);

/** A page store filled with every product page under each segment, and a CDN log of its hits. */
function ingested(n: number) {
	const s = served(1);
	const backend = memory_backend<string>();
	const store = app_stores().open<string>({
		name: PAGE_STORE_NAME,
		backend,
		ttl: () => 600_000
	});
	const now = Date.now();
	const fill: Promise<boolean>[] = [];
	for (let p = 0; p < 12; p++) {
		const resource = { kind: 'page' as const, id: `/products/${p}`, host: HOST };
		const node: VaryEntry<string> = {
			kind: 'node',
			name: 'exp:hero',
			build: 'test',
			host: HOST,
			written: now,
			expires: now + 600_000
		};
		fill.push(
			backend.put(vary_key(resource, []), node, { ttl: 600_000, id: resource.id, tags: [] })
		);
		for (const seg of SEGMENTS) {
			const walk = [['exp:hero', seg]] as const;
			const leaf: VaryEntry<string> = {
				kind: 'leaf',
				varies: walk,
				value: `<p>${p} ${seg}</p>`,
				build: 'test',
				host: HOST,
				read: now,
				written: now,
				expires: now + 600_000
			};
			fill.push(
				backend.put(vary_key(resource, walk), leaf, { ttl: 600_000, id: resource.id, tags: [] })
			);
		}
	}
	const hash = source_hash('exp:hero', EXP_CARRIER, MINT);
	const records: EdgeHit[] = Array.from({ length: n }, (_, i) => ({
		path: path_of(i),
		kind: 'page',
		purpose: i % 7 === 0 ? 'prefetch' : null,
		secPurpose: null,
		status: 200,
		cache: i % 5 === 0 ? 'origin' : i % 4 === 0 ? 'stale' : 'hit',
		truncated: i % 31 === 30,
		// most records carry the key the edge stored under; one names a vary no owner has now
		ogKey:
			i % 3 === 0
				? undefined
				: edgeKey('l', path_of(i), [[i % 29 === 1 ? 'gone:x' : 'exp:hero', segment_of(i)]], [hash]),
		cookies: { 'og-vid': `${VID}${i % 10}` },
		userAgent: 'Mozilla/5.0',
		at: now,
		id: `rid-${i}`,
		host: i % 37 === 0 ? undefined : HOST
	}));
	// the visitors the store answered from its leaves
	const visits = Array.from(
		{ length: 24 },
		(_, i) => new Request(`https://${HOST}${path_of(i)}`, { headers: { 'x-seg': segment_of(i) } })
	);
	return { ...s, store, records, visits, fill: Promise.all(fill) };
}

bench(
	'view ingest: the page store answers 24 visits from its leaves, then a CDN log of 200 edge hits is walked and recomputed',
	(s) =>
		quiet(async () => {
			await s.fill;
			await wire(s);
			let n = 0;
			for (const request of s.visits) {
				const resource = { kind: 'page' as const, id: new URL(request.url).pathname, host: HOST };
				const got = await s.store.get(resource, request, new AbortController().signal);
				n += typeof got === 'object' && 'hit' in got ? 1 : 0;
			}
			return n + (await s.state.app!.views.ingest(s.records, { lost: 3 }));
		}),
	{ setup: () => ingested(200), scale: (_ctx, k) => ingested(200 * k) }
);

bench(
	'hole capability: the seen field of a page that read keyed varies, and its names as the endpoint reads them back',
	({ reads, request }) => {
		const registry = current_registry();
		let n = 0;
		for (let i = 0; i < 50; i++) {
			const field = seen_field(registry, reads);
			const names = seen_names(field);
			note_seen(request, names);
			n += names.length;
		}
		return n;
	},
	{
		setup: () => {
			served(1);
			const reads = new Map<string, string | null>([
				['banner:top', 'winter'],
				['exp:hero', 'wide'],
				['cookie:currency', 'EUR'],
				['header:accept-language', 'de'],
				['cookie:session', null]
			]);
			return { reads, request: new Request(`https://${HOST}/__ogygia__`) };
		}
	}
);

bench(
	'request model: the handle made again, as a dev reload makes it (owners checked, registry installed, the one before closed)',
	({ n }) => {
		let made = 0;
		for (let i = 0; i < n; i++) {
			const state: OwnerState = { app: null, owner: null, exposures: 0 };
			handle({
				vary: {
					cookies: ['currency', 'theme'],
					headers: ['accept-language'],
					query: ['sort'],
					inert: ['_ga*'],
					owners: [ownerHandle(experiment_owner(state))]
				},
				vid: DEFAULT_VID,
				postrender: page_store()
			});
			made++;
		}
		return made;
	},
	{ setup: () => ({ n: 10 }) }
);

bench(
	'answer path: one answer asked again for the same request carries nothing more',
	({ serve, events }) =>
		quiet(async () => {
			let n = 0;
			for (const event of events) {
				const response = await serve({
					event,
					resolve: async () =>
						new Response('ok', { headers: { 'cache-control': 'public, max-age=60' } })
				} as never);
				n += answer_now(event, response) === response ? 1 : 0;
			}
			return n;
		}),
	{ setup: () => served(16) }
);

// A HOLE REQUEST through a handle with a page store: the store is asked first (its `page` stage),
// after the handle has asked whether the hole is sealed to the visitor's session; the hole's view
// is told to its owners at the request scope's end.
const HOLE_ID = 'abcdef012345';
const HoleCards = ($$renderer: { push(s: string): void }, props: { n: number; tag: string }) => {
	$$renderer.push(`<section class="cards" data-tag="${props.tag}">`);
	for (let i = 0; i < props.n; i++) $$renderer.push(`<article><h3>Card ${i}</h3></article>`);
	$$renderer.push('</section>');
};

/** `url` signed by the real HMAC (the stubbed `ogygia:server/sign` the mint goes through signs
 *  nothing). */
function really_signed(url: string): string {
	const u = new URL(url, `https://${HOST}`);
	const p = u.searchParams;
	const claim = {
		id: p.get('id')!,
		payload: p.get('props')!,
		session: '',
		ttl: p.get('ttl') ?? '',
		render: p.get('r') ?? '',
		wakes: p.get('w') ?? ''
	};
	const sig = region_sign(signing_key().secret, islands_endpoint(), Number(p.get('exp')), claim);
	return url.replace(/sig=[^&]*/, `sig=${sig}`);
}

function hole_requests(n: number) {
	const s = served(1);
	// (the table of a built server holding the hole's region: settles once its module is loaded)
	const regions = set_server_regions({ [HOLE_ID]: async () => ({ default: HoleCards }) });
	const urls = Array.from({ length: n }, (_, i) =>
		really_signed(mint_server_region(HOLE_ID, { n: 6, tag: `t${i}` }))
	);
	return { ...s, urls, regions };
}

bench(
	'request model: 20 hole requests through a handle with a page store (sealed asked, the store asked first, the view told)',
	(s) =>
		quiet(async () => {
			await s.regions;
			await wire(s);
			let bytes = 0;
			for (const url of s.urls) {
				const u = new URL(url, `https://${HOST}`);
				const event = {
					url: u,
					request: new Request(u, { headers: { cookie: `og-vid=${VID}0; og-a=1` } }),
					getClientAddress: () => '203.0.113.7',
					cookies: { get: () => undefined, getAll: () => [] },
					route: { id: null },
					params: {},
					isDataRequest: false,
					setHeaders() {},
					platform: undefined,
					locals: {}
				};
				const res = await s.serve({ event, resolve: async () => new Response('page') } as never);
				bytes += (await res.text()).length;
			}
			return bytes;
		}),
	{ setup: () => hole_requests(20) }
);

bench(
	"a router's answers: a readable read per request (a gate, a mounted peer), and a streamed answer noted",
	async ({ events }) => {
		const gate = readable((e) => e.request.headers.get('x-seg') !== 'control');
		let n = 0;
		for (const event of events) {
			if (await gate[READ](event)) n++;
			stream_note(event.request);
			if (n % 5 === 0) stream_note(event.request, 'stream_card');
		}
		return n;
	},
	{ setup: () => ({ events: Array.from({ length: 40 }, (_, i) => event_of('plain', i)) }) }
);
