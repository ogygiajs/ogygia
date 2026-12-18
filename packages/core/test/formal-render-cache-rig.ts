/**
 * THE RENDER CACHE RIG (internal/notes/FORMAL.md, "Rigs"): the real `cached_render`
 * (packages/core/src/server/render-cache.ts, over @ogygia/machine's keyed flights) driven along every
 * step of the design RenderCache (internal/formal/designs/RenderCache.tla), comparing what each call
 * got and was told, which renders ran and were aborted, and what the cache keeps, with the design's
 * state after each step.
 *
 * Each call is the rig's own: it asks `cached_render` for one region under its visitor's session
 * key (or with no cache, for a dynamic call), with a signal of its own and a report of its own. Its
 * render is the rig's too: it waits on a gate the rig opens with the design's outcome (HTML, HTML that
 * reads the visitor's cookie, null, a throw, or HTML heavier than the whole cache), and rejects as
 * its signal aborts, as the endpoint's render gate does. Each render's HTML is a string of its own
 * length (half the cache's bytes, less the render's call, so `Max` of them fit), so what a call got
 * is told by identity. Time passes as KeptFacts' rig moves it: each ask is made one millisecond
 * short of the ttl since the first render kept in this tick, so a keep shorter than the ttl is a miss
 * the design does not make, and a tick moves to the ttl since the last render kept.
 */
import { vi } from 'vitest';

const { cached_render, render_cache_clear, render_cache_get, render_cache_key } =
	await import('../src/server/render-cache.ts');
const { open_reads } = await import('../src/plugin/reads.ts');
export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'RenderCache';
/** The cache's bytes (render-cache.ts `MAX_BYTES`, its JSDoc's "64 MB of HTML"). */
const MAX_BYTES = 64 * 1024 * 1024;
const REGION = 'rig-region';
const PAYLOAD = 'e30';
const TTL_S = 10;

