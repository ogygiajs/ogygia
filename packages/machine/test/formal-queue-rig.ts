/**
 * THE QUEUE RIG (internal/notes/FORMAL.md, "Rigs"): a real `queue()` with a `max`, the plain line,
 * driven along every step of the design Queue (internal/formal/designs/Queue.tla). The lines with
 * more rules (`priority`, `ready`, `windows`, `budget`) are not walked.
 *
 * Each walk has a queue of its own, its owner a scope of its own, and its `now` the rig's clock. A
 * push is `push(job)`, with a deadline when the design's job is timed; the job's `start` throws when
 * the design's job throws, and records the place it was handed otherwise. A release is
 * `place.release()`, a second release the same call again, a cancel `cancel(job)`, the owner's close
 * the scope's `close()`. Deadlines are read ahead from the walk: the jobs whose deadline comes in it
 * are given deadlines in the order they come, so the rig's clock set to one job's deadline makes it
 * and those before it due, and no other. The queue's timer is the rig's own (`Timers`, due on the
 * rig's clock): as a deadline comes a timer must be due by then, and on the design's `TimerRuns`
 * only the timers due run, never otherwise.
 *
 * After each step it compares each job (not pushed, waiting, started, threw, stale or released, from
 * what its `start` and `stale` heard), how many places the queue holds and how many jobs wait, and
 * each `machine_queue_start_failed` the code reported, by the job that threw, with the design's; and
 * how many timers are pending: one while a timed job waits, none otherwise.
 * Any other message the code says is a difference.
 */
