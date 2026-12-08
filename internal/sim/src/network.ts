/**
 * The network between the tabs and the servers: in memory, on the run's loop, and adversarial. Each
 * request and each response chunk is a loop task, so the seed decides when it arrives, and the
 * faults of the run decide what goes wrong on the way:
 *
 * - `delay`: each leg takes the seed's pick of latency (so answers can come back out of order);
 * - `drop`: the connection is lost (the fetch fails as a real one does: a `TypeError`);
 * - `duplicate`: a request reaches the server twice (a proxy's retry); the client sees one answer;
 * - `cut`: a response body stops partway (an aborted stream);
 * - `tamper`: a response body's bytes are changed on the way (what a broken proxy or an attacker in
 *   the middle does: signed payloads must be refused, never painted);
 * - `redirect`: a request to ogygia's region endpoint is sent to another origin, whose answer
 *   is HTML the page must never paint;
 * - `stall`: an answer is held 10 to 40 s before it starts coming, or, half the time, its body goes
 *   quiet that long after its first piece (a stuck connection, an overloaded origin): longer than a
 *   client's own deadline for it;
 * - `down`: a host that has a replica (`downable`: a federation peer served at two origins, the
 *   first) answers 500 or 503 at its edge, its server never asked: the app must fail over to the
 *   other;
 * - `offline`: a tab's requests fail at once.
 *
 * A fault is on for a run when its class is in the run's swarm (search.ts picks a random subset per
 * run), and then fires with its probability.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Loop, Task } from './loop.ts';
import type { Rng } from './rng.ts';
import { stream } from '../../../packages/core/src/policies.ts';

export type FaultClass =
	| 'delay'
	| 'drop'
	| 'duplicate'
	| 'cut'
	| 'tamper'
	| 'reorder'
	| 'redirect'
	| 'stall'
	| 'down';

/** The rest of the web, where a `redirect` fault sends a request (world.ts answers it). */
export const ELSEWHERE = 'https://elsewhere.test';

/** How long a hole stream may be quiet and still count as work in flight: core's own limit
 *  (`stream.deadline`), and 5 s for its timer and the wire. Past it, rest does not wait on the
 *  stream: a page still waiting on it is stuck. */
export const STREAM_QUIET_MS = stream.deadline + 5_000;

export interface NetworkOptions {
	loop: Loop;
	rng: Rng;
	/** The fault classes on for this run. */
	faults: ReadonlySet<FaultClass>;
	/** Each fault's chance when it is on (per request). */
	rates?: Partial<Record<FaultClass, number>>;
	/** The requests a `redirect` fault may send to another origin (default: ogygia's region
	 *  endpoint, whose HTML a page paints). */
	redirectable?: (url: URL) => boolean;
	/** The requests a `down` fault may answer 500 or 503 at the edge: a host with a replica (default:
	 *  none). */
	downable?: (url: URL) => boolean;
	/** The requests whose body core gives up on once it is quiet for `stream.deadline` (default:
	 *  ogygia's region endpoint, its hole batches): rest waits on one only that long. */
	deadlined?: (url: URL) => boolean;
}

export type Handler = (request: Request) => Promise<Response>;

/** Hears a response's body end: all of it came (`whole`), or it broke off on the way. */
export type Ended = (whole: boolean, status: number) => void;

/** The address of each hole a batch's `body` asks for, resolved against its `url`: none when the
 *  body is no JSON list (another POST). */
function batch_addresses(body: string, url: URL): URL[] {
	try {
		const list: unknown = JSON.parse(body);
		return Array.isArray(list)
			? list.filter((h) => typeof h === 'string').map((h) => new URL(h, url))
			: [];
		// oxlint-disable-next-line ogygia/no-silent-failures -- not a batch (another POST): it names no hole
	} catch {
		return [];
	}
}

/** The marks a batch's answer opens each hole's part with, and its end with (core's
 *  server/stream-regions.ts `build_parcel`, `done_parcel`). */
const PART_SLOT = 'data-ogygia-slot="';
const PARTS_DONE = `${PART_SLOT}__ogygia_done__"`;

/** A test's hold on requests (`Network.hold`): which it names, the requests it keeps now, and the
 *  batches it keeps parts of. */
interface Hold {
	readonly match: (url: URL, realm: string) => boolean;
	readonly keeps: Set<Held>;
	readonly parts: Set<KeptParts>;
}

/** A batch's answer with the parts of some of its holes kept back: their slots (each hole's
 *  capability signature), the holds keeping them, and how the rest of the answer goes once they
 *  let go. */
interface KeptParts {
	readonly url: string;
	readonly slots: ReadonlySet<string>;
	readonly by: Set<Hold>;
	go: () => void;
}

/** A request kept off the wire: its address, whether it is still asked (not called off or lost),
 *  the holds keeping it, how it goes once they let go, how it fails. */
