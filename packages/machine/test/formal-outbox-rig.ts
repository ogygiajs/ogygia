/**
 * THE OUTBOX RIG (internal/notes/FORMAL.md, "Rigs"): a real `outbox()` with an `id` and a `retry`
 * policy of the design's `Attempts` tries (no wait between them, a deadline), in order or not as the
 * design's walk starts, driven along every step of the design Outbox
 * (internal/formal/designs/Outbox.tla).
 *
 * Each walk has an outbox of its own. A put is `put({ id })`, a join a second `put` of an id still
 * out. Each try `send` makes is held by the rig until the design answers it: applied (the rig's
 * receiver applies the id, dropping a second copy, and the try resolves), applied with its reply lost
 * (applied, and the try throws), or not applied (it throws). A send's deadline is the rig's own timer
 * (`Timers`): the pending timer of the policy's deadline length set as its first try went out, fired
 * on the design's step, so no walk waits on the clock. After each step the code's microtasks run out.
 *
 * Then it compares, for each item, what each of its puts resolved to (out, true or false), how many
 * tries `send` was handed, whether a try of it is out, how many times the receiver applied it and how
 * many times `giveUp` heard it, the order sends started, and how many timers are pending (one
 * deadline per send started and not yet answered), with the design's. A try after one whose reply was
 * lost must be handed the very item that try was, with the same id, so a receiver drops the second
 * copy (#97). Any message the code says is a difference.
 */
import { outbox, policy } from '../src/index.ts';
import { Said, settle, Timers, walk_all, type Plan, type State, type Timer } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'Outbox';

/** The policy's deadline (ms): the delay its deadline timer is set for. */
const DEADLINE = 1_000_000;

type O = {
	result: Record<string, string>;
	line: string[];
	sending: string[];
	tries: Record<string, number>;
	applied: Record<string, number>;
	gave_up: Record<string, number>;
	put_order: string[];
	start_order: string[];
	inorder: boolean;
	joins: Record<string, number>;
	past: Record<string, boolean>;
};

type Step = {
	kind: 'put' | 'join' | 'deadline' | 'applied' | 'reply_lost' | 'not_applied';
	i: string;
};