import { queue, scope, type Place } from '../src/index.ts';
import { Said, Timers, walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'Queue';

type Q = {
	st: string[];
	line: number[];
	holding: number;
	pushed: number[];
	closed: boolean;
	timed: boolean[];
	due: boolean[];
	throws: boolean[];
	said: number[];
	last: [] | [string, number];
};

/** The step from `s` to `t`, by what it changed. */
type Step =
	| { kind: 'push'; j: number; timed: boolean; throws: boolean }
	| { kind: 'close' }
	| { kind: 'deadline'; j: number }
	| { kind: 'again' | 'cancel' | 'release'; j: number }
	| { kind: 'timer' };

const jobs_of = (s: Q) => s.st.map((_, i) => i + 1);

function step_of(s: Q, t: Q): Step {
	if (t.pushed.length > s.pushed.length) {
		const j = t.pushed[t.pushed.length - 1]!;
		return { kind: 'push', j, timed: t.timed[j - 1]!, throws: t.throws[j - 1]! };
	}
	if (t.closed && !s.closed) return { kind: 'close' };
	const due = jobs_of(s).find((j) => t.due[j - 1] && !s.due[j - 1]);
	if (due !== undefined) return { kind: 'deadline', j: due };
	if (t.last.length === 2) return { kind: t.last[0] as 'again' | 'cancel', j: t.last[1] };
	const released = jobs_of(s).find((j) => s.st[j - 1] === 'started' && t.st[j - 1] === 'released');
	if (released !== undefined) return { kind: 'release', j: released };
	if (jobs_of(s).some((j) => s.st[j - 1] === 'waiting' && t.st[j - 1] === 'stale'))
		return { kind: 'timer' };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

export const describe_step = (s: State, t: State): string => {
	const step = step_of(s as unknown as Q, t as unknown as Q);
	switch (step.kind) {
		case 'push':
			return `job ${step.j} is pushed${step.timed ? ' with a deadline' : ''}${step.throws ? ', its start throws' : ''}`;
		case 'close':
			return 'the owner closes';
		case 'deadline':
			return `job ${step.j}'s deadline comes`;
		case 'timer':
			return 'the timer runs';
		case 'again':
			return `job ${step.j} releases again`;
		default:
			return `job ${step.j} is ${step.kind === 'cancel' ? 'cancelled' : 'released'}`;
	}
};

/** A job's start threw, as the design's job does. */
class StartThrew extends Error {
	readonly job: number;
	constructor(job: number) {
		super(`formal rig: job ${job}'s start throws`);
		this.job = job;
	}
}

/** Walks `path` of `plan` on a queue of its own; what differed, or null. */
function walk(plan: Plan, path: number[], max: number): string | null {
	const states = path.map((i) => plan.states[i]! as unknown as Q);
	const n = states[0]!.st.length;
	const deadline = new Map<number, number>();
	for (let i = 1; i < states.length; i++) {
		const step = step_of(states[i - 1]!, states[i]!);
		if (step.kind === 'deadline') deadline.set(step.j, (deadline.size + 1) * 10);
	}
	let now = 0;
	const timers = new Timers(() => now);
	const said = new Said();
	const owner = scope();
	const seen: string[] = Array.from({ length: n }, () => 'new');
	const places = new Map<number, Place>();
	const heard = Array.from({ length: n }, () => ({ starts: 0, stale: 0 }));
	let throws: boolean[] = states[0]!.throws;
	timers.install();
	said.install();
	try {
		const q = queue<number>({
			max,
			owner,
			now: () => now,
			start: (j, place) => {
				heard[j - 1]!.starts++;
				if (throws[j - 1]) {
					seen[j - 1] = 'threw';
					throw new StartThrew(j);
				}
				seen[j - 1] = 'started';
				places.set(j, place);
			},
			stale: (j) => {
				heard[j - 1]!.stale++;
				seen[j - 1] = 'stale';
			}
		});
		for (let i = 1; i < states.length; i++) {
			const t = states[i]!;
			const step = step_of(states[i - 1]!, t);
			throws = t.throws;
			switch (step.kind) {
				case 'push':
					if (seen[step.j - 1] === 'new') seen[step.j - 1] = 'waiting';
					q.push(step.j, step.timed ? (deadline.get(step.j) ?? 1_000_000) : undefined);
					break;
				case 'close':
					owner.close();
					break;
				case 'deadline':
					now = deadline.get(step.j)!;
					if (timers.due_by(now).length === 0)
						return `step ${i} (${describe_step(states[i - 1]!, t)}): no timer is due by job ${step.j}'s deadline (${now}), pending: ${due_list(timers)}`;
					break;
				case 'timer':
					if (timers.fire_due(now) === 0)
						return `step ${i} (${describe_step(states[i - 1]!, t)}): no timer is due to run at ${now}, pending: ${due_list(timers)}`;
					break;
				case 'cancel':
					q.cancel(step.j);
					break;
				default: {
					const place = places.get(step.j);
					if (place === undefined) return `step ${i}: job ${step.j} holds no place to release`;
					place.release();
					if (step.kind === 'release') seen[step.j - 1] = 'released';
				}
			}
			const d = differs(t, q, seen, heard, said, timers);
			if (d !== null) return `step ${i} (${describe_step(states[i - 1]!, t)}): ${d}`;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		said.uninstall();
		owner.close();
		timers.uninstall();
	}
}

/** What the code shows that the design's `t` does not, or null. */
function differs(
	t: Q,
	q: { holding: number; waiting: number },
	seen: string[],
	heard: { starts: number; stale: number }[],
	said: Said,
	timers: Timers
): string | null {
	for (let j = 1; j <= seen.length; j++) {
		if (seen[j - 1] !== t.st[j - 1])
			return `job ${j} is ${seen[j - 1]} in the code, ${t.st[j - 1]} in the design`;
		const h = heard[j - 1]!;
		if (h.starts > 1 || h.stale > 1)
			return `job ${j} was started ${h.starts} times and heard stale ${h.stale} times`;
		const reported = said
			.with('machine_queue_start_failed')
			.filter((l) => (l.cause as StartThrew).job === j).length;
		if (reported !== t.said[j - 1])
			return `job ${j}'s throw was reported ${reported} times in the code, ${t.said[j - 1]} in the design`;
	}
	const other = said.lines.find((l) => !l.text.includes('machine_queue_start_failed'));
	if (other !== undefined) return `the code said ${other.text}`;
	if (q.holding !== t.holding) return `the code holds ${q.holding} places, the design ${t.holding}`;
	if (q.waiting !== t.line.length)
		return `${q.waiting} jobs wait in the code, ${t.line.length} in the design`;
	const timed_waits = t.st.some((st, k) => st === 'waiting' && t.timed[k]);
	const want = timed_waits ? 1 : 0;
	if (timers.pending().length !== want)
		return `${timers.pending().length} timers are pending in the code (${due_list(timers)}), ${want} in the design`;
	return null;
}

/** The pending timers, by when each is due. */
const due_list = (timers: Timers): string =>
	timers
		.pending()
		.map((p) => `due ${p.due}`)
		.join(', ') || 'none';

/** Walks every one of `plan`'s walks, at the plan's `Max`; what differed, each with its walk. */
export function walks(
	plan: Plan & { sizes: Readonly<Record<string, string>> },
	stop_at_first: boolean
): Promise<string[]> {
	const max = Number(plan.sizes.Max);
	return walk_all(NAME, plan, (path) => walk(plan, path, max), describe_step, stop_at_first);
}
