/**
 * TagIndex (internal/formal/designs/TagIndex.tla, promises/TagIndexPromise.tla) on postrender's
 * real server half (src/server.ts `page`, `response` and `done`) and its clears by source
 * (registry.ts `invalidate_tags`, over `store_render`, `store_hit` and the self-evict outbox): two
 * GETs of one page, one after another, while an editor clears source A or B once.
 *
 * The store's put is a real `CloudflareKvStore`'s (one key per tag, then the page) and its get,
 * take and take-back are a real `ValkeyStore`'s, both over one keyspace of the model's (a KV tag
 * key `og:t:<tag>:<path>` is the member `<path>` of the set `og:t:<tag>`). The put's write of the
 * source's key and of the page, a take of a source's tag (through `lua-fake.ts`, the take script's
 * own copy: #3088) and a take-back of the page land on one timer and answer on another, both set
 * when the call goes out: a call takes no longer however long people wait, so the self-evict's 2 s
 * never runs out (a take-back it gives up on is Outbox's). The page's write takes longer than a
 * take, so a clear that starts while it is out can land before it or after it. A part of the put may be lost before it
 * lands, and the page's write may land and its answer be lost (one failure a run). A take due
 * while a put is between its two parts lands right after them, as in the design. Every other call (a get, the deploy
 * check's build marker, the build's tag) answers at once. A GET's render takes longer than a store call and reads
 * its source (the first GET's A, the second's B), at the version the clears of it started so far
 * make.
 */
import { always, can, eventually, model, notChecked, pick, reaches, state } from 'anumana';
import { scope, type Scope } from '@ogygia/machine';
import { startPlugin } from '@ogygia/core/plugin/testing';
import type { RequestContext } from '@ogygia/core/plugin';
import server, { type PostrenderServerOptions } from '../../src/server.ts';
import {
	install,
	invalidate_tags,
	mark_handled,
	reset_for_tests,
	type Runtime
} from '../../src/registry.ts';
import { ValkeyStore, type ValkeyLike } from '../../src/adapters/valkey.ts';
import { CloudflareKvStore, type KvNamespaceLike } from '../../src/adapters/cloudflare-kv.ts';
import type { PostrenderEntry, PostrenderPutOptions, PostrenderStore } from '../../src/types.ts';
import { eval_args, run_script } from '../lua-fake.ts';

const PATH = '/a/';
const PAGE_KEY = `og:a:${PATH}`;
const SOURCE_NS = 'og:t:s:';
const ORIGIN = 'http://x.test';
const VIA = 'x-ogygia-postrender';
const MAX_GETS = 2;
/** The source each GET's render reads: two renders that read two sources are what #3086 needs. */
const READS: readonly Tag[] = ['A', 'B'];
const MAX_CLEARS = 1;
const OPTIONS: PostrenderServerOptions = { ttl: 60, default: true };
const PLUGIN = startPlugin(server, {
	name: '@ogygia/postrender',
	options: OPTIONS
});
const NO_COOKIES = {
	get: no_cookie,
	getAll: no_cookies,
	set: no_write,
	delete: no_write
};

type Tag = 'A' | 'B';
type Status = 'idle' | 'page' | 'render' | 'response' | 'done';
type Ctx = RequestContext<PostrenderServerOptions, { flight: unknown }>;

/** What a render read: a source and its version (`none` at 0: nothing). */
interface Read {
	tag: string;
	v: number;
}

/** A timer of the model's out: a store call (the put's write of a source's key, or of the page, a
 *  take of a source, a take-back of the page) and whether it landed, or a GET's render. The line,
 *  in the order they were set, is what tells timers of one delay apart. */
interface Held {
	what: 'tag' | 'page' | 'take' | 'back' | 'render';
	tag: string;
	/** `waits`: a take due while a put is between its two parts, which lands right after them. */
	phase: 'out' | 'waits' | 'landed';
}

/** A command on the keyspace, or a script (`keys` and `args` as EVAL takes them). */
interface Op {
	cmd: string;
	args: string[];
	script?: string;
	keys?: string[];
}

interface Req {
	status: Status;
	/** What its render reads. */
	read: Read;
	/** Each source's version the clears had answered when it came. */
	came: Record<Tag, number>;
	/** How it was answered (`fresh`: its own render, stored nowhere), and what with. */
	via: string;
	got: Read;
	/** A clear started while its render was out: a clear by source ends every render in flight. */
	stale: boolean;
}

interface Clear {
	tag: Tag;
	done: boolean;
}

function no_cookie(): undefined {
	return undefined;
}

function no_cookies(): never[] {
	return [];
}

