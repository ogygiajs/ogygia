/**
 * THE QUEUE RULES RIG (internal/notes/FORMAL.md, "Rigs"): a real `passQueue()` with the design's
 * rules, driven along every step of the design QueueRules (internal/formal/designs/QueueRules.tla):
 * a `max`, a `priority` (1 for a job of the higher priority or raised, else 0), a `ready` (false for
 * a late job; a rule job's throws once, then the job is plain), one window over the window's jobs,
 * and a budget of `ms: 0` with `defer`, as the page's downloads use it.
 *
 * Each walk has a queue of its own, its owner a scope of its own, and its `now` a clock that stands
 * still. The yield is the rig's: it keeps each resume it is handed, in order, and the design's
 * resume step calls the oldest one; on the design's step where a yield throws, the first yield
 * called in that step throws. A push is `push(job)`, a release `place.release()`, a recheck
 * `recheck()` (after the rig makes a late job ready or raises a plain one, as the design's step
 * does), the owner's close the scope's `close()`.
 *
 * A job's `start` is one call of the code's, and the design's steps inside it (a push, a cancel, its
 * own place released) and its end (it returns, or throws) are the rig's code inside that call: as
 * the code calls `start`, the rig takes the design's steps that follow, up to the end of that start,
 * comparing after each. A resume the code runs at once (a yield that threw) is the design's next
 * step, taken by the code with the step before it.
 *
 * After each step it compares each job (not pushed, waiting, starting, starting with its place
 * released, started, released, threw or stale, from what its `start` and `stale` heard), how many
 * places the queue holds and how many jobs wait, how many resumes the rig still keeps, each
 * `machine_queue_start_failed` the code reported by the job that threw, and each
 * `machine_queue_yield_failed`, with the design's; and that a rule's throw reached the rig exactly
 * on the design's step where the rule throws. Any other message the code says is a difference.
 */
