/**
 * PAGE FACTS — the page a render outside its page belongs to (internal/notes/region-page-context.md).
 *
 * A hole renders in the islands endpoint's request, a region refreshed by a remote `query` /
 * `command` in the remote call's: no page render around them, so no `page.data`. Their page is the
 * same-origin `Referer`, and its data is looked up through Kit itself — the data request Kit's own
 * client makes on a navigation (`<page>/__data.json`). The app's handle chain and the page's server
 * loads run with the visitor's cookies: the facts are the server's, for this visitor, now; nothing
 * the browser could forge or that a cache could have kept from someone else.
 *
 * Cheap by construction: the caller looks up only when a render reads `page.data`, once per request;
 * only the answer's FIRST line is waited for (a streamed promise in the data resolves later, in the
 * background, without holding the render); no regex.
 */
import * as devalue from 'devalue';
import { random, slot, type Scope } from '@ogygia/machine';
import { bug } from 'anumana/code';
import { OgygiaError } from '../messages/core.ts';

/** Marks ogygia's own lookup: the handle answers it without setting up a page render. Its value is
 *  always `1`. */
export const PAGE_FACTS_HEADER = 'x-ogygia-page-facts';

/** The lookup's id (`lookup_opened`), beside `PAGE_FACTS_HEADER`. Only ogygia's handle reads it,
 *  and only on a page-facts data request; an id it did not open finds nothing. */
export const PAGE_LOOKUP_ID_HEADER = 'x-ogygia-page-lookup';

type OpenLookup = { hold: Scope; answering: boolean };

const open_lookups = slot({
	name: 'ogygia.page-lookups',
	version: 1,
	make: () => new Map<string, OpenLookup>()
});

/** A new lookup's id, sent as its `PAGE_LOOKUP_ID_HEADER`. `hold` holds its place: it is closed once
 *  the data request is over for both sides (`lookup_fetched`, `answering_lookup`). */
export function lookup_opened(hold: Scope): string {
	const id = random.uuid();
	const lookups = open_lookups;
	lookups.set(id, { hold, answering: false });
	hold.defer(() => lookups.delete(id));
	return id;
}

/** ogygia's handle answering the data request of the lookup `id`: `work` is its answer, and the
 *  lookup's place is held until it settles. Returns `work`. */
export function answering_lookup<T>(id: string | null, work: T | Promise<T>): Promise<T> {
	const answer = Promise.resolve(work);
	const open = id === null ? undefined : open_lookups.get(id);
	if (open) {
		open.answering = true;
		const done = bug('end_keeps_place') ? () => {} : () => open.hold.close();
		void answer.then(done, done);
	}
	return answer;
}

/** The lookup `id`'s fetch has settled: its place goes back now, unless ogygia's handle is still
 *  answering its data request (Kit's fetch settles at an abort while the page load runs on). */
export function lookup_fetched(id: string): void {
	const open = open_lookups.get(id);
	if (open && !open.answering) open.hold.close();
}
/** The route id and params Kit matched for the looked-up page (the data alone carries neither). */
export const PAGE_FACTS_ROUTE_HEADER = 'x-ogygia-page-route';

export type PageFacts = {
	url: URL;
	params: Record<string, string | undefined>;
	route: { id: string | null };
	data: Record<string, unknown>;
	/** The whole answer the facts were decoded from (its route header and its data line), so equal
	 *  text means equal facts; null when its data streams (what arrives later is not in it). */
	source: string | null;
};

/**
 * Which of the page's server nodes a lookup runs: Kit's own mask for its data request
 * (`x-sveltekit-invalidated`, one character per node of `[...layouts, leaf]`), for the route the
 * page was last seen on. `nodes`: the build's answer for each node (render-page.ts).
 */
export type NodeMask = {
	readonly route: string;
	readonly mask: string;
	readonly nodes: readonly (true | readonly string[] | null)[];
};

const KIT_NODES_PARAM = 'x-sveltekit-invalidated';
const KIT_PARAM_PREFIX = 'x-sveltekit-';

type Decoders = Record<string, (value: unknown) => unknown>;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
type Deferred = { fulfil: (v: unknown) => void; reject: (e: unknown) => void };

/** Kit's data URL for a page, as its client builds it: the data suffix on the path, the page's
 *  search kept but for Kit's own keys (`x-sveltekit-…`), the trailing-slash marker when the path
 *  ends in `/`, and the nodes to run when a `mask` is given. */