function no_write(): void {}

/** What a page's HTML says its render read. */
function read_of(html: string | undefined): Read {
	const m = html === undefined ? null : /data-t="([^"]+)" data-v="(\d+)"/.exec(html);
	return m ? { tag: m[1]!, v: Number(m[2]) } : { tag: 'none', v: 0 };
}

/** The server both store clients speak to. What it keeps for the page, and which sources' sets
 *  hold it, is the state; the rest (the build marker, the build's tag) follows from the GETs. */
class Keyspace {
	readonly #pages = new Map<string, string>();
	readonly #sets = new Map<string, Set<string>>();
	kept = state({
		page: { tag: 'none', v: 0 } as Read,
		filed: { A: false, B: false } as Record<Tag, boolean>,
		/** In this step, a stored page was deleted: by a clear's take, or by a take-back. */
		took: 'none' as 'none' | 'take' | 'back'
	});

	/** One command, answered at once. */
	call(cmd: string, ...args: string[]): unknown {
		const [k, ...rest] = args;
		switch (cmd) {
			case 'GET':
				return this.#pages.get(k!) ?? null;
			case 'SET':
				this.#pages.set(k!, rest[0]!);
				return this.#show('OK');
			case 'DEL':
				for (const key of args) {
					this.#pages.delete(key);
					this.#sets.delete(key);
				}
				return this.#show(args.length);
			case 'SADD':
				this.#set(k!).add(rest[0]!);
				return this.#show(1);
			case 'SMEMBERS':
				return [...(this.#sets.get(k!) ?? [])];
			case 'TTL':
			case 'PTTL':
				return this.#pages.has(k!) || this.#sets.has(k!) ? -1 : -2;
			case 'SISMEMBER':
				return this.#sets.get(k!)?.has(rest[0]!) ? 1 : 0;
			case 'EXPIRE':
				return 1;
			default:
				throw new Error(`the model's server has no ${cmd}`);
		}
	}

	/** Runs `op` whole, as the server does; `by` deletes the page, if it goes. */
	run(op: Op, by: Keyspace['kept']['took']): unknown {
		const had = this.kept.page.tag !== 'none';
		const out =
			op.script === undefined
				? this.call(op.cmd, ...op.args)
				: run_script(this.call.bind(this), op.script, op.keys!, op.args);
		this.kept.took = had && this.kept.page.tag === 'none' ? by : 'none';
		return out;
	}

	/** A KV write: a tag key is the member `<path>` of its tag's set. */
	write(key: string, value: string): void {
		if (key.startsWith('og:t:')) this.call('SADD', key.slice(0, -PATH.length - 1), PATH);
		else this.call('SET', key, value);
	}

	#set(key: string): Set<string> {
		let set = this.#sets.get(key);
		if (!set) this.#sets.set(key, (set = new Set()));
		return set;
	}

	#show<T>(out: T): T {
		const raw = this.#pages.get(PAGE_KEY);
		this.kept.page = raw === undefined ? { tag: 'none', v: 0 } : read_of(JSON.parse(raw).html);
		this.kept.filed.A = this.#sets.get(`${SOURCE_NS}A`)?.has(PATH) === true;
		this.kept.filed.B = this.#sets.get(`${SOURCE_NS}B`)?.has(PATH) === true;
		return out;
	}
}

/** The calls the model holds: each lands on a timer and answers on another, set together. A put's
 *  two parts land with nothing between them, as the design has it (Valkey's put is one script;
 *  a take between a KV put's two parts is not modelled). */
class Holder {
	readonly #keys: Keyspace;
	readonly #seen: { line: Held[]; failed: boolean };
	/** Owns the timers each call lands and answers on. */
	readonly #owner: Scope = scope();
	/** The put is between its two parts: its source's key landed, its page has not. */
	#half = false;
	/** The takes that wait for the put's page to land. */
	readonly #waiting: (() => void)[] = [];

	constructor(keys: Keyspace, seen: { line: Held[]; failed: boolean }) {
		this.#keys = keys;
		this.#seen = seen;
	}

