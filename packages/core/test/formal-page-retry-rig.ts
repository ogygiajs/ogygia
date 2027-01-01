/**
 * THE PAGE RETRY RIG (internal/notes/FORMAL.md, "Rigs"): the real retries of a page's holes
 * (`HoleRetries`, packages/core/src/runtime/hole-retries.ts) driven along every step of the design
 * PageRetry (internal/formal/designs/PageRetry.tla) under the page's own policy (`region_fetch`),
 * comparing the page's phase, its tries, the holes its try went to and those of them that failed,
 * the budget it holds spent, its timer and what each hole was told with the design's state after
 * each step.
 *
 * The rig is the page's holes around it, calling it as core.ts's holes do: a hole's first ask is
 * `tried()`, an answer is `answered(hole)`, a failure is `wait(hole, together, 0, signal)`, a hole
 * the try went to that sends nothing is `left(hole)`, and a hole that leaves aborts its wait's
 * signal and then is `left(hole)` (core.ts's teardown). The page's timer (its try, or the try's
 * deadline) fires only at the design's step, and the short delays before the holes an answer lets
 * go ask run within the answer's step (the design does not count time). The page's phase, tries
 * and try are read from its machine as it moves (`observe()`); the budget spent is what the code
 * asked of its `retryBudget` and gave back.
 *
 * What it leaves out: the clock stands still (`clock.mono`), so the budget's window never forgets
 * a first ask or a retry, and its budget is a floor (the design's constant `Budget`) for the rig's
 * few holes. The rig's `Budget` is 3, not the policy's 2: with the clock still, a give-up at 2 would
 * leave the budget spent for good, so no try would follow it and what a give-up leaves behind would
 * go unwalked. No hole asks to wait longer (a 429's `Retry-After`): its spread is
 * time, which the design does not count. A hole that fails and does not wait (out of its own
 * tries, refused) is RegionHole's: here every failed ask waits.
 */
import { vi } from 'vitest';
import { backoffAfter, clock, observe, rootLife } from '@ogygia/machine';
import type { Life, Policy, RetryBudget, Spent } from '@ogygia/machine';

vi.spyOn(clock, 'mono').mockImplementation(() => 0);

/** The retries the budget gave out and the code has not given back, in the walk out now. */
const out = new Set<Spent>();
vi.doMock('@ogygia/machine', async (original) => {
	const real = await original<typeof import('@ogygia/machine')>();
	return {
		...real,
		retryBudget: (p: Policy): RetryBudget => {
			const budget = real.retryBudget(p);
			return {
				tried: () => budget.tried(),
				retry: () => {
					const spent = budget.retry();
					if (spent !== false) out.add(spent);
					return spent;
				},
				answered: (spent) => {
					out.delete(spent);
					budget.answered(spent);
				}
			};
		}
	};
});

const { HoleRetries } = await import('../src/runtime/hole-retries.ts');
const { region_fetch } = await import('../src/policies.ts');
export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'PageRetry';

