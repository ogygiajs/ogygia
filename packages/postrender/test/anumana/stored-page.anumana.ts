/**
 * StoredPage (internal/formal/designs/StoredPage.tla, promises/StoredPagePromise.tla) on
 * postrender's real server half (src/server.ts `page`, `response` and `done`, over registry.ts's
 * flights, `store_render`, the self-evict outbox and `invalidate`): two GETs of one page while an
 * editor clears it once.
 *
 * The store is the model's: each get, put and evict of the page lands (a get reads, a put writes,
 * an evict deletes) on a timer, then answers on another (a put takes longer than a get or an evict), in any order the timers allow, as the store
 * contract (`PostrenderStore`) promises none. Timers, not requests: the self-evict outbox gives a
 * take-back up after 2 s, and a store that answers within that is the design's (a store that gives
 * up is Outbox's). Calls for any other key (the deploy check's build marker) answer at once. A
 * GET's render takes longer than a store call, and renders the version of the page the clears started so far make.
 */
import { always, can, eventually, model, notChecked, reaches, state } from 'anumana';
import { scope, type Scope } from '@ogygia/machine';
import { startPlugin } from '@ogygia/core/plugin/testing';
import type { RequestContext } from '@ogygia/core/plugin';
import server, { type PostrenderServerOptions } from '../../src/server.ts';
import {
	install,
	invalidate,
	mark_handled,
	reset_for_tests,
	type Runtime
} from '../../src/registry.ts';
import type { PostrenderEntry, PostrenderStore } from '../../src/types.ts';

const PATH = '/a/';
const ORIGIN = 'http://x.test';
const VIA = 'x-ogygia-postrender';
const MAX_REQUESTS = 2;
const MAX_CLEARS = 1;
/** A render takes longer than a store call (2 ms), so a clear can start and answer while one renders. */
const RENDER_MS = 5;
const OPTIONS: PostrenderServerOptions = { ttl: 60, default: true };
const PLUGIN = startPlugin(server, { name: '@ogygia/postrender', options: OPTIONS });
const NO_COOKIES = {
	get: no_cookie,
	getAll: no_cookies,
	set: no_write,
	delete: no_write
};

/** A timer of the model's out: a store call of the page (whose, a GET's or the clear's, what, and
 *  whether it landed), or a GET's render. The line, in the order they were set, is what tells
 *  timers of one delay apart. */
interface Call {
	by: string;
	op: 'get' | 'put' | 'evict' | 'render';
	landed: boolean;
}

type Status = 'idle' | 'page' | 'render' | 'response' | 'done';
type Ctx = RequestContext<PostrenderServerOptions, { flight: unknown }>;

interface Req {
	status: Status;
	/** It opened the page's flight: its render is the one the others join. */
	opened: boolean;
	/** The version its render renders. */
	version: number;
	/** The clears answered when it came. */
	since: number;
	/** How it was answered (`fresh`: its own render, stored nowhere), and with which version. */
	via: string;
	got: number;
}

function no_cookie(): undefined {
	return undefined;
}

function no_cookies(): never[] {
	return [];
}

function no_write(): void {}

/** The version a page's HTML carries, or -1 for none. */
function version_of(html: string | undefined): number {
	const v = html === undefined ? undefined : /data-v="(\d+)"/.exec(html)?.[1];
	return v === undefined ? -1 : Number(v);
}

/** The store: what it keeps for the page, as each call lands. */
class StoreServer {
	/** The entry it keeps; the state holds its version, all a rule reads. */
	#page: PostrenderEntry | null = null;
	kept = state({
		held: -1,
		/** The page it keeps was written after a clear started, by a render from before it. */
		stale_write: false,
		/** In this step, a page from before the clear was taken out after a clear started. */
		took_stale: false
	});
	/** Clears started, as the world counts them. */
	epoch = 0;

	held(): number {
		return this.kept.held;
	}

	land(op: 'get' | 'put' | 'evict', entry: PostrenderEntry | null): PostrenderEntry | null {
		this.kept.took_stale = false;
		if (op === 'get') return this.#page;
		if (op === 'put') {
			this.#page = entry;
			this.kept.held = version_of(entry?.kind === 'page' ? entry.html : undefined);
			this.kept.stale_write = this.kept.held < this.epoch;
			return null;
		}
		if (this.kept.stale_write && this.kept.held < this.epoch) this.kept.took_stale = true;
		this.#page = null;
		this.kept.held = -1;
		this.kept.stale_write = false;
		return null;
	}
}

/** The store client postrender is handed: the page's calls land and answer on timers, the rest
 *  answer at once. */
class ModelStore implements PostrenderStore {
	readonly #other = new Map<string, PostrenderEntry>();
	readonly #by: string;
	readonly #server: StoreServer;
	readonly #calls: Call[];
	/** Owns the timers each call lands and answers on. */
	readonly #owner: Scope = scope();

