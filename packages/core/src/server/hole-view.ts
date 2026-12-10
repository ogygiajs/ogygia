/**
 * WHOM A HOLE'S ANSWER IS FOR. A hole is rendered for its visitor, unless its capability carries a
 * signed shared lifetime (`smax`: a preset's `public: 'same-for-every-visitor'` with `sMaxAge`).
 * That one fact decides everything the endpoint does with it: which session its signature is sealed
 * to (none), which request its render sees (a logged-out stranger's), whether it may be kept, and
 * the `cache-control` it answers with.
 *
 * A public hole's promise is not trusted. Its render gets a request with no cookies, no personal
 * headers, empty `locals`, no client address and a `fetch` that is not Kit's (it reaches other
 * servers only, with no credentials), and each attempt to
 * read one is noted in the render's read set (plugin/reads.ts). A render that asked for any of it,
 * or for its page, is answered `no-store` and said.
 *
 * What this cannot see: state the app keeps outside the request (a module variable, its own
 * `AsyncLocalStorage`).
 *
 * @packageDocumentation
 */
import type { RequestEvent } from '@sveltejs/kit';
import { decisions, say, type Decisions } from '@ogygia/machine';
import { facts_of, note_per_visitor } from '../plugin/facts.ts';
import { is_personal_header } from '../plugin/reads.ts';
import { KitRequestStore } from './kit-request-store.ts';
import { cut_render } from './personal-response.ts';
import { warn } from '../messages/server.ts';

/** The headers of a visitor's request a stranger's request keeps: how to deliver, not who asks. */
const DELIVERY_HEADERS: readonly string[] = [
	'host',
	'accept',
	'accept-encoding',
	'sec-fetch-site',
	'sec-fetch-mode',
	'sec-fetch-dest'
];

const strangers = new WeakSet<Request>();

/** Is `request` the stranger's a public hole renders with? */
export function is_stranger(request: Request): boolean {
	return strangers.has(request);
}

/** `OGYGIA_PUBLIC_CACHE=off` in the server's environment: every public hole answers as a hole that
 *  never asked to be public, and nothing of it is kept. Read per request, so no deploy is needed. */
export function public_cache_off(): boolean {
	return typeof process !== 'undefined' && process.env?.OGYGIA_PUBLIC_CACHE === 'off';
}

/** What decides a hole's `cache-control`. */
export interface HoleCacheInputs {
	/** it was asked through `&renew=1`: the answer belongs to an address being left behind */
	renewed: boolean;
	/** the capability carries a shared lifetime */
	shared: boolean;
	/** the capability carries a browser lifetime (`maxAge`) */
	browser: boolean;
	/** a shared render asked for something that is one visitor's */
	leaked: boolean;
	/** the kill switch */
	off: boolean;
}

/** A hole's `cache-control`, from its signed lifetimes and how this answer came out. */
export const HOLE_CACHE: Decisions<HoleCacheInputs, 'no-store' | 'private' | 'public'> = decisions<
	HoleCacheInputs,
	'no-store' | 'private' | 'public'
>({
	name: 'hole cache-control',
	inputs: {
		renewed: [false, true],
		shared: [false, true],
		browser: [false, true],
		leaked: [false, true],
		off: [false, true]
	},
	decide: (i) => {
		if (i.renewed || (i.shared && i.leaked)) return 'no-store';
		if (i.shared && !i.off) return 'public';
		return i.browser ? 'private' : 'no-store';
	}
});

/** The request a hole renders with, and what its render did with it. */
export interface HoleView {
	/** the visitor's event, or the stranger's */
	readonly event: RequestEvent;
	/** runs `work` as that request: `getRequestEvent()` inside it answers `event` */
	run<T>(work: () => T): T;
	/** the first thing a public render asked for that is one visitor's, or null */
	leaked(): string | null;
}

/** The view of a hole for its visitor: the request as it came. */
function visitor_view(event: RequestEvent): HoleView {
	return { event, run: (work) => work(), leaked: () => null };
}

/** The view of a public hole: a logged-out stranger's request, made from the visitor's. */
function stranger_view(event: RequestEvent): HoleView {
	const stranger = stranger_event(event);
	return {
		event: stranger,
		run: (work) => KitRequestStore.run_apart(stranger, work),
		leaked() {
			const facts = facts_of(stranger.request);
			// (a render cut short in there is the visitor's answer cut short)
			cut_render(facts_of(event.request), facts.cut);
			return facts.reads.perVisitor ?? (facts.reads.pageData ? 'page.data' : null);
		}
	};
}