interface Held {
	readonly url: string;
	readonly live: () => boolean;
	readonly by: Set<Hold>;
	readonly go: () => void;
	readonly drop: () => void;
}

/** What the network saw, for the oracles and the trace. */
export interface Exchange {
	readonly id: number;
	readonly from: string;
	/** A server's hop: the document whose request the server was answering when it made it. */
	readonly for?: string;
	readonly method: string;
	readonly url: string;
	/** When it was sent (virtual ms). */
	readonly at: number;
	status: number | 'dropped' | 'offline' | 'aborted' | 'pending';
	cut: boolean;
	tampered: boolean;
	duplicated: boolean;
	/** Answered with a redirect to another origin (`ELSEWHERE`). */
	redirected: boolean;
	/** Its body broke off as its tab went offline (`status` stays the answer's). */
	lost?: boolean;
	/** Its answer was held 10 to 40 s on the way (a `stall`): its page may have given up on it. */
	stalled?: boolean;
	/** Answered 500 or 503 at the edge of a peer's first origin (a `down` fault): the app asks the
	 *  next origin, which is up, so a GET's failure here is no excuse for what its page shows. */
	down?: boolean;
	/** Why the server cut its render short (`noted` `render.cut`: a cancel, an element its pass could
	 *  not render), the first it said; none when it rendered all of it. */
	render_cut?: string;
	/** A page's HTML: each text a reshape pass's render trimmed, as it was (its `og-t` marks'
	 *  originals), which the restore owes the document; none when the page has no such mark. */
	restore_owes?: readonly string[];
	/** A page's HTML: the matched elements a rewrite left unrendered, and those it rendered inside
	 *  one it left, and whether it is a page store's copy (`rewrite_misses`); none when it rendered
	 *  each outermost one. */
	rewrite_misses?: {
		readonly unrendered: readonly string[];
		readonly inner: readonly string[];
		readonly stored: boolean;
	};
	/** The buggify points that fired while a server answered it. */
	fired?: string[];
	/** When its body was over, whole or not (virtual ms): a hop that ended past its asker's
	 *  deadline was no answer to it. */
	ended_at?: number;
	/** The client address the server saw it from (a server's hop: the document's it was for). */
	address?: string;
	/** The build whose server gave the answer the client got (its {@link ANSWERED_BY} header). */
	build?: string;
	/** A batch of holes (`POST /__ogygia__`): the holes it asks for, by `answer_key` (world.ts). */
	holes?: readonly string[];
}

/** The header the front door puts on each answer: the build that answered it (a cached copy says
 *  it too). Read off the answer the client gets, not a duplicate's thrown away (seed 53). */
export const ANSWERED_BY = 'x-sim-build';

/** Each `<!--og-t K.n "<original>"-->` mark's original text in `html` (reshape's reversible.ts
 *  writes it as JSON, `-` and `>` escaped), or undefined when it has none. */
export function owed_text(html: string): string[] | undefined {
	const out: string[] = [];
	for (const m of html.matchAll(/<!--og-t \S+ ("(?:[^"\\]|\\.)*")-->/g)) {
		try {
			out.push(JSON.parse(m[1]!) as string);
		} catch {
			continue; // ok: a comment that only looks like a mark owes nothing
		}
	}
	return out.length === 0 ? undefined : out;
}

/** The elements the random app's rewrite matches (gen.ts `app_reshape`). Its render stamps each one
 *  it rendered `data-rendered`. */
const REWRITTEN = /<(\/?)(x-gen-box|x-gen-link)(?=[\s/>])([^>]*)>/g;

/** What a page's HTML says of its rewrite: each outermost matched element left unrendered, and
 *  each one rendered inside a matched element left unrendered (only the outermost goes to the
 *  render, and the inner ones with it). None when the rewrite rendered every outermost one. */
export function rewrite_misses(
	html: string,
	stored = false
): { unrendered: string[]; inner: string[]; stored: boolean } | undefined {
	const unrendered: string[] = [];
	const inner: string[] = [];
	const open: { name: string; rendered: boolean }[] = [];
	for (const m of html.matchAll(REWRITTEN)) {
		const name = m[2]!;
		if (m[1] === '/') {
			const at = open.findLastIndex((o) => o.name === name);
			if (at !== -1) open.length = at;
			continue;
		}
		const rendered = /\sdata-rendered=/.test(m[3]!);
		if (open.length === 0) {
			if (!rendered) unrendered.push(name);
		} else if (rendered && open.some((o) => !o.rendered)) inner.push(name);
		if (!m[3]!.trimEnd().endsWith('/')) open.push({ name, rendered });
	}
	if (unrendered.length === 0 && inner.length === 0) return undefined;
	return { unrendered, inner, stored };
}

/** The document a server is answering, through all its async work: its own hops are on that
 *  document's behalf (a calm tab's reference load is calm all the way to a peer). */
