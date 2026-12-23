/**
 * THE TAG INDEX RIG (internal/notes/FORMAL.md, "Rigs"): the page store's lookup and write
 * (`postrender()`'s `page` and `response`, packages/postrender/src/postrender.ts) over core's vary
 * store (packages/core/src/server/vary-store.ts: its commit, its fence, its evicts again and its
 * evict by tags), through core's real handle (test/harness.ts), driven along every step of the
 * design TagIndex (internal/formal/designs/TagIndex.tla) and compared with the design after each.
 *
 * The backend is two real ones over one keyspace of the rig's own (test/redis-fake.ts): its get
 * and its evicts are the backend Valkey and Upstash share (src/backends/redis.ts, prefix
 * `og:`), and its put is the Workers KV backend's (src/backends/cloudflare-kv.ts, prefix `og:`),
 * whose index keys land in Valkey's sets (`og:t:<tag>\0<hash>` holding a key is that key in the set
 * `og:t:<tag>`, and `og:i:<id>\0<hash>` in `og:i:<id>`). So the put is KV's, index keys first, and
 * the take is Valkey's one script; Valkey's own put, one script, is not walked.
 *
 * Each walk makes a fresh page store. The put's index keys and its page, a take of a source's tag
 * and each evict again of the page's resource are held: the rig lands each and answers it, or fails
 * it, at the design's own step (all the index keys land together, the put's first part; its page
 * the second). Every other call (a get, an id's unindexing, the deploy check's marker) runs and
 * answers at once. The store is one process's (`shared: false`): the evict marks other processes
 * read are VaryTree's. A script runs through the fake's copy of what it does, never
 * its text (#3088). A clear is the page store's evict by the source's tag (`store.evict({ tags })`).
 * A GET's render waits on a gate the rig opens when the design's render ends; it reads the source
 * the design picks, at the version the clears of it started so far make, and files its receipt as
 * a source's wrapper does. The clock moves a second each step.
 *
 * After each step it compares, as the design has them: the GET (rendering, and what; its put's
 * parts out or landed; idle), what each GET was answered (a hit or a render, its source and
 * version), each clear's take (out, landed, answered), the evict again out and landed, what the
 * store keeps (its source and version), which sources' sets and whether the id's set hold the
 * page's key, the tickets and the evicts running, and that nothing was said but what a failed put
 * says.
 */
import { vi } from 'vitest';
import { source_tag, record_source_read } from '../../core/src/source.ts';
import { app_stores } from '../../core/src/server/app-stores.ts';
import { vary_key } from '../../core/src/server/vary-key.ts';
import type { CoreVaryStore } from '../../core/src/server/vary-store.ts';
import { cloudflareKv, type KvNamespaceLike } from '../src/backends/cloudflare-kv.ts';
import { EVICT_SETS_LUA, redis_backend, type RunScript } from '../src/backends/redis.ts';
import { resourceKey } from '../src/edge/key.ts';
import {
	INTERNALS,
	postrender,
	STORE_NAME,
	type Internals,
	type Postrender
} from '../src/postrender.ts';
import type { Backend, PageEntry } from '../src/types.ts';
import { app, html_page, type App } from './harness.ts';
import { redisFake, type RedisFake } from './redis-fake.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'TagIndex';

const HOST = 'app.test';
const PATH = '/a';
const T0 = Date.UTC(2026, 0, 1);
const RES = { kind: 'page' as const, id: resourceKey(PATH, new URLSearchParams()), host: HOST };
/** The page's one leaf: it reads no keyed vary. */
const ENTRY = `og:e:${vary_key(RES, [])}`;
const ID_SET = `og:i:${RES.id}`;
/** A source's receipt, as a source's wrapper files it. */
const receipt = (t: string): string => source_tag('rig', t);
const TAG_SET_RE = /^og:t:s:rig:/;
const INDEX_RE = /^og:[ti]:/;
const BODY_RE = /data-t="([^"]+)" data-v="(\d+)"/;
/** What a failed or refused put says: the backend's failure and the commit's. */
const PUT_SAYS = ['postrender_store_failed', 'vary_commit_unproved'];

