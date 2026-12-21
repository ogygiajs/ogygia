/**
 * THE PAGE LOOKUP RIG (internal/notes/FORMAL.md, "Rigs"): the real page lookups of a process
 * (`Lookups.look_up`, its waiter's `enter` and `gone`, `settle` and the write-off,
 * packages/core/src/server/render-page.ts, with `lookup_opened`, `answering_lookup` and
 * `lookup_fetched` of page-facts.ts) driven along every step of the design PageLookup
 * (internal/formal/designs/PageLookup.tla), comparing what each lookup was answered and why it
 * missed, whether its page load started, runs, holds a place or was written off, whether its data
 * request was aborted, the places held, and each timer the code set with the design's state after
 * each step.
 *
 * The rig is the renders and the upstream around the lookups: each lookup is a hole request of its
 * own for a page of its own (`/p1`, `/p2`, ...), asked through `prepare_render_page` as the islands
 * endpoint asks; Kit's fetch is the rig's, as Kit's own data request runs it: ogygia's handle
 * answers it (`answering_lookup`) with the upstream's answer, which waits on a gate the rig opens
 * at the design's step (Kit data, or a 503 for a failed load), and an abort rejects the fetch at once
 * while the answer runs on. A request ends as Kit ends it (`end_request_scope`).
 *
 * The code's cap is `PAGE_LOOKUPS_AT_ONCE`, more places than the design's `Max`: each walk starts
 * with the rest held by loads of lookups of the rig's own that gave up and never end, and that are
 * never written off. So the places free and the places held by given-up loads are the design's.
 *
 * Timers are the rig's: each one the code sets is held, named by what set it (the line's deadline
 * timer, in the queue; a lookup's deadline or its load's write-off, in `look_up`), and fired only at
 * the design's step. Time is the rig's too (`clock.mono`): the design gives up lookups in any order,
 * which one clock and one deadline cannot, so each walk's lookups ask at times set apart in the
 * order the walk's deadlines come, and the clock reads a deadline only as it comes. A deadline timer
 * must be due by then.
 *
 * The design takes a lookup's request ending and its deadline as one step (both give it up), so the
 * rig walks every walk twice, giving up by the request at even steps and the deadline at odd ones,
 * then the other way round. A load that ends after its lookup gave up is answered with Kit data.
 *
 * Every load's data request is answered by ogygia's handle (`answering_lookup`): a load whose handle
 * never answers frees its place once Kit's fetch settles (`lookup_fetched`), which an abort settles
 * at once, so its give-up and its end are one step, not the design's two. That branch is
 * test/render-page-bounded.test.ts's.
 *
 * What it leaves out: the clock goes back after a deadline (to the last ask's time, before every
 * other deadline), and the 60 s write-off is fired by the step alone, so the lengths of the waits
 * are not held here. test/render-page-bounded.test.ts holds them.
 */
import { vi } from 'vitest';
import * as devalue from 'devalue';
import type { RequestEvent } from '@sveltejs/kit';
import { clock, type Scope } from '@ogygia/machine';

/** The rig's reading of the clock: what the code's `clock.mono()` gives. */
const time = { now: 0 };
vi.spyOn(clock, 'mono').mockImplementation(() => time.now);

/** Each lookup's place, by the id `lookup_opened` gave it. */
const holds = new Map<string, Scope>();
vi.doMock('../src/server/page-facts.ts', async (original) => {
	const real = await original<typeof import('../src/server/page-facts.ts')>();
	return {
		...real,
		lookup_opened: (hold: Scope): string => {
			const id = real.lookup_opened(hold);
			holds.set(id, hold);
			return id;
		}
	};
});

const page_facts = await import('../src/server/page-facts.ts');
const {
	prepare_render_page,
	render_page,
	PAGE_LOOKUPS_AT_ONCE,
	PAGE_LOOKUP_WRITE_OFF_MS,
	reset_page_lookups
} = await import('../src/server/render-page.ts');
const { configure_islands_endpoint } = await import('../src/server/endpoint.ts');
const { end_request_scope, request_scope } = await import('../src/plugin/request-scope.ts');
const { page_facts: page_facts_policy } = await import('../src/policies.ts');
export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'PageLookup';
/** The rig's second sizes, beside its own (3 lookups, 1 place, where a load freed but still counted
 *  given up shows): 2 places, so a load ends while another of the design's holds its place. At 1
 *  place the rig's own loads hold every other, and they never end. */