	/** `op` out as `what`. While no call failed in the run, a part of a put may be lost before it
	 *  lands, and the page's write may land and its answer be lost. */
	async hold(what: Held['what'], tag: string, op: Op): Promise<unknown> {
		const held: Held = { what, tag, phase: 'out' };
		this.#seen.line.push(held);
		const lands = new Promise<void>(this.#lands.bind(this, what === 'page'));
		// (a source's key answers as it lands: the design's put lands in two parts, then answers)
		const answers =
			what === 'tag' ? null : new Promise<void>(this.#answers.bind(this, what === 'page'));
		await lands;
		if (what === 'take' && this.#half) {
			held.phase = 'waits';
			await new Promise<void>(this.#wait.bind(this));
		}
		const how = this.#how(what);
		if (how !== 'lands') this.#seen.failed = true;
		held.phase = 'landed';
		const out = how === 'lost' ? null : this.#keys.run(op, what === 'back' ? 'back' : 'take');
		if (what === 'tag') this.#half = how !== 'lost';
		if (what === 'page') this.#whole();
		if (answers !== null) await answers;
		this.#seen.line.splice(this.#seen.line.indexOf(held), 1);
		if (how !== 'lands') throw new Error('ERR connection reset');
		return out;
	}

	/** Waits a render's moment out. */
	async render(): Promise<void> {
		const held: Held = { what: 'render', tag: 'none', phase: 'out' };
		this.#seen.line.push(held);
		await new Promise<void>(this.#renders.bind(this));
		this.#seen.line.splice(this.#seen.line.indexOf(held), 1);
	}

	/** A render takes longer than a store call, so a clear can start and answer while one renders. */
	#renders(resolve: () => void): void {
		this.#owner.timeout(resolve, 5);
	}

	/** How a call lands: a put's part may be lost (one failure a run). */
	#how(what: Held['what']): 'lands' | 'lost' | 'answer lost' {
		if (this.#seen.failed) return 'lands';
		if (what === 'tag') return pick('lands', 'lost');
		if (what === 'page') return pick('lands', 'lost', 'answer lost');
		return 'lands';
	}

	/** The put's page landed (or was lost): the takes that waited land. */
	#whole(): void {
		this.#half = false;
		for (const land of this.#waiting.splice(0)) land();
	}

	#wait(resolve: () => void): void {
		this.#waiting.push(resolve);
	}

	/** The page's write (`slow`) takes longer than a take, so a clear that starts while one is out
	 *  can land before it or after it. */
	#lands(slow: boolean, resolve: () => void): void {
		this.#owner.timeout(resolve, slow ? 3 : 1);
	}

	#answers(slow: boolean, resolve: () => void): void {
		this.#owner.timeout(resolve, slow ? 4 : 2);
	}
}

/** The Valkey client: a take of a source and a take-back of the page are held. */
class ModelValkey {
	readonly #keys: Keyspace;
	readonly #holder: Holder;

	constructor(keys: Keyspace, holder: Holder) {
		this.#keys = keys;
		this.#holder = holder;
	}

