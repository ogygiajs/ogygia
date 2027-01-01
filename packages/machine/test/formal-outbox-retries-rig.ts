/**
 * THE OUTBOX RETRIES RIG (internal/notes/FORMAL.md, "Rigs"): a real `outbox()` with an `id`, a
 * `retry` policy of the design's `Attempts` tries with a wait between them and a deadline, and a
 * `waitUntil`, in order or not as the design's walk starts, driven along every step of the design
 * OutboxRetries (internal/formal/designs/OutboxRetries.tla).
 *
 * Each walk has an outbox of its own. A put is `put({ id })`, a join a second `put` of an id still
 * out, and a later put of an id whose send ended a new `put`. Each try `send` makes is held by the
 * rig until the design answers it: applied (the try resolves) or not (it throws). The waits and the
 * deadlines are the rig's own timers (`Timers`): a send's deadline is the pending timer of the
 * policy's deadline length set as its first try went out, a wait the pending timer of the policy's
 * wait length set as its try failed; each fires on the design's step, so no walk waits on the clock.
 * After each step the code's microtasks run out. A send given up is two steps of the design (`giveUp`
 * hears it, then its id is let go) and one of the code's: the puts and joins the design makes
 * between them the rig makes from inside its `giveUp`, and it compares once the id is let go.
 *
 * Then it compares, for each item, what each put of its send now resolved to (out, true or false)
 * and that each put of an earlier send has its answer, how many tries `send` was handed for the send
 * now, whether a try of it is out, how many times `giveUp` heard it, and whether the work each put
 * of its send handed `waitUntil` is still held (and the work of earlier sends ended); the order
 * sends started; and how many timers are pending (one deadline per send out, and one wait per send
 * waiting to be tried again), with the design's. Any message the code says is a difference.
 */
import { outbox, policy } from '../src/index.ts';
import { Said, settle, Timers, walk_all, type Plan, type State, type Timer } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'OutboxRetries';

/** The policy's deadline (ms): the delay its deadline timer is set for. */
const DEADLINE = 1_000_000;
/** The policy's wait between tries (ms): the delay its wait timer is set for. */
const WAIT = 1_000;

type Phase = 'idle' | 'line' | 'trying' | 'waiting';

type O = {
	phase: Record<string, Phase>;
	result: Record<string, string>;
	tries: Record<string, number>;
	past: Record<string, boolean>;
	puts: Record<string, number>;
	joined: Record<string, boolean>;
	held: Record<string, boolean>;
	gave_up: Record<string, number>;
	line: string[];
	inorder: boolean;
	put_order: [string, number][];
	start_order: [string, number][];
	ending: { who: string; moves: boolean };
};

type Step = {
	kind: 'put' | 'join' | 'deadline' | 'applied' | 'fails' | 'wait_ends' | 'release';
	i: string;
};