export const TWO_PLACES = { N: '2', Max: '2' } as const;
/** A lookup's deadline, from its ask. */
const DEADLINE_MS = page_facts_policy.deadline;
/** The rig's clock between two lookups' asks: far shorter than the deadline, so no ask comes
 *  after a deadline of a lookup still out. */
const APART = 10;

type State = { look: string[]; load: string[]; aborted: boolean[]; line: number[]; held: number };
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

/** What set a timer: the line's deadline (the queue's), a lookup's deadline or its load's write-off
 *  (`look_up`'s), or anything else. */
type TimerKind = 'line' | 'deadline' | 'write_off' | 'other';
type Timer = { fn: () => void; ms: number; set_at: number; kind: TimerKind; owner: number | null };

/** The timers set and not cleared, by handle. */
const timers = new Map<object, Timer>();
/** `look_up`'s timers set since the last page load started: the next load's. */
let unowned: Timer[] = [];

/** What set the timer being set: the first frame of the queue's code or of `look_up`'s. */
function kind_of(ms: number): TimerKind {
	const stack = new Error().stack ?? '';
	for (const frame of stack.split('\n').slice(1)) {
		if (/[/\\]machine[/\\]src[/\\]queue\.ts/.test(frame)) return 'line';
		if (/[/\\]server[/\\]render-page\.ts/.test(frame))
			return ms === PAGE_LOOKUP_WRITE_OFF_MS ? 'write_off' : 'deadline';
	}
	return 'other';
}

const set_timer = (fn: () => void, ms = 0): object => {
	const handle = { unref: () => handle, ref: () => handle, hasRef: () => false };
	const t: Timer = { fn, ms, set_at: time.now, kind: kind_of(ms), owner: null };
	timers.set(handle, t);
	if (t.kind === 'deadline' || t.kind === 'write_off') unowned.push(t);
	return handle;
};
const clear_timer = (handle: unknown): void => {
	if (handle !== null && typeof handle === 'object') timers.delete(handle);
};

const real_timers = {
	setTimeout: globalThis.setTimeout,
	clearTimeout: globalThis.clearTimeout,
	clearInterval: globalThis.clearInterval
};

/** The warnings the code said, in order. */
const said: string[] = [];

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

/** A page load: the data request Kit's fetch made, and its upstream's gate. */
type Load = {
	readonly id: string;
	readonly signal: AbortSignal | null;
	readonly answer: (res: Response) => void;
	answered: boolean;
};

let n = 0;

/** One render outside its page: its request, the page load it started and its answer. */
class Render {
	readonly path: string;
	readonly event: RequestEvent;
	load: Load | null = null;
	asked = false;
	settled = false;

	constructor(path: string, loads: (r: Render, load: Load) => void, owner: number | null) {
		this.path = path;
		const url = `https://a.test/__ogygia__?r=${n++}`;
		const fetch = ((_: string, init?: RequestInit) => {
			const id = new Headers(init?.headers).get(page_facts.PAGE_LOOKUP_ID_HEADER) ?? '';
			for (const t of unowned) t.owner = owner;
			unowned = [];
			let answer = (_res: Response) => {};
			const upstream = new Promise<Response>((resolve) => (answer = resolve));
			const load: Load = {
				id,
				signal: init?.signal ?? null,
				answer: (res) => {
					load.answered = true;
					answer(res);
				},
				answered: false
			};
			loads(this, load);
			const answering = page_facts.answering_lookup(id, upstream);
			return new Promise<Response>((resolve, reject) => {
				init?.signal?.addEventListener(
					'abort',
					() => reject(new DOMException('The operation was aborted.', 'AbortError')),
					{ once: true }
				);
				void answering.then(resolve);
			});
		}) as RequestEvent['fetch'];
		this.event = {
			url: new URL(url),
			request: new Request(url, { headers: { referer: `https://a.test${path}` } }),
			params: {},
			route: { id: null },
			fetch,
			cookies: { get: () => undefined }
		} as unknown as RequestEvent;
	}

	ask(): void {
		this.asked = true;
		void Promise.resolve(prepare_render_page(this.event, undefined, true)).then(
			() => (this.settled = true)
		);
	}

	end(): void {
		end_request_scope(request_scope(this.event.request));
	}

	/** Its place: open while it holds one. */
	hold(): Scope | null {
		return this.load === null ? null : (holds.get(this.load.id) ?? null);
	}
}

/** How a lookup gave up: its request ended, or its deadline came. */
type By = 'request' | 'deadline';

/** One walk's renders, the rig's own given-up loads holding the places past the design's, and the
 *  rig's clock. */