const asked_by = new AsyncLocalStorage<string>();

/** The exchange a handler is answering now, through all its async work. */
const answering = new AsyncLocalStorage<Exchange>();

/** The exchange whose request is being answered now (the front door names what a batch asks). */
export function answering_now(): Exchange | undefined {
	return answering.getStore();
}

/** Records a fact a server said (`noted.say`) on the exchange it is answering now. */
export function note_answering(fact: string, detail: string): void {
	const ex = answering.getStore();
	if (ex !== undefined && fact === 'render.cut') ex.render_cut ??= detail;
}

/** The client a server is answering: the visitor's address, or the reference load's. */
const client = new AsyncLocalStorage<string>();
const VISITOR_ADDRESS = '10.0.0.1';
const REFERENCE_ADDRESS = '10.0.0.2';

/** A body still coming this long after its head (a quiesce's budget), each piece within
 *  `LIVE_GAP_MS` of the one before, is a live answer (a live query, server-sent events). */
const LIVE_AFTER_MS = 30_000;
const LIVE_GAP_MS = 2_000;

/** The address of the client whose request a server is answering now (Kit's `getClientAddress`).
 *  An oracle's reference load is a client of its own: it shares no per-client budget (a rate
 *  limit) with the run's visitor, whose own traffic may have used it up (gen 78, seed 78013). */
export function client_address(): string {
	return client.getStore() ?? VISITOR_ADDRESS;
}

const RATES: Record<FaultClass, number> = {
	delay: 1,
	reorder: 0.3,
	drop: 0.03,
	duplicate: 0.05,
	cut: 0.03,
	tamper: 0.01,
	redirect: 0.3,
	stall: 0.02,
	down: 0.3
};

/** A region request's query values that change with every build or signing key, not with what is
 *  asked: left out of the request's name, so its fate stays the same when only they move. */
const VOLATILE_QUERY = ['sig', 'k', 'r', 'v', 'pv', 'exp'];

/** A built file's content hash in its address (`/_app/immutable/chunks/ZgGrozXJ.js`,
 *  `…/entry/app.CN7RaqD1.js`): the 8 characters before its extension. */
const CONTENT_HASH = /(\/_app\/immutable\/(?:[^/]+\/)*(?:[^/]*\.)?)[\w-]{8}(\.(?:js|css))$/;

/** The name a request's fate is drawn under: its document, its method and its address (the volatile
 *  query values out, and a built file's content hash: a rebuild of the same code under another Kit
 *  stamp or in another folder renames its files, and must be the same run; files that share a name
 *  then are told apart by the order they are asked in. test/one-run-any-build.node.test.ts). */
export function fate_name(realm: string, method: string, url: string): string {
	const u = new URL(url);
	for (const q of VOLATILE_QUERY) u.searchParams.delete(q);
	return `${realm} ${method} ${u.origin}${u.pathname.replace(CONTENT_HASH, '$1#$2')}${u.search}`;
}

export class Network {
	readonly #loop: Loop;
	/** Each request's fate is drawn from a stream of its own, forked by its name and how many times
	 *  its document asked it before: a request sent before it never moves its draws (test/core.test.ts
	 *  "a request's fate is its own"). */
	readonly #rng: Rng;
	readonly #asked = new Map<string, number>();
	readonly #faults: ReadonlySet<FaultClass>;
	readonly #rates: Record<FaultClass, number>;
	readonly #offline = new Set<string>();
	#ids = 0;
	readonly exchanges: Exchange[] = [];

	constructor(options: NetworkOptions) {
		this.#loop = options.loop;
		this.#rng = options.rng.fork('net');
		this.#faults = options.faults;
		this.#rates = { ...RATES, ...options.rates };
		this.#redirectable = options.redirectable ?? ((url) => url.pathname.startsWith('/__ogygia__'));
		this.#downable = options.downable ?? (() => false);
		this.#deadlined = options.deadlined ?? ((url) => url.pathname.startsWith('/__ogygia__'));
	}

	readonly #deadlined: (url: URL) => boolean;

	readonly #redirectable: (url: URL) => boolean;
	readonly #downable: (url: URL) => boolean;

	/** Each exchange still on the wire (its request out, or its body still coming): how it ends
	 *  when its tab loses the network (`offline`), or its document is left (`left`). */
	readonly #on_wire = new Map<Exchange, (why: 'offline' | 'left') => void>();

	/** Each tab's client address, when it is not the visitor's (a crowd's visitor: `address`). */
	readonly #addresses = new Map<string, string>();

	/** Tab `tab`'s requests come from client address `address`: a visitor of its own. */
	address(tab: string, address: string): void {
		this.#addresses.set(tab, address);
	}

	/** Documents their tab has left: nothing reaches them any more. */
	readonly #left = new Set<string>();