function step_of(s: O, t: O): Step {
	const items = Object.keys(s.phase);
	if (t.put_order.length > s.put_order.length)
		return { kind: 'put', i: t.put_order[t.put_order.length - 1]![0] };
	const find = (test: (i: string) => boolean) => items.find(test);
	const join = find((i) => t.joined[i] !== s.joined[i]);
	if (join !== undefined) return { kind: 'join', i: join };
	if (s.ending.who !== 'none' && t.ending.who === 'none')
		return { kind: 'release', i: s.ending.who };
	const late = find((i) => t.past[i] !== s.past[i]);
	if (late !== undefined) return { kind: 'deadline', i: late };
	const done = find((i) => s.phase[i] === 'trying' && t.result[i] === 'true');
	if (done !== undefined) return { kind: 'applied', i: done };
	const failed = find(
		(i) =>
			s.phase[i] === 'trying' &&
			(t.phase[i] !== 'trying' || t.tries[i] !== s.tries[i] || t.result[i] !== s.result[i])
	);
	if (failed !== undefined) return { kind: 'fails', i: failed };
	const woke = find((i) => s.phase[i] === 'waiting' && t.phase[i] === 'trying');
	if (woke !== undefined) return { kind: 'wait_ends', i: woke };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const WORDS: Record<Step['kind'], string> = {
	put: ' is put',
	join: ' is put again, while out',
	deadline: "'s deadline comes",
	applied: "'s try is applied",
	fails: "'s try is not applied",
	wait_ends: "'s wait ends",
	release: "'s id is let go once giveUp returned"
};

export const describe_step = (s: State, t: State): string => {
	const step = step_of(s as unknown as O, t as unknown as O);
	return `${step.i}${WORDS[step.kind]}`;
};

/** A try `send` was handed and the rig holds. */
type Try = { id: string; resolve: () => void; reject: (e: Error) => void; aborted: boolean };

/** How a promise stands, as the design says it: out, true or false (or `ended` for work handed to
 *  `waitUntil`, whose value the rig does not read). */
type Answer = { now: string };

function answer_of(p: Promise<unknown>): Answer {
	const a: Answer = { now: 'out' };
	void p.then((v) => (a.now = String(v)));
	return a;
}

/** One send of an item, as the rig made it: the answers of its puts, and the work each handed
 *  `waitUntil`. */
type Send = { puts: Answer[]; kept: Answer[] };

/** Walks `path` of `plan` on an outbox of its own; what differed, or null. */
async function walk(plan: Plan, path: number[], attempts: number): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as O);
	const timers = new Timers();
	const said = new Said();
	const tries: Try[] = [];
	const started: [string, number][] = [];
	const handed: Record<string, number> = {};
	const deadline = new Map<string, Timer>();
	const wait = new Map<string, Timer>();
	const gave_up: Record<string, number> = {};
	const sends: Record<string, Send[]> = {};
	let kept: Answer | null = null;
	let window: { i: string; steps: Step[]; at: number } | null = null;
	let window_said: string | null = null;
	const unclaimed = (ms: number, mine: Map<string, Timer>) => {
		const claimed = new Set([...mine.values()].filter((x) => !x.cleared));
		return timers.pending().filter((x) => x.ms === ms && !claimed.has(x));
	};
	timers.install();
	said.install();
	try {
		const box = outbox<{ id: string }>({
			name: 'rig',
			id: (x) => x.id,
			inOrder: states[0]!.inorder,
			retry: policy({ attempts, backoff: [WAIT], jitter: 0, deadline: DEADLINE }),
			giveUp: (x) => {
				gave_up[x.id] = (gave_up[x.id] ?? 0) + 1;
				if (window === null || window.i !== x.id) return;
				const { steps, at } = window;
				window = null;
				for (const [n, step] of steps.entries()) window_said ??= put(step.i, step.kind, at + 1 + n);
			},
			waitUntil: (work) => (kept = answer_of(work)),
			send: ({ id }, signal) =>
				new Promise<void>((resolve, reject) => {
					if ((handed[id] ?? 0) === 0) {
						started.push([id, sends[id]?.length ?? 0]);
						const mine = unclaimed(DEADLINE, deadline);
						if (mine.length === 1) deadline.set(id, mine[0]!);
					}
					handed[id] = (handed[id] ?? 0) + 1;
					const t: Try = { id, resolve, reject, aborted: false };
					tries.push(t);
					signal.addEventListener('abort', () => (t.aborted = true));
				})
		});
		const put = (i: string, kind: Step['kind'], k: number): string | null => {
			const list = (sends[i] ??= []);
			if (kind === 'put') {
				list.push({ puts: [], kept: [] });
				handed[i] = 0;
			}
			const send = list[list.length - 1]!;
			kept = null;
			send.puts.push(answer_of(box.put({ id: i })));
			if (kept === null) return `step ${k}: a put of ${i} handed waitUntil nothing`;
			send.kept.push(kept);
			return null;
		};
		for (let k = 1; k < states.length; k++) {
			const s = states[k - 1]!;
			const t = states[k]!;
			const step = step_of(s, t);
			const i = step.i;
			if (s.ending.who !== 'none') {
				if (step.kind !== 'release') continue;
			} else if (t.ending.who !== 'none') {
				let end = k + 1;
				while (states[end]!.ending.who !== 'none') end++;
				const steps = states.slice(k + 1, end).map((x, n) => step_of(states[k + n]!, x));
				window = { i: t.ending.who, steps, at: k };
			}
			if (step.kind === 'release') {
				if (window !== null) return `step ${k}: giveUp never heard ${i}`;
				if (window_said !== null) return window_said;
			} else if (step.kind === 'put' || step.kind === 'join') {
				const d = put(i, step.kind, k);
				if (d !== null) return d;
			} else if (step.kind === 'deadline') {
				const timer = deadline.get(i);
				if (timer === undefined || timer.cleared)
					return `step ${k}: ${i} has no deadline timer of ${DEADLINE} ms running`;
				timers.fire(timer);
			} else if (step.kind === 'wait_ends') {
				const timer = wait.get(i);
				if (timer === undefined || timer.cleared)
					return `step ${k}: ${i} has no wait timer of ${WAIT} ms running`;
				timers.fire(timer);
			} else {
				const out = tries.filter((x) => x.id === i && !x.aborted);
				if (out.length !== 1) return `step ${k}: ${out.length} tries of ${i} are out`;
				const one = out[0]!;
				tries.splice(tries.indexOf(one), 1);
				if (step.kind === 'applied') one.resolve();
				else one.reject(new Error(`formal rig: ${i}'s try fails`));
			}
			await settle();
			if (t.ending.who !== 'none') continue;
			if (step.kind === 'fails') {
				const mine = unclaimed(WAIT, wait);
				if (mine.length === 1) wait.set(i, mine[0]!);
			}
			const d = differs(t, { sends, tries, handed, started, gave_up, said, timers });
			if (d !== null) return `step ${k} (${describe_step(s, t)}): ${d}`;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		said.uninstall();
		timers.uninstall();
	}
}