class Walk {
	readonly renders: Render[];
	readonly ballast: Render[];
	/** When each lookup asks, on the rig's clock: in the order the walk's deadlines come. */
	readonly ask_at: number[];
	/** How each lookup gave up, once it did. */
	readonly by: Array<By | null>;
	/** Each lookup's load was written off. */
	readonly written: boolean[];
	/** The rig's clock between steps: the last ask's time, before every deadline. */
	now = 0;

	constructor(n: number, max: number, ask_at: number[]) {
		reset_page_lookups();
		holds.clear();
		timers.clear();
		said.length = 0;
		unowned = [];
		time.now = 0;
		const keep = (r: Render, load: Load) => (r.load = load);
		this.renders = Array.from({ length: n }, (_, i) => new Render(`/p${i + 1}`, keep, i));
		this.ballast = Array.from(
			{ length: PAGE_LOOKUPS_AT_ONCE - max },
			(_, i) => new Render(`/ballast${i + 1}`, keep, -1)
		);
		this.ask_at = ask_at;
		this.by = this.renders.map(() => null);
		this.written = this.renders.map(() => false);
	}

	/** The rig's own loads take the places past the design's, and give up. */
	async hold_past(): Promise<string | null> {
		for (const r of this.ballast) r.ask();
		await settle();
		for (const r of this.ballast) r.end();
		await settle();
		for (const r of this.ballast)
			if (r.load === null || r.hold()?.closed !== false || !r.settled)
				return `the rig's own lookup for ${r.path} did not take a place and give up`;
		return null;
	}
}

type Step =
	| { kind: 'asks' | 'write_off'; lookup: number }
	| { kind: 'gives_up'; lookup: number; by: By }
	| { kind: 'ends'; lookup: number; ok: boolean };

/** The step from `a` to `b`, the `i`th of its walk, walked at `pass`. */
function step_of(a: State, b: State, i: number, pass: number): Step {
	const at = (f: (j: number) => boolean) => a.look.findIndex((_, j) => f(j));
	let j = at((j) => a.look[j] === 'idle' && b.look[j] !== 'idle');
	if (j >= 0) return { kind: 'asks', lookup: j };
	j = at((j) => (a.look[j] === 'waiting' || a.look[j] === 'loading') && b.look[j] === 'gave_up');
	if (j >= 0) return { kind: 'gives_up', lookup: j, by: (i + pass) % 2 ? 'deadline' : 'request' };
	j = at((j) => a.load[j] !== 'ended' && b.load[j] === 'ended');
	if (j >= 0)
		return { kind: 'ends', lookup: j, ok: a.look[j] !== 'loading' || b.look[j] === 'answered' };
	j = at((j) => a.load[j] === 'given_up' && b.load[j] === 'written_off');
	if (j >= 0) return { kind: 'write_off', lookup: j };
	throw new Error(
		`formal rig: no step of the design takes ${JSON.stringify(a)} to ${JSON.stringify(b)}`
	);
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** Lets every promise and stream read the step queued run (setImmediate is the rig's real one). */
async function settle(): Promise<void> {
	for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r));
}

/** The one live timer of `kind` owned by `owner`, or why there is not exactly one. */
function one_timer(kind: TimerKind, owner: number | null): [Timer, object] | string {
	const found = [...timers].filter(([, t]) => t.kind === kind && t.owner === owner);
	if (found.length !== 1) return `${found.length} ${kind} timer(s) are set, not one`;
	const [handle, t] = found[0]!;
	return [t, handle];
}

/** Fires the timer `found` at the rig's clock now: a lookup's deadline due exactly then, the line's
 *  by then, a write-off by the step alone. */
function fire(found: [Timer, object] | string): string | null {
	if (typeof found === 'string') return found;
	const [t, handle] = found;
	const due = t.set_at + t.ms;
	if (t.kind === 'deadline' ? due !== time.now : t.kind === 'line' && due > time.now)
		return `the ${t.kind} timer is due at ${due}, and its deadline is ${time.now}`;
	timers.delete(handle);
	t.fn();
	return null;
}

