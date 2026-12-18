/**
 * THE FLIGHTS RIG (internal/notes/FORMAL.md, "Rigs"): a real `flights()` of one key, with `run`,
 * `keep` (made from the answer) and `retry` (a policy of the design's tries, the standard waits
 * between them, of which the design's 2 tries walk only the first, 200 ms, no jitter, and a
 * deadline of `DEADLINE` ms), driven along every step of the design Flights
 * (internal/formal/designs/Flights.tla). The lines it walks:
 * `get(undefined, { signal, fresh, priority })` (with no signal too), `peek()`, `drop()`, a
 * caller's signal aborting, a kept answer's time running out, the policy's wait between tries and
 * its deadline, and `run`'s `flight.priority` and `flight.onRaise`. It walks no keys, `max`,
 * `weigh`, `world` or jitter.
 *
 * Each walk has a flights of its own. A get brings a signal of its own, or none, as the design's
 * step says; a caller leaves by aborting it. The work is the rig's own code: each call of `run` is
 * a try, held until the design's step settles it, that listens with `onRaise` and counts what it
 * hears; a flight is told apart by the `InFlight` its tries are handed
 * (numbered in the order they first run, as the design numbers its flights). A try fails with an
 * error that names its flight, or lands with an answer that names its flight and says whether it is
 * kept (`keep` gives a time of `KEEP` ms on the rig's clock, or 0); a kept answer's time runs out
 * by the rig's clock (`clock.mono`) moving past it. The realm's timers are the rig's (`Timers`): a
 * failed try with tries left sets the wait's timer, which must be the policy's wait after that try,
 * due that long from the rig's clock; the design's wait ending fires it, with the rig's clock moved
 * to when it is due. The deadline's timer is the one a get that starts a flight sets; the
 * design's deadline passing fires it, with the rig's clock moved to when it is due, or, when a try
 * out still has tries left, fails that try with the rig's clock moved to where its wait would end
 * at the deadline. A drop with nothing out and a kept answer whose
 * time runs out are one step of the design (both let the kept answer go and change nothing else):
 * the rig takes it as the time running out, and walks drops with a flight out.
 *
 * After each step the code's microtasks run out (`settle`), and the rig compares each caller (idle,
 * waiting, or what its get gave: the answer of which flight, the failure of which flight, STALE),
 * what `peek()` shows (nothing, a flight, or the answer of which flight kept, with a flight out
 * beside it or not), how many flights the code started, each flight's tries, whether the signal of
 * each flight's last try aborted (a flight still out: not aborted; one dropped, replaced or left:
 * aborted), the flight out's priority, how many raises each try of the flight out heard, and how
 * many timers are pending (one per wait between tries the design has not ended or cancelled, and
 * the flight out's deadline), with the design's. Any message the code says is a difference.
 */
import { flights, policy, STALE } from '../src/index.ts';
import type { InFlight } from '../src/flight.ts';
import { clock } from '../src/ports.ts';
import { Said, settle, Timers, walk_all, type Plan, type State, type Timer } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'Flights';

/** The waits between tries: the standard policy's. */
const WAITS = [200, 1000, 5000];
/** How long a kept answer stays: longer than all the waits and deadlines a walk can take. */
const KEEP = 1_000_000;
/** The policy's deadline: longer than the waits a flight can take before it passes. */
const DEADLINE = 10_000;

type S = {
	held: boolean;
	kept_from: number;
	flight: number;
	landed: string[];
	late: number[];
	caller: Record<string, string>;
	joined: Record<string, number>;
	tries: number;
	prio: number;
	ask: Record<string, number>;
	how: Record<string, string>;
	between: number[];
	waits: number[];
	sig: Record<string, boolean>;
	heard: number[];
};

type Step =
	| { kind: 'get'; c: string; fresh: boolean; p: number; signal: boolean }
	| { kind: 'again'; c: string }
	| { kind: 'late'; f: number }
	| { kind: 'drop' }
	| { kind: 'expire' }
	| { kind: 'lands'; f: number; ok: boolean; keep: boolean }
	| { kind: 'deadline'; f: number; timer: boolean }
	| { kind: 'fails'; f: number; tried: number }
	| { kind: 'resume'; f: number }
	| { kind: 'leave'; c: string };

/** The design's tries of the plan walked now (`walks` sets it): with none left, the deadline
 *  passes by its timer. */
let attempts_now = 2;