export function hole_view(shared: boolean, event: RequestEvent): HoleView {
	return shared ? stranger_view(event) : visitor_view(event);
}

const said = say();

/** A public hole asked for one visitor's data: said once per region and input. */
export function say_public_leak(region: string, read: string): void {
	said.once(`${region} ${read}`, () => warn('public_hole_read_visitor', { region, read }));
}

function stranger_event(event: RequestEvent): RequestEvent {
	const headers = new Headers();
	for (const name of DELIVERY_HEADERS) {
		const value = Headers.prototype.get.call(event.request.headers, name);
		if (value !== null) headers.set(name, value);
	}
	const request = new Request(event.request.url, { method: event.request.method, headers });
	strangers.add(request);
	const asked = (what: string): void => note_per_visitor(request, what);

	const get = request.headers.get.bind(request.headers);
	const has = request.headers.has.bind(request.headers);
	request.headers.get = (name: string) => {
		if (is_personal_header(name)) asked(`header:${name.toLowerCase()}`);
		return get(name);
	};
	request.headers.has = (name: string) => {
		if (is_personal_header(name)) asked(`header:${name.toLowerCase()}`);
		return has(name);
	};

	const cookies: RequestEvent['cookies'] = {
		get: (name) => (asked(`cookie:${name}`), undefined),
		getAll: () => (asked('cookies.getAll'), []),
		set: (name) => asked(`cookies.set:${name}`),
		delete: (name) => asked(`cookies.delete:${name}`),
		serialize: (name) => (asked(`cookies.serialize:${name}`), '')
	};

	// (what the render itself puts there it may read back)
	const locals = new Proxy({} as Record<string, unknown>, {
		get(target, prop) {
			if (typeof prop === 'string' && prop !== 'then' && !(prop in target)) asked(`locals.${prop}`);
			return Reflect.get(target, prop);
		},
		has(target, prop) {
			if (typeof prop === 'string' && !(prop in target)) asked(`locals.${prop}`);
			return Reflect.has(target, prop);
		},
		ownKeys(target) {
			asked('locals');
			return Reflect.ownKeys(target);
		}
	}) as App.Locals;

	// The platform's fetch, never `event.fetch`: Kit's runs the app's `handleFetch` with the
	// VISITOR's event, which adds their credentials back. The app's own origin is only reachable
	// through it, so a request there is not made.
	const anonymous_fetch: RequestEvent['fetch'] = async (input, init) => {
		const target = new URL(input instanceof Request ? input.url : input, event.url);
		if (target.origin === event.url.origin) {
			asked('fetch:own-origin');
			return new Response(null, { status: 403 });
		}
		// oxlint-disable-next-line ogygia/ports -- a server render's fetch to another server, as the app's own would be
		return fetch(input instanceof Request ? input : target, { ...init, credentials: 'omit' });
	};

	return {
		...event,
		request,
		cookies,
		locals,
		fetch: anonymous_fetch,
		getClientAddress: () => (asked('client-address'), ''),
		platform: stranger_platform(event.platform, asked),
		setHeaders: () => {}
	};
}

/** Of `platform`, only the app's bindings and the hand-off for work past the response. */
function stranger_platform(
	platform: RequestEvent['platform'],
	asked: (what: string) => void
): RequestEvent['platform'] {
	if (!platform || typeof platform !== 'object') return platform;
	const view = (target: object, shared: ReadonlySet<string>, path: string): object =>
		new Proxy(target, {
			get(t, prop) {
				if (typeof prop !== 'string') return Reflect.get(t, prop, t);
				if (prop === 'context' || prop === 'ctx') {
					const inner = Reflect.get(t, prop, t) as unknown;
					return inner && typeof inner === 'object'
						? view(inner, SHARED_CONTEXT, `${path}.${prop}`)
						: inner;
				}
				if (!shared.has(prop)) {
					if (prop !== 'then') asked(`${path}.${prop}`);
					return undefined;
				}
				const value = Reflect.get(t, prop, t) as unknown;
				return typeof value === 'function' ? value.bind(t) : value;
			}
		});
	return view(platform, SHARED_PLATFORM, 'platform') as RequestEvent['platform'];
}

const SHARED_PLATFORM: ReadonlySet<string> = new Set(['env', 'caches']);
const SHARED_CONTEXT: ReadonlySet<string> = new Set(['waitUntil', 'passThroughOnException']);
