/**
 * THE STORED PAGE RIG (internal/notes/FORMAL.md, "Rigs"): postrender's real server half
 * (packages/postrender/src/server.ts `page`, `response` and `done`, over registry.ts's flights,
 * `store_render`, the self-evict outbox, `self_evict` and `invalidate`) driven along every step of
 * the design StoredPage (internal/formal/designs/StoredPage.tla), comparing the store calls it
 * makes, how each request stands and is answered, and what the store keeps with the design's state
 * after each step.
 *
 * Each walk installs a fresh store of the rig's own. Every call it gets for the page is held: the
 * rig lands it (a get reads, a put writes, an evict deletes) and later answers it, each at the
 * design's own step. Calls for any other key (the deploy check's build marker) are answered at
 * once. A request's render waits on a gate the rig opens when the design's render ends; it renders
 * the version of the page the clears and posts started so far make. Timers are fake: the rig runs
 * the self-evict outbox's deadline for the post's evict only at the design's give-up.
 */
import { vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';
import server, { type PostrenderServerOptions } from '../src/server.ts';
import { install, invalidate, mark_handled, reset_for_tests, self_evict } from '../src/registry.ts';
import type { PostrenderEntry, PostrenderStore } from '../src/types.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'StoredPage';

type State = {
	ph: string[];
	call: string[];
	ep: number[];
	got: number[];
	via: string[];
	held: number;
	epoch: number;
	cleared: number;
	cph: string;
	ck: string;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const PATH = '/a/';
const VIA = 'x-ogygia-postrender';
const options: PostrenderServerOptions = { ttl: 60, default: true };
const { ctx } = startPlugin(server, { name: '@ogygia/postrender', options });
const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };

/** Who a store call is of: a request (1, 2, …) or the clear or post (0). */
type Actor = number;
const CLEAR: Actor = 0;

/** The step from `s` to `t`, by what it changed; `a` is the actor it is of. */
type Step = { kind: string; a: Actor };

function step_of(s: State, t: State): Step {
	if (t.epoch !== s.epoch) return { kind: t.ck, a: CLEAR };
	if (s.cph === 'sent' && t.cph === 'gone') return { kind: 'gives-up', a: CLEAR };
	if (s.cph === 'gone' && t.cph === 'idle') return { kind: 'lands-late', a: CLEAR };
	if (s.cph === 'sent' && t.cph === 'landed') return { kind: 'lands', a: CLEAR };
	if (s.cph === 'landed' && t.cph === 'idle') return { kind: 'answers', a: CLEAR };
	for (let i = 0; i < s.ph.length; i++) {
		const r = i + 1;
		if (s.ph[i] === 'idle' && t.ph[i] === 'get') return { kind: 'get', a: r };
		if (s.call[i] === 'sent' && t.call[i] === 'landed') return { kind: 'lands', a: r };
		if (s.call[i] === 'landed' && (t.call[i] !== 'landed' || t.ph[i] !== s.ph[i]))
			return { kind: 'answers', a: r };
		if ((s.ph[i] === 'render' || s.ph[i] === 'alone') && t.ph[i] !== s.ph[i])
			return { kind: 'respond', a: r };
	}
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step) =>
	step.a === CLEAR ? `${step.kind} of the clear or post` : `${step.kind} ${step.a}`;

/** The version a page's HTML carries, or -1 for none. */
function version_of(html: string | undefined): number {
	const v = html === undefined ? undefined : /data-v="(\d+)"/.exec(html)?.[1];
	return v === undefined ? -1 : Number(v);
}

/** A store call for the page, held until the rig lands and answers it. */
type Call = {
	op: 'get' | 'put' | 'evict';
	entry?: PostrenderEntry;
	landed: boolean;
	read: PostrenderEntry | null;
	answer: () => void;
};

/** A request as the code stands with it. */
type Req = {
	status: 'idle' | 'page' | 'render' | 'response' | 'done';
	version: number;
	gate: PromiseWithResolvers<void> | null;
	via: string;
	got: number;
};

/** One walk's world: the store, the calls it holds, the requests and the clears and posts
 *  answered. */
class World {
	epoch = 0;
	cleared = 0;
	readonly kept = new Map<string, PostrenderEntry>();
	readonly calls: Call[] = [];
	readonly of = new Map<Actor, Call>();
	readonly reqs: Req[];
	readonly warned: string[] = [];
	readonly runtime;

	constructor(n: number) {
		this.reqs = Array.from({ length: n }, () => ({
			status: 'idle' as const,
			version: -1,
			gate: null,
			via: 'none',
			got: -1
		}));
		const kept = this.kept;
		const held = <T>(op: Call['op'], key: string, now: () => T, entry?: PostrenderEntry) => {
			if (key !== PATH) return Promise.resolve(now());
			return new Promise<T>((resolve) => {
				const call: Call = {
					op,
					entry,
					landed: false,
					read: null,
					answer: () => resolve((op === 'get' ? call.read : undefined) as T)
				};
				this.calls.push(call);
			});
		};
		const store: PostrenderStore = {
			get: (key) => held('get', key, () => kept.get(key) ?? null),
			put: (key: string, entry: PostrenderEntry) =>
				held('put', key, () => void kept.set(key, entry), entry),
			evict: (key) => held('evict', key, () => void kept.delete(key)),
			evictWhere: async () => {},
			evictByTag: async () => []
		};
		reset_for_tests();
		this.runtime = install({ store });
	}

	async request(r: number): Promise<void> {
		const req = this.reqs[r - 1]!;
		const c = ctx(new Request(`http://x.test${PATH}`), { cookies: jar as never });
		mark_handled(c.event, this.runtime);
		req.status = 'page';
		const answered = async (res: Response) => {
			req.via = res.headers.get(VIA) ?? 'fresh';
			req.got = version_of(await res.text());
			req.status = 'done';
		};
		try {
			const hit = await server.page?.(c);
			if (hit) return await answered(hit);
			req.version = this.epoch;
			req.gate = Promise.withResolvers();
			req.status = 'render';
			await req.gate.promise;
			req.status = 'response';
			const res = new Response(
				`<html><head></head><body><p data-v="${req.version}">a</p></body></html>`,
				{ status: 200, headers: { 'content-type': 'text/html' } }
			);
			await answered((await server.response?.(c, res)) ?? res);
		} finally {
			await server.done?.(c);
		}
	}

	clear(): void {
		this.epoch++;
		void invalidate(PATH).then(() => {
			this.cleared++;
		});
	}

	post(): void {
		this.epoch++;
		void self_evict(this.runtime, PATH).then(() => {
			this.cleared++;
		});
	}
}

const quiet = async (): Promise<void> => {
	for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

/** The store call each actor's step in `s` to `t` sends, by actor. */
function sent(s: State, t: State): Map<Actor, Call['op']> {
	const out = new Map<Actor, Call['op']>();
	if (s.cph === 'idle' && t.cph === 'sent') out.set(CLEAR, 'evict');
	t.call.forEach((c, i) => {
		const fresh = c === 'sent' && (s.call[i] !== 'sent' || s.ph[i] !== t.ph[i]);
		const ph = t.ph[i]!;
		if (fresh) out.set(i + 1, ph === 'get' ? 'get' : ph === 'put' ? 'put' : 'evict');
	});
	return out;
}

/** Takes `step` on the code; what differs from the design's `t` after it, or null. */
async function take(w: World, step: Step, s: State, t: State): Promise<string | null> {
	const before = w.calls.length;
	switch (step.kind) {
		case 'get':
			void w.request(step.a);
			break;
		case 'clear':
			w.clear();
			break;
		case 'post':
			w.post();
			await quiet();
			// @why a stale render's take-back sent after the post (the same outbox, the same 2 s) is due after the post's evict, so the give-up runs that deadline alone (test: test/formal-stored-page.test.ts)
			vi.advanceTimersByTime(1);
			break;
		case 'gives-up': {
			if (!w.of.get(CLEAR)) return 'the code has no evict out to give up';
			await vi.advanceTimersToNextTimerAsync();
			const said = w.warned.filter((m) => m.includes('postrender_store_failed'));
			if (said.length === 0) return 'the code gave the evict up without saying so';
			w.warned.splice(0, w.warned.length, ...w.warned.filter((m) => !said.includes(m)));
			break;
		}
		case 'lands-late': {
			const call = w.of.get(CLEAR);
			if (!call || call.landed) return 'the code has no given-up evict out to land';
			call.landed = true;
			w.kept.delete(PATH);
			w.of.delete(CLEAR);
			call.answer();
			break;
		}
		case 'lands': {
			const call = w.of.get(step.a);
			if (!call || call.landed) return 'the code has no call out to land';
			call.landed = true;
			if (call.op === 'get') call.read = w.kept.get(PATH) ?? null;
			else if (call.op === 'put') w.kept.set(PATH, call.entry!);
			else w.kept.delete(PATH);
			break;
		}
		case 'answers': {
			const call = w.of.get(step.a);
			if (!call?.landed) return 'the code has no landed call to answer';
			w.of.delete(step.a);
			call.answer();
			break;
		}
		case 'respond': {
			const gate = w.reqs[step.a - 1]!.gate;
			if (!gate) return `request ${step.a} is not rendering`;
			gate.resolve();
			break;
		}
		default:
			throw new Error(`formal rig: no step ${step.kind}`);
	}
	await quiet();
	const fresh = w.calls.slice(before);
	const want = sent(s, t);
	if (fresh.length !== want.size)
		return `the code sent ${fresh.length} store calls (${fresh.map((c) => c.op).join(', ')}), the design ${want.size} (${[...want.values()].join(', ')})`;
	const [actor, op] = [...want][0] ?? [];
	if (actor !== undefined) {
		if (fresh[0]!.op !== op) return `the code sent a ${fresh[0]!.op}, the design a ${op}`;
		w.of.set(actor, fresh[0]!);
	}
	return null;
}

/** What the code's design-facing state is for request `r` in `t`. */
function want_status(t: State, i: number): Req['status'] {
	const ph = t.ph[i]!;
	if (ph === 'idle' || ph === 'done' || ph === 'render') return ph as Req['status'];
	if (ph === 'alone') return 'render';
	if (ph === 'get' || ph === 'wait') return 'page';
	return 'response';
}

/** What differs between the requests, the store and the clears, and the design's `t`. */
function world_differs(w: World, t: State): string | null {
	for (const [i, req] of w.reqs.entries()) {
		const r = i + 1;
		const want = want_status(t, i);
		if (req.status !== want) return `request ${r} is at ${req.status}, the design ${want}`;
		const out = w.of.get(r);
		const wants_call = t.call[i] === 'sent' || t.call[i] === 'landed';
		if (wants_call !== (out !== undefined))
			return `request ${r} has ${out ? `a ${out.op}` : 'no call'} out, the design ${t.call[i]}`;
		if (want === 'render' && req.version !== t.ep[i])
			return `request ${r} renders version ${req.version}, the design ${t.ep[i]}`;
		if (want === 'done' && (req.via !== t.via[i] || req.got !== t.got[i]))
			return `request ${r} was answered ${req.via} with version ${req.got}, the design ${t.via[i]} with ${t.got[i]}`;
	}
	const kept = w.kept.get(PATH);
	const held = kept?.kind === 'page' ? version_of(kept.html) : -1;
	if (held !== t.held) return `the store keeps version ${held}, the design ${t.held}`;
	if (w.cleared !== t.cleared) return `${w.cleared} clears answered, the design ${t.cleared}`;
	if (w.warned.length > 0) return `the code warned ${JSON.stringify(w.warned)}`;
	return null;
}

/** Walks `path` of `plan` with a fresh store; what differed, or null. */
async function walk(plan: Plan, path_: number[]): Promise<string | null> {
	const w = new World(plan.states[path_[0]!]!.ph.length);
	const warn = console.warn;
	console.warn = (...args: unknown[]) => void w.warned.push(args.map(String).join(' '));
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
	});
	try {
		for (let i = 1; i < path_.length; i++) {
			const s = plan.states[path_[i - 1]!]!;
			const t = plan.states[path_[i]!]!;
			const step = step_of(s, t);
			// @why each step is a millisecond after the last, as on a real clock, so a page rendered after a doubt is stamped after it (test: test/formal-stored-page.test.ts › the real server half takes every step of the design StoredPage at the rig’s sizes, compared with the design after each)
			vi.setSystemTime(Date.now() + 1);
			const d = (await take(w, step, s, t)) ?? world_differs(w, t);
			if (d !== null) return `step ${i} (${describe_step(step)}): ${d}`;
		}
		return null;
	} finally {
		for (const call of w.calls) {
			if (!call.landed) call.landed = true;
			call.answer();
		}
		for (const req of w.reqs) req.gate?.resolve();
		await quiet();
		vi.useRealTimers();
		console.warn = warn;
		reset_for_tests();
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