function step_of(s: O, t: O): Step {
	const items = Object.keys(s.result);
	if (t.put_order.length > s.put_order.length)
		return { kind: 'put', i: t.put_order[t.put_order.length - 1]! };
	const find = (test: (i: string) => boolean) => items.find(test);
	const join = find((i) => t.joins[i] !== s.joins[i]);
	if (join !== undefined) return { kind: 'join', i: join };
	const late = find((i) => t.past[i] !== s.past[i]);
	if (late !== undefined) return { kind: 'deadline', i: late };
	const done = find((i) => s.result[i] === 'out' && t.result[i] === 'true');
	if (done !== undefined) return { kind: 'applied', i: done };
	const lost = find((i) => t.applied[i]! > s.applied[i]!);
	if (lost !== undefined) return { kind: 'reply_lost', i: lost };
	const failed = find(
		(i) =>
			s.sending.includes(i) &&
			(t.tries[i] !== s.tries[i] || t.result[i] !== s.result[i] || !t.sending.includes(i))
	);
	if (failed !== undefined) return { kind: 'not_applied', i: failed };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const WORDS: Record<Step['kind'], string> = {
	put: ' is put',
	join: ' is put again, while out',
	deadline: "'s deadline comes",
	applied: "'s try is applied",
	reply_lost: "'s try is applied, its reply lost",
	not_applied: "'s try is not applied"
};

export const describe_step = (s: State, t: State): string => {
	const step = step_of(s as unknown as O, t as unknown as O);
	return `${step.i}${WORDS[step.kind]}`;
};

/** A try `send` was handed and the rig holds. */
type Try = {
	id: string;
	item: { id: string };
	resolve: () => void;
	reject: (e: Error) => void;
	aborted: boolean;
};

/** What a put resolved to, as the design says it: out, true or false. */
type Answer = { now: string };

function answer_of(p: Promise<boolean>): Answer {
	const a: Answer = { now: 'out' };
	void p.then((v) => (a.now = String(v)));
	return a;
}

/** Walks `path` of `plan` on an outbox of its own; what differed, or null. */
async function walk(plan: Plan, path: number[], attempts: number): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as O);
	const timers = new Timers();
	const said = new Said();
	const tries: Try[] = [];
	const sends: string[] = [];
	const handed: Record<string, number> = {};
	const deadline = new Map<string, Timer>();
	const applied: Record<string, number> = {};
	const gave_up: Record<string, number> = {};
	const puts: Record<string, Answer[]> = {};
	// The item of each try whose reply was lost, until the next try of its id; what a retry carried
	// that was not it.
	const lost = new Map<string, { id: string }>();
	const carried: string[] = [];
	timers.install();
	said.install();
	try {
		const box = outbox<{ id: string }>({
			name: 'rig',
			id: (x) => x.id,
			inOrder: states[0]!.inorder,
			retry: policy({ attempts, backoff: 0, jitter: 0, deadline: DEADLINE }),
			giveUp: (x) => (gave_up[x.id] = (gave_up[x.id] ?? 0) + 1),
			send: (item, signal) =>
				new Promise<void>((resolve, reject) => {
					const id = item.id;
					const before = lost.get(id);
					if (before !== undefined) {
						lost.delete(id);
						if (item !== before || item.id !== before.id)
							carried.push(
								`a try of ${id} after a lost reply was handed another item (${JSON.stringify(item)})`
							);
					}
					if (!sends.includes(id)) {
						sends.push(id);
						const claimed = new Set(deadline.values());
						const mine = timers.pending().filter((x) => x.ms === DEADLINE && !claimed.has(x));
						if (mine.length === 1) deadline.set(id, mine[0]!);
					}
					handed[id] = (handed[id] ?? 0) + 1;
					const t: Try = { id, item, resolve, reject, aborted: false };
					tries.push(t);
					signal.addEventListener('abort', () => (t.aborted = true));
				})
		});
		for (let k = 1; k < states.length; k++) {
			const t = states[k]!;
			const step = step_of(states[k - 1]!, t);
			const i = step.i;
			if (step.kind === 'put' || step.kind === 'join') {
				(puts[i] ??= []).push(answer_of(box.put({ id: i })));
			} else if (step.kind === 'deadline') {
				const timer = deadline.get(i);
				if (timer === undefined || timer.cleared)
					return `step ${k}: ${i} has no deadline timer of ${DEADLINE} ms running`;
				timers.fire(timer);
			} else {
				const out = tries.filter((x) => x.id === i && !x.aborted);
				if (out.length !== 1) return `step ${k}: ${out.length} tries of ${i} are out`;
				const one = out[0]!;
				tries.splice(tries.indexOf(one), 1);
				if (step.kind !== 'not_applied' && applied[i] === undefined) applied[i] = 1;
				if (step.kind === 'reply_lost') lost.set(i, one.item);
				if (step.kind === 'applied') one.resolve();
				else one.reject(new Error(`formal rig: ${i}'s try fails`));
			}
			await settle();
			if (carried.length > 0)
				return `step ${k} (${describe_step(states[k - 1]!, t)}): ${carried[0]}`;
			const d = differs(t, { puts, tries, handed, sends, applied, gave_up, said, timers });
			if (d !== null) return `step ${k} (${describe_step(states[k - 1]!, t)}): ${d}`;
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
		puts: Record<string, Answer[]>;
		tries: Try[];
		handed: Record<string, number>;
		sends: string[];
		applied: Record<string, number>;
		gave_up: Record<string, number>;
		said: Said;
		timers: Timers;
	}
): string | null {
	for (const i of Object.keys(t.result)) {
		const want = t.result[i]!;
		const got = (code.puts[i] ?? []).map((a) => a.now);
		const puts = want === 'none' ? 0 : 1 + t.joins[i]!;
		if (got.length !== puts) return `${i} was put ${got.length} times, ${puts} in the design`;
		const wrong = got.find((g) => g !== want);
		if (wrong !== undefined) return `a put of ${i} is ${wrong} in the code, ${want} in the design`;
		if ((code.handed[i] ?? 0) !== t.tries[i])
			return `send was handed ${code.handed[i] ?? 0} tries of ${i}, ${t.tries[i]} in the design`;
		const out = code.tries.some((x) => x.id === i && !x.aborted);
		if (out !== t.sending.includes(i))
			return `a try of ${i} is ${out ? '' : 'not '}out in the code, ${out ? 'not ' : ''}in the design`;
		if ((code.applied[i] ?? 0) !== t.applied[i])
			return `${i} was applied ${code.applied[i] ?? 0} times, ${t.applied[i]} in the design`;
		if ((code.gave_up[i] ?? 0) !== t.gave_up[i])
			return `giveUp heard ${i} ${code.gave_up[i] ?? 0} times, ${t.gave_up[i]} in the design`;
	}
	if (JSON.stringify(code.sends) !== JSON.stringify(t.start_order))
		return `sends started ${code.sends.join(' ')} in the code, ${t.start_order.join(' ')} in the design`;
	const running = t.start_order.filter((i) => t.result[i] === 'out').length;
	if (code.timers.pending().length !== running)
		return `${code.timers.pending().length} timers are pending in the code, ${running} in the design (one deadline per send out)`;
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