/** Takes `step` on the code; what the code could not take, or null. */
function take(w: Walk, step: Step, from: State): string | null {
	const c = step.lookup;
	const r = w.renders[c]!;
	switch (step.kind) {
		case 'asks':
			time.now = w.ask_at[c]!;
			r.ask();
			time.now = w.now = Math.max(w.now, time.now);
			return null;
		case 'gives_up': {
			w.by[c] = step.by;
			if (step.by === 'request') {
				r.end();
				return null;
			}
			time.now = w.ask_at[c]! + DEADLINE_MS;
			const d =
				from.look[c] === 'waiting' ? fire(one_timer('line', null)) : fire(one_timer('deadline', c));
			time.now = w.now;
			return d;
		}
		case 'ends':
			if (r.load === null) return 'its page load never started';
			r.load.answer(
				step.ok
					? new Response(kit_data({ who: c + 1 }))
					: new Response('upstream failed', { status: 503 })
			);
			return null;
		case 'write_off':
			w.written[c] = true;
			return fire(one_timer('write_off', c));
	}
}

const STUCK = `all ${PAGE_LOOKUPS_AT_ONCE} page loads for lookups are still running past their deadline`;
const FAILED = 'the data request answered 503';
const ENDED = 'its request ended first';
const LATE = `the data request took longer than ${DEADLINE_MS} ms`;
const NO_PLACE = `lookups were running and none came free within ${DEADLINE_MS} ms`;

/** What lookup `c` is in the code, in the design's words; for one that missed, the miss it said. */
function look_of(r: Render, c: number): string {
	if (!r.asked) return 'idle';
	if (!r.settled) return r.load === null ? 'waiting' : 'loading';
	const data = render_page(undefined, r.event)!.data as { who?: number };
	if (data.who === c + 1) return 'answered';
	const line = said.find((s) => s.includes(`${r.path}: the page's data for a render outside it`));
	return line === undefined ? 'missed, and said nothing' : `missed: ${line}`;
}

/** The miss the design's lookup `c` says, in `t`. */
function miss_of(w: Walk, t: State, c: number): string | null {
	if (t.look[c] === 'missed') return t.load[c] === 'none' ? STUCK : FAILED;
	if (t.look[c] !== 'gave_up') return null;
	if (w.by[c] === 'request') return ENDED;
	return t.load[c] === 'none' ? NO_PLACE : LATE;
}

/** What lookup `c`'s page load is in the code, in the design's words. */
function load_of(r: Render): string {
	if (r.load === null) return 'none';
	const holding = r.hold()?.closed === false;
	if (r.load.answered) return holding ? 'ended, and holds its place' : 'ended';
	if (!holding) return 'written_off';
	return r.settled ? 'given_up' : 'running';
}

/** What differs between the code and the design in state `t`, or null. */
function differs(w: Walk, t: State): string | null {
	let held = 0;
	for (let c = 0; c < t.look.length; c++) {
		const r = w.renders[c]!;
		const look = look_of(r, c);
		const miss = miss_of(w, t, c);
		if (miss === null ? look !== t.look[c] : !look.includes(miss))
			return `lookup ${c + 1} is ${t.look[c]} in the design${miss ? ` (${miss})` : ''}, and ${look} in the code`;
		const load = load_of(r);
		if (load !== t.load[c])
			return `lookup ${c + 1}'s page load is ${t.load[c]} in the design, and ${load} in the code`;
		const aborted = r.load?.signal?.aborted === true;
		if (aborted !== t.aborted[c])
			return `lookup ${c + 1}'s data request is ${aborted ? '' : 'not '}aborted, the design ${t.aborted[c] ? '' : 'not '}aborted`;
		if (r.hold()?.closed === false) held++;
		const timers_of = (kind: TimerKind) =>
			[...timers.values()].filter((x) => x.kind === kind && x.owner === c).length;
		const deadline = t.look[c] === 'loading' ? 1 : 0;
		if (timers_of('deadline') !== deadline)
			return `lookup ${c + 1} has ${timers_of('deadline')} deadline timer(s), the design ${t.look[c]}`;
		const write_off = t.load[c] === 'running' || t.load[c] === 'given_up' ? 1 : 0;
		if (timers_of('write_off') !== write_off)
			return `lookup ${c + 1}'s load has ${timers_of('write_off')} write-off timer(s), the design ${t.load[c]}`;
		const written = said.filter((s) =>
			s.includes(`${r.path}: a page load for a lookup was still running`)
		).length;
		if (written !== (w.written[c] ? 1 : 0))
			return `lookup ${c + 1}'s write-off was said ${written} time(s), the design wrote it off ${w.written[c] ? 'once' : 'never'}`;
	}
	if (held !== t.held) return `the code holds ${held} places, the design ${t.held}`;
	const line = [...timers.values()].filter((x) => x.kind === 'line').length;
	if (line !== (t.line.length > 0 ? 1 : 0))
		return `${line} line timer(s) are set, the design's line ${JSON.stringify(t.line)}`;
	const other = [...timers.values()].filter((x) => x.kind === 'other').length;
	if (other !== 0) return `${other} timer(s) are set that no lookup or line set`;
	for (const r of w.ballast)
		if (r.hold()?.closed !== false || r.load?.answered !== false)
			return `the rig's own given-up load for ${r.path} no longer holds its place`;
	const ballast = [...timers.values()].filter((x) => x.owner === -1);
	if (ballast.length !== w.ballast.length || ballast.some((x) => x.kind !== 'write_off'))
		return `the rig's own given-up loads hold ${ballast.length} timers, not a write-off each`;
	return null;
}