type Got = { by: number; kind: string; age: number };
type State = {
	asked: number;
	st: string[];
	key: Record<string, string>;
	dyn: Record<string, boolean>;
	run: string[];
	what: Record<string, string>;
	kept: Record<string, { by: number; age: number }>;
	got: Got[];
	told: string[][];
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

type Settled =
	| { kind: 'pending' }
	| { kind: 'answer'; html: string | null }
	| { kind: 'error'; error: unknown };

/** One call of the rig's, and its render. */
type Call = {
	settled: Settled;
	told: string[];
	leave: AbortController;
	gate: PromiseWithResolvers<string> | null;
	signal: AbortSignal | null;
	renders: number;
	ended: boolean;
};

/** HTML strings by length: one per render, made once, sharing one long run of text. */
class Html {
	readonly #unit: number;
	readonly #pad: string;
	readonly #over: string;
	readonly made = new Map<string, string>();
	constructor(max: number) {
		this.#unit = Math.floor(MAX_BYTES / max);
		this.#pad = 'x'.repeat(this.#unit);
		this.#over = this.#pad.repeat(max);
	}
	/** Call r's render's HTML: a unit long less r, or past the whole cache by r. */
	of(r: number, over: boolean): string {
		const id = `${r}${over ? 'o' : ''}`;
		let html = this.made.get(id);
		if (html === undefined) {
			html = over ? this.#over + 'y'.repeat(r) : this.#pad.slice(0, this.#unit - r);
			this.made.set(id, html);
		}
		return html;
	}
}

const flush = async () => {
	for (let i = 0; i < 6; i++) await new Promise<void>((r) => setImmediate(r));
};

class Rig {
	readonly calls = new Map<number, Call>();
	readonly html: Html;
	readonly errors = new Map<number, Error>();
	#first_kept: number | null = null;
	#last_kept: number | null = null;

	constructor(max: number) {
		this.html = new Html(max);
	}

	key_of(session: string) {
		return render_cache_key(REGION, PAYLOAD, session);
	}

	/** One millisecond short of the ttl since the first render kept in this tick. */
	late(): void {
		if (this.#first_kept === null) return;
		const at = this.#first_kept + TTL_S * 1000 - 1;
		if (at > Date.now()) vi.advanceTimersByTime(at - Date.now());
	}

	kept_now(): void {
		this.#first_kept ??= Date.now();
		this.#last_kept = Date.now();
	}

	tick(): void {
		const at = Math.max(Date.now() + 1, (this.#last_kept ?? 0) + TTL_S * 1000);
		vi.advanceTimersByTime(at - Date.now());
		this.#first_kept = null;
		this.#last_kept = null;
	}

	asks(c: number, session: string, dynamic: boolean): void {
		this.late();
		const call: Call = {
			settled: { kind: 'pending' },
			told: [],
			leave: new AbortController(),
			gate: null,
			signal: null,
			renders: 0,
			ended: false
		};
		this.calls.set(c, call);
		const render_body = async (signal?: AbortSignal): Promise<string | null> => {
			call.renders++;
			call.signal = signal ?? null;
			const gate = Promise.withResolvers<string>();
			call.gate = gate;
			signal?.addEventListener('abort', () => gate.reject(signal.reason), { once: true });
			const o = await gate.promise;
			if (o === 'personal') open_reads()?.visitor('cookie:who');
			if (o === 'throws') throw this.errors.get(c);
			if (o === 'null') return null;
			return this.html.of(c, o === 'over');
		};
		this.errors.set(c, new Error(`render ${c} threw`));
		cached_render(
			render_body,
			dynamic ? undefined : { key: this.key_of(session), ttl: TTL_S },
			(outcome) => call.told.push(outcome),
			call.leave.signal
		).then(
			(html) => (call.settled = { kind: 'answer', html }),
			(error: unknown) => (call.settled = { kind: 'error', error })
		);
	}

	leaves(c: number): void {
		const call = this.calls.get(c)!;
		call.leave.abort(new Error(`call ${c} left`));
	}

	ends(r: number, o: string): void {
		const call = this.calls.get(r)!;
		call.ended = true;
		call.gate!.resolve(o);
	}
}

type Step =
	| { kind: 'asks'; c: number; session: string; dynamic: boolean }
	| { kind: 'leaves'; c: number }
	| { kind: 'ends'; r: number; o: string }
	| { kind: 'ticks' };

function step_of(s: State, t: State): Step {
	if (t.asked > s.asked) {
		const c = t.asked;
		return { kind: 'asks', c, session: t.key[c]!, dynamic: t.dyn[c]! };
	}
	for (let i = 0; i < s.run.length; i++)
		if ((s.run[i] === 'shared' || s.run[i] === 'alone') && t.run[i] === 'ended')
			return { kind: 'ends', r: i + 1, o: t.what[i + 1]! };
	for (let i = 0; i < s.st.length; i++)
		if (s.st[i] === 'waiting' && t.st[i] === 'left') return { kind: 'leaves', c: i + 1 };
	return { kind: 'ticks' };
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** What the design says call c holds, as the rig reads the code. */
function want_of(rig: Rig, t: State, c: number): string {
	const st = t.st[c - 1]!;
	const got = t.got[c - 1]!;
	if (st === 'idle') return 'not asked';
	if (st === 'waiting' || st === 'alone') return 'pending';
	if (st === 'left') return `left ${c}`;
	if (st === 'failed') return `threw ${got.by}`;
	if (got.kind === 'null') return 'null';
	return `html ${got.by}${got.kind === 'over' ? 'o' : ''}`;
}

function got_of(rig: Rig, c: number): string {
	const call = rig.calls.get(c);
	if (call === undefined) return 'not asked';
	const s = call.settled;
	if (s.kind === 'pending') return 'pending';
	if (s.kind === 'error') {
		for (const [r, e] of rig.errors) if (e === s.error) return `threw ${r}`;
		const reason = call.leave.signal.reason as unknown;
		if (call.leave.signal.aborted && s.error === reason) return `left ${c}`;
		return `rejected with ${String(s.error)}`;
	}
	if (s.html === null) return 'null';
	for (const [id, html] of rig.html.made) if (html === s.html) return `html ${id}`;
	return `html of ${s.html.length} chars`;
}

/** What differs between the code and the design in state `t`, or null. */
function differs(rig: Rig, t: State, sessions: readonly string[]): string | null {
	for (let c = 1; c <= t.st.length; c++) {
		const want = want_of(rig, t, c);
		const got = got_of(rig, c);
		if (got !== want) return `call ${c} holds ${got}, the design ${want}`;
		const told = rig.calls.get(c)?.told ?? [];
		if (JSON.stringify(told) !== JSON.stringify(t.told[c - 1]))
			return `call ${c} was told ${JSON.stringify(told)}, the design ${JSON.stringify(t.told[c - 1])}`;
		const call = rig.calls.get(c);
		const run = t.run[c - 1]!;
		const renders = call?.renders ?? 0;
		if (renders !== (run === 'none' ? 0 : 1))
			return `call ${c}'s render ran ${renders} times, the design ${run === 'none' ? 'never' : 'once'}`;
		if (run === 'shared' || run === 'aborted') {
			const aborted = call?.signal?.aborted === true;
			if (aborted !== (run === 'aborted'))
				return `call ${c}'s render's signal is ${aborted ? '' : 'not '}aborted, the design's ${run}`;
		}
	}
	for (const k of ['', ...sessions]) {
		const e = t.kept[k];
		const want = e === undefined || e.by === 0 ? null : rig.html.of(e.by, t.what[e.by] === 'over');
		const got = render_cache_get(rig.key_of(k));
		if (got !== want) {
			const name = (h: string | null) => {
				if (h === null) return 'nothing';
				for (const [id, html] of rig.html.made) if (html === h) return `render ${id}`;
				return `HTML of ${h.length} chars`;
			};
			return `the cache keeps ${name(got)} for session "${k}", the design ${name(want)}`;
		}
	}
	return null;
}

async function take(rig: Rig, step: Step, s: State, t: State): Promise<void> {
	switch (step.kind) {
		case 'asks':
			rig.asks(step.c, step.session, step.dynamic);
			break;
		case 'leaves':
			rig.leaves(step.c);
			break;
		case 'ends':
			rig.ends(step.r, step.o);
			break;
		case 'ticks':
			rig.tick();
			break;
	}
	await flush();
	if (step.kind === 'ends')
		for (const k of Object.keys(t.kept))
			if (t.kept[k]!.by !== 0 && t.kept[k]!.by !== s.kept[k]?.by) rig.kept_now();
}

/** Walks `path` of `plan` from an empty cache; what differed, or null. */
async function walk(
	plan: Plan,
	path: number[],
	sessions: readonly string[]
): Promise<string | null> {
	render_cache_clear();
	await flush();
	const rig = new Rig(Number(plan.sizes.Max));
	const first = plan.states[path[0]!]!;
	const at_start = differs(rig, first, sessions);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const s = plan.states[path[i - 1]!]!;
		const t = plan.states[path[i]!]!;
		const step = step_of(s, t);
		await take(rig, step, s, t);
		const d = differs(rig, t, sessions);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	for (const call of rig.calls.values()) if (!call.ended) call.gate?.resolve('null');
	await flush();
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const sessions = [...(plan.sizes.Sessions ?? '').matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path, sessions);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(x, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[x]!))}`
				);
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const s = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${s} s\n`);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** Holds time for the walks. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	render_cache_clear();
	vi.useRealTimers();
}
