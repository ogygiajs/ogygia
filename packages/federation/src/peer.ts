/**
 * A peer handle: one transport per remote app (signing, timeout, failover), its document cache, and
 * the region builders `page()` / `widget()`. The peer is request-agnostic: each read takes the
 * shell's request it is made for, which the hop's claims are built from (carry.ts), and whose read
 * set the fragment's reads are noted into.
 *
 * The document cache is a vary store (`app.stores.open({ name: 'peers' })`): a document is kept per
 * peer, path and query, once per value vector of the varies the fragment read, recomputed by the
 * shell's owners. A fragment that read a vary the shell did not carry is per visitor, and is not
 * kept. A thaw notice, a mutation and an evict by vary (a kill switch) reach it by tag.
 */
import { net, noop, STALE, timers, type Scope } from '@ogygia/machine';
import { error, isHttpError as is_http_error } from '@ogygia/router';
import type { RegionValue } from '@ogygia/core';
import { htmlRegion as og_html_region, type ServerApp, type Ticket } from '@ogygia/core/plugin';
import {
	current_request,
	current_request_scope,
	memory_backend,
	next_tag,
	OG_FRAGMENT_FAILED,
	ticket_answer,
	value_at,
	vary_tag,
	type CoreVaryStore
} from '@ogygia/core/internal/server';
import { decodeText, escapeAttr } from '@ogygia/core/plugin/utils';
import { fed_app } from './app.ts';
import { carried_of, hop_claims, note_reads, reads_back, vary_names } from './carry.ts';
import { warn } from './messages.ts';
import { drop_answer, moved, peer_fetch, Redirected, type Hop } from './hop.ts';
import {
	absolutize,
	child_traceparent,
	FRAGMENT_ROUTES_PATH,
	FRAGMENT_BASE,
	OFF_SITE_PATH_RE,
	fragment_document,
	note_fragment_styles,
	widget_document,
	type Claims,
	type FragmentDocument,
	type WidgetDocument
} from './wire.ts';
import { hole_url, mint_hole } from './hole.ts';
import type { Peer, PeerConfig, RemoteDials } from './types.ts';

const HOST_UNSAFE_G = /[^a-zA-Z0-9_-]/g;
/** A region element's tag name, and a cheap test for whether `html` may hold one. */
const REGION = 'ogygia-region';
const REGION_NEEDLE = /<ogygia-region/i;

/** A failed hop, said once with its code: an answer that can't be used (an error status, or not its
 *  JSON document: `federation_peer_answer_invalid`), or no answer at all (`federation_peer_unreachable`).
 *  `status` is what a page read, a post or a hole answers: the peer's own 503 or 504 (busy or down,
 *  worth trying later), 504 for no answer, else a 502. */
class HopFailed extends Error {
	override name = 'HopFailed';
	readonly status: 502 | 503 | 504;
	constructor(what: string, status: number) {
		// (the message is what a visitor's error page may show: no peer name, no URL)
		super(`fragment app ${what}`);
		this.status = status === 503 || status === 504 ? status : 502;
	}
}

/** The status a failed hop answers with, whatever read it: a {@link HopFailed} says its own, an error
 *  a page read already threw keeps its status, and anything else (a request that ended its own
 *  hop) is a 504, as a page read's is. Test: test/hole-peer-failure.test.ts (#937). */
export function hop_failure_status(e: unknown): number {
	if (e instanceof HopFailed || is_http_error(e)) return e.status;
	return 504;
}

/** What a static widget shows when its peer's answer could not be read: the page still renders. */
const FRAGMENT_FAILED = `<div ${OG_FRAGMENT_FAILED} style="border:1px dashed #dc2626;border-radius:8px;padding:1rem;color:#dc2626">This section is temporarily unavailable.</div>`;

const readable = (res: Response, kind: 'page' | 'widget'): boolean =>
	res.ok || (kind === 'page' && res.status === 404);

/** The one rule for what the document cache keeps, on the first fill and on every refresh: a
 *  successful answer that is not a redirect. */
const cacheable = (doc: FragmentDocument): boolean => !doc.location && doc.status < 400;

/** What the document cache keeps: a document, and its peer's ttl (ms). */
type Kept = { readonly doc: FragmentDocument; readonly ttl: number };

/** The most documents the cache keeps, across every peer (the least recently used go first). */
export const PEER_DOCS_MAX = 500;