export function data_url_of(page: URL, mask?: string): string {
	const u = new URL(page.href);
	u.hash = '';
	for (const key of new Set(u.searchParams.keys()))
		if (key.startsWith(KIT_PARAM_PREFIX)) u.searchParams.delete(key);
	const p = page.pathname;
	u.pathname = p.endsWith('.html')
		? `${p.slice(0, -5)}.html__data.json`
		: `${p.endsWith('/') ? p.slice(0, -1) : p}/__data.json`;
	if (p.endsWith('/')) u.searchParams.append('x-sveltekit-trailing-slash', '1');
	if (mask !== undefined) u.searchParams.append(KIT_NODES_PARAM, mask);
	return u.href;
}

function why_mask_differs(
	plan: NodeMask,
	route: string | null,
	nodes: readonly ({ type?: string } | null)[]
): { differs: string; moved: boolean } | null {
	if (route !== plan.route)
		return { differs: `Kit matched ${route ?? 'no route'}, not ${plan.route}`, moved: true };
	if (nodes.length !== plan.nodes.length)
		return {
			differs: `Kit ran ${nodes.length} nodes for ${plan.route}, the build saw ${plan.nodes.length}`,
			moved: false
		};
	for (let i = 0; i < nodes.length; i++) {
		const asked = plan.mask[i] === '1';
		const node = nodes[i];
		if (!asked ? node?.type !== 'skip' : (node === null) !== (plan.nodes[i] === null))
			return { differs: `node ${i} of ${plan.route} is not what the build saw`, moved: false };
	}
	return null;
}

/**
 * The page's facts, or a reason they are not available (a redirect, an error, a load that threw,
 * not a Kit data answer). `decoders`: the app's `transport` decoders, as Kit's client uses them.
 * `owner`: the request the look-up is for. When it ends, the answer's reader stops. A streamed
 * promise the answer did not bring by its end (it ended, broke, or stopped with the request) is
 * rejected (`page_promise_unresolved`, `why=answer`). `lookup`: the lookup's id, and the signal its
 * data request carries (it aborts when the lookup gives up or its request ends, and Kit aborts the
 * data request's own `event.request.signal` with it).
 */
export async function look_up_page(
	page: URL,
	kit_fetch: Fetch,
	decoders: Decoders,
	owner?: Scope,
	lookup?: { id: string; signal: AbortSignal },
	plan?: NodeMask
): Promise<PageFacts | { miss: string } | { differs: string; moved: boolean }> {
	let res: Response;
	try {
		res = await kit_fetch(data_url_of(page, plan?.mask), {
			headers: lookup
				? { [PAGE_FACTS_HEADER]: '1', [PAGE_LOOKUP_ID_HEADER]: lookup.id }
				: { [PAGE_FACTS_HEADER]: '1' },
			signal: lookup?.signal
		});
	} catch (e) {
		return { miss: `the data request failed (${String((e as Error)?.message ?? e)})` };
	}
	if (!res.ok || !res.body) {
		// oxlint-disable-next-line ogygia/no-silent-failures -- an answer not read; the miss below says why
		void res.body?.cancel().catch(() => {});
		return { miss: `the data request answered ${res.status}` };
	}
	const reader = res.body.getReader();
	// oxlint-disable-next-line ogygia/no-silent-failures -- the request ended; a failed cancel has nothing left to stop
	owner?.defer(() => void reader.cancel().catch(() => {}));
	const text = new TextDecoder();
	const read = await read_first_line(reader, text);
	if ('miss' in read) return read;
	const { buf, nl } = read;
	const first = nl === -1 ? buf : buf.slice(0, nl);
	const rest = nl === -1 ? '' : buf.slice(nl + 1);
	const stop = (miss: string) => {
		// oxlint-disable-next-line ogygia/no-silent-failures -- the miss returned says why it stopped
		void reader.cancel().catch(() => {});
		return { miss };
	};
	let head: { type?: string; nodes?: unknown[]; location?: string };
	try {
		head = JSON.parse(first);
	} catch {
		return stop('the answer is not Kit data');
	}
	if (head?.type === 'redirect') return stop(`a load redirected to ${head.location}`);
	if (head?.type !== 'data' || !Array.isArray(head.nodes))
		return stop('the answer is not Kit data');
	const nodes = head.nodes as ({ type?: string; data?: unknown } | null)[];
	if (nodes.some((node) => node?.type === 'error')) return stop('a load threw');

	let route: { id: string | null } = { id: null };
	let params: Record<string, string | undefined> = {};
	const named = res.headers.get(PAGE_FACTS_ROUTE_HEADER);
	if (named) {
		try {
			const r = JSON.parse(decodeURIComponent(named)) as {
				id?: string | null;
				params?: Record<string, string>;
			};
			route = { id: r.id ?? null };
			params = r.params ?? {};
			// oxlint-disable-next-line ogygia/no-silent-failures -- a mangled header: the page keeps no route (and a masked answer is looked up whole)
		} catch {}
	}
	const differs = plan ? why_mask_differs(plan, route.id, nodes) : null;
	if (differs !== null) {
		// oxlint-disable-next-line ogygia/no-silent-failures -- the caller looks the page up whole and says why
		void reader.cancel().catch(() => {});
		return differs;
	}

	const deferreds = new Map<number, Deferred>();
	const revive = (flat: unknown) =>
		devalue.unflatten(flat as number, {
			...decoders,
			Promise: (id: number) => {
				const p = new Promise((fulfil, reject) => deferreds.set(id, { fulfil, reject }));
				// oxlint-disable-next-line ogygia/no-silent-failures -- the same promise is handed to the render, which sees the rejection; one it never awaited must not crash the process
				p.catch(() => {});
				return p;
			}
		});
	const data: Record<string, unknown> = {};
	try {
		for (const node of nodes) if (node?.type === 'data') Object.assign(data, revive(node.data));
	} catch (e) {
		return stop(`its data did not decode (${String((e as Error)?.message ?? e)})`);
	}
	// oxlint-disable-next-line ogygia/no-silent-failures -- never rejects (its body is caught)
	if (deferreds.size) void settle_streamed(reader, text, rest, deferreds, revive);
	// oxlint-disable-next-line ogygia/no-silent-failures -- nothing more to read; a failed cancel has nothing to stop
	else void reader.cancel().catch(() => {});

	const source = deferreds.size ? null : `${named ?? ''}\n${first}`;
	return { url: page, params, route, data, source };
}

