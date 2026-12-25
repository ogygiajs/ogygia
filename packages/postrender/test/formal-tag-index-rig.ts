/**
 * THE TAG INDEX RIG (internal/notes/FORMAL.md, "Rigs"): postrender's real server half
 * (packages/postrender/src/server.ts `page`, `response` and `done`) and its clears by source
 * (registry.ts `invalidate_tags`, over `store_render`, `store_hit` and the self-evict outbox), over
 * a store whose put is a real `CloudflareKvStore`'s (adapters/cloudflare-kv.ts: one key per tag,
 * then the page) and whose get, take and take-back are a real `ValkeyStore`'s (adapters/tag-index.ts),
 * both over one keyspace of the rig's own (a KV tag key `og:t:<tag>:<path>` is the member `<path>`
 * of the set `og:t:<tag>`), driven along every step of the design TagIndex
 * (internal/formal/designs/TagIndex.tla), comparing the store calls out, how each GET stands and is
 * answered, the clears answered, what the store keeps, what each source's tag set holds and, with no
 * GET out, whether a page is held (a guard doubts a copy: `doubt_for_tests`), with the design's
 * state after each step. The design's `today` plants `old_tags_kept`, the KV put's keeping
 * of an earlier render's tag keys, so the Valkey store's one-script put is not walked.
 *
 * Each walk installs a fresh store. The put's writes of its source's key and of the page, a take of
 * a source's tag and a take-back of the page (a stale render's, or a failed put's) are held: the
 * rig lands each and answers it, or fails it, at the design's own step (the source's key is the
 * put's first part, the page its second, and the page's answer the put's). A get of the page, and every call for any
 * other key (the deploy check's build marker), runs and answers at once. A take-back refused is
 * refused on each of the self-evict's 3 tries, the rig's fake clock moved past each wait between
 * them; a clear's take refused is refused on its one try. Each step is a millisecond after the last
 * on that clock; the holds' TTLs pass on it (each guard's timer, until none doubts), and the rig
 * drops the page from its store as the store's own expiry would. A take runs through
 * `lua-fake.ts`, which knows the take script by identity and runs its own copy of what the script
 * does, never the script's text: a change to the exported script's text passes the rig (known limit,
 * #3088; the real-server lane in postrender.test.ts runs the text). A GET's render waits on a gate the rig
 * opens when the design's render ends; it reads the source the design picks, at the version the
 * clears of it started so far make, and notes its receipt as a source's wrapper does.
 */
import { vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';
import server, { type PostrenderServerOptions } from '../src/server.ts';
import {
	install,
	invalidate_tags,
	mark_handled,
	reset_for_tests,
	doubt_for_tests
} from '../src/registry.ts';
import { ValkeyStore, type ValkeyLike } from '../src/adapters/valkey.ts';
import { CloudflareKvStore, type KvNamespaceLike } from '../src/adapters/cloudflare-kv.ts';
import type { PostrenderStore } from '../src/types.ts';
import { eval_args, run_script } from './lua-fake.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'TagIndex';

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
	page: Page & { s: number };
	idx: Record<string, boolean>;
	ans: { via: string; tag: string; v: number };
	bph: string;
	held: { d: number; by: number }[];
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const PATH = '/a/';
const PAGE_KEY = `og:a:${PATH}`;
const VIA = 'x-ogygia-postrender';
/** A source's receipt, as the store files it (`og:t:<tag>`). */
const tag_of = (t: string): string => `s:${t}`;
const set_of = (t: string): string => `og:t:${tag_of(t)}`;
const options: PostrenderServerOptions = { ttl: 60, default: true };
const { ctx } = startPlugin(server, { name: '@ogygia/postrender', options });
const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };

/** The step from `s` to `t`, by what it changed. */
type Step =
	| {
			kind:
				| 'hit'
				| 'respond'
				| 'half'
				| 'lands'
				| 'answers'
				| 'fails'
				| 'refused'
				| 'back-lands'
				| 'back-answers'
				| 'back-refused'
				| 'expires';
	  }
	| { kind: 'miss' | 'publish'; tag: string }
	| { kind: 'take-lands' | 'take-answers' | 'take-refused'; p: number };