/** The document cache, opened on the app's stores on first use: one per process. */
let docs_store: { app: ServerApp; store: CoreVaryStore<Kept> } | null = null;
function peer_docs(app: ServerApp): CoreVaryStore<Kept> {
	if (docs_store?.app !== app)
		docs_store = {
			app,
			// (the app's stores are core's: a store it opens shares a flight's render)
			store: app.stores.open<Kept>({
				name: 'peers',
				backend: memory_backend<Kept>({ max: PEER_DOCS_MAX }),
				ttl: (e) => e.ttl
			}) as CoreVaryStore<Kept>
		};
	return docs_store.store;
}

/** How many fetches one page read opens, each let go by an evict, before it gives up with a 504. */
const DROPPED_READS = 16;

/** The signal of a read made outside any request: it never aborts. */
const NEVER: AbortSignal = new AbortController().signal;
/** The request a read made outside any request walks the cache with: no owner recomputes a vary
 *  for it, so only a document that read none is kept or found. */
const NO_REQUEST = new Request('http://peer-docs.invalid/');

type SignedInit = Pick<Hop, 'method' | 'headers' | 'body'>;

/**
 * One peer handle. `me` is the federating app's name (the tag prefix a consumed fragment's
 * receipts are filed under); `sign_key` is its private key (undefined = calls go unsigned).
 */
export class PeerHandle implements Peer {
	readonly name: string;
	readonly origin: string;
	readonly label: string;
	/** The varies this app carries to the peer, signed into each hop. */
	readonly vary: readonly string[];
	#cfg: PeerConfig;
	#sign_key: string | undefined;
	#origins: string[];
	#timeout: number;
	#ttl: number;

	constructor(name: string, cfg: PeerConfig, me: string, sign_key?: string) {
		this.#origins = Array.isArray(cfg.origin) ? cfg.origin : [cfg.origin];
		this.#cfg = cfg;
		this.#sign_key = sign_key;
		this.#timeout = cfg.timeout ?? 5000;
		this.#ttl = cfg.cache?.ttl ?? 0;
		this.vary = vary_names(cfg.vary);
		this.name = name;
		this.origin = this.#origins[0];
		this.label = cfg.label ?? name ?? new URL(this.origin).host.replace(HOST_UNSAFE_G, '-');
	}

	/** The claims a hop made for `request` signs (carry.ts). */
	claims(request: Request | undefined): Promise<Claims | undefined> {
		return hop_claims(fed_app(), request, this.vary);
	}