/** Ends a walk: every request ends, every upstream answers, and the process's lookups start
 *  afresh. */
async function end(w: Walk): Promise<string | null> {
	for (const r of [...w.renders, ...w.ballast]) r.end();
	await settle();
	for (const r of [...w.renders, ...w.ballast])
		if (r.load && !r.load.answered) r.load.answer(new Response(kit_data({})));
	await settle();
	const left = [...timers.values()].filter((t) => t.owner !== -1 || t.kind !== 'write_off');
	reset_page_lookups();
	await settle();
	const outlived = timers.size;
	timers.clear();
	if (left.length > 0) return `${left.length} timer(s) outlived the walk's requests and loads`;
	return outlived === 0 ? null : `${outlived} timer(s) outlived the process's lookups`;
}

/** When each lookup of `steps` asks: apart, in the order their deadlines come. */
function ask_times(steps: Step[], n: number): number[] {
	const order: number[] = [];
	for (const s of steps) if (s.kind === 'gives_up' && s.by === 'deadline') order.push(s.lookup);
	for (let c = 0; c < n; c++) if (!order.includes(c)) order.push(c);
	const at = Array.from({ length: n }, () => 0);
	order.forEach((c, rank) => (at[c] = rank * APART));
	return at;
}

/** Takes `path` of `plan` at `pass`; what differed, or null. */
async function walk(plan: Plan, path: number[], pass: number): Promise<string | null> {
	const steps = path
		.slice(1)
		.map((st, i) => step_of(plan.states[path[i]!]!, plan.states[st]!, i + 1, pass));
	const first = plan.states[path[0]!]!;
	const w = new Walk(
		first.look.length,
		Number(plan.sizes.Max),
		ask_times(steps, first.look.length)
	);
	const d = await take_all(w, plan, path, steps);
	const left = await end(w);
	return d ?? (left === null ? null : `at the end: ${left}`);
}

async function take_all(
	w: Walk,
	plan: Plan,
	path: number[],
	steps: Step[]
): Promise<string | null> {
	const held = await w.hold_past();
	if (held !== null) return `at the start: ${held}`;
	const at_start = differs(w, plan.states[path[0]!]!);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const step = steps[i - 1]!;
		const refused = take(w, step, plan.states[path[i - 1]!]!);
		if (refused !== null) return `step ${i}, ${describe_step(step)}: ${refused}`;
		await settle();
		const d = differs(w, plan.states[path[i]!]!);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks, twice (giving up by request and by deadline the other way
 *  round); what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const found: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		for (const pass of [0, 1])
			for (const path of plan.walks) {
				const d = await walk(plan, path, pass);
				if (d === null) continue;
				const steps = path
					.slice(1)
					.map(
						(st, i) =>
							`  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[st]!, i + 1, pass))}`
					);
				found.push([d, `the walk (pass ${pass}):`, ...steps].join('\n'));
				if (stop_at_first) return found;
			}
	} finally {
		const steps = plan.walks.reduce((k, w) => k + w.length - 1, 0);
		const secs = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(
			`formal rig: ${plan.walks.length} walks, ${steps} steps, twice, in ${secs} s\n`
		);
	}
	return found;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** Holds the code's timers for the walks and hears what it says. */
export function rig_setup(): void {
	configure_islands_endpoint(undefined);
	Error.stackTraceLimit = 50;
	globalThis.setTimeout = set_timer as unknown as typeof setTimeout;
	globalThis.clearTimeout = clear_timer as typeof clearTimeout;
	globalThis.clearInterval = clear_timer as typeof clearInterval;
	vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
		said.push(args.map(String).join(' '));
	});
}

export function rig_teardown(): void {
	globalThis.setTimeout = real_timers.setTimeout;
	globalThis.clearTimeout = real_timers.clearTimeout;
	globalThis.clearInterval = real_timers.clearInterval;
	reset_page_lookups();
	vi.restoreAllMocks();
}