function step_of(s: State, t: State): Step {
	if (t.npubs !== s.npubs) return { kind: 'publish', tag: t.ptag[t.npubs - 1]! };
	if (t.gets !== s.gets)
		return t.rph === 'render' ? { kind: 'miss', tag: t.rtag } : { kind: 'hit' };
	for (let p = 0; p < s.pph.length; p++) {
		if (s.pph[p] === 'sent' && t.pph[p] === 'landed') return { kind: 'take-lands', p };
		if (s.pph[p] === 'landed' && t.pph[p] === 'done') return { kind: 'take-answers', p };
		if (s.pph[p] === 'sent' && t.pph[p] === 'done') return { kind: 'take-refused', p };
	}
	if (t.held.length < s.held.length && s.rph === t.rph && s.rcall === t.rcall && s.bph === t.bph)
		return { kind: 'expires' };
	if (s.bph === 'sent' && t.bph === 'landed') return { kind: 'back-lands' };
	if (s.bph === 'landed' && t.bph === 'none') return { kind: 'back-answers' };
	if (s.rph === 'render') return { kind: 'respond' };
	if (s.rcall === 'sent' && t.rcall === 'half') return { kind: 'half' };
	if ((s.rcall === 'sent' || s.rcall === 'half') && t.rcall === 'landed') return { kind: 'lands' };
	if (s.rph === 'back' && s.rcall === 'sent' && t.rph === 'idle') return { kind: 'back-refused' };
	if (s.rcall === 'sent' || s.rcall === 'half') return { kind: 'refused' };
	if (s.rcall === 'landed') {
		if (s.rph === 'back' || t.rph === 'back') return { kind: 'answers' };
		return t.ans.via === 'stored' ? { kind: 'answers' } : { kind: 'fails' };
	}
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step) =>
	'tag' in step
		? `${step.kind} ${step.tag}`
		: 'p' in step
			? `${step.kind} of clear ${step.p + 1}`
			: step.kind;

/** What a page's HTML says its render read: the source and its version. */
function read_of(html: string | undefined): Page {
	const m = html === undefined ? null : /data-t="([^"]+)" data-v="(\d+)"/.exec(html);
	return m ? { tag: m[1]!, v: Number(m[2]) } : { tag: 'none', v: 0 };
}

/** A call to the server held until the rig lands it and answers it. */
type Call = {
	what: 'put' | 'back' | 'take';
	run: () => unknown;
	landed: boolean;
	reply: unknown;
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
};

/** One walk's world: the server, the calls it holds, the GET out and the clears. */
class World {
	readonly ver: Record<string, number> = {};
	readonly pages = new Map<string, string>();
	readonly sets = new Map<string, Set<string>>();
	readonly calls: Call[] = [];
	/** The GET's call out (its put, or its take-back). */
	call: Call | null = null;
	/** A failed put's take-back, out after its GET was answered. */
	back: Call | null = null;
	/** Each clear's take, by clear. */
	readonly takes: (Call | null)[] = [];
	readonly answered: boolean[] = [];
	status: 'idle' | 'page' | 'render' | 'response' | 'done' = 'idle';
	read: Page = { tag: 'none', v: 0 };
	gate: PromiseWithResolvers<void> | null = null;
	ans = { via: 'none', tag: 'none', v: 0 };
	readonly warned: string[] = [];
	readonly runtime;

	constructor() {
		const command = (cmd: string, args: string[]): unknown => {
			const [k, ...rest] = args;
			switch (cmd) {
				case 'GET':
					return this.pages.get(k!) ?? null;
				case 'SET':
					this.pages.set(k!, rest[0]!);
					return 'OK';
				case 'DEL':
					for (const key of args) {
						this.pages.delete(key);
						this.sets.delete(key);
					}
					return args.length;
				case 'SADD': {
					let set = this.sets.get(k!);
					if (!set) this.sets.set(k!, (set = new Set()));
					for (const m of rest) set.add(m);
					return rest.length;
				}
				case 'SMEMBERS':
					return [...(this.sets.get(k!) ?? [])];
				case 'TTL':
				case 'PTTL':
					return this.pages.has(k!) || this.sets.has(k!) ? -1 : -2;
				case 'SISMEMBER':
					return this.sets.get(k!)?.has(rest[0]!) ? 1 : 0;
				case 'EXPIRE':
					return 1;
				default:
					throw new Error(`formal rig: the server has no ${cmd}`);
			}
		};
		const held = (what: Call['what'], run: () => unknown): Promise<unknown> =>
			new Promise((resolve, reject) => {
				this.calls.push({ what, run, landed: false, reply: undefined, resolve, reject });
			});
		const client = {
			get: async (k: string) => command('GET', [k]),
			set: async (k: string, v: string) => command('SET', [k, v]),
			del: (...keys: string[]) =>
				keys.includes(PAGE_KEY)
					? held('back', () => command('DEL', keys))
					: Promise.resolve(command('DEL', keys)),
			scan: async () => ['0', []],
			eval: (script: string, ...rest: unknown[]) => {
				const { keys, args } = eval_args(rest);
				const run = () => run_script((c, ...a) => command(c, a), script, keys, args);
				if (keys.length === 1 && keys[0]!.startsWith('og:t:s:')) return held('take', run);
				return Promise.resolve(run());
			}
		};
		const write = (k: string, v: string): void => {
			if (k.startsWith('og:t:')) command('SADD', [k.slice(0, -PATH.length - 1), PATH]);
			else command('SET', [k, v]);
		};
		const kv: KvNamespaceLike = {
			get: async (k) => this.pages.get(k) ?? null,
			put: (k, v) =>
				k === PAGE_KEY || (k.startsWith('og:t:s:') && k.endsWith(`:${PATH}`))
					? (held('put', () => write(k, v)) as Promise<void>)
					: Promise.resolve(write(k, v)),
			delete: async (k) => void command('DEL', [k]),
			list: async () => ({ keys: [], list_complete: true })
		};
		const valkey = new ValkeyStore(client as unknown as ValkeyLike);
		const kv_store = new CloudflareKvStore(kv);
		const store: PostrenderStore = {
			get: (key) => valkey.get(key),
			put: (key, entry, options) => kv_store.put(key, entry, options),
			evict: (key) => valkey.evict(key),
			evictWhere: (filter) => valkey.evictWhere(filter),
			evictByTag: (tag) => valkey.evictByTag(tag)
		};
		reset_for_tests();
		this.runtime = install({ store });
	}