import { passQueue, scope, type Place, type Queue } from '../src/index.ts';
import { Said, walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'QueueRules';

type Q = {
	st: string[];
	kind: string[];
	pushed: number[];
	holding: number;
	left: number;
	sync: boolean;
	ythrown: number;
	ysaid: number;
	said: number[];
	ended: boolean;
	closed: boolean;
};

/** The step from `s` to `t`, by what it changed. */
type Step =
	| { kind: 'push'; j: number; as: string }
	| { kind: 'close' | 'recheck' | 'resume' }
	| { kind: 'returns' | 'throws' | 'frees' | 'release' | 'cancel' | 'ready' | 'raise'; j: number };

const jobs_of = (s: Q) => s.st.map((_, i) => i + 1);
const was = (s: Q, t: Q, j: number, a: string[], b: string[]) =>
	a.includes(s.st[j - 1]!) && b.includes(t.st[j - 1]!);

function step_of(s: Q, t: Q): Step {
	if (t.pushed.length > s.pushed.length) {
		const j = t.pushed[t.pushed.length - 1]!;
		return { kind: 'push', j, as: t.kind[j - 1]! };
	}
	if (t.closed && !s.closed) return { kind: 'close' };
	for (const j of jobs_of(s)) {
		if (was(s, t, j, ['starting', 'startfree'], ['started', 'released']))
			return { kind: 'returns', j };
		if (was(s, t, j, ['starting', 'startfree'], ['threw'])) return { kind: 'throws', j };
		if (was(s, t, j, ['starting'], ['startfree'])) return { kind: 'frees', j };
		if (was(s, t, j, ['started'], ['released'])) return { kind: 'release', j };
		if (was(s, t, j, ['waiting'], ['stale'])) return { kind: 'cancel', j };
		if (s.kind[j - 1] === 'late' && t.kind[j - 1] === 'plain') return { kind: 'ready', j };
		if (s.kind[j - 1] === 'plain' && t.kind[j - 1] === 'raised') return { kind: 'raise', j };
	}
	if (s.ended && !t.ended) return { kind: 'recheck' };
	return { kind: 'resume' };
}

export const describe_step = (s: State, t: State): string => {
	const step = step_of(s as unknown as Q, t as unknown as Q);
	switch (step.kind) {
		case 'push':
			return `job ${step.j} is pushed, ${step.as}`;
		case 'close':
			return 'the owner closes';
		case 'recheck':
			return 'the app rechecks';
		case 'resume':
			return 'a resume comes';
		case 'returns':
			return `job ${step.j}'s start returns`;
		case 'throws':
			return `job ${step.j}'s start throws`;
		case 'frees':
			return `job ${step.j}'s start releases its place`;
		case 'release':
			return `job ${step.j} is released`;
		case 'cancel':
			return `job ${step.j} is cancelled`;
		case 'ready':
			return `job ${step.j} is made ready`;
		default:
			return `job ${step.j}'s priority is raised`;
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

/** A rule job's `ready` threw, as the design's does. */
class RuleThrew extends Error {
	constructor(job: number) {
		super(`formal rig: job ${job}'s ready throws`);
	}
}

/** A yield threw, as the design's does. */
class YieldThrew extends Error {
	constructor() {
		super('formal rig: the yield throws');
	}
}

/** One walk along `states` on a queue of its own. */
class Walk {
	readonly states: Q[];
	/** The state the code is in, by the design: the steps before it are taken. */
	at = 0;
	differed: string | null = null;
	readonly seen: string[];
	readonly kinds: string[];
	readonly places = new Map<number, Place>();
	readonly heard: { starts: number; stale: number }[];
	readonly resumes: (() => void)[] = [];
	readonly said = new Said();
	readonly owner = scope();
	yields_thrown = 0;
	rules_thrown = 0;
	readonly q: Queue<number>;

	constructor(states: Q[], max: number, wmax: number) {
		this.states = states;
		const n = states[0]!.st.length;
		this.seen = Array.from({ length: n }, () => 'new');
		this.kinds = Array.from({ length: n }, () => 'plain');
		this.heard = Array.from({ length: n }, () => ({ starts: 0, stale: 0 }));
		this.q = passQueue<number>({
			max,
			owner: this.owner,
			now: () => 0,
			priority: (j) => (['hi', 'raised'].includes(this.kinds[j - 1]!) ? 1 : 0),
			ready: (j) => {
				const kind = this.kinds[j - 1];
				if (kind === 'rule') {
					this.kinds[j - 1] = 'plain';
					this.rules_thrown++;
					throw new RuleThrew(j);
				}
				return kind !== 'late';
			},
			windows: [{ max: wmax, holds: (j) => this.kinds[j - 1] === 'win' }],
			budget: {
				ms: 0,
				defer: true,
				yield: (resume) => {
					if (this.states[this.at]!.ythrown > this.yields_thrown) {
						this.yields_thrown++;
						throw new YieldThrew();
					}
					this.resumes.push(resume);
				}
			},
			start: (j, place) => this.#start(j, place),
			stale: (j) => {
				this.heard[j - 1]!.stale++;
				this.seen[j - 1] = 'stale';
			}
		});
	}

	#differ(what: string): void {
		if (this.differed !== null) return;
		const s = this.states[this.at - 1];
		const t = this.states[this.at]!;
		this.differed = `step ${this.at}${s === undefined ? '' : ` (${describe_step(s as unknown as State, t as unknown as State)})`}: ${what}`;
	}

	/** The next step, or null at the walk's end. */
	#next(): Step | null {
		const t = this.states[this.at + 1];
		return t === undefined ? null : step_of(this.states[this.at]!, t);
	}

	/** The code ran a resume at once, after a yield that threw: the design's next step. */
	#catch_up(): void {
		while (this.states[this.at]!.sync && this.#next()?.kind === 'resume') this.at++;
	}

	/** The code starts job `j`: the design's steps in its start, taken here, up to its end. */
	#start(j: number, place: Place): void {
		if (this.differed !== null) return;
		this.heard[j - 1]!.starts++;
		this.seen[j - 1] = 'starting';
		this.places.set(j, place);
		this.#catch_up();
		this.compare();
		for (let step = this.#next(); step !== null; step = this.#next()) {
			this.at++;
			switch (step.kind) {
				case 'push':
					this.push(step.j, step.as);
					break;
				case 'cancel':
					this.q.cancel(step.j);
					break;
				case 'frees':
					place.release();
					if (step.j === j) this.seen[j - 1] = 'startfree';
					break;
				case 'returns':
				case 'throws':
					if (step.j !== j) return this.#differ(`job ${j}'s start ends as job ${step.j}'s`);
					if (step.kind === 'throws') {
						this.seen[j - 1] = 'threw';
						throw new StartThrew(j);
					}
					this.seen[j - 1] = this.seen[j - 1] === 'startfree' ? 'released' : 'started';
					return;
				default:
					return this.#differ(`job ${j}'s start goes on past a ${step.kind}`);
			}
			this.compare();
		}
		this.#differ(`job ${j}'s start never ends in the walk`);
	}

	push(j: number, as: string): void {
		this.kinds[j - 1] = as;
		if (this.seen[j - 1] === 'new') this.seen[j - 1] = 'waiting';
		this.q.push(j);
	}

	/** Takes the next step from the top of a task. */
	step(): void {
		const step = this.#next()!;
		this.at++;
		const rules = this.rules_thrown;
		try {
			switch (step.kind) {
				case 'push':
					this.push(step.j, step.as);
					break;
				case 'close':
					this.owner.close();
					break;
				case 'recheck':
					this.q.recheck();
					break;
				case 'ready':
					this.kinds[step.j - 1] = 'plain';
					this.q.recheck();
					break;
				case 'raise':
					this.kinds[step.j - 1] = 'raised';
					this.q.recheck();
					break;
				case 'resume': {
					const resume = this.resumes.shift();
					if (resume === undefined) return this.#differ('the code holds no resume to call');
					resume();
					break;
				}
				case 'release': {
					const place = this.places.get(step.j);
					if (place === undefined) return this.#differ(`job ${step.j} holds no place`);
					this.seen[step.j - 1] = 'released';
					place.release();
					break;
				}
				default:
					return this.#differ(`a ${step.kind} comes outside any start`);
			}
			if (this.rules_thrown !== rules) this.#differ('a rule threw and the code swallowed it');
		} catch (error) {
			if (!(error instanceof RuleThrew)) throw error;
		}
		this.#catch_up();
	}

	/** What the code shows that the design's state now does not; the first one is kept. */
	compare(): void {
		const t = this.states[this.at]!;
		for (let j = 1; j <= this.seen.length; j++) {
			if (this.seen[j - 1] !== t.st[j - 1])
				return this.#differ(
					`job ${j} is ${this.seen[j - 1]} in the code, ${t.st[j - 1]} in the design`
				);
			const h = this.heard[j - 1]!;
			if (h.starts > 1 || h.stale > 1)
				return this.#differ(
					`job ${j} was started ${h.starts} times and heard stale ${h.stale} times`
				);
			const reported = this.said
				.with('machine_queue_start_failed')
				.filter((l) => (l.cause as StartThrew).job === j).length;
			if (reported !== t.said[j - 1])
				return this.#differ(
					`job ${j}'s throw was reported ${reported} times in the code, ${t.said[j - 1]} in the design`
				);
		}
		const yields = this.said.with('machine_queue_yield_failed').length;
		if (yields !== t.ysaid)
			return this.#differ(
				`a yield's throw was reported ${yields} times in the code, ${t.ysaid} in the design`
			);
		const other = this.said.lines.find(
			(l) =>
				!l.text.includes('machine_queue_start_failed') &&
				!l.text.includes('machine_queue_yield_failed')
		);
		if (other !== undefined) return this.#differ(`the code said ${other.text}`);
		if (this.q.holding !== t.holding)
			return this.#differ(`the code holds ${this.q.holding} places, the design ${t.holding}`);
		const waiting = t.st.filter((st) => st === 'waiting').length;
		if (this.q.waiting !== waiting)
			return this.#differ(`${this.q.waiting} jobs wait in the code, ${waiting} in the design`);
		if (this.resumes.length !== t.left)
			return this.#differ(
				`${this.resumes.length} resumes are to come in the code, ${t.left} in the design`
			);
		const rules = this.states
			.slice(1, this.at + 1)
			.filter((u, i) => u.ended && !this.states[i]!.ended);
		if (this.rules_thrown !== rules.length)
			return this.#differ(
				`a rule threw ${this.rules_thrown} times in the code, ${rules.length} in the design`
			);
	}
}

/** Walks `path` of `plan` on a queue of its own; what differed, or null. */
function walk(plan: Plan, path: number[], max: number, wmax: number): string | null {
	const states = path.map((i) => plan.states[i]! as unknown as Q);
	const w = new Walk(states, max, wmax);
	w.said.install();
	try {
		while (w.differed === null && w.at < states.length - 1) {
			w.step();
			w.compare();
		}
		return w.differed;
	} catch (error) {
		return `step ${w.at}: a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		w.said.uninstall();
		w.owner.close();
	}
}

/** Walks every one of `plan`'s walks, at the plan's `Max` and `WMax`; what differed, each with its
 *  walk. */
export function walks(
	plan: Plan & { sizes: Readonly<Record<string, string>> },
	stop_at_first: boolean
): Promise<string[]> {
	const max = Number(plan.sizes.Max);
	const wmax = Number(plan.sizes.WMax);
	return walk_all(NAME, plan, (path) => walk(plan, path, max, wmax), describe_step, stop_at_first);
}