	constructor(by: string, server: StoreServer, calls: Call[]) {
		this.#by = by;
		this.#server = server;
		this.#calls = calls;
	}

	get(key: string): Promise<PostrenderEntry | null> {
		if (key !== PATH) return Promise.resolve(this.#other.get(key) ?? null);
		return this.#call('get', null);
	}

	put(key: string, entry: PostrenderEntry): Promise<void> {
		if (key !== PATH) return Promise.resolve(void this.#other.set(key, entry));
		return this.#call('put', entry).then(ModelStore.#nothing);
	}

	evict(key: string): Promise<void> {
		if (key !== PATH) return Promise.resolve(void this.#other.delete(key));
		return this.#call('evict', null).then(ModelStore.#nothing);
	}

	evictWhere(): Promise<void> {
		return Promise.resolve();
	}

	evictByTag(): Promise<string[]> {
		return Promise.resolve([]);
	}

	async #call(
		op: Exclude<Call['op'], 'render'>,
		entry: PostrenderEntry | null
	): Promise<PostrenderEntry | null> {
		const call: Call = { by: this.#by, op, landed: false };
		this.#calls.push(call);
		const lands = new Promise<void>(this.#lands.bind(this, op === 'put'));
		const answers = new Promise<void>(this.#answers.bind(this, op === 'put'));
		await lands;
		call.landed = true;
		const read = this.#server.land(op, entry);
		await answers;
		this.#calls.splice(this.#calls.indexOf(call), 1);
		return read;
	}

	/** A put (`slow`) takes longer than a get or an evict, so a clear that starts while one is out
	 *  can land before it or after it. */
	#lands(slow: boolean, resolve: () => void): void {
		this.#owner.timeout(resolve, slow ? 3 : 1);
	}

	/** A moment after it lands, set with it: a call takes no longer however long people wait. */
	#answers(slow: boolean, resolve: () => void): void {
		this.#owner.timeout(resolve, slow ? 4 : 2);
	}

	static #nothing(this: void): void {}
}

/** The real server half, two GETs of the page, the clears and the store. */
class StoredPageWorld {
	readonly #store = new StoreServer();
	/** Owns the timers each render takes. */
	readonly #owner: Scope = scope();
	seen = state({
		reqs: [] as Req[],
		epoch: 0,
		cleared: 0,
		/** The store calls of the page and the renders out. */
		calls: [] as Call[],
		/** The version the last stored render stored. */
		stored: -1,
		warned: [] as string[],
		/** In this step, a GET joined a render and was served what it stored. */
		served_join: false,
		/** In this step, a GET was served the stored copy. */
		served_hit: false
	});

	constructor() {
		reset_for_tests();
		install({ store: new ModelStore('clear', this.#store, this.seen.calls) });
		console.warn = this.#warned.bind(this);
	}

	/** A GET comes: the call runs until it is answered and done. */
	async get(): Promise<void> {
		this.#new_step();
		if (this.seen.reqs.length >= MAX_REQUESTS) return;
		const r = this.seen.reqs.length;
		this.seen.reqs.push({
			status: 'idle',
			opened: false,
			version: -1,
			since: this.seen.cleared,
			via: 'none',
			got: -1
		});
		await this.#request(r);
	}

	/** An editor clears the page: the call runs until the clear is answered. */
	async clear(): Promise<void> {
		this.#new_step();
		if (this.seen.epoch >= MAX_CLEARS) return;
		this.seen.epoch++;
		this.#store.epoch = this.seen.epoch;
		await invalidate(PATH);
		this.seen.cleared++;
	}

	not_before(): boolean {
		return this.seen.reqs.every(StoredPageWorld.#not_before);
	}

	not_kept(): boolean {
		const held = this.#store.held();
		return !this.#quiet() || held === -1 || held >= this.seen.epoch;
	}

	let_go(): boolean {
		const joined = this.seen.reqs.some(this.#joined.bind(this));
		return !joined || this.seen.reqs.some(this.#renders_now.bind(this));
	}

	once(): boolean {
		const versions = this.seen.reqs
			.filter(StoredPageWorld.#opened_render)
			.map(StoredPageWorld.#version);
		return new Set(versions).size === versions.length;
	}

	stored(): boolean {
		const quiet = this.#quiet() && this.seen.stored === this.seen.epoch;
		return !quiet || this.#store.held() === this.seen.epoch;
	}

	warns_nothing(): boolean {
		return this.seen.warned.length === 0;
	}

	answered(): boolean {
		return this.seen.reqs.every(StoredPageWorld.#done);
	}

	join_served(): boolean {
		return this.seen.served_join;
	}

	hit_served(): boolean {
		return this.seen.served_hit;
	}

	stale_taken_out(): boolean {
		return this.#store.kept.took_stale;
	}

	/** Nothing is out: no store call of the page and no clear. */
	#quiet(): boolean {
		return (
			!this.seen.calls.some(StoredPageWorld.#store_call) && this.seen.cleared === this.seen.epoch
		);
	}

	/** GET `i` waits on a render it joined: it asks for the page, and has no get out. */
	#joined(req: Req, i: number): boolean {
		return (
			req.status === 'page' && !this.seen.calls.some(StoredPageWorld.#get_of.bind(undefined, i))
		);
	}

	/** GET `i` renders the page's flight, of the version the clears so far make. */
	#renders_now(req: Req): boolean {
		const flight = req.opened && (req.status === 'render' || req.status === 'response');
		return flight && req.version === this.seen.epoch;
	}

	/** The witnesses of `reaches` say what happened in this step only. */
	#new_step(): void {
		this.seen.served_join = false;
		this.seen.served_hit = false;
	}

	async #request(r: number): Promise<void> {
		const req = this.seen.reqs[r]!;
		const ctx = PLUGIN.ctx(new Request(`${ORIGIN}${PATH}`), {
			cookies: NO_COOKIES as never
		}) as unknown as Ctx;
		const runtime: Runtime = {
			store: new ModelStore(`r${r}`, this.#store, this.seen.calls),
			edges: []
		};
		mark_handled(ctx.event, runtime);
		req.status = 'page';
		try {
			const hit = await server.page?.(ctx as never);
			if (hit) return await this.#answered(req, hit);
			req.opened = ctx.state.flight !== null;
			req.version = this.seen.epoch;
			req.status = 'render';
			this.seen.calls.push({ by: `r${r}`, op: 'render', landed: false });
			await new Promise<void>(this.#render.bind(this));
			this.seen.calls.splice(
				this.seen.calls.findIndex(StoredPageWorld.#render_of.bind(undefined, r)),
				1
			);
			req.status = 'response';
			const res = new Response(
				`<html><head></head><body><p data-v="${req.version}">a</p></body></html>`,
				{ status: 200, headers: { 'content-type': 'text/html' } }
			);
			await this.#answered(req, (await server.response?.(ctx as never, res)) ?? res);
		} finally {
			await server.done?.(ctx as never);
		}
	}

	#render(resolve: () => void): void {
		this.#owner.timeout(resolve, RENDER_MS);
	}

	async #answered(req: Req, res: Response): Promise<void> {
		this.#new_step();
		req.via = res.headers.get(VIA) ?? 'fresh';
		req.got = version_of(await res.text());
		req.status = 'done';
		if (req.via === 'stored') this.seen.stored = req.got;
		if (req.via === 'join') this.seen.served_join = true;
		if (req.via === 'hit') this.seen.served_hit = true;
	}

	#warned(...args: unknown[]): void {
		this.seen.warned.push(args.map(String).join(' '));
	}

	static #not_before(this: void, req: Req): boolean {
		return req.status !== 'done' || req.got >= req.since;
	}

	static #get_of(this: void, i: number, call: Call): boolean {
		return call.by === `r${i}` && call.op === 'get';
	}

	static #render_of(this: void, i: number, call: Call): boolean {
		return call.by === `r${i}` && call.op === 'render';
	}

	static #store_call(this: void, call: Call): boolean {
		return call.op !== 'render';
	}

	static #opened_render(this: void, req: Req): boolean {
		return req.opened && req.status === 'render';
	}

	static #version(this: void, req: Req): number {
		return req.version;
	}

	static #done(this: void, req: Req): boolean {
		return req.status === 'done';
	}
}

function setup(): void {
	const w = new StoredPageWorld();
	can('a GET of the page comes', w.get.bind(w));
	can('an editor clears the page (invalidate)', w.clear.bind(w));
	always(
		'no GET that came after a clear answered is served the page from before it',
		w.not_before.bind(w)
	);
	always(
		'once no store call and no clear is out, the store keeps no page from before the last clear',
		w.not_kept.bind(w)
	);
	always('no GET waits on a render a clear ended', w.let_go.bind(w));
	always('one render of each version of the page at a time', w.once.bind(w));
	always(
		'once nothing is out, a version stored since the last clear is what the store keeps',
		w.stored.bind(w)
	);
	always('postrender warns nothing', w.warns_nothing.bind(w));
	eventually('every GET is answered', w.answered.bind(w));
	reaches('a GET joins a render and is served what it stored', w.join_served.bind(w));
	reaches('a GET is served the stored copy', w.hit_served.bind(w));
	reaches(
		'a page a render from before the clear wrote after it started is taken out of the store',
		w.stale_taken_out.bind(w)
	);
	notChecked(
		'refusals (a render that read something personal, a non-200, streamed promises), the build label and the TTL, hosts',
		'clears by prefix or source (TagIndex), posts’ self-evict, the edges’ purges, the deploy check (DeployThaw)',
		'the store failing, and a store that gives up a take-back (Outbox), HEAD requests, 304s and stitched pages',
		`more than ${MAX_REQUESTS} GETs, or ${MAX_CLEARS} clear`
	);
}

model('stored page', { steps: 16 }, setup);
