/**
 * THE POLICY RIG (internal/notes/FORMAL.md, "Rigs"): a real `under_policy` run under a real
 * `policy()` (the design's tries, its two waits as the backoff list, no jitter, its deadline),
 * driven along every step of the design Policy (internal/formal/designs/Policy.tla). The lines it
 * walks: a try's answer and its failure, the wait after each failed try (a timer, or none for a
 * wait of 0), the last try's error, the deadline's timer and the early end when a wait would pass
 * it, the caller's signal, and the tries' signal. It walks no jitter (`random` is never read at a
 * jitter of 0), no backoff that doubles, and no retry budget.
 *
 * A tick of the design is a second on the rig's clock (`clock.mono`). Each walk runs once, with a
 * signal of its own. The work is the rig's: each call is a try, held until the design's step
 * answers or fails it (a failure names its try). The realm's timers are the rig's (`Timers`): the
 * deadline's, set as the run starts, must be of the design's deadline; a failed try that waits
 * must set one timer, of the policy's wait after that try; the design's wait ending fires it, with
 * the rig's clock moved to when it is due; the deadline coming moves the clock there and fires what
 * is due. After each step the code's microtasks run out (`settle`), and the rig compares how many
 * tries went out, what the run gave (nothing yet, the answer, which try's error, a TimeoutError,
 * STALE), whether the tries' signal aborted, and how many timers are pending (the deadline's until
 * the run ends or it fires, and the wait's while one runs), with the design's. Any message the code
 * says is a difference.
 */
import { policy, STALE } from '../src/index.ts';
import { under_policy } from '../src/policy.ts';
import { clock } from '../src/ports.ts';
import { Said, settle, Timers, walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'Policy';

/** A tick of the design, in ms. */
const MS = 1000;

type S = {
	now: number;
	tries: number;
	phase: string;
	due: number;
	answer: string;
	landed: boolean;
	left: boolean;
	fired: boolean;
	aborted: boolean;
};
type Sized = Plan & { sizes: Readonly<Record<string, string>> };

type Kind = 'deadline' | 'leave' | 'resume' | 'answers' | 'fails' | 'tick';

function kind_of(s: S, t: S): Kind {
	if (!s.fired && t.fired) return 'deadline';
	if (!s.left && t.left) return 'leave';
	if (s.phase === 'waiting' && t.phase === 'trying') return 'resume';
	if (!s.landed && t.landed) return 'answers';
	if (s.phase === 'trying' && (t.tries > s.tries || t.phase !== 'trying')) return 'fails';
	return 'tick';
}

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const t = b as unknown as S;
	switch (kind_of(s, t)) {
		case 'deadline':
			return 'the deadline comes';
		case 'leave':
			return "the caller's signal aborts";
		case 'resume':
			return `the wait ends, and try ${t.tries} goes out`;
		case 'answers':
			return `try ${s.tries} answers`;
		case 'fails':
			return `try ${s.tries} fails${t.tries > s.tries ? `, and try ${t.tries} goes out at once` : t.phase === 'waiting' ? `, and a wait of ${t.due - t.now} starts` : ''}`;
		default:
			return 'a tick passes';
	}
};

class TryFailed extends Error {
	readonly n: number;
	constructor(n: number) {
		super(`formal rig: try ${n} fails`);
		this.n = n;
	}
}

type Try = { resolve: (v: unknown) => void; reject: (e: unknown) => void; signal: AbortSignal };

/** Walks `path` of `plan` with a run of its own; what differed, or null. */
async function walk(plan: Sized, path: number[]): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as S);
	const sizes = plan.sizes;
	const attempts = Number(sizes.Attempts);
	const waits = [Number(sizes.FirstWait) * MS, Number(sizes.LastWait) * MS];
	const deadline = Number(sizes.Deadline) * MS;
	let now = 0;
	const clocks = clock as { mono: () => number };
	const mono = clocks.mono;
	clocks.mono = () => now;
	const said = new Said();
	const timers = new Timers(() => now);
	said.install();
	timers.install();
	try {
		const tries: Try[] = [];
		const ac = new AbortController();
		let gave = 'nothing';
		under_policy(
			policy({ attempts, backoff: waits, jitter: 0, deadline }),
			(signal) =>
				new Promise((resolve, reject) => {
					tries.push({ resolve, reject, signal });
				}),
			ac.signal
		).then(
			(v) => {
				gave = v === STALE ? 'stale' : v === 'answer' ? 'value' : `something else: ${String(v)}`;
			},
			(e: unknown) => {
				gave =
					e instanceof TryFailed
						? `error ${e.n}`
						: e instanceof DOMException && e.name === 'TimeoutError'
							? 'timeout'
							: `something else: ${String(e)}`;
			}
		);
		const first = timers.pending();
		if (first.length !== 1 || first[0]!.ms !== deadline)
			return `as it starts: the code set timers of [${first.map((x) => x.ms).join(', ')}] ms, the design the deadline's, ${deadline} ms`;
		const check = (t: S): string | null => {
			if (tries.length !== t.tries)
				return `${tries.length} tries went out in the code, ${t.tries} in the design`;
			const want =
				t.answer === 'none' ? 'nothing' : t.answer === 'error' ? `error ${t.tries}` : t.answer;
			if (gave !== want) return `the run gave ${gave} in the code, ${want} in the design`;
			const aborted = tries.at(-1)!.signal.aborted;
			if (aborted !== t.aborted)
				return `the tries' signal is ${aborted ? '' : 'not '}aborted in the code, ${t.aborted ? '' : 'not '}in the design`;
			const pending = (t.phase !== 'done' && !t.fired ? 1 : 0) + (t.phase === 'waiting' ? 1 : 0);
			if (timers.pending().length !== pending)
				return `${timers.pending().length} timers are pending in the code, ${pending} in the design`;
			if (said.lines.length > 0) return `the code said ${said.lines[0]!.text}`;
			return null;
		};
		await settle();
		const start = check(states[0]!);
		if (start !== null) return `as it starts: ${start}`;
		for (let i = 1; i < states.length; i++) {
			const s = states[i - 1]!;
			const t = states[i]!;
			const at = `step ${i} (${describe_step(s as unknown as State, t as unknown as State)})`;
			const kind = kind_of(s, t);
			const before = new Set(timers.pending());
			switch (kind) {
				case 'deadline':
					now = t.now * MS;
					timers.fire_due(now);
					break;
				case 'leave':
					ac.abort();
					break;
				case 'resume':
					now = t.now * MS;
					if (timers.fire_due(now) === 0) return `${at}: no timer of the code is due by then`;
					break;
				case 'answers':
					tries.at(-1)!.resolve('answer');
					break;
				case 'fails':
					tries.at(-1)!.reject(new TryFailed(s.tries));
					break;
				default:
					now = t.now * MS;
			}
			await settle();
			if (kind === 'fails' && t.phase === 'waiting') {
				const set = timers.pending().filter((x) => !before.has(x));
				const ms = (t.due - t.now) * MS;
				if (set.length !== 1 || set[0]!.ms !== ms || set[0]!.due !== now + ms)
					return `${at}: the code set waits of [${set.map((x) => `${x.ms} ms due at ${x.due}`).join(', ')}], the design one of ${ms} ms due at ${now + ms}`;
			}
			const d = check(t);
			if (d !== null) return `${at}: ${d}`;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		timers.uninstall();
		said.uninstall();
		clocks.mono = mono;
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	return walk_all(NAME, plan, (path) => walk(plan as Sized, path), describe_step, stop_at_first);
}