	/**
	 * Transport (used by `mount()`): the page DOCUMENT for a path, for the shell's `request` (the
	 * running request when it is undefined). Kept documents are walked by the varies their fragment
	 * read, recomputed for `request`. A miss is one fetch per key at a time, the store's shared
	 * render: every read waiting on it is answered with it when the fragment read nothing per
	 * visitor, and it is cancelled once every read waiting on it has left. The fragment's reads are
	 * noted into `request`'s read set.
	 */
	async doc(
		request: Request | undefined,
		path: string,
		search: string,
		traceparent?: string
	): Promise<FragmentDocument> {
		const app = fed_app();
		// (read before any wait: the running request is the caller's only until its first await)
		const asking = request ?? current_request();
		// the request reading it: once it ends it waits no more
		const owner: Scope | null =
			asking === undefined ? null : (app?.requestScope(asking) ?? current_request_scope());
		const leave = owner?.signal ?? NEVER;
		const claims = await this.claims(asking);
		const carried = carried_of(claims);
		const fetch_doc = async (signal: AbortSignal): Promise<FragmentDocument> => {
			try {
				return await this.#raw_doc(path, search, undefined, claims, traceparent, signal);
			} catch (e) {
				if (is_http_error(e)) throw e;
				if (signal.aborted) throw signal.reason;
				error(504, 'This section is temporarily unavailable.');
			}
		};
		const answered = (doc: FragmentDocument): FragmentDocument => {
			note_reads(app, asking, this.name, reads_back(doc.reads, carried), carried);
			return this.#used(doc);
		};
		if (app === null || this.#ttl <= 0) return answered(await fetch_doc(leave));
		const store = peer_docs(app);
		const resource = {
			kind: 'peer' as const,
			id: JSON.stringify([this.name, path, search]),
			host: ''
		};
		// the fetch of the read that opens the flight, with the flight's signal (it aborts once no
		// read waits on it): answered to every read it is the same for, then kept or not
		// (the fetches this read opened: an evict lets a flight go, and the store opens the next)
		let fetches = 0;
		const run = (t: Ticket<Kept>, signal: AbortSignal): void => {
			const work = (async () => {
				// a page whose sources move during every fetch of it is not fetched forever (#1792)
				if (++fetches > DROPPED_READS) {
					warn('federation_peer_read_dropped', { peer: this.name, path, reads: DROPPED_READS });
					error(504, 'This section is temporarily unavailable.');
				}
				const doc = await fetch_doc(signal);
				if (!ticket_answer(t, { value: { doc, ttl: this.#ttl } })) return;
				const back = reads_back(doc.reads, carried);
				let per_visitor: string | null = null;
				for (const [name, value] of back)
					if (value === null) {
						per_visitor = name;
						break;
					}
				await t.settle(
					cacheable(doc) ? { doc, ttl: this.#ttl } : null,
					{ perVisitor: per_visitor, varies: back },
					[...this.#adopt_tags(doc)]
				);
			})();
			// a failure is the fetch's answer: every read it answers fails with it
			work.then(noop, (e: unknown) => ticket_answer(t, { error: e }));
		};
		// (outside a request: a fragment that read no vary is still kept, and one that did never is)
		const walker = asking ?? NO_REQUEST;
		// (an evict, a thaw or a mutation, lets the flight a read waits on go: what it fetched may be
		// the page from before, so the store reads again, with every read let go with it)
		for (;;) {
			const got = await store.share(resource, walker, leave, run);
			if (got === STALE) {
				if (leave.aborted) throw leave.reason;
				continue;
			}
			// (a kept copy: the store noted its walk's varies into the request's read set)
			if ('hit' in got) return this.#used(got.hit.doc);
			if ('shared' in got && got.shared !== null) return answered(got.shared.doc);
			// the fetch it waited on read something per visitor: its own
			return answered(await fetch_doc(leave));
		}
	}

	/** Transport: a mutation document, for the shell's `request`: it bypasses the cache and
	 *  evicts this peer's documents. A mutation is out from its start to its end, and the upstream
	 *  may answer a read in that span from before it or after it: the documents go at both ends, so
	 *  a read out at its start keeps nothing, and nothing read while it was out is kept past its end
	 *  (#331). */
	async postDoc(
		request: Request | undefined,
		path: string,
		search: string,
		body: ArrayBuffer,
		content_type: string,
		traceparent?: string
	): Promise<FragmentDocument> {
		// (read before any wait: the running request is the caller's only until its first await)
		const asking = request ?? current_request();
		const claims = await this.claims(asking);
		await this.drop('all');
		try {
			const doc = await this.#raw_doc(
				path,
				search,
				{
					method: 'POST',
					headers: { 'content-type': content_type, origin: this.origin },
					body
				},
				claims,
				traceparent
			);
			const carried = carried_of(claims);
			note_reads(fed_app(), asking, this.name, reads_back(doc.reads, carried), carried);
			return this.#used(doc);
		} finally {
			await this.drop('all');
		}
	}

	/** Transport: a raw widget document, for the shell's `request`. */
	async widgetDoc(
		request: Request | undefined,
		widget_name: string,
		props: Record<string, string> = {},
		traceparent?: string
	): Promise<WidgetDocument> {
		// (read before any wait: the running request is the caller's only until its first await)
		const asking = request ?? current_request();
		// (the request asking: its end aborts the fetch)
		const app = fed_app();
		const signal =
			asking === undefined
				? undefined
				: (app?.requestScope(asking) ?? current_request_scope() ?? undefined)?.signal;
		const claims = await this.claims(asking);
		const doc = await this.#hop(
			'widget',
			this.#origins,
			(origin) => {
				const u = new URL(FRAGMENT_BASE + widget_name, origin);
				for (const [k, v] of Object.entries(props)) u.searchParams.set(k, v);
				return u;
			},
			undefined,
			claims,
			traceparent,
			signal
		);
		return { ...doc, html: this.#own_endpoints(doc.html) };
	}

	/** One hop: asked of each origin of `pool` in turn while it answers 500 or above, or gives no
	 *  answer, before its headers or partway through its body. The answer's body is read inside
	 *  that failover, so a body that fails is no answer, as a connection that fails is. The asking
	 *  request's end ends the hop there, and no other origin is asked. Tests:
	 *  test/peer-failover.test.ts (#2872). */
	async #hop<K extends 'page' | 'widget'>(
		kind: K,
		pool: readonly string[],
		url: (origin: string) => URL,
		init: SignedInit | undefined,
		claims: Claims | undefined,
		traceparent: string | undefined,
		signal: AbortSignal | undefined
	): Promise<K extends 'page' ? FragmentDocument : WidgetDocument> {
		let res: Response | Redirected | undefined;
		let text = '';
		let last_err: unknown;
		for (let i = 0; i < pool.length; i++) {
			try {
				const got = await this.#signed_fetch(url(pool[i]), init, claims, traceparent, signal);
				if (got.status >= 500 && i < pool.length - 1) {
					drop_answer(got);
					res = got;
					continue;
				}
				if (readable(got, kind)) text = await got.text();
				res = got;
				break;
			} catch (e) {
				if (e instanceof Redirected) {
					res = e;
					break;
				}
				last_err = e;
				if (signal?.aborted) {
					res = drop_answer(res);
					break;
				}
				continue;
			}
		}
		return this.#answer(res, text, kind, { error: last_err, signal });
	}

	/** Every hop's answer, read as the JSON document it should be (`text` is its body, read when it
	 *  is {@link readable}). No answer at all (down, unreachable, past the timeout, or a body that
	 *  breaks off) or one that can't be used (an error status, or a body that does
	 *  not parse, or parses as another shape: a byte changed on the way, a proxy's error page or
	 *  JSON) is said with its code and thrown as a {@link HopFailed}; a hop the asking request ended
	 *  itself throws its own error, unsaid. A page's 404 is a document: the peer's own not-found page.
	 *  test/peer-answer-invalid.test.ts (#929, #931), test/peer-unreachable.test.ts (#933),
	 *  test/property-peer-answer.test.ts (#1103). */
	#answer<K extends 'page' | 'widget'>(
		res: Response | Redirected | undefined,
		text: string,
		kind: K,
		none: { error: unknown; signal?: AbortSignal }
	): K extends 'page' ? FragmentDocument : WidgetDocument {
		if (!res) {
			if (none.signal?.aborted)
				throw none.error instanceof Error ? none.error : new Error(String(none.error));
			warn('federation_peer_unreachable', {
				peer: this.name,
				url: this.origin
			});
			throw new HopFailed('gave no answer', 504);
		}
		if (res instanceof Redirected) {
			warn('federation_peer_answer_invalid', {
				peer: this.name,
				url: res.asked,
				what: res.what
			});
			throw new HopFailed('answered a redirect', 502);
		}
		const url = res.url || this.origin;
		if (!readable(res, kind)) {
			drop_answer(res);
			const what = `a ${res.status}`;
			warn('federation_peer_answer_invalid', { peer: this.name, url, what });
			throw new HopFailed(`answered ${what}`, res.status);
		}
		let doc: FragmentDocument | WidgetDocument | null;
		try {
			const parsed: unknown = JSON.parse(text);
			doc = kind === 'page' ? fragment_document(parsed) : widget_document(parsed);
			// oxlint-disable-next-line ogygia/no-silent-failures -- not JSON is not the document either, said just below
		} catch {
			doc = null;
		}
		if (doc === null) {
			const what = 'something that is not its JSON document';
			warn('federation_peer_answer_invalid', { peer: this.name, url, what });
			throw new HopFailed('answered no document', res.status);
		}
		return doc as K extends 'page' ? FragmentDocument : WidgetDocument;
	}

	async page(path: string, dials: RemoteDials & { search?: string } = {}): Promise<RegionValue> {
		const search = dials.search ?? '';
		if (dials.render === 'deferred') return mint_hole(this.name, 'page', path, search);
		const doc = await this.doc(current_request(), path, search, child_traceparent().traceparent);
		return this.#bake_static(doc);
	}

	async widget(
		widget_name: string,
		props: Record<string, string> = {},
		dials: RemoteDials = {}
	): Promise<RegionValue> {
		if (dials.render === 'deferred')
			return mint_hole(this.name, 'widget', widget_name, new URLSearchParams(props).toString());
		let doc: WidgetDocument;
		try {
			doc = await this.widgetDoc(current_request(), widget_name, props);
		} catch (e) {
			// (said already: the page renders, the card stands in the widget's place)
			if (e instanceof HopFailed)
				return { ...og_html_region(FRAGMENT_FAILED), html: FRAGMENT_FAILED };
			throw e;
		}
		return this.#bake_static({ body: doc.html, sources: doc.sources });
	}

	/** Thaw: evict the kept documents carrying any of these tags (`'all'`: every document of this
	 *  peer). A fetch out when it lands keeps nothing (the store's fence). */
	async drop(tags: ReadonlySet<string> | 'all'): Promise<void> {
		const app = fed_app();
		if (app === null || docs_store?.app !== app) return;
		await peer_docs(app).evict({ tags: tags === 'all' ? [`a:${this.name}`] : [...tags] });
	}

	#signed_fetch(
		u: URL,
		init: SignedInit | undefined,
		claims?: Claims,
		traceparent?: string,
		signal?: AbortSignal
	): Promise<Response> {
		return peer_fetch(u, {
			key: this.#sign_key,
			audience: this.#cfg.audience,
			...init,
			claims,
			traceparent,
			timeout: this.#timeout,
			signal
		});
	}

	async #raw_doc(
		path: string,
		search: string,
		init?: SignedInit,
		claims?: Claims,
		traceparent?: string,
		signal?: AbortSignal
	): Promise<FragmentDocument> {
		const is_read = !init?.method || init.method === 'GET';
		const pool = is_read ? this.#origins : [this.origin]; // mutations never fail over (double-write risk)
		let doc: FragmentDocument;
		try {
			doc = await this.#hop(
				'page',
				pool,
				(origin) => {
					const u = new URL(FRAGMENT_ROUTES_PATH, origin);
					u.searchParams.set('path', path);
					if (search) u.searchParams.set('search', search);
					return u;
				},
				init,
				claims,
				traceparent,
				signal
			);
		} catch (e) {
			if (e instanceof HopFailed) error(e.status, e.message);
			throw e;
		}
		const runtime = doc.runtime === undefined ? null : this.#own_url(doc.runtime);
		if (runtime === null) delete doc.runtime;
		return doc;
	}

	/** `url` when it is an http(s) URL, else null. A document's runtime origin becomes a code origin
	 *  of the page that uses it (#856); the document is the peer's own, since {@link peer_fetch}
	 *  never reads an answer a redirect led to. */
	#own_url(url: string): string | null {
		try {
			const u = new URL(url);
			return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
			// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL: no origin to allow
		} catch {
			return null;
		}
	}