/** What the code shows that the design's `t` does not, or null. */
function differs(
	t: O,
	code: {
		sends: Record<string, Send[]>;
		tries: Try[];
		handed: Record<string, number>;
		started: [string, number][];
		gave_up: Record<string, number>;
		said: Said;
		timers: Timers;
	}
): string | null {
	for (const i of Object.keys(t.phase)) {
		const list = code.sends[i] ?? [];
		if (list.length !== t.puts[i])
			return `${i} was sent ${list.length} times, ${t.puts[i]} in the design`;
		const now = list[list.length - 1];
		const earlier = list.slice(0, -1);
		if (earlier.some((x) => x.puts.some((a) => a.now === 'out')))
			return `a put of an earlier send of ${i} is still out in the code`;
		if (earlier.some((x) => x.kept.some((a) => a.now === 'out')))
			return `waitUntil still holds the work of an earlier send of ${i} in the code`;
		if (now !== undefined) {
			const want = t.result[i]!;
			const puts = 1 + (t.joined[i] ? 1 : 0);
			if (now.puts.length !== puts)
				return `${i}'s send now was put ${now.puts.length} times, ${puts} in the design`;
			const wrong = now.puts.find((a) => a.now !== want);
			if (wrong !== undefined)
				return `a put of ${i} is ${wrong.now} in the code, ${want} in the design`;
			const held = now.kept.filter((a) => a.now === 'out').length;
			const want_held = t.held[i] ? now.kept.length : 0;
			if (held !== want_held)
				return `waitUntil holds ${held} of the ${now.kept.length} works ${i}'s puts handed it, ${want_held} in the design`;
		}
		if ((code.handed[i] ?? 0) !== t.tries[i])
			return `send was handed ${code.handed[i] ?? 0} tries of ${i}'s send now, ${t.tries[i]} in the design`;
		const out = code.tries.some((x) => x.id === i && !x.aborted);
		const trying = t.phase[i] === 'trying';
		if (out !== trying)
			return `a try of ${i} is ${out ? '' : 'not '}out in the code, ${trying ? '' : 'not '}in the design`;
		if ((code.gave_up[i] ?? 0) !== t.gave_up[i])
			return `giveUp heard ${i} ${code.gave_up[i] ?? 0} times, ${t.gave_up[i]} in the design`;
	}
	if (JSON.stringify(code.started) !== JSON.stringify(t.start_order))
		return `sends started ${JSON.stringify(code.started)} in the code, ${JSON.stringify(t.start_order)} in the design`;
	const phases = Object.values(t.phase);
	const running = phases.filter((p) => p === 'trying' || p === 'waiting').length;
	const waiting = phases.filter((p) => p === 'waiting').length;
	const deadlines = code.timers.pending().filter((x) => x.ms === DEADLINE).length;
	const waits = code.timers.pending().filter((x) => x.ms === WAIT).length;
	if (
		deadlines !== running ||
		waits !== waiting ||
		code.timers.pending().length !== running + waiting
	)
		return `${deadlines} deadline and ${waits} wait timers (${code.timers.pending().length} in all) are pending in the code, ${running} and ${waiting} in the design (a deadline per send out, a wait per send waiting)`;
	const first = code.said.lines[0];
	if (first !== undefined) return `the code said ${first.text}`;
	return null;
}

/** Walks every one of `plan`'s walks, at the plan's `Attempts`; what differed, each with its walk. */
export function walks(
	plan: Plan & { sizes: Readonly<Record<string, string>> },
	stop_at_first: boolean
): Promise<string[]> {
	const attempts = Number(plan.sizes.Attempts);
	return walk_all(NAME, plan, (path) => walk(plan, path, attempts), describe_step, stop_at_first);
}