type Page = { tag: string; v: number };
type State = {
	ver: Record<string, number>;
	npubs: number;
	ptag: string[];
	pph: string[];
	gets: number;
	rph: string;
	rcall: string;
	rtag: string;
	rv: number;
	rstale: boolean;
	page: Page;
	idx: Record<string, boolean>;
	byid: boolean;
	ans: { via: string; tag: string; v: number };
	bph: string;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

/** A call the rig holds until the design lands and answers it. */
type Held = {
	kind: 'index' | 'entry' | 'take' | 'again';
	/** What it does to the keyspace when it lands; what it answers. */
	land: () => unknown;
	landed: boolean;
	reply: unknown;
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
};

/** One GET of the rig's: whether it rendered, and what it was answered. */
type Req = { rendered: boolean; res: Page | null; failed: unknown };

const flush = async (): Promise<void> => {
	for (let i = 0; i < 8; i++) {
		vi.advanceTimersByTime(0);
		await new Promise<void>((r) => setImmediate(r));
	}
};

/** What a page's HTML says its render read. */
function read_of(html: string | undefined): Page {
	const m = html === undefined ? null : BODY_RE.exec(html);
	return m === null ? { tag: 'none', v: 0 } : { tag: m[1]!, v: Number(m[2]) };
}

class Rig {
	now = 0;
	readonly ver: Record<string, number> = {};
	readonly fake: RedisFake = redisFake(() => Date.now());
	held: Held[] = [];
	/** Each clear's take, by clear, once sent; and whether the clear answered. */
	readonly takes: (Held | null)[] = [];
	readonly answered: boolean[] = [];
	gate: { page: Page; open(): void } | null = null;
	/** The source the next GET's render reads. */
	next = 'none';
	readonly reqs: Req[] = [];
	readonly warns: string[] = [];
	readonly pr: Postrender;
	readonly app: App;
	closing = false;

	constructor() {
		this.pr = postrender({
			backend: this.backend(),
			header: true,
			fresh: { ttl: 3600, swr: 0, sie: 0 }
		});
		this.app = app({ postrender: this.pr }, () => this.render());
	}

	store(): CoreVaryStore<PageEntry> | null {
		return (app_stores().named(STORE_NAME) as CoreVaryStore<PageEntry> | undefined) ?? null;
	}

	hold(kind: Held['kind'], land: () => unknown): Promise<unknown> {
		if (this.closing) return Promise.resolve(land());
		return new Promise((resolve, reject) => {
			this.held.push({ kind, land, landed: false, reply: undefined, resolve, reject });
		});
	}

	backend(): Backend {
		const fake = this.fake;
		const run: RunScript = (script, keys, args) => {
			const now = () => fake.run_now(script, keys, args);
			if (script === EVICT_SETS_LUA && keys.every((k) => TAG_SET_RE.test(k)))
				return this.hold('take', now);
			if (script === EVICT_SETS_LUA && keys.includes(ID_SET)) return this.hold('again', now);
			return Promise.resolve(now());
		};
		const ns: KvNamespaceLike = {
			get: async (key) => fake.get(key),
			put: (key, value, o) => {
				const ms = (o?.expirationTtl ?? 60) * 1000;
				// an index key is `og:t:<tag>\0<hash>` or `og:i:<id>\0<hash>`; the entry's own key
				// holds a \0 too (the vary key's), so the prefix tells them apart
				const index = INDEX_RE.test(key);
				const land = () =>
					index
						? fake.sadd(key.slice(0, key.lastIndexOf('\0')), `og:e:${value}`, ms)
						: fake.set(key, value, ms);
				return this.hold(index ? 'index' : 'entry', land) as Promise<void>;
			},
			delete: async () => {
				throw new Error('formal rig: the KV put deletes nothing');
			},
			list: async () => ({ keys: [], list_complete: true })
		};
		const valkey = redis_backend<PageEntry>({
			name: 'rig valkey',
			run,
			prefix: 'og:',
			caps: {
				ttl: 'native',
				atomicCompare: true,
				consistency: 'strong',
				lagMs: 0,
				maxValueBytes: 1 << 20,
				// one process: the evict marks other processes read are VaryTree's (its rig runs them)
				shared: false
			},
			now: () => Date.now()
		});
		const kv = cloudflareKv<PageEntry>(ns, { prefix: 'og:', now: () => Date.now() });
		return { ...valkey, put: (key, entry, opts) => kv.put(key, entry, opts) };
	}

	/** The rig's page: the source the design picked, at the version the clears of it make so far. */
	render(): Promise<Response> {
		const req = this.reqs.at(-1)!;
		req.rendered = true;
		const page = { tag: this.next, v: this.ver[this.next] ?? 0 };
		record_source_read(receipt(page.tag));
		return new Promise<Response>((done) => {
			this.gate = {
				page,
				open: () => done(html_page(`<p data-t="${page.tag}" data-v="${page.v}">a</p>`))
			};
		});
	}

	/** A GET comes; a render, should it miss, reads `tag`. */
	ask(tag: string): void {
		const req: Req = { rendered: false, res: null, failed: null };
		this.reqs.push(req);
		this.next = tag;
		this.app
			.serve(PATH)
			.then(({ body }) => {
				req.res = read_of(body);
			})
			.catch((error: unknown) => {
				req.failed = error;
			});
	}

	publish(t: string, p: number): void {
		this.ver[t] = (this.ver[t] ?? 0) + 1;
		this.answered[p] = false;
		this.takes[p] = null;
		void this.store()!
			.evict({ tags: [receipt(t)] })
			.then(() => {
				this.answered[p] = true;
			});
	}

	of(kind: Held['kind']): Held[] {
		return this.held.filter((h) => h.kind === kind);
	}

	take_one(kind: Held['kind'], landed: boolean): Held {
		const h = this.held.find((x) => x.kind === kind && x.landed === landed);
		if (h === undefined)
			throw new Error(`the code has no ${kind} ${landed ? 'landed' : 'out'} for this step`);
		return h;
	}

	drop(h: Held): void {
		this.held.splice(this.held.indexOf(h), 1);
	}

	async close(): Promise<void> {
		this.closing = true;
		this.gate?.open();
		this.gate = null;
		for (const h of this.held.splice(0)) h.resolve(h.landed ? h.reply : h.land());
		await flush();
		await flush();
		(this.pr as unknown as { [INTERNALS]: Internals })[INTERNALS].close();
		await flush();
	}
}

type Step =
	| { kind: 'get' | 'publish'; tag: string }
	| { kind: 'take_lands' | 'take_answers'; p: number }
	| {
			kind:
				| 'respond'
				| 'half'
				| 'lands'
				| 'answers'
				| 'fails'
				| 'refused'
				| 'back_lands'
				| 'back_answers'
				| 'again_answers';
	  };

/** The design's step from s to t. A put that ends with the page landed and an evict again sent,
 *  for a ticket whose fence moved, is an answer or a failure alike: `fail` picks. */
function step_of(s: State, t: State, fail = false): Step {
	if (t.npubs !== s.npubs) return { kind: 'publish', tag: t.ptag[t.npubs - 1]! };
	if (t.gets !== s.gets) return { kind: 'get', tag: t.rph === 'render' ? t.rtag : 'none' };
	for (let p = 0; p < s.pph.length; p++) {
		if (s.pph[p] === 'sent' && t.pph[p] === 'landed') return { kind: 'take_lands', p };
		if (s.pph[p] === 'landed' && t.pph[p] === 'done') return { kind: 'take_answers', p };
	}
	if (s.bph === 'sent' && t.bph === 'landed') return { kind: 'back_lands' };
	if (s.bph === 'landed' && t.bph === 'again') return { kind: 'back_answers' };
	if (s.bph === 'again' && t.bph === 'none') return { kind: 'again_answers' };
	if (s.rph === 'render') return { kind: 'respond' };
	if (s.rcall === 'sent' && t.rcall === 'half') return { kind: 'half' };
	if (s.rcall === 'half' && t.rcall === 'landed') return { kind: 'lands' };
	if (s.rph === 'put' && t.rph === 'idle') {
		const back = t.bph === 'sent';
		if (s.rcall === 'landed') {
			// an answer evicts again only when the fence moved; a failure, always
			if (!s.rstale) return { kind: back ? 'fails' : 'answers' };
			return { kind: back ? (fail ? 'fails' : 'answers') : 'answers' };
		}
		if (s.rcall === 'half' && !back) return { kind: 'refused' };
		return { kind: 'fails' };
	}
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** The calls `step` sends, as the design has it. */
function sends(s: State, t: State, step: Step): Held['kind'] | null {
	if (step.kind === 'publish') return 'take';
	if (step.kind === 'respond' && t.rph === 'put') return 'index';
	if (step.kind === 'half') return 'entry';
	if (s.bph !== 'sent' && t.bph === 'sent') return 'again';
	if (step.kind === 'back_answers') return 'again';
	return null;
}

const CONNECTION_RESET = 'ERR connection reset';

async function take(rig: Rig, step: Step): Promise<void> {
	switch (step.kind) {
		case 'get':
			return rig.ask(step.tag);
		case 'publish':
			return rig.publish(step.tag, rig.takes.length);
		case 'take_lands': {
			const h = rig.takes[step.p];
			if (h === null || h === undefined || h.landed)
				throw new Error(`clear ${step.p + 1} has no take out`);
			h.reply = h.land();
			h.landed = true;
			return;
		}
		case 'take_answers': {
			const h = rig.takes[step.p];
			if (h === null || h === undefined || !h.landed)
				throw new Error(`clear ${step.p + 1}'s take has not landed`);
			rig.drop(h);
			rig.takes[step.p] = null;
			return h.resolve(h.reply);
		}
		case 'respond': {
			if (rig.gate === null) throw new Error('the GET is not rendering');
			const g = rig.gate;
			rig.gate = null;
			return g.open();
		}
		case 'half': {
			const index = rig.of('index');
			if (index.length === 0) throw new Error("the put's index keys are not out");
			for (const h of index) {
				h.land();
				rig.drop(h);
				h.resolve(undefined);
			}
			return;
		}
		case 'lands': {
			const h = rig.take_one('entry', false);
			h.reply = h.land();
			h.landed = true;
			return;
		}
		case 'answers': {
			const h = rig.take_one('entry', true);
			rig.drop(h);
			return h.resolve(undefined);
		}
		case 'fails': {
			const index = rig.of('index');
			const calls = index.length > 0 ? index : rig.of('entry');
			if (calls.length === 0) throw new Error('the put has nothing out to fail');
			for (const h of calls) {
				rig.drop(h);
				h.reject(new Error(CONNECTION_RESET));
			}
			return;
		}
		case 'refused': {
			const h = rig.take_one('entry', false);
			rig.drop(h);
			return h.reject(Object.assign(new Error('400 Bad Request'), { status: 400 }));
		}
		case 'back_lands': {
			const h = rig.take_one('again', false);
			h.reply = h.land();
			h.landed = true;
			return;
		}
		case 'back_answers': {
			const h = rig.take_one('again', true);
			rig.drop(h);
			return h.resolve(h.reply);
		}
		case 'again_answers': {
			const h = rig.take_one('again', false);
			rig.drop(h);
			return h.resolve(h.land());
		}
	}
}

/** Where the code's GET stands: rendering, its put's parts, or idle. */
function code_phase(rig: Rig): { rph: string; rcall: string } {
	if (rig.gate !== null) return { rph: 'render', rcall: 'none' };
	const index = rig.of('index');
	const entry = rig.of('entry');
	if (index.length > 0 && entry.length === 0 && index.every((h) => !h.landed))
		return { rph: 'put', rcall: 'sent' };
	if (index.length === 0 && entry.length === 1)
		return { rph: 'put', rcall: entry[0]!.landed ? 'landed' : 'half' };
	if (index.length === 0 && entry.length === 0) return { rph: 'idle', rcall: 'none' };
	return { rph: '?', rcall: `${index.length} index keys and ${entry.length} pages out` };
}

/** What differs between the code and the design's state t, or null. */
function differs(rig: Rig, t: State, says: readonly string[]): string | null {
	const said = rig.warns.filter((w) => !says.some((code) => w.includes(code)));
	if (said.length > 0) return `the code said ${said[0]}`;
	const phase = code_phase(rig);
	if (phase.rph !== t.rph || phase.rcall !== t.rcall)
		return `the GET is at ${phase.rph} (its put ${phase.rcall}), the design at ${t.rph} (${t.rcall})`;
	if (t.rph === 'render') {
		const g = rig.gate!.page;
		if (g.tag !== t.rtag || g.v !== t.rv)
			return `the GET renders ${g.tag} at ${g.v}, the design ${t.rtag} at ${t.rv}`;
	}
	if (rig.reqs.length !== t.gets) return `${rig.reqs.length} GETs came, the design ${t.gets}`;
	const last = rig.reqs.at(-1);
	if (last?.failed) return `the last GET failed: ${String(last.failed)}`;
	const want_answer = t.gets > 0 && t.rph !== 'render';
	if (last !== undefined && (last.res !== null) !== want_answer)
		return `the last GET is ${last.res ? '' : 'not '}answered, the design ${want_answer ? '' : 'not'}`;
	if (want_answer) {
		const via = last!.rendered ? 'fresh' : 'hit';
		if (via !== t.ans.via || last!.res!.tag !== t.ans.tag || last!.res!.v !== t.ans.v)
			return `the last GET was answered ${via} with ${last!.res!.tag} at ${last!.res!.v}, the design ${t.ans.via} with ${t.ans.tag} at ${t.ans.v}`;
	}
	for (let p = 0; p < t.npubs; p++) {
		const ph = t.pph[p]!;
		const h = rig.takes[p] ?? null;
		const out = ph === 'sent' || ph === 'landed';
		if (out !== (h !== null))
			return `clear ${p + 1} has ${h ? 'its take' : 'no take'} out, the design ${ph}`;
		if (h !== null && h.landed !== (ph === 'landed'))
			return `clear ${p + 1}'s take ${h.landed ? 'landed' : 'is out'}, the design ${ph}`;
		if ((rig.answered[p] === true) !== (ph === 'done'))
			return `clear ${p + 1} ${rig.answered[p] ? 'answered' : 'did not answer'}, the design ${ph}`;
	}
	const again = rig.of('again');
	const want_again = t.bph === 'none' ? [] : [t.bph === 'landed'];
	if (JSON.stringify(again.map((h) => h.landed)) !== JSON.stringify(want_again))
		return `the evicts again out: ${JSON.stringify(again.map((h) => h.landed))}, the design ${t.bph}`;
	const raw = rig.fake.get(ENTRY);
	const page =
		raw === null
			? { tag: 'none', v: 0 }
			: read_of((JSON.parse(raw) as { e: { value: PageEntry } }).e.value.body);
	if (page.tag !== t.page.tag || page.v !== t.page.v)
		return `the store keeps ${page.tag} at ${page.v}, the design ${t.page.tag} at ${t.page.v}`;
	for (const [tag, filed] of Object.entries(t.idx)) {
		const has = rig.fake.members(`og:t:${receipt(tag)}`).includes(ENTRY);
		if (has !== filed)
			return `the page is ${has ? '' : 'not '}in ${tag}'s set, the design ${filed ? 'in' : 'not in'} it`;
	}
	const by_id = rig.fake.members(ID_SET).includes(ENTRY);
	if (by_id !== t.byid)
		return `the page is ${by_id ? '' : 'not '}in its id's set, the design ${t.byid ? 'in' : 'not in'} it`;
	const store = rig.store();
	const tickets = store?.running(RES, []) ?? 0;
	const want_tickets = (t.rph === 'idle' ? 0 : 1) + (t.bph === 'none' ? 0 : 1);
	if (tickets !== want_tickets) return `${tickets} tickets run, the design ${want_tickets}`;
	const evicts = store?.evicts_running() ?? 0;
	const want_evicts =
		t.pph.filter((ph) => ph === 'sent' || ph === 'landed').length + (t.bph === 'none' ? 0 : 1);
	if (evicts !== want_evicts) return `${evicts} evicts run, the design ${want_evicts}`;
	return null;
}

/** Runs `step` to t and waits for the code to settle where the design is: it matches t on three
 *  flushes in a row, or what still differs once it had its time (120 flushes and a real second: a
 *  response's hashing runs off the event loop, slower on a loaded machine). */
async function run_step(rig: Rig, step: Step, s: State, t: State): Promise<string | null> {
	rig.now++;
	vi.setSystemTime(T0 + rig.now * 1000);
	const before = new Set(rig.held);
	const says = step.kind === 'fails' || step.kind === 'refused' ? PUT_SAYS : [];
	await take(rig, step);
	let same = 0;
	let d: string | null = null;
	const until = performance.now() + 1000;
	for (let i = 0; same < 3 && (i < 120 || performance.now() < until); i++) {
		await flush();
		if (step.kind === 'publish' && rig.takes.at(-1) === null) {
			const h = rig.held.find((x) => x.kind === 'take' && !before.has(x));
			if (h !== undefined) rig.takes[rig.takes.length - 1] = h;
		}
		d = differs(rig, t, says);
		same = d === null ? same + 1 : 0;
	}
	const want = sends(s, t, step);
	const fresh = rig.held.filter((h) => h.kind === want && !before.has(h));
	if (want !== null && fresh.length === 0) return d ?? `the code sent no ${want}, the design one`;
	rig.warns.length = 0;
	return d;
}

/** Walks `path` of `plan` with a new page store; what differed, or null. */
async function walk(plan: Plan, path: number[], n: number): Promise<string | null> {
	const rig = new Rig();
	const said = (...a: unknown[]) => void rig.warns.push(a.map(String).join(' '));
	const warn = vi.spyOn(console, 'warn').mockImplementation(said);
	const error = vi.spyOn(console, 'error').mockImplementation(said);
	try {
		vi.setSystemTime(T0);
		const at_start = differs(rig, plan.states[path[0]!]!, []);
		if (at_start) return `at the start: ${at_start}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			let step: Step | null = null;
			try {
				step = step_of(s, t, (n + i) % 2 === 1);
				const d = await run_step(rig, step, s, t);
				if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
			} catch (error) {
				return `step ${i}, ${step === null ? '?' : describe_step(step)}: ${(error as Error).message}`;
			}
		}
		return null;
	} finally {
		rig.warns.length = 0;
		await rig.close();
		warn.mockRestore();
		error.mockRestore();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = performance.now();
	try {
		for (const [n, path] of plan.walks.entries()) {
			const d = await walk(plan, path, n);
			if (d === null) continue;
			const steps = path.slice(1).map((x, i) => {
				try {
					return `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[x]!, (n + i + 1) % 2 === 1))}`;
				} catch {
					return `  ${i + 1}. a step the rig cannot name`;
				}
			});
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const sec = ((performance.now() - t0) / 1000).toFixed(1);
		process.stdout.write(
			`formal rig ${NAME}: ${plan.states.length} states, ${plan.walks.length} walks, ${steps} steps, ${sec} s\n`
		);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
}