async function read_first_line(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	text: TextDecoder
): Promise<{ buf: string; nl: number } | { miss: string }> {
	let buf = '';
	let nl = -1;
	try {
		while ((nl = buf.indexOf('\n')) === -1) {
			const { done, value } = await reader.read();
			if (done) break;
			buf += text.decode(value, { stream: true });
		}
	} catch (e) {
		return { miss: `the data answer broke (${String((e as Error)?.message ?? e)})` };
	}
	return { buf, nl };
}

/** The streamed promises in the page's data, fulfilled as their lines arrive (Kit's `chunk` lines). */
async function settle_streamed(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	text: TextDecoder,
	buf: string,
	deferreds: Map<number, Deferred>,
	revive: (flat: unknown) => unknown
): Promise<void> {
	const line = (raw: string) => {
		if (!raw) return;
		try {
			const chunk = JSON.parse(raw) as {
				type?: string;
				id?: number;
				data?: unknown;
				error?: unknown;
			};
			if (chunk.type !== 'chunk' || chunk.id === undefined) return;
			const d = deferreds.get(chunk.id);
			if (!d) return;
			deferreds.delete(chunk.id);
			if (chunk.error !== undefined) d.reject(revive(chunk.error));
			else d.fulfil(revive(chunk.data));
			// oxlint-disable-next-line ogygia/no-silent-failures -- a line that does not decode leaves its promise to the answer's end, which rejects it
		} catch {}
	};
	try {
		for (;;) {
			let nl: number;
			while ((nl = buf.indexOf('\n')) !== -1) {
				line(buf.slice(0, nl));
				buf = buf.slice(nl + 1);
			}
			if (!deferreds.size) break;
			const { done, value } = await reader.read();
			if (done) break;
			buf += text.decode(value, { stream: true });
		}
		line(buf);
		// oxlint-disable-next-line ogygia/no-silent-failures -- the stream broke: what did not arrive is rejected below
	} catch {
	} finally {
		// oxlint-disable-next-line ogygia/no-silent-failures -- done reading; a failed cancel has nothing to stop
		void reader.cancel().catch(() => {});
		// (the answer is over, ended, broken or let go with the request: what it did not bring never comes)
		for (const d of deferreds.values())
			d.reject(new OgygiaError('page_promise_unresolved', { why: 'answer' }));
		deferreds.clear();
	}
}