	/** A document this request uses: its runtime's origin joins the request's code origins, so the
	 *  page's runtime loads the peer's islands from where the peer serves them (core
	 *  runtime/code-origins.ts), and its region endpoints become this request's holes. A kept
	 *  document is not changed: each request mints its own. */
	#used(doc: FragmentDocument): FragmentDocument {
		note_fragment_styles(doc.css);
		if (doc.runtime) {
			const facts = fed_app()?.current();
			if (facts) (facts.codeOrigins ??= []).push(new URL(doc.runtime).origin);
		}
		const body = this.#own_endpoints(doc.body);
		return body === doc.body ? doc : { ...doc, body };
	}

	/**
	 * `html` as this app serves it: each region endpoint of this peer's own (a server island's hole,
	 * a lake's, on one of its origins) becomes a hole of this app's that forwards there. The browser
	 * asks its page's origin, as for every hole (INVARIANTS.md · HOLE-TRUST), and chooses no part of
	 * it. An endpoint on any other origin stays as it came, and the runtime refuses it.
	 * Test: test/peer-endpoints.test.ts (#910).
	 */
	#own_endpoints(html: string): string {
		if (!REGION_NEEDLE.test(html)) return html;
		const out: string[] = [];
		let kept = 0;
		for (let t = next_tag(html, REGION, 0); t !== null; t = next_tag(html, REGION, t.next)) {
			const value = t.attr('endpoint');
			if (!value) continue;
			const at = value_at(html, t, REGION, 'endpoint');
			const target = at === -1 ? null : this.#own_target(decodeText(value));
			if (target === null) continue;
			const url = hole_url({
				peer: this.name,
				kind: 'endpoint',
				target,
				search: ''
			});
			if (!url) continue;
			// (the new value is written in double quotes whatever quoted the old one: `escapeAttr`
			// escapes for those, and a path may hold a `'`)
			const q = html.charCodeAt(at - 1);
			const quoted = q === 34 || q === 39 ? 1 : 0;
			out.push(html.slice(kept, at - quoted), `"${escapeAttr(url)}"`);
			kept = at + value.length + quoted;
		}
		if (kept === 0) return html;
		out.push(html.slice(kept));
		return out.join('');
	}

	/** The path and query `url` names on one of this peer's origins (a relative one, on its first),
	 *  else null. */
	#own_target(url: string): string | null {
		try {
			const u = new URL(url, `${this.origin}/`);
			if (!this.#origins.some((o) => new URL(o).origin === u.origin)) return null;
			return u.pathname + u.search;
			// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL: nothing to forward to
		} catch {
			return null;
		}
	}

	/**
	 * Transport: one of this peer's own region endpoints (`target`, a hole its fragment carried), asked
	 * as the browser would ask it, on this peer's origins only. An expired capability of the peer's is
	 * renewed by the peer, once. The answer as this app serves it (its assets and endpoints pinned like
	 * a fragment's), `204` (keep the fallback), or null when the answer is not the region's (a
	 * redirect, an error status, no answer): the hole says so and the fallback stands.
	 */
	async endpoint(
		target: string,
		traceparent?: string
	): Promise<{ status: 200; html: string } | { status: 204 } | null> {
		if (OFF_SITE_PATH_RE.test(target) || !target.startsWith('/')) return null;
		const signal = current_request_scope()?.signal;
		for (const origin of this.#origins) {
			const u = new URL(target, origin);
			if (u.origin !== new URL(origin).origin) return null;
			const ask = (url: URL) =>
				net.fetch(url, {
					redirect: 'manual',
					signal: timers.timeout(this.#timeout, signal),
					headers: traceparent ? { traceparent } : {}
				});
			let text: string;
			try {
				let res = await ask(u);
				if (res.status === 403 && res.headers.get('x-ogygia-deny') === 'expired') {
					drop_answer(res);
					const renewal = new URL(u);
					renewal.searchParams.set('renew', '1');
					res = await ask(renewal);
				}
				const own = !moved(res, u);
				if (!own || res.status !== 200) drop_answer(res);
				if (!own) return null;
				if (res.status >= 500) continue;
				if (res.status === 204) return { status: 204 };
				if (res.status !== 200) return null;
				text = await res.text();
			} catch {
				if (signal?.aborted) return null;
				// oxlint-disable-next-line ogygia/no-silent-failures -- a replica that does not answer, before its headers or partway through its body: the next is asked
				continue;
			}
			return { status: 200, html: this.#own_endpoints(absolutize(text, u.origin)) };
		}
		return null;
	}

	/** Prefix a remote fragment's own receipt tags with THIS peer's name, so the consuming page's
	 *  frozen entry files them and a peer's thaw notice matches. `p:<path>` → `p:<peer>:<path>`;
	 *  `s:…`/`r:…` → `r:<peer>:…`; a chain arrives already `via`-prefixed. Every keyed vary the
	 *  fragment read files `r:<peer>:og.v.<h>`, so the peer's kill switch thaws the shells that
	 *  embed it. Always add the blanket `a:<peer>` so a deploy thaw (which sends 'all') reaches every
	 *  page that touched this peer. */
	#adopt_tags(doc: {
		sources?: string[];
		path?: string;
		reads?: Readonly<Record<string, string | null>>;
	}): Set<string> {
		const name = this.name;
		const tags = new Set<string>([`a:${name}`]);
		if (doc.path) tags.add(`p:${name}:${doc.path}`);
		for (const t of doc.sources ?? []) tags.add(`r:${name}:${t}`);
		for (const [vary, value] of Object.entries(doc.reads ?? {}))
			if (value !== null) tags.add(`r:${name}:${vary_tag(vary)}`);
		return tags;
	}

	/** Adopt a fetched fragment's receipts into THIS render's freeze capture (so the consuming page
	 *  freezes with tags tying it to the peer), and return its region value. */
	#bake_static(doc: {
		css?: string[];
		head?: string;
		body: string;
		sources?: string[];
		path?: string;
		reads?: Readonly<Record<string, string | null>>;
	}): RegionValue {
		// the fragment's data-source receipts join this render's (a store's reverse index, a fragment of
		// our own reporting what it read), when the request is collecting them
		const sources = fed_app()?.current()?.sources;
		if (sources) for (const tag of this.#adopt_tags(doc)) sources.push(tag);
		// css links + head bits ride in the body; Region.svelte / the runtime hoist links to <head>
		const html = (doc.css?.join('') ?? '') + (doc.head ?? '') + doc.body;
		// The top-level `html` field marks this as an AWAITED-inline region: it renders inline via
		// RawHtml (props.html) AND crosses a Kit load's wire as a baked HTML-only ticket (the
		// transport's encode_region packs `html`; without it, it would throw "not awaited").
		return { ...og_html_region(html), html };
	}
}