const HEARD = new Set(['answered', 'failed', 'timedout', 'stale']);
const ENDED_EARLY = new Set(['dropped', 'replaced', 'aborted', 'timedout']);

function step_of(s: S, t: S): Step {
	const callers = Object.keys(s.caller);
	const got = callers.find((c) => s.caller[c] === 'idle' && t.caller[c] !== 'idle');
	if (got !== undefined)
		return {
			kind: 'get',
			c: got,
			fresh: t.how[got] === 'fresh',
			p: t.caller[got] === 'waiting' ? t.ask[got]! : 0,
			signal: t.caller[got] === 'waiting' ? t.sig[got]! : true
		};
	const again = callers.find((c) => HEARD.has(s.caller[c]!) && t.caller[c] === 'idle');
	if (again !== undefined) return { kind: 'again', c: again };
	const late = t.late.find((f) => !s.late.includes(f));
	if (late !== undefined) return { kind: 'late', f: late };
	if (t.landed.some((l, k) => l === 'dropped' && s.landed[k] !== 'dropped'))
		return { kind: 'drop' };
	if (s.held && !t.held && s.flight === 0 && t.flight === 0) return { kind: 'expire' };
	const cut = t.landed.findIndex((l, k) => s.landed[k] === 'out' && l === 'timedout');
	if (cut >= 0)
		return {
			kind: 'deadline',
			f: cut + 1,
			timer: s.between.includes(cut + 1) || s.tries >= attempts_now
		};
	const f = t.landed.findIndex((l, k) => s.landed[k] === 'out' && (l === 'ok' || l === 'failed'));
	if (f >= 0)
		return {
			kind: 'lands',
			f: f + 1,
			ok: t.landed[f] === 'ok',
			keep: t.held && t.kept_from === f + 1 && !(s.held && s.kept_from === f + 1)
		};
	const paused = t.between.find((f) => !s.between.includes(f));
	if (paused !== undefined) return { kind: 'fails', f: paused, tried: s.tries };
	const resumed = s.between.find((f) => !t.between.includes(f));
	if (resumed !== undefined) return { kind: 'resume', f: resumed };
	const left = callers.find((c) => s.caller[c] === 'waiting' && t.caller[c] === 'stale');
	if (left !== undefined) return { kind: 'leave', c: left };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

export const describe_step = (a: State, b: State): string => {
	const step = step_of(a as unknown as S, b as unknown as S);
	switch (step.kind) {
		case 'get':
			return `${step.c} gets${step.fresh ? ' fresh' : ''} at priority ${step.p}${step.signal ? '' : ' with no signal'}`;
		case 'again':
			return `${step.c} is ready to ask again`;
		case 'late':
			return `flight ${step.f}'s work lands late`;
		case 'drop':
			return 'the key is dropped';
		case 'expire':
			return "the kept answer's time runs out";
		case 'deadline':
			return `flight ${step.f}'s deadline passes${step.timer ? '' : ' as a try fails'}`;
		case 'lands':
			return `flight ${step.f} ${step.ok ? `lands${step.keep ? ', kept' : ', not kept'}` : 'fails with its last try'}`;
		case 'fails':
			return `flight ${step.f}'s try ${step.tried} fails, and its wait starts`;
		case 'resume':
			return `flight ${step.f}'s wait ends, and it is tried again`;
		default:
			return `${step.c} leaves`;
	}
};

/** A try's failure, naming its flight. */
class TryFailed extends Error {
	readonly f: number;
	constructor(f: number) {
		super(`formal rig: a try of flight ${f} fails`);
		this.f = f;
	}
}

type Try = {
	resolve: (v: unknown) => void;
	reject: (e: unknown) => void;
	signal: AbortSignal;
	raised: number;
};
type Flown = { inflight: InFlight; tries: Try[]; started: number; deadline: Timer | undefined };
type Heard =
	| { kind: 'idle' }
	| { kind: 'waiting' }
	| { kind: 'answered'; f: number }
	| { kind: 'failed'; f: number }
	| { kind: 'timedout' }
	| { kind: 'stale' }
	| { kind: 'other'; what: string };

/** Walks `path` of `plan` on a flights of its own; what differed, or null. */
async function walk(plan: Plan, path: number[], attempts: number): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as S);
	const callers = Object.keys(states[0]!.caller);
	let now = 0;
	const clocks = clock as { mono: () => number };
	const mono = clocks.mono;
	clocks.mono = () => now;
	const said = new Said();
	const timers = new Timers(() => now);
	const waiting = new Map<number, Timer>();
	const flown: Flown[] = [];
	const heard = new Map<string, Heard>(callers.map((c) => [c, { kind: 'idle' }]));
	const leave = new Map<string, AbortController>();
	const ended_tries = new Map<number, number>();
	said.install();
	timers.install();
	try {
		const f = flights({
			run: (_input: void, signal, inflight) => {
				let at = flown.find((x) => x.inflight === inflight);
				if (at === undefined) {
					at = { inflight, tries: [], started: now, deadline: timers.pending().at(-1) };
					flown.push(at);
				}
				const tries = at.tries;
				return new Promise((resolve, reject) => {
					const tr: Try = { resolve, reject, signal, raised: 0 };
					inflight.onRaise(() => tr.raised++);
					tries.push(tr);
				});
			},
			keep: (answer) => ((answer as { keep: boolean }).keep ? KEEP : 0),
			retry: policy({ attempts, backoff: WAITS, jitter: 0, deadline: DEADLINE })
		});
		for (let i = 1; i < states.length; i++) {
			const s = states[i - 1]!;
			const t = states[i]!;
			const step = step_of(s, t);
			const last = (n: number) => flown[n - 1]?.tries.at(-1);
			switch (step.kind) {
				case 'get': {
					const ac = new AbortController();
					leave.set(step.c, ac);
					heard.set(step.c, { kind: 'waiting' });
					const c = step.c;
					const signal = step.signal ? ac.signal : undefined;
					f.get(undefined, { signal, fresh: step.fresh, priority: step.p }).then(
						(v) =>
							heard.set(
								c,
								v === STALE
									? { kind: 'stale' }
									: typeof v === 'object' && v !== null && 'f' in v
										? { kind: 'answered', f: (v as { f: number }).f }
										: { kind: 'other', what: String(v) }
							),
						(e: unknown) =>
							heard.set(
								c,
								e instanceof TryFailed
									? { kind: 'failed', f: e.f }
									: e instanceof DOMException && e.name === 'TimeoutError'
										? { kind: 'timedout' }
										: { kind: 'other', what: e instanceof Error ? e.message : String(e) }
							)
					);
					break;
				}
				case 'again':
					heard.set(step.c, { kind: 'idle' });
					break;
				case 'late': {
					const tr = last(step.f);
					if (tr === undefined) return `step ${i}: flight ${step.f} has no try out to land late`;
					tr.resolve({ f: step.f, keep: true });
					break;
				}
				case 'drop':
					f.drop(undefined);
					break;
				case 'expire':
					now += KEEP;
					break;
				case 'lands': {
					const tr = last(step.f);
					if (tr === undefined) return `step ${i}: flight ${step.f} has no try out to land`;
					if (step.ok) tr.resolve({ f: step.f, keep: step.keep });
					else tr.reject(new TryFailed(step.f));
					break;
				}
				case 'fails': {
					const tr = last(step.f);
					if (tr === undefined) return `step ${i}: flight ${step.f} has no try out to fail`;
					const before = new Set(timers.pending());
					tr.reject(new TryFailed(step.f));
					await settle();
					const set = timers.pending().filter((x) => !before.has(x));
					const ms = WAITS[Math.min(step.tried, WAITS.length) - 1]!;
					if (set.length !== 1)
						return `step ${i} (${describe_step(s, t)}): the code set ${set.length} timers, the design's wait one`;
					const timer = set[0]!;
					if (timer.ms !== ms || timer.due !== now + ms)
						return `step ${i} (${describe_step(s, t)}): the wait is ${timer.ms} ms, due at ${timer.due}, in the code, ${ms} ms, due at ${now + ms}, in the design`;
					waiting.set(step.f, timer);
					break;
				}
				case 'deadline': {
					const x = flown[step.f - 1];
					if (x === undefined) return `step ${i}: flight ${step.f} never ran`;
					if (step.timer) {
						const timer = x.deadline;
						if (timer === undefined || timer.cleared || timer.ms !== DEADLINE)
							return `step ${i} (${describe_step(s, t)}): flight ${step.f} has no deadline of ${DEADLINE} ms pending in the code`;
						now = Math.max(now, timer.due);
						timers.fire(timer);
					} else {
						const tr = last(step.f);
						if (tr === undefined) return `step ${i}: flight ${step.f} has no try out to fail`;
						now = Math.max(now, x.started + DEADLINE - WAITS[Math.min(s.tries, WAITS.length) - 1]!);
						tr.reject(new TryFailed(step.f));
					}
					break;
				}
				case 'resume': {
					const timer = waiting.get(step.f);
					if (timer === undefined || timer.cleared)
						return `step ${i} (${describe_step(s, t)}): flight ${step.f} has no wait pending in the code`;
					now = Math.max(now, timer.due);
					timers.fire(timer);
					break;
				}
				default:
					leave.get(step.c)?.abort();
			}
			t.landed.forEach((l, k) => {
				if (s.landed[k] === 'out' && l !== 'out') ended_tries.set(k + 1, s.tries);
			});
			await settle();
			const d = differs(t, f.peek(undefined), flown, heard, ended_tries, timers, said);
			if (d !== null) return `step ${i} (${describe_step(s, t)}): ${d}`;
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

const heard_said = (h: Heard): string =>
	h.kind === 'answered' || h.kind === 'failed'
		? `${h.kind} by flight ${h.f}`
		: h.kind === 'other'
			? `given ${h.what}`
			: h.kind;

/** What the code shows that the design's `t` does not, or null. */
function differs(
	t: S,
	peeked: unknown,
	flown: Flown[],
	heard: Map<string, Heard>,
	ended_tries: Map<number, number>,
	timers: Timers,
	said: Said
): string | null {
	for (const [c, h] of heard) {
		const want: Heard =
			t.caller[c] === 'answered' || t.caller[c] === 'failed'
				? { kind: t.caller[c] as 'answered', f: t.joined[c]! }
				: ({ kind: t.caller[c] } as Heard);
		if (heard_said(h) !== heard_said(want))
			return `${c} is ${heard_said(h)} in the code, ${heard_said(want)} in the design`;
	}
	const p = peeked as { kind: string; answer?: { f: number }; flying?: boolean } | undefined;
	const code_peek =
		p === undefined
			? 'nothing'
			: p.kind === 'flying'
				? 'a flight'
				: `flight ${p.answer?.f}'s answer${p.flying ? ' beside a flight' : ''}`;
	const design_peek = t.held
		? `flight ${t.kept_from}'s answer${t.flight !== 0 ? ' beside a flight' : ''}`
		: t.flight !== 0
			? 'a flight'
			: 'nothing';
	if (code_peek !== design_peek)
		return `peek() shows ${code_peek} in the code, ${design_peek} in the design`;
	const started = t.landed.filter((l) => l !== 'unborn').length;
	if (flown.length !== started)
		return `the code started ${flown.length} flights, the design ${started}`;
	for (let n = 1; n <= flown.length; n++) {
		const x = flown[n - 1]!;
		const landed = t.landed[n - 1]!;
		const tries = landed === 'out' ? t.tries : ended_tries.get(n);
		if (tries !== undefined && x.tries.length !== tries)
			return `flight ${n} was tried ${x.tries.length} times in the code, ${tries} in the design`;
		const aborted = x.tries.at(-1)!.signal.aborted;
		if (landed === 'out' && aborted)
			return `flight ${n}'s signal aborted in the code while it is out`;
		if (ENDED_EARLY.has(landed) && !aborted)
			return `flight ${n} is ${landed} in the design, and its signal is not aborted in the code`;
		if (n === t.flight && x.inflight.priority !== t.prio)
			return `flight ${n} is at priority ${x.inflight.priority} in the code, ${t.prio} in the design`;
		if (n === t.flight)
			for (let k = 1; k <= x.tries.length; k++) {
				const raised = x.tries[k - 1]!.raised;
				const want = t.heard.includes(k) ? 1 : 0;
				if (raised !== want)
					return `try ${k} of flight ${n} heard ${raised} raises in the code, ${want} in the design`;
			}
	}
	const pending = t.waits.length + (t.flight === 0 ? 0 : 1);
	if (timers.pending().length !== pending)
		return `${timers.pending().length} timers are pending in the code, ${pending} in the design (one per wait between tries, and the flight out's deadline)`;
	if (said.lines.length > 0) return `the code said ${said.lines[0]!.text}`;
	return null;
}

/** Walks every one of `plan`'s walks, at the plan's `Attempts`; what differed, each with its walk. */
export function walks(
	plan: Plan & { sizes: Readonly<Record<string, string>> },
	stop_at_first: boolean
): Promise<string[]> {
	const attempts = Number(plan.sizes.Attempts);
	attempts_now = attempts;
	return walk_all(NAME, plan, (path) => walk(plan, path, attempts), describe_step, stop_at_first);
}