	/**
	 * Document `realm` is left (its tab moved on, or closed): a browser calls off its fetches as it
	 * unloads it, and its code never runs again, so what it has on the wire never reaches it, and
	 * nothing it sent is in flight any more (test/core.test.ts; gen 192, seed 11).
	 */
	leave(realm: string): void {
		this.#left.add(realm);
		for (const [ex, end] of this.#on_wire)
			if (ex.from === realm) {
				this.#on_wire.delete(ex);
				end('left');
			}
	}

	/**
	 * Takes `realm` off the network (or puts it back). What it has on the wire fails too, as when a
	 * device loses its connection: a request not yet answered fails to fetch, a body still coming
	 * (a page, a live stream) breaks off. (They used to go on arriving while the tab was offline.)
	 */
	offline(realm: string, off: boolean): void {
		if (off !== this.#offline.has(realm)) for (const told of this.#told) told(realm, !off);
		if (!off) {
			this.#offline.delete(realm);
			return;
		}
		this.#offline.add(realm);
		// (a Map deletes as it is walked: an entry gone is not visited)
		for (const [ex, fail] of this.#on_wire)
			if (ex.from === realm || ex.from.split('#')[0] === realm) {
				this.#on_wire.delete(ex);
				fail('offline');
			}
	}

	/** Whether `realm` (a tab) has the network: what its documents' `navigator.onLine` reads. */
	online(realm: string): boolean {
		return !this.#offline.has(realm);
	}

	/** Who hears a tab lose or get back the network (its documents: `offline`, `online`). */
	readonly #told: Array<(realm: string, online: boolean) => void> = [];

	/** Calls `told` each time a tab loses the network or gets it back. */
	tell(told: (realm: string, online: boolean) => void): void {
		this.#told.push(told);
	}

	/** Requests a server is still working on (sent, no answer yet): work in flight, however long it
	 *  takes (a hole that renders in 3 s). */
	unanswered(): number {
		for (const e of this.#open) if (e.status !== 'pending') this.#open.delete(e);
		return this.#open.size;
	}

	/** Exchanges that were pending when last looked at (`unanswered` prunes it). */
	readonly #open = new Set<Exchange>();

	/** Pieces of live answers on their way (`#deliver`). */
	readonly #live = new WeakSet<Task>();

	/** Whether work is on the wire: a request not answered yet, a piece of a body on its way, or a
	 *  body the server is still writing, none of them a live answer's, and none a hole stream quiet
	 *  past the time core gives one (test/rest.node.test.ts, test/core.test.ts). */
	busy(): boolean {
		if (this.unanswered() > 0) return true;
		for (const e of this.#on_wire.keys()) if (this.#writing(e)) return true;
		return this.#loop.queued().some((t) => t.realm === 'net' && !this.#live.has(t));
	}

	/** When the next hole stream still being written has been quiet past the time core gives one
	 *  (`STREAM_QUIET_MS`): rest steps to it rather than past it (Infinity: none). */
	quiet_until(): number {
		let at = Infinity;
		for (const e of this.#on_wire.keys()) {
			const heard = this.#heard.get(e);
			if (heard !== undefined && !this.#live_bodies.has(e) && this.#deadlined(new URL(e.url)))
				at = Math.min(at, heard + STREAM_QUIET_MS);
		}
		return at > this.#loop.now ? at : Infinity;
	}

	#writing(e: Exchange): boolean {
		if (this.#live_bodies.has(e)) return false;
		const heard = this.#heard.get(e);
		return (
			heard === undefined ||
			!this.#deadlined(new URL(e.url)) ||
			this.#loop.now - heard <= STREAM_QUIET_MS
		);
	}

	/** When each body on the wire last had a piece reach its document (virtual ms). */
	readonly #heard = new WeakMap<Exchange, number>();

	/** Exchanges whose body is a live answer's (it never ends: not work in flight). */
	readonly #live_bodies = new WeakSet<Exchange>();

	/** Whether work of `realm`'s document is on the wire: a request of its not answered yet, its
	 *  response on the way, or a body to it still coming that is not a live answer's. */
	busy_for(realm: string): boolean {
		const its = (e: Exchange) => e.from === realm || e.for === realm;
		this.unanswered();
		for (const e of this.#open) if (its(e)) return true;
		for (const e of this.#on_wire.keys()) if (its(e) && this.#writing(e)) return true;
		return false;
	}

	isOffline(realm: string): boolean {
		return this.#offline.has(realm);
	}

	/** Each hold (`hold`), with the requests it keeps until it is let go. */
	readonly #holds = new Set<Hold>();

	/**
	 * Keeps each request that would go on the wire and that `match` names (its address, the document
	 * asking) off it until the returned function lets it go: each then starts its way from that
	 * moment, its fate drawn as it would be, once every hold that keeps it let it go. A test's
	 * ordering, on any build: a request's delays are drawn by its address, which holds the build's
	 * region ids (test/hidden-tab.node.test.ts). What is still held when the network ends fails.
	 *
	 * A batch of holes (a `POST` whose body is a JSON list of hole addresses: core's early-holes.ts,
	 * runtime/frame-nav.ts) that `match` does not name goes on its way, and `match` is asked about
	 * each hole it carries: the part of each one it names is kept back in the answer, with the
	 * answer's end, until every hold that keeps it let go, as a server that renders those holes
	 * slowly would send it. The other parts come as the server writes them.
	 */
	hold(match: (url: URL, realm: string) => boolean): () => void {
		const hold: Hold = { match, keeps: new Set(), parts: new Set() };
		this.#holds.add(hold);
		return () => {
			if (!this.#holds.delete(hold)) return;
			for (const held of hold.keeps) {
				held.by.delete(hold);
				if (held.by.size === 0) held.go();
			}
			for (const kept of hold.parts) {
				kept.by.delete(hold);
				if (kept.by.size === 0) kept.go();
			}
		};
	}

	/** The address of each request a hold keeps off the wire now (one called off or lost is not),
	 *  and of each batch a hold keeps parts of. */
	held(): string[] {
		const held = new Set([...this.#holds].flatMap((h) => [...h.keeps]));
		const parts = new Set([...this.#holds].flatMap((h) => [...h.parts]));
		return [...[...held].filter((h) => h.live()), ...parts].map((h) => h.url);
	}

	/** The parts of `body`'s batch (sent from `realm` to `url`) that the holds now keep back: none
	 *  when no hold names any hole it carries. */
	#kept_parts(body: string, url: URL, realm: string): KeptParts | null {
		const slots = new Set<string>();
		const by = new Set<Hold>();
		for (const hole of batch_addresses(body, url)) {
			const sig = hole.searchParams.get('sig');
			if (sig === null) continue;
			for (const h of this.#holds)
				if (h.match(hole, realm)) {
					slots.add(sig);
					by.add(h);
				}
		}
		if (by.size === 0) return null;
		const kept: KeptParts = { url: url.href, slots, by, go: () => {} };
		for (const h of by) h.parts.add(kept);
		return kept;
	}

	/** The network's world is over: each request still held fails, and no hold keeps any more. */
	end(): void {
		const held = new Set([...this.#holds].flatMap((h) => [...h.keeps]));
		this.#holds.clear();
		for (const h of held) h.drop();
	}

	/** Each calm tab's pace: ms added to every leg of its requests. */
	readonly #calm = new Map<string, number>();

	/** Spares `tab` (each of its documents) every fault but short delay: an oracle's reference
	 *  load. `pace` ms are added to each leg: a second reference at another speed shows what is time,
	 *  not state (a stamp of the render's moment), even when the run draws no delays. */
	calm(tab: string, pace = 0): void {
		this.#calm.set(tab, pace);
	}

	/** Is `realm` a calm tab's document (an oracle's reference load)? */
	is_calm(realm: string): boolean {
		return this.#calm.has(realm.split('#')[0]!);
	}

	/** The pace of a calm request (its tab's, or for a server's hop, the calm tab's it serves), or
	 *  null when the faults may hit it. */
	#pace(realm: string, behalf: string): number | null {
		return this.#calm.get(realm.split('#')[0]) ?? this.#calm.get(behalf.split('#')[0]) ?? null;
	}

	#on(f: FaultClass, r: Rng): boolean {
		return this.#faults.has(f) && r.chance(this.#rates[f]);
	}

	/** The stream `request` from `realm` draws its fate from. */
	#fate(realm: string, request: Request): Rng {
		const name = fate_name(realm, request.method, request.url);
		const n = this.#asked.get(name) ?? 0;
		this.#asked.set(name, n + 1);
		return this.#rng.fork(`${name} #${n}`);
	}

	/** One leg's latency: 1 ms with no delay faults; with them, mostly short and sometimes long. A
	 *  calm leg (`pace` not null) is never long, and is `pace` ms slower. */
	#latency(r: Rng, pace: number | null = null): number {
		if (!this.#faults.has('delay')) return 1 + (pace ?? 0);
		const long = this.#faults.has('reorder') && r.chance(this.#rates.reorder);
		const ms = long ? r.between(200, 3000) : r.between(5, 120);
		// (a calm leg is never a long one: two long legs on a reference load's peer hop passed the
		// peer's 5 s timeout, and the app rightly answered 504; gen 23, seed 23023. The same draws
		// either way, so every other leg of a run replays as it did)
		return (pace !== null && long ? 5 + (ms % 116) : ms) + (pace ?? 0);
	}

	/** Sends `request` from `realm` to `handler`; the answer comes when the loop says. `ended` hears
	 *  when its body has all come (`true`) or broke off on the way (`false`): a browser's resource
	 *  timing entry lands then. */
	send(realm: string, request: Request, handler: Handler, ended?: Ended): Promise<Response> {
		// (the document this request is for: its own, or, for a server's hop, the document whose
		// request the server was answering)
		const asked = asked_by.getStore();
		const behalf = asked ?? realm;
		const ex: Exchange = {
			id: ++this.#ids,
			from: realm,
			...(asked !== undefined && { for: asked }),
			method: request.method,
			url: request.url,
			at: this.#loop.now,
			status: 'pending',
			cut: false,
			tampered: false,
			duplicated: false,
			redirected: false
		};
		this.exchanges.push(ex);
		this.#open.add(ex);
		const loop = this.#loop;
		const fate = this.#fate(realm, request);
		return new Promise<Response>((answered, failed) => {
			// (a document left hears nothing: a drop, a redirect or an error due after it never lands)
			const heard = () => !this.#left.has(realm);
			const resolve = (r: Response) => heard() && answered(r);
			const reject = (e: unknown) => heard() && failed(e);
			const fail = (why: string) => reject(new TypeError(`Failed to fetch (${why})`));
			// (offline is the tab's, whichever document it shows: `tab-2#3` is tab-2's)
			if (this.#offline.has(realm) || this.#offline.has(realm.split('#')[0])) {
				ex.status = 'offline';
				loop.add('net', `offline ${ex.id}`, 0, () => fail('offline'));
				return;
			}
			const signal = request.signal;
			// The server's end of the connection: its request is called off once the connection
			// closes (the client calls it off, its document is left or goes offline, the body is
			// cut or cancelled), as a Node server's request signal is (test/core.test.ts).
			const line = new AbortController();
			const hang_up = () => line.abort(new DOMException('The connection closed', 'AbortError'));
			signal?.addEventListener('abort', hang_up, { once: true });
			const aborted = () => {
				// (its page called it off before an answer came: nothing is on its way for it now)
				if (ex.status === 'pending') ex.status = 'aborted';
				reject(signal.reason ?? new DOMException('aborted', 'AbortError'));
			};
			if (signal?.aborted) return aborted();
			signal?.addEventListener('abort', aborted, { once: true });
			// (a server's hop made while answering a calm tab is calm too: the reference load's peer
			// hop was dropped, and its page was the peer's 500; gen 12, seed 60)
			const pace = this.#pace(realm, behalf);
			const calm = pace !== null;
			if (!calm && this.#on('drop', fate)) {
				ex.status = 'dropped';
				loop.add('net', `drop ${ex.id}`, this.#latency(fate), () => fail('connection lost'));
				return;
			}
			// an edge or proxy that sends a region's request to another origin (an open redirect, a
			// misrouted CDN): the page must never paint what comes back (INVARIANTS.md HOLE-TRUST)
			const target = new URL(request.url);
			if (!calm && this.#redirectable(target) && this.#on('redirect', fate)) {
				ex.status = 302;
				ex.redirected = true;
				const location = ELSEWHERE + target.pathname + target.search;
				loop.add('net', `redirect ${ex.id}`, this.#latency(fate), () =>
					resolve(new Response(null, { status: 302, headers: { location } }))
				);
				return;
			}
			if (!calm && asked !== undefined && this.#downable(target) && this.#on('down', fate)) {
				const status = fate.chance(0.5) ? 500 : 503;
				ex.status = status;
				ex.down = true;
				loop.add('net', `down ${ex.id}`, this.#latency(fate), () =>
					resolve(new Response('unavailable', { status }))
				);
				return;
			}
			const dup = !calm && this.#on('duplicate', fate);
			ex.duplicated = dup;
			const cut = !calm && this.#on('cut', fate);
			const tamper = !calm && this.#on('tamper', fate);
			const stall = !calm && this.#on('stall', fate) ? fate.between(10_000, 40_000) : 0;
			if (stall > 0) ex.stalled = true;
			// (half of them midway: the head on time, then the body quiet after its first piece)
			const midway = stall > 0 && fate.chance(0.5) ? stall : 0;
			// (until its answer comes, its tab going offline fails it: `offline`)
			let lost = false;
			/** The parts a hold keeps back of this batch's answer, once its body is read. */
			let parts: Promise<KeptParts | null> | null = null;
			this.#on_wire.set(ex, (why) => {
				lost = true;
				hang_up();
				if (why === 'left') {
					ex.status = 'aborted';
					return;
				}
				ex.status = 'offline';
				loop.add('net', `offline ${ex.id}`, 0, () => fail(why));
			});
			signal?.addEventListener('abort', () => this.#on_wire.delete(ex), { once: true });
			const on_its_way = () =>
				loop.add(
					'net',
					`request ${ex.id} ${request.method} ${new URL(request.url).pathname}`,
					this.#latency(fate, pace),
					() => {
						// (the duplicate is a connection of its own, closed once its answer is thrown away)
						const copy_line = dup ? new AbortController() : null;
						const copy =
							copy_line !== null
								? new Request(request.clone(), { signal: copy_line.signal })
								: null;
						const address = calm
							? REFERENCE_ADDRESS
							: (this.#addresses.get(behalf.split('#')[0]) ?? VISITOR_ADDRESS);
						ex.address = address;
						const answer = (r: Request) =>
							answering.run(ex, () =>
								asked_by.run(behalf, () => client.run(address, () => handler(r)))
							);
						void answer(new Request(request, { signal: line.signal }))
							.then(async (response) => {
								// the duplicate is answered too, and its answer thrown away (as a proxy's retry)
								if (copy !== null)
									await answer(copy).then(
										(r) => {
											copy_line?.abort(new DOMException('The connection closed', 'AbortError'));
											return r.body?.cancel();
										},
										() => {}
									);
								// (called off before it came, it stays `aborted`: the client never got it)
								if (!lost && !signal?.aborted) ex.status = response.status;
								ex.build = response.headers.get(ANSWERED_BY) ?? undefined;
								const leg = this.#latency(fate, pace) + stall - midway;
								loop.add('net', `response ${ex.id} ${response.status}`, leg, () => {
									if (signal?.aborted || lost) {
										hang_up();
										void response.body?.cancel();
										return;
									}
									this.#on_wire.delete(ex);
									resolve(
										this.#deliver(
											ex,
											response,
											fate,
											cut,
											tamper,
											signal,
											pace,
											midway,
											ended,
											hang_up,
											parts
										)
									);
								});
							})
							.catch((error: unknown) => {
								if (lost) return;
								this.#on_wire.delete(ex);
								ex.status = 500;
								loop.add('net', `error ${ex.id}`, this.#latency(fate, pace), () =>
									fail(error instanceof Error ? error.message : String(error))
								);
							});
					}
				);
			const by = new Set([...this.#holds].filter((h) => h.match(target, realm)));
			if (by.size === 0) {
				// (a batch's holes are in its body, read only while a test holds requests: a run with
				// no hold answers each request as it did)
				if (this.#holds.size > 0 && request.method === 'POST')
					parts = request
						.clone()
						.text()
						.then((body) => this.#kept_parts(body, target, realm));
				return void on_its_way();
			}
			const held: Held = {
				url: request.url,
				live: () => !lost && !signal?.aborted,
				by,
				go: () => {
					if (!lost && !signal?.aborted) on_its_way();
				},
				drop: () => {
					if (lost || signal?.aborted) return;
					lost = true;
					this.#on_wire.delete(ex);
					hang_up();
					ex.status = 'aborted';
					fail('its world ended');
				}
			};
			for (const h of by) h.keeps.add(held);
		});
	}

	/**
	 * The response as the client gets it: its body streamed as the server writes it, each piece a
	 * loop task (in order, each after the seed's latency), maybe cut or changed on the way. Streamed,
	 * not read whole first: a live answer (server-sent events, a long poll) never ends.
	 */
	#deliver(
		ex: Exchange,
		response: Response,
		fate: Rng,
		cut: boolean,
		tamper: boolean,
		signal: AbortSignal | undefined,
		pace: number | null,
		midway = 0,
		heard?: Ended,
		hang_up: () => void = () => {},
		parts: Promise<KeptParts | null> | null = null
	): Response {
		const headers = new Headers(response.headers);
		headers.delete('content-length');
		const init = { status: response.status, statusText: response.statusText, headers };
		const done = (whole: boolean) => heard?.(whole, response.status);
		const source = response.body?.getReader();
		if (source === undefined || response.status === 204 || response.status === 304) {
			done(true);
			return new Response(null, init);
		}
		// (only an answer made for this request is changed: a build's static files travel over TLS
		// from immutable URLs, and a broken byte in one is a broken script, which no app can defend;
		// a page or a region's answer is what the app must refuse when it does not verify)
		const asset = /javascript|css|font|image/.test(response.headers.get('content-type') ?? '');
		// (a page's own HTML is read as it passes: the text a reshape pass's render changed, which
		// the restore owes back, oracles.ts `text_restored`)
		const page =
			ex.for === undefined &&
			ex.method === 'GET' &&
			/text\/html/.test(response.headers.get('content-type') ?? '');
		const text = page ? new TextDecoder() : null;
		// (a page store's copy, rendered by another request: what it left out is that request's)
		const copy = /^(hit|join|stored)$/.test(response.headers.get('x-ogygia-postrender') ?? '');
		let html = '';
		const loop = this.#loop;
		let to!: ReadableStreamDefaultController<Uint8Array>;
		let ended = false;
		/** The body is over (whole, cut, called off or left): off the wire, so its document is not
		 *  busy with it (test/core.test.ts, "off the wire"). */
		let kept: KeptParts | null = null;
		const end = (): void => {
			ended = true;
			ex.ended_at ??= loop.now;
			this.#on_wire.delete(ex);
			if (kept !== null) for (const h of kept.by) h.parts.delete(kept);
		};
		const opened = loop.now;
		this.#heard.set(ex, opened);
		let last = loop.now;
		let piece = 0;
		const send = (label: string, deliver: () => void, now = false): void => {
			const quiet = piece === 1 ? midway : 0;
			const at = now
				? loop.now
				: Math.max(last, loop.now + (piece === 0 ? 0 : this.#latency(fate, pace)) + quiet);
			// (a body still coming LIVE_AFTER_MS after its head, each piece soon after the one before,
			// is a live answer: it never ends, and rest does not wait on it. A stalled body's quiet
			// piece is written with its head, so it is never one)
			const live = loop.now - opened >= LIVE_AFTER_MS && at - last <= LIVE_GAP_MS;
			last = at;
			const task = loop.add('net', `${label} ${ex.id}.${piece++}`, at - loop.now, () => {
				if (ended) return;
				this.#heard.set(ex, loop.now);
				try {
					deliver();
				} catch {
					// ok: the client cancelled the body; what is still on the way is dropped
				}
			});
			if (live) {
				this.#live.add(task);
				this.#live_bodies.add(ex);
			}
		};
		const stop = (why: string, offline = false): void => {
			if (offline) ex.lost = true;
			else ex.cut = true;
			send(
				'cut',
				() => {
					to.error(new TypeError(`network error: ${why}`));
					end();
					done(false);
				},
				offline
			);
			hang_up();
			void source.cancel().catch(() => {});
		};
		const finish = (): void =>
			send('end', () => {
				to.close();
				end();
				done(true);
			});
		/** The pieces a hold keeps back (a part it names, the end mark after it), in order, and
		 *  whether the end is kept back too. */
		const parked: Uint8Array[] = [];
		let end_parked = false;
		const keeps = (bytes: Uint8Array): boolean => {
			if (kept === null || kept.by.size === 0) return false;
			const text = new TextDecoder().decode(bytes);
			return (
				text.includes(PARTS_DONE) || [...kept.slots].some((s) => text.includes(`${PART_SLOT}${s}"`))
			);
		};
		const pump = async (): Promise<void> => {
			if (parts !== null) {
				kept = await parts;
				if (kept !== null)
					kept.go = () => {
						for (const bytes of parked.splice(0)) send('chunk', () => to.enqueue(bytes));
						if (end_parked) finish();
					};
			}
			for (;;) {
				let read: ReadableStreamReadResult<Uint8Array>;
				try {
					// (a streamed body's chunks are made as they are read: still this exchange's answer)
					read = await answering.run(ex, () => source.read());
				} catch {
					return stop('the server failed midway');
				}
				if (ended) return;
				if (read.done) {
					if (cut) return stop('the stream was cut');
					if (text !== null) {
						html += text.decode();
						ex.restore_owes = owed_text(html);
						ex.rewrite_misses = rewrite_misses(html, copy);
					}
					if (kept !== null && kept.by.size > 0) {
						end_parked = true;
						return;
					}
					return finish();
				}
				let bytes = read.value;
				if (bytes.length === 0) continue;
				if (keeps(bytes)) {
					parked.push(bytes);
					continue;
				}
				if (text !== null) html += text.decode(bytes, { stream: true });
				if (cut && fate.chance(0.5)) return stop('the stream was cut');
				if (tamper && !asset && !ex.tampered) {
					ex.tampered = true;
					bytes = bytes.slice();
					const at = fate.int(bytes.length);
					bytes[at] = bytes[at] ^ (1 + fate.int(255));
				}
				// (a piece of the server's write may arrive in two: a reader must not assume whole writes)
				const halves =
					bytes.length > 1 && fate.chance(0.3)
						? [bytes.subarray(0, fate.between(1, bytes.length - 1)), null]
						: [bytes];
				if (halves[1] === null) halves[1] = bytes.subarray(halves[0]!.length);
				for (const h of halves) send('chunk', () => to.enqueue(h!));
			}
		};
		const stream = new ReadableStream<Uint8Array>({
			start: (controller) => {
				to = controller;
			},
			cancel: () => {
				end();
				hang_up();
				void source.cancel().catch(() => {});
			}
		});
		signal?.addEventListener(
			'abort',
			() => {
				if (ended) return;
				end();
				try {
					to.error(signal.reason ?? new DOMException('aborted', 'AbortError'));
				} catch {
					// ok: already closed
				}
				void source.cancel().catch(() => {});
			},
			{ once: true }
		);
		// (a body still coming breaks off when its tab goes offline; its document left, the rest
		// never comes)
		this.#on_wire.set(ex, (why) => {
			if (ended) return;
			if (why === 'offline') return stop(why, true);
			end();
			hang_up();
			void source.cancel().catch(() => {});
		});
		void pump();
		return new Response(stream, init);
	}
}