	get(key: string): Promise<unknown> {
		return Promise.resolve(this.#keys.call('GET', key));
	}

	set(key: string, value: string): Promise<unknown> {
		return Promise.resolve(this.#keys.call('SET', key, value));
	}

	del(...keys: string[]): Promise<unknown> {
		if (keys.includes(PAGE_KEY))
			return this.#holder.hold('back', 'none', { cmd: 'DEL', args: keys });
		return Promise.resolve(this.#keys.call('DEL', ...keys));
	}

	scan(): Promise<unknown> {
		return Promise.resolve(['0', []]);
	}

	eval(script: string, ...rest: unknown[]): Promise<unknown> {
		const { keys, args } = eval_args(rest);
		const op: Op = { cmd: 'EVAL', args, script, keys };
		if (keys.length === 1 && keys[0]!.startsWith(SOURCE_NS))
			return this.#holder.hold('take', keys[0]!.slice(SOURCE_NS.length), op);
		return Promise.resolve(this.#keys.run(op, 'take'));
	}
}

/** The Workers KV binding: the put's write of a source's key for the page, and of the page, are
 *  held. */
class ModelKv implements KvNamespaceLike {
	readonly #keys: Keyspace;
	readonly #holder: Holder;

	constructor(keys: Keyspace, holder: Holder) {
		this.#keys = keys;
		this.#holder = holder;
	}

	get(key: string): Promise<string | null> {
		return Promise.resolve(this.#keys.call('GET', key) as string | null);
	}

	put(key: string, value: string): Promise<void> {
		const op: Op = { cmd: key.startsWith('og:t:') ? 'SADD' : 'SET', args: [] };
		if (op.cmd === 'SADD') op.args = [key.slice(0, -PATH.length - 1), PATH];
		else op.args = [key, value];
		if (key === PAGE_KEY) return this.#holder.hold('page', 'none', op).then(ModelKv.#nothing);
		if (key.startsWith(SOURCE_NS) && key.endsWith(`:${PATH}`)) {
			const tag = key.slice(SOURCE_NS.length, -PATH.length - 1);
			return this.#holder.hold('tag', tag, op).then(ModelKv.#nothing);
		}
		return Promise.resolve(this.#keys.write(key, value));
	}

	delete(key: string): Promise<void> {
		return Promise.resolve(void this.#keys.call('DEL', key));
	}

	list(): Promise<{ keys: { name: string }[]; list_complete: boolean }> {
		return Promise.resolve({ keys: [], list_complete: true });
	}

	static #nothing(this: void): void {}
}

/** The store postrender is handed: the KV store's put, the Valkey store's get and takes. */
class SplitStore implements PostrenderStore {
	readonly #valkey: ValkeyStore;
	readonly #kv: CloudflareKvStore;

	constructor(valkey: ValkeyStore, kv: CloudflareKvStore) {
		this.#valkey = valkey;
		this.#kv = kv;
	}

	get(key: string): Promise<PostrenderEntry | null> {
		return this.#valkey.get(key);
	}

	put(key: string, entry: PostrenderEntry, options: PostrenderPutOptions): Promise<void> {
		return this.#kv.put(key, entry, options);
	}

	evict(key: string): Promise<void> {
		return this.#valkey.evict(key);
	}

	evictWhere(filter: { prefix: string }): Promise<void> {
		return this.#valkey.evictWhere(filter);
	}

	evictByTag(tag: string): Promise<string[]> {
		return this.#valkey.evictByTag(tag);
	}
}

/** The real server half, the GETs, the clears and the store. */
class TagIndexWorld {
	readonly #keys = new Keyspace();
	readonly #holder: Holder;
	readonly #runtime: Runtime;
	seen = state({
		ver: { A: 0, B: 0 } as Record<Tag, number>,
		clears: [] as Clear[],
		reqs: [] as Req[],
		/** The store calls and the renders out. */
		line: [] as Held[],
		/** A store call failed in this run (one may). */
		failed: false,
		/** What postrender warned, but that the store failed (said once per failing streak). */
		warned: [] as string[],
		/** In this step, a GET was served the stored copy. */
		served_hit: false
	});

	constructor() {
		this.#holder = new Holder(this.#keys, this.seen);
		const valkey = new ValkeyStore(
			new ModelValkey(this.#keys, this.#holder) as unknown as ValkeyLike
		);
		const kv = new CloudflareKvStore(new ModelKv(this.#keys, this.#holder));
		reset_for_tests();
		this.#runtime = install({ store: new SplitStore(valkey, kv) });
		console.warn = this.#warned.bind(this);
	}

	/** A GET comes, once the one before was answered: the call runs until it is done. */
	async get(): Promise<void> {
		this.#new_step();
		if (this.seen.reqs.length >= MAX_GETS || !this.seen.reqs.every(TagIndexWorld.#answered)) return;
		const r = this.seen.reqs.length;
		this.seen.reqs.push({
			status: 'idle',
			read: { tag: 'none', v: 0 },
			came: { A: this.#settled('A'), B: this.#settled('B') },
			via: 'none',
			got: { tag: 'none', v: 0 },
			stale: false
		});
		await this.#request(r);
	}

	/** An editor publishes a source: the call runs until its clear is answered. */
	async clear(): Promise<void> {
		this.#new_step();
		if (this.seen.clears.length >= MAX_CLEARS) return;
		const tag = pick('A', 'B');
		this.seen.ver[tag]++;
		for (const req of this.seen.reqs) if (TagIndexWorld.#renders(req)) req.stale = true;
		const c = this.seen.clears.length;
		this.seen.clears.push({ tag, done: false });
		await invalidate_tags([`s:${tag}`], this.#runtime);
		this.seen.clears[c]!.done = true;
	}

	not_before(): boolean {
		return this.seen.reqs.every(TagIndexWorld.#not_before);
	}

	not_kept(): boolean {
		const { page } = this.#keys.kept;
		const old = page.tag !== 'none' && page.v < this.seen.ver[page.tag as Tag];
		return !this.#quiet() || !old;
	}

	filed(): boolean {
		const { page, filed } = this.#keys.kept;
		return page.tag === 'none' || filed[page.tag as Tag];
	}

	only_its_pages(): boolean {
		const { page, filed } = this.#keys.kept;
		if (page.tag === 'none') return true;
		return (!filed.A || page.tag === 'A') && (!filed.B || page.tag === 'B');
	}

	warns_nothing_else(): boolean {
		return this.seen.warned.length === 0;
	}

	answered(): boolean {
		return this.seen.reqs.every(TagIndexWorld.#answered);
	}

	settles(): boolean {
		return this.seen.clears.every(TagIndexWorld.#done);
	}

	hit_served(): boolean {
		return this.seen.served_hit;
	}

	take_took(): boolean {
		return this.#keys.kept.took === 'take';
	}

	back_took(): boolean {
		return this.#keys.kept.took === 'back';
	}

	/** The newest version of `tag` a clear that answered made (0: none answered). */
	#settled(tag: Tag): number {
		let made = 0;
		let v = 0;
		for (const c of this.seen.clears) {
			if (c.tag !== tag) continue;
			v++;
			if (c.done) made = v;
		}
		return made;
	}

	/** Nothing is out: no GET, no store call and no clear. */
	#quiet(): boolean {
		return (
			this.seen.line.length === 0 &&
			this.seen.reqs.every(TagIndexWorld.#answered) &&
			this.seen.clears.every(TagIndexWorld.#done)
		);
	}

	/** The witnesses of `reaches` say what happened in this step only. */
	#new_step(): void {
		this.seen.served_hit = false;
		this.#keys.kept.took = 'none';
	}

	async #request(r: number): Promise<void> {
		const req = this.seen.reqs[r]!;
		const ctx = PLUGIN.ctx(new Request(`${ORIGIN}${PATH}`), {
			cookies: NO_COOKIES as never
		}) as unknown as Ctx;
		mark_handled(ctx.event, this.#runtime);
		req.status = 'page';
		try {
			const hit = await server.page?.(ctx as never);
			if (hit) return await this.#answer(req, hit);
			const tag = READS[r]!;
			req.read = { tag, v: this.seen.ver[tag] };
			(ctx.facts.sources ??= []).push(`s:${tag}`);
			req.status = 'render';
			await this.#holder.render();
			req.status = 'response';
			const res = new Response(
				`<html><head></head><body><p data-t="${tag}" data-v="${req.read.v}">a</p></body></html>`,
				{ status: 200, headers: { 'content-type': 'text/html' } }
			);
			await this.#answer(req, (await server.response?.(ctx as never, res)) ?? res);
		} finally {
			await server.done?.(ctx as never);
		}
	}

	async #answer(req: Req, res: Response): Promise<void> {
		this.#new_step();
		req.via = res.headers.get(VIA) ?? 'fresh';
		req.got = read_of(await res.text());
		req.status = 'done';
		if (req.via === 'hit') this.seen.served_hit = true;
	}

	#warned(...args: unknown[]): void {
		const said = args.map(String).join(' ');
		if (!said.includes('postrender_store_failed')) this.seen.warned.push(said);
	}

	static #not_before(this: void, req: Req): boolean {
		if (req.status !== 'done' || req.got.tag === 'none') return true;
		return req.got.v >= req.came[req.got.tag as Tag];
	}

	static #renders(this: void, req: Req): boolean {
		return req.status === 'render' || req.status === 'response';
	}

	static #answered(this: void, req: Req): boolean {
		return req.status === 'done';
	}

	static #done(this: void, clear: Clear): boolean {
		return clear.done;
	}
}

function setup(): void {
	const w = new TagIndexWorld();
	can('a GET of the page comes', w.get.bind(w));
	can('an editor publishes a source (invalidate by source)', w.clear.bind(w));
	always(
		'no GET that came after a clear of a source answered is served a page that read it before',
		w.not_before.bind(w)
	);
	always(
		'once nothing is out, the store keeps no page that read a source a clear has replaced since',
		w.not_kept.bind(w)
	);
	always('a stored page is filed under the source its render read', w.filed.bind(w));
	always(
		'a stored page is filed under no source its render did not read',
		w.only_its_pages.bind(w)
	).knownBroken('#3086');
	always('postrender warns nothing but that the store failed', w.warns_nothing_else.bind(w));
	eventually('every GET is answered', w.answered.bind(w));
	eventually('every clear is answered', w.settles.bind(w));
	reaches('a GET is served the stored copy', w.hit_served.bind(w));
	reaches("a clear's take deletes the stored page", w.take_took.bind(w));
	reaches('a stored page is taken back out', w.back_took.bind(w));
	notChecked(
		'GETs at once (StoredPage), clears by path or prefix, a render that reads two sources, the build tag (DeployThaw), the edges',
		'expiry, a take that fails, the Workers KV store’s take, a take between a KV put’s two parts, the memory store, replicas',
		'a take-back the self-evict gives up on (Outbox), the Valkey store’s one-script put, the take script’s text (#3088)',
		`more than one store failure a run, ${MAX_GETS} GETs, or ${MAX_CLEARS} clear (the design: 2)`
	);
}

model('tag index', { steps: 22 }, setup);
