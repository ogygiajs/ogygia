/**
 * THE HYDRATE DRAIN RIG (internal/notes/FORMAL.md, "Rigs"): the real hydrate turn queue
 * (`register_region`, `hydrate_turn`, `hydrate_started`, `hydrate_settled`, `unregister_region` and
 * the drain, packages/core/src/runtime/schedule.ts) driven along every step of the design
 * HydrateDrain (internal/formal/designs/HydrateDrain.tla), comparing each region's turn, whether
 * its code loads, whether its viewport snapshot is watched, whether the drain is queued and whether
 * its timer is set with the design's state after each step.
 *
 * The rig is the browser around the queue: each region is registered at the start in its order,
 * its viewport snapshot is the rig's (`watch_viewport`, whose report the rig sends at the design's
 * step), and the drain's task is the rig's (`scheduler.yield`, answered at the design's step). Time
 * is the rig's too (`clock.mono`): the design ages each turn on its own, which one shared clock
 * cannot do for turns asked in another order, so each walk's turns are asked at times set apart in
 * the order the walk ages them, and the clock reads the end of the hold of the last turn aged. So a
 * turn aged has waited out both its waits and a turn not aged neither. The drain's timer fires
 * only at the design's step, and its delay must have run out by then on the rig's clock.
 *
 * What it leaves out: a turn not aged reads as asked after the clock's now, as no turn of a page
 * is, because a turn asked within 48 ms of another cannot be past its 1 s hold while the other is
 * still in its snapshot wait. So the waits' lengths are not held here: a hold of 0 ms walks as one
 * of 1 s. test/schedule-turns.test.ts holds them.
 */
import { vi } from 'vitest';
import { clock, lifeOf, scope } from '@ogygia/machine';

/** The rig's reading of the clock: what the code's `now()` gives. */
const time = { now: 0 };
vi.spyOn(clock, 'mono').mockImplementation(() => time.now);

/** The snapshots the code watches, by region: the report each takes. */
const watched = new Map<object, (on: boolean) => void>();
vi.doMock('../src/runtime/viewport.ts', () => ({
	watch_viewport: (el: object, _margin: string, heard: (on: boolean) => void) => {
		watched.set(el, heard);
		return () => {
			if (watched.get(el) === heard) watched.delete(el);
		};
	}
}));

/** The drain's tasks the code queued, each waiting for the rig to run it. */
const tasks: Array<() => void> = [];

const s = await import('../src/runtime/schedule.ts');
export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'HydrateDrain';
/** The rig's clock between two turns' asks: far longer than both waits. */
const APART = 10_000;
/** How long a turn's drain holds it at most: the clock reads this past the last turn aged. */
const HOLD_MS = 1000;

type State = {
	on: boolean[];
	vis: string[];
	loading: boolean[];
	turn: string[];
	waited: boolean[];
	drainer: string;
	timer: boolean;
};
export type Plan = { states: State[]; walks: number[][] };

type Region = Element & { readonly id: number };

/** One walk's regions, what the code answered each and the rig's clock. */
class Walk {
	readonly page = scope();
	readonly els: Region[];
	readonly on: boolean[];
	readonly asked: boolean[];
	/** Each turn's answer: null while it waits, else whether its region was on when it came. */
	readonly answered: Array<boolean | null>;
	/** When each region asks, on the rig's clock: in the order the walk ages them. */
	readonly ask_at: number[];
	/** The rig's clock when the drain last set its timer. */
	timer_set_at = 0;

	constructor(n: number, ask_at: number[]) {
		this.els = Array.from(
			{ length: n },
			(_, i) =>
				({ id: i, tagName: `X-REGION-${i + 1}`, getAttribute: () => null }) as unknown as Region
		);
		this.on = this.els.map(() => true);
		this.asked = this.els.map(() => false);
		this.answered = this.els.map(() => null);
		this.ask_at = ask_at;
		for (const el of this.els) s.register_region(el, lifeOf(this.page));
	}
}