	async request(tag: () => string): Promise<void> {
		const c = ctx(new Request(`http://x.test${PATH}`), { cookies: jar as never });
		mark_handled(c.event, this.runtime);
		this.status = 'page';
		const answered = async (res: Response) => {
			const read = read_of(await res.text());
			this.ans = { via: res.headers.get(VIA) ?? 'fresh', tag: read.tag, v: read.v };
			this.status = 'done';
		};
		try {
			const hit = await server.page?.(c);
			if (hit) return await answered(hit);
			const t = tag();
			this.read = { tag: t, v: this.ver[t] ?? 0 };
			(c.facts.sources ??= []).push(tag_of(t));
			this.gate = Promise.withResolvers();
			this.status = 'render';
			await this.gate.promise;
			this.status = 'response';
			const { tag: rt, v } = this.read;
			const res = new Response(
				`<html><head></head><body><p data-t="${rt}" data-v="${v}">a</p></body></html>`,
				{ status: 200, headers: { 'content-type': 'text/html' } }
			);
			await answered((await server.response?.(c, res)) ?? res);
		} finally {
			this.gate = null;
			await server.done?.(c);
		}
	}

	publish(t: string, p: number): void {
		this.ver[t] = (this.ver[t] ?? 0) + 1;
		this.answered[p] = false;
		void invalidate_tags([tag_of(t)], this.runtime).then(() => {
			this.answered[p] = true;
		});
	}
}