type State = {
	phase: string;
	tries: number;
	going: number[];
	failed: number[];
	spent: number;
	hole: string[];
	batch: boolean[];
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

/** The page's machine, as the last move it made shows it. */
type Phase = {
	readonly kind: string;
	readonly tries?: number;
	readonly going?: ReadonlySet<object>;
	readonly failed?: ReadonlySet<object>;
};

let phase: { readonly now: Phase } | null = null;

/** A hole's wait: what the page told it, once it did. */
type Wait = { readonly stop: AbortController; told: boolean | null };

/** One walk's page and holes. */
class Walk {
	readonly life: Life = rootLife();
	readonly retries: InstanceType<typeof HoleRetries>;
	readonly holes: object[];
	readonly together: boolean[];
	readonly waits: Array<Wait | null>;

	constructor(n: number, rule: Policy) {
		phase = null;
		out.clear();
		this.retries = new HoleRetries(rule, this.life);
		this.holes = Array.from({ length: n }, (_, i) => ({ hole: i + 1 }));
		this.together = this.holes.map(() => false);
		this.waits = this.holes.map(() => null);
	}

	wait(i: number): void {
		const w: Wait = { stop: new AbortController(), told: null };
		this.waits[i] = w;
		void this.retries.wait(this.holes[i]!, this.together[i]!, 0, w.stop.signal).then((go) => {
			w.told = go;
		});
	}
}

type Step =
	| { kind: 'asks'; hole: number; batch: boolean }
	| { kind: 'lands'; hole: number; ok: boolean }
	| { kind: 'sends' | 'hands_back' | 'leaves'; hole: number }
	| { kind: 'fires' | 'deadline' };

function step_of(a: State, b: State): Step {
	const at = (f: (x: string, y: string) => boolean) => a.hole.findIndex((x, i) => f(x, b.hole[i]!));
	let i = at((x, y) => x !== 'gone' && y === 'gone');
	if (i >= 0) return { kind: 'leaves', hole: i };
	i = at((x, y) => x === 'going' && y === 'away');
	if (i >= 0) return { kind: 'hands_back', hole: i };
	i = at((x, y) => x === 'going' && y === 'sent');
	if (i >= 0) return { kind: 'sends', hole: i };
	i = at((x, y) => x === 'idle' && y === 'asks');
	if (i >= 0) return { kind: 'asks', hole: i, batch: b.batch[i]! };
	i = at((x, y) => (x === 'asks' || x === 'sent') && x !== y);
	if (i >= 0) return { kind: 'lands', hole: i, ok: b.hole[i] === 'filled' };
	if (a.phase === 'waiting') return { kind: 'fires' };
	if (a.phase === 'trying') return { kind: 'deadline' };
	throw new Error(
		`formal rig: no step of the design takes ${JSON.stringify(a)} to ${JSON.stringify(b)}`
	);
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** The page's policy at `sizes`: `region_fetch`, its tries and its budget's floor the design's. */
function rule_of(sizes: Readonly<Record<string, string>>): Policy {
	return {
		...region_fetch,
		attempts: Number(sizes.Attempts),
		budget: { ...region_fetch.budget!, floor: Number(sizes.Budget) }
	};
}

/** Lets every promise the step queued run (setImmediate is not faked). */
const settle = () => new Promise<void>((r) => setImmediate(r));

/** Takes `step` on the code; what the code could not take, or null. */
async function take(w: Walk, step: Step, rule: Policy): Promise<string | null> {
	switch (step.kind) {
		case 'asks':
			w.together[step.hole] = step.batch;
			w.retries.tried();
			return null;
		case 'lands':
			if (!step.ok) {
				w.wait(step.hole);
				return null;
			}
			w.retries.answered(w.holes[step.hole]!);
			await settle();
			if (phase?.now.kind === 'calm') {
				vi.advanceTimersByTime(backoffAfter(rule, 1, 0));
			}
			return null;
		case 'sends':
			return null;
		case 'hands_back':
			w.retries.left(w.holes[step.hole]!);
			return null;
		case 'leaves':
			w.waits[step.hole]?.stop.abort();
			w.retries.left(w.holes[step.hole]!);
			return null;
		case 'fires':
		case 'deadline': {
			const timers = vi.getTimerCount();
			if (timers !== 1) return `${timers} timer(s) are set, not the page's one`;
			vi.advanceTimersToNextTimer();
			return null;
		}
	}
}

/** What hole `i` was told, as the design's hole state reads it. */
function told_as(w: Walk, i: number, design: string): string | null {
	const wait = w.waits[i];
	const pending = wait !== null && wait.told === null && !wait.stop.signal.aborted;
	switch (design) {
		case 'waiting':
			return pending ? null : 'it is not waiting';
		case 'going':
		case 'free':
			return wait?.told === true ? null : `it was not told to ask (${String(wait?.told)})`;
		case 'given_up':
			return wait?.told === false && !wait.stop.signal.aborted ? null : 'it was not given up';
		default:
			return pending ? 'it still waits' : null;
	}
}

const ids = (w: Walk, set: ReadonlySet<object> | undefined): string =>
	JSON.stringify(w.holes.flatMap((h, i) => (set?.has(h) ? [i + 1] : [])).sort((x, y) => x - y));

/** What differs between the code and the design in state `t`, or null. */
function differs(w: Walk, t: State): string | null {
	const now: Phase = phase?.now ?? { kind: 'calm' };
	if (now.kind !== t.phase) return `the page is ${now.kind}, the design ${t.phase}`;
	if (t.phase !== 'calm' && now.tries !== t.tries)
		return `the page counts ${now.tries} tries, the design ${t.tries}`;
	if (t.phase === 'trying') {
		const going = JSON.stringify([...t.going].sort((x, y) => x - y));
		if (ids(w, now.going) !== going)
			return `the try is out with holes ${ids(w, now.going)}, the design ${going}`;
		const failed = JSON.stringify([...t.failed].sort((x, y) => x - y));
		if (ids(w, now.failed) !== failed)
			return `holes ${ids(w, now.failed)} of the try failed, the design ${failed}`;
	}
	if (out.size !== t.spent)
		return `the page holds ${out.size} of its budget spent, the design ${t.spent}`;
	const timers = vi.getTimerCount();
	const timer = t.phase === 'calm' ? 0 : 1;
	if (timers !== timer) return `${timers} timer(s) are set, the design's page ${t.phase}`;
	for (let i = 0; i < t.hole.length; i++) {
		const d = told_as(w, i, t.hole[i]!);
		if (d !== null) return `hole ${i + 1} is ${t.hole[i]} in the design, and ${d}`;
	}
	return null;
}

/** Ends a walk: the page's visit ends, which stops its machine and its timers. */
async function end(w: Walk): Promise<string | null> {
	w.life.close();
	await settle();
	const timers = vi.getTimerCount();
	vi.clearAllTimers();
	return timers === 0 ? null : `${timers} timer(s) outlived the page`;
}

/** Takes `path` of `plan` on walk `w`; what differed, or null. */
async function take_all(w: Walk, plan: Plan, path: number[], rule: Policy): Promise<string | null> {
	await settle();
	const at_start = differs(w, plan.states[path[0]!]!);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const a = plan.states[path[i - 1]!]!;
		const b = plan.states[path[i]!]!;
		const step = step_of(a, b);
		const refused = await take(w, step, rule);
		if (refused !== null) return `step ${i}, ${describe_step(step)}: ${refused}`;
		await settle();
		const d = differs(w, b);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	return null;
}

/** Walks `path` of `plan` and ends the walk; what differed, or null. */
async function walk(plan: Plan, path: number[], rule: Policy): Promise<string | null> {
	const w = new Walk(plan.states[path[0]!]!.hole.length, rule);
	const d = await take_all(w, plan, path, rule);
	const left = await end(w);
	return d ?? (left === null ? null : `at the end: ${left}`);
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const found: string[] = [];
	const rule = rule_of(plan.sizes);
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path, rule);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(st, i) =>
						`  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[st]!))}`
				);
			found.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const secs = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${secs} s\n`);
	}
	return found;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

let stop_watching = (): void => {};

/** Holds the page's timers for the walks, and reads its machine as it moves. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
	});
	stop_watching = observe((name, _from, to, m) => {
		if (name !== 'page-retry') return;
		phase = to === null ? null : (m as unknown as { readonly now: Phase });
	});
}

export function rig_teardown(): void {
	stop_watching();
	vi.useRealTimers();
	vi.restoreAllMocks();
}