type Step =
	| { kind: 'asks' | 'leaves' | 'ages' | 'loads' | 'loaded'; region: number }
	| { kind: 'seen'; region: number; where: string }
	| { kind: 'drains' | 'fires' };

function step_of(a: State, b: State): Step {
	const at = (f: (i: number) => boolean) => a.on.findIndex((_, i) => f(i));
	let i = at((i) => a.on[i] !== b.on[i]);
	if (i >= 0) return { kind: 'leaves', region: i };
	i = at((i) => a.turn[i] === 'none' && b.turn[i] === 'queued');
	if (i >= 0) return { kind: 'asks', region: i };
	if (
		at((i) => a.turn[i] === 'queued' && b.turn[i] === 'given') >= 0 ||
		(a.drainer === 'queued' && b.drainer !== 'queued')
	)
		return { kind: 'drains' };
	i = at((i) => a.vis[i] !== b.vis[i]);
	if (i >= 0) return { kind: 'seen', region: i, where: b.vis[i]! };
	i = at((i) => a.waited[i] !== b.waited[i]);
	if (i >= 0) return { kind: 'ages', region: i };
	i = at((i) => a.loading[i] !== b.loading[i]);
	if (i >= 0) return { kind: b.loading[i] ? 'loads' : 'loaded', region: i };
	if (a.drainer === 'waiting' && b.drainer === 'queued') return { kind: 'fires' };
	throw new Error(
		`formal rig: no step of the design takes ${JSON.stringify(a)} to ${JSON.stringify(b)}`
	);
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** The rig's clock for state `t`: the end of the hold of the last turn aged, else before every ask. */
function clock_for(w: Walk, t: State): number {
	let at = 0;
	t.waited.forEach((aged, i) => {
		if (aged) at = Math.max(at, w.ask_at[i]! + HOLD_MS);
	});
	return at;
}

/** Takes `step` on the code; what the code could not take, or null. */
function take(w: Walk, step: Step, s0: State, t: State): string | null {
	switch (step.kind) {
		case 'asks': {
			const i = step.region;
			w.asked[i] = true;
			time.now = w.ask_at[i]!;
			void s.hydrate_turn(w.els[i]!).then(() => (w.answered[i] = w.on[i]!));
			time.now = clock_for(w, s0);
			return null;
		}
		case 'leaves':
			w.on[step.region] = false;
			s.unregister_region(w.els[step.region]!);
			return null;
		case 'seen': {
			const heard = watched.get(w.els[step.region]!);
			if (heard === undefined) return `region ${step.region + 1}'s snapshot is not watched`;
			heard(step.where === 'in');
			return null;
		}
		case 'loads':
			s.hydrate_started(w.els[step.region]!);
			return null;
		case 'loaded':
			s.hydrate_settled(w.els[step.region]!);
			return null;
		case 'ages':
			time.now = clock_for(w, t);
			return null;
		case 'drains': {
			const run = tasks.shift();
			if (run === undefined) return 'no drain is queued to run';
			run();
			return null;
		}
		case 'fires': {
			if (vi.getTimerCount() === 0) return "the drain's timer is not set";
			const before = Date.now();
			vi.advanceTimersToNextTimer();
			const delay = Date.now() - before;
			const waited = time.now - w.timer_set_at;
			if (s0.turn.includes('queued') && delay > waited)
				return `the drain's timer was set for ${delay} ms, and only ${waited} ms of what it waited for were left`;
			return null;
		}
	}
}

/** What differs between the code and the design in state `t`, or null. */
function differs(w: Walk, t: State): string | null {
	for (let i = 0; i < t.turn.length; i++) {
		const el = w.els[i]!;
		const waiting = s.turn_waiting(el);
		const answer = w.answered[i];
		const turn = !w.asked[i]
			? 'none'
			: waiting
				? answer === null
					? 'queued'
					: 'queued and answered'
				: answer === null
					? 'neither waiting nor answered'
					: answer
						? 'given'
						: 'dropped';
		if (turn !== t.turn[i]) return `region ${i + 1}'s turn is ${turn}, the design ${t.turn[i]}`;
		if (s.turn_loading(el) !== t.loading[i])
			return `region ${i + 1} loads its code: ${s.turn_loading(el)}, the design ${t.loading[i]}`;
		const watch = t.on[i]! && t.turn[i] !== 'given';
		if (watched.has(el) !== watch)
			return `region ${i + 1}'s snapshot is watched: ${watched.has(el)}, the design ${watch}`;
	}
	const queued = t.drainer === 'queued' ? 1 : 0;
	if (tasks.length !== queued)
		return `${tasks.length} drain task(s) are queued, the design's drain is ${t.drainer}`;
	const timers = vi.getTimerCount();
	if (timers !== (t.timer ? 1 : 0))
		return `${timers} timer(s) are set, the design's drain ${t.timer ? 'has' : 'has no'} timer`;
	const counted = s.turns_counted();
	if (counted !== null) return counted;
	return null;
}

/** Lets every promise the step queued run (setImmediate is not faked). */
const settle = () => new Promise<void>((r) => setImmediate(r));

/** Each region's ask on the rig's clock, in the order `path` ages them: one aged sooner asks sooner. */
function asks_apart(plan: Plan, path: number[]): number[] {
	const n = plan.states[path[0]!]!.on.length;
	const order: number[] = [];
	for (let k = 1; k < path.length; k++) {
		const a = plan.states[path[k - 1]!]!;
		const b = plan.states[path[k]!]!;
		for (let i = 0; i < n; i++) if (!a.waited[i] && b.waited[i]) order.push(i);
	}
	for (let i = 0; i < n; i++) if (!order.includes(i)) order.push(i);
	const at: number[] = [];
	order.forEach((r, rank) => (at[r] = (rank + 1) * APART));
	return at;
}

/** Ends a walk: every region leaves and every drain task and timer runs, so the next starts clean. */
async function end(w: Walk): Promise<string | null> {
	for (let i = 0; i < w.els.length; i++)
		if (w.on[i]) {
			w.on[i] = false;
			s.unregister_region(w.els[i]!);
		}
	w.page.close();
	for (let rounds = 0; tasks.length > 0 || vi.getTimerCount() > 0; rounds++) {
		if (rounds > 8) return 'the drain did not come to rest once every region left';
		tasks.shift()?.();
		await settle();
		if (vi.getTimerCount() > 0) vi.runOnlyPendingTimers();
		await settle();
	}
	return s.schedule_idle() ? null : 'the drain did not come to rest once every region left';
}

/** Takes `path` of `plan` on walk `w`; what differed, or null. */
async function take_all(w: Walk, plan: Plan, path: number[]): Promise<string | null> {
	await settle();
	const at_start = differs(w, plan.states[path[0]!]!);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const a = plan.states[path[i - 1]!]!;
		const b = plan.states[path[i]!]!;
		const step = step_of(a, b);
		const timers = vi.getTimerCount();
		const refused = take(w, step, a, b);
		if (refused !== null) return `step ${i}, ${describe_step(step)}: ${refused}`;
		await settle();
		if (timers === 0 && vi.getTimerCount() === 1) w.timer_set_at = time.now;
		const d = differs(w, b);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	return null;
}

/** Walks `path` of `plan` and ends the walk; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	time.now = 0;
	const w = new Walk(plan.states[path[0]!]!.on.length, asks_apart(plan, path));
	const d = await take_all(w, plan, path);
	const left = await end(w);
	return d ?? (left === null ? null : `at the end: ${left}`);
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(st, i) =>
						`  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[st]!))}`
				);
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const secs = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${secs} s\n`);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** Holds the drain's tasks and its timers for the walks. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
	});
	vi.stubGlobal('scheduler', {
		yield: () => new Promise<void>((resolve) => tasks.push(resolve))
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
}