const quiet = async (): Promise<void> => {
	for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

/** The call `step` sends in the design, and to whom: the GET (-1), a failed put's take-back (-2)
 *  or a clear. */
function sent(s: State, t: State, step: Step): { what: Call['what']; to: number } | null {
	if (step.kind === 'publish') return { what: 'take', to: t.npubs - 1 };
	if (step.kind === 'respond' && t.rph === 'put') return { what: 'put', to: -1 };
	if (step.kind === 'half') return { what: 'put', to: -1 };
	if (s.rph === 'put' && t.rph === 'back') return { what: 'back', to: -1 };
	if (s.bph === 'none' && t.bph === 'sent') return { what: 'back', to: -2 };
	return null;
}

/** The self-evict's tries (STORE_POLICY's `attempts`), and a wait longer than any between them. */
const TRIES = 3;
const PAST_WAIT = 400;

/** Takes `step` on the code; what differs from the design's `t` after it, or null. */
async function take(w: World, step: Step, s: State, t: State): Promise<string | null> {
	let before = w.calls.length;
	switch (step.kind) {
		case 'back-refused': {
			let call = w.call;
			for (let i = 0; i < TRIES; i++) {
				if (!call || call.what !== 'back' || call.landed)
					return `the code has no take-back out for try ${i + 1}`;
				call.reject(new Error('ERR connection reset'));
				if (i === TRIES - 1) break;
				await vi.advanceTimersByTimeAsync(PAST_WAIT);
				await quiet();
				const next = w.calls.slice(before);
				before = w.calls.length;
				call = next.length === 1 ? next[0]! : null;
			}
			w.call = null;
			break;
		}
		case 'take-refused': {
			const call = w.takes[step.p];
			if (!call || call.landed) return 'the code has no take out to refuse';
			w.takes[step.p] = null;
			call.reject(new Error('ERR connection reset'));
			break;
		}
		case 'expires':
			// @why the guards' TTLs end one after another, milliseconds apart, and the design lets every hold go in one step: each timer fires until none doubts, and no further, so a page stored after the last guard opened stays within its own TTL (test: test/formal-tag-index.test.ts › the real server half and its clears by source take every step of the design TagIndex at the rig’s sizes, compared with the design after each)
			for (let i = 0; i < 8 && doubt_for_tests(PATH) !== null; i++)
				await vi.advanceTimersToNextTimerAsync();
			if (t.page.tag === 'none') w.pages.delete(PAGE_KEY);
			else {
				// @why the design has no expiry of a page not held, and the clock now stands at the last guard's TTL, a few steps from that of a page stored just after it: its age starts again, still before every guard that opens later (test: test/formal-tag-index.test.ts › the real server half and its clears by source take every step of the design TagIndex at the rig’s sizes, compared with the design after each)
				const kept = w.pages.get(PAGE_KEY);
				if (kept !== undefined)
					w.pages.set(PAGE_KEY, JSON.stringify({ ...JSON.parse(kept), created: Date.now() }));
			}
			break;
		case 'hit':
			void w.request(() => {
				throw new Error('a hit renders nothing');
			});
			break;
		case 'miss':
			void w.request(() => step.tag);
			break;
		case 'publish':
			w.publish(step.tag, t.npubs - 1);
			break;
		case 'respond':
			if (!w.gate) return 'the GET is not rendering';
			w.gate.resolve();
			break;
		case 'half':
		case 'lands':
		case 'take-lands':
		case 'back-lands': {
			const call =
				step.kind === 'take-lands' ? w.takes[step.p] : step.kind === 'back-lands' ? w.back : w.call;
			if (!call || call.landed) return 'the code has no call out to land';
			if (step.kind === 'half') {
				call.run();
				w.call = null;
				call.resolve(undefined);
				break;
			}
			call.landed = true;
			call.reply = call.run();
			break;
		}
		case 'answers':
		case 'fails':
		case 'refused':
		case 'take-answers':
		case 'back-answers': {
			const call =
				step.kind === 'take-answers'
					? w.takes[step.p]
					: step.kind === 'back-answers'
						? w.back
						: w.call;
			if (!call) return 'the code has no call out to answer';
			if ((step.kind === 'refused') === call.landed)
				return `the code's call has ${call.landed ? '' : 'not '}landed`;
			if (step.kind === 'take-answers') w.takes[step.p] = null;
			else if (step.kind === 'back-answers') w.back = null;
			else w.call = null;
			if (step.kind === 'answers' || step.kind === 'take-answers' || step.kind === 'back-answers')
				call.resolve(call.reply);
			else call.reject(new Error('ERR connection reset'));
			break;
		}
		default:
			throw new Error(`formal rig: no step ${(step as Step).kind}`);
	}
	await quiet();
	const fresh = w.calls.slice(before);
	const want = sent(s, t, step);
	if (fresh.length !== (want ? 1 : 0))
		return `the code sent ${fresh.length} held calls (${fresh.map((c) => c.what).join(', ')}), the design ${want ? want.what : 'none'}`;
	if (want) {
		if (fresh[0]!.what !== want.what)
			return `the code sent a ${fresh[0]!.what}, the design a ${want.what}`;
		if (want.to === -1) w.call = fresh[0]!;
		else if (want.to === -2) w.back = fresh[0]!;
		else w.takes[want.to] = fresh[0]!;
	}
	return null;
}

/** Where the code's GET stands, as the design's `rph` says it. */
function want_status(rph: string): World['status'][] {
	if (rph === 'idle') return ['idle', 'done'];
	if (rph === 'render') return ['render'];
	return ['response'];
}

/** What differs between the code and the design's `t`. */
function world_differs(w: World, t: State): string | null {
	const want = want_status(t.rph);
	if (!want.includes(w.status)) return `the GET is at ${w.status}, the design ${t.rph}`;
	const wants_call = t.rcall !== 'none';
	if (wants_call !== (w.call !== null))
		return `the GET has ${w.call ? `a ${w.call.what}` : 'no call'} out, the design ${t.rcall}`;
	if (w.call && w.call.landed !== (t.rcall === 'landed'))
		return `the GET's ${w.call.what} ${w.call.landed ? 'landed' : 'is out'}, the design ${t.rcall}`;
	if (t.rph === 'render' && (w.read.tag !== t.rtag || w.read.v !== t.rv))
		return `the GET renders ${w.read.tag} at ${w.read.v}, the design ${t.rtag} at ${t.rv}`;
	if ((t.bph !== 'none') !== (w.back !== null))
		return `a failed put's take-back is ${w.back ? '' : 'not '}out, the design ${t.bph}`;
	if (w.back && w.back.landed !== (t.bph === 'landed'))
		return `a failed put's take-back ${w.back.landed ? 'landed' : 'is out'}, the design ${t.bph}`;
	for (let p = 0; p < t.pph.length; p++) {
		const ph = t.pph[p]!;
		const take = w.takes[p] ?? null;
		const out = ph === 'sent' || ph === 'landed';
		if (out !== (take !== null))
			return `clear ${p + 1} has ${take ? 'its take' : 'no take'} out, the design ${ph}`;
		if (take && take.landed !== (ph === 'landed'))
			return `clear ${p + 1}'s take ${take.landed ? 'landed' : 'is out'}, the design ${ph}`;
		if ((w.answered[p] === true) !== (ph === 'done'))
			return `clear ${p + 1} ${w.answered[p] ? 'answered' : 'did not answer'}, the design ${ph}`;
	}
	const kept = w.pages.get(PAGE_KEY);
	const page = kept === undefined ? { tag: 'none', v: 0 } : read_of(JSON.parse(kept).html);
	if (page.tag !== t.page.tag || page.v !== t.page.v)
		return `the store keeps ${page.tag} at ${page.v}, the design ${t.page.tag} at ${t.page.v}`;
	for (const [tag, filed] of Object.entries(t.idx)) {
		const has = w.sets.get(set_of(tag))?.has(PATH) === true;
		if (has !== filed)
			return `the page is ${has ? '' : 'not '}filed under ${tag}, the design ${filed ? '' : 'not '}`;
	}
	if (w.ans.via !== t.ans.via || w.ans.tag !== t.ans.tag || w.ans.v !== t.ans.v)
		return `the last GET was answered ${w.ans.via} with ${w.ans.tag} at ${w.ans.v}, the design ${t.ans.via} with ${t.ans.tag} at ${t.ans.v}`;
	// @why with no GET and no take-back out, only a held page's guard doubts a copy (test: test/formal-tag-index.test.ts › the real server half and its clears by source take every step of the design TagIndex at the rig’s sizes, compared with the design after each)
	const doubts = doubt_for_tests(PATH) !== null;
	if (t.rph === 'idle' && t.bph === 'none' && doubts !== t.held.length > 0)
		return `a page is ${doubts ? '' : 'not '}held, the design ${t.held.length > 0 ? '' : 'not '}`;
	const other = w.warned.filter(
		(m) => !m.includes('postrender_store_failed') && !m.includes('postrender_tag_evict_failed')
	);
	if (other.length > 0) return `the code warned ${JSON.stringify(other)}`;
	return null;
}

/** Walks `path` of `plan` with a fresh server; what differed, or null. */
async function walk(plan: Plan, path_: number[]): Promise<string | null> {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
	});
	const w = new World();
	const warn = console.warn;
	console.warn = (...args: unknown[]) => void w.warned.push(args.map(String).join(' '));
	try {
		for (let i = 1; i < path_.length; i++) {
			const s = plan.states[path_[i - 1]!]!;
			const t = plan.states[path_[i]!]!;
			const step = step_of(s, t);
			// @why each step is a millisecond after the last on the timers' clock too, so a page rendered after a held one is stamped after it and each guard's TTL ends in the order its guard opened (test: test/formal-tag-index.test.ts › the real server half and its clears by source take every step of the design TagIndex at the rig’s sizes, compared with the design after each)
			vi.advanceTimersByTime(1);
			const d = (await take(w, step, s, t)) ?? world_differs(w, t);
			if (d !== null) return `step ${i} (${describe_step(step)}): ${d}`;
		}
		return null;
	} finally {
		for (const call of w.calls) call.resolve(call.reply);
		w.gate?.resolve();
		await quiet();
		console.warn = warn;
		reset_for_tests();
		vi.useRealTimers();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const started = performance.now();
	const out: string[] = [];
	for (const path_ of plan.walks) {
		const d = await walk(plan, path_);
		if (d === null) continue;
		const steps = path_
			.slice(1)
			.map(
				(s, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path_[i]!]!, plan.states[s]!))}`
			);
		out.push(`${d}\n${steps.join('\n')}`);
		if (stop_at_first) break;
	}
	const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
	const s = ((performance.now() - started) / 1000).toFixed(1);
	process.stdout.write(`formal rig ${NAME}: ${plan.walks.length} walks, ${steps} steps, ${s} s\n`);
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { today, planted, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};
