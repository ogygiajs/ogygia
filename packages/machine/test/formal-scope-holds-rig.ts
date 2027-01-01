/**
 * THE SCOPE HOLDS RIG (internal/notes/FORMAL.md, "Rigs"): one real `scope()`, driven along every
 * step of the design ScopeHolds (internal/formal/designs/ScopeHolds.tla). The lines it walks:
 * `on` (a capture listener on a real `EventTarget`, given as `{ capture: true }`, and a listener on
 * a Node-style emitter), `timeout`, the early release each returns, `task`, `defer`, `signal` and
 * `close()` (from the app, from inside a task's work, from inside the listener on the signal and
 * from inside the cleanup).
 *
 * Each walk has a scope of its own, made with one cleanup and one listener on its signal, both the
 * rig's. Hold 1 is the capture listener, hold 2 the emitter's, hold 3 the timer (the realm's timers
 * are the rig's, `Timers`, and never fire). A hold the design gives with a release that throws is
 * set on a target whose removal (or the timer's clear) lets go of it, then throws. A task's work is
 * the rig's: it waits on a promise the rig settles on the design's landing, and on the design's
 * step where the work closes its scope it calls `close()` before it returns. The listener on the
 * signal and the cleanup do, when the code calls them, what the design's step that runs them does:
 * nothing, call an early release, give a hold, start a task, close the scope, or (the cleanup)
 * throw.
 *
 * A close runs to its end inside the app's one call, so the rig reads ahead from the walk: the
 * signal aborting, each removal the code makes and the cleanup running, in order, must be what the
 * design's steps up to the next rest do, in order. After the call the code's microtasks run out,
 * and the rig compares the scope's `closed` and `signal.aborted`; for each hold, whether it is
 * still held (an event dispatched to the target is heard, the emitter has it, the timer is still
 * set) and how many removals were made; for each task, how it settled and whether its work ran;
 * whether the cleanup ran; and what the close threw (each throw, out of the AggregateErrors around
 * it, once).
 */
import { scope, STALE, type Scope } from '../src/index.ts';
import { settle, Timers, walk_all, type Plan, type State, type Timer } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'ScopeHolds';

type Act = [string, number];
type S = {
	closed: boolean;
	aborted: boolean;
	phase: string;
	hold: string[];
	throwing: boolean[];
	frees: number[];
	task: string[];
	worked: boolean[];
	cleanup: string;
	threw: number[];
	thrown: number[];
	act: Act;
};

/** What the code does that the rig hears: the signal aborts, a removal is made, the cleanup runs. */
type Event = { kind: 'abort' } | { kind: 'release'; h: number } | { kind: 'cleanup' };

const said = (e: Event): string =>
	e.kind === 'abort'
		? 'the signal aborts'
		: e.kind === 'cleanup'
			? 'the cleanup runs'
			: `hold ${e.h} is let go`;

/** The cleanup's throw, named 0 as the design names it. */
class CleanupThrew extends Error {
	readonly d = 0;
}

/** A release's throw, named by its hold. */
class ReleaseThrew extends Error {
	readonly d: number;
	constructor(d: number) {
		super(`formal rig: hold ${d}'s release throws`);
		this.d = d;
	}
}

/** The events of the step from `s` to `t`: the signal aborting or the cleanup running, then each
 *  removal, oldest hold first. */
function events_of(s: S, t: S): Event[] {
	const out: Event[] = [];
	if (t.aborted && !s.aborted) out.push({ kind: 'abort' });
	if (t.cleanup === 'ran' && s.cleanup !== 'ran') out.push({ kind: 'cleanup' });
	t.frees.forEach((n, i) => {
		for (let k = s.frees[i]!; k < n; k++) out.push({ kind: 'release', h: i + 1 });
	});
	return out;
}

const act_said = ([kind, n]: Act): string =>
	kind === 'release'
		? `calls hold ${n}'s release`
		: kind === 'give'
			? `gives hold ${n}`
			: kind === 'task'
				? `starts task ${n}`
				: kind === 'task_closes'
					? `starts task ${n}, whose work closes the scope`
					: kind === 'lands'
						? `lands task ${n}'s work`
						: kind === 'fails'
							? `fails task ${n}'s work`
							: kind === 'close'
								? 'closes the scope'
								: kind === 'throw'
									? 'throws'
									: 'does nothing';

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const t = b as unknown as S;
	const what = events_of(s, t).map(said);
	const tail = what.length ? `: ${what.join(', ')}` : '';
	if (s.phase === 'none') return `the app ${act_said(t.act)}${tail}`;
	if (s.phase === 'heard') return `the listener on the signal ${act_said(t.act)}${tail}`;
	if (s.phase === 'cleanup') return `the cleanup ${act_said(t.act)}${tail}`;
	return `the close goes on (${s.phase})${tail}`;
};

/** Each throw inside what a close threw, out of the AggregateErrors around them. */
function throws_in(error: unknown): (number | string)[] {
	if (error instanceof CleanupThrew || error instanceof ReleaseThrew) return [error.d];
	if (error instanceof AggregateError) return error.errors.flatMap(throws_in);
	return [`something else: ${error instanceof Error ? error.message : String(error)}`];
}

const by_text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const listed = (xs: readonly (number | string)[]): string =>
	xs.map(String).sort(by_text).join(', ') || 'nothing';

/** A real `EventTarget` that counts the removals made on it, and throws after one when told to. */
class Target extends EventTarget {
	removes = 0;
	readonly h: number;
	readonly throws: boolean;
	readonly let_go: (h: number) => void;
	constructor(h: number, throws: boolean, let_go: (h: number) => void) {
		super();
		this.h = h;
		this.throws = throws;
		this.let_go = let_go;
	}
	override removeEventListener(
		type: string,
		fn: EventListenerOrEventListenerObject | null,
		options?: boolean | EventListenerOptions
	): void {
		super.removeEventListener(type, fn, options);
		this.removes++;
		this.let_go(this.h);
		if (this.throws) throw new ReleaseThrew(this.h);
	}
}

/** A Node-style emitter that counts its removals, and throws after one when told to. */
class Emitter {
	readonly fns = new Set<unknown>();
	removes = 0;
	readonly h: number;
	readonly throws: boolean;
	readonly let_go: (h: number) => void;
	constructor(h: number, throws: boolean, let_go: (h: number) => void) {
		this.h = h;
		this.throws = throws;
		this.let_go = let_go;
	}
	on(_type: string, fn: unknown): void {
		this.fns.add(fn);
	}
	off(_type: string, fn: unknown): void {
		this.fns.delete(fn);
		this.removes++;
		this.let_go(this.h);
		if (this.throws) throw new ReleaseThrew(this.h);
	}
}

/** A hold as the rig sees it: its early release, whether the code still holds it, and how many
 *  removals the code made of it. */
type Held = { release: () => void; held: () => boolean; removes: () => number };

/** A task as the rig sees it: how it settled, whether its work ran, and its work's landing. */
type Run = {
	out: string;
	worked: boolean;
	land: (ok: boolean) => void;
};

/** Walks `path` of `plan` on a scope of its own; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as S);
	const timers = new Timers();
	const cleared = new Map<Timer, number>();
	const throwing = new Map<Timer, number>();
	const timer_of = new Map<Timer, number>();
	timers.install();
	const g = globalThis as unknown as Record<string, (t: Timer) => void>;
	const clear = g.clearInterval!;
	g.clearInterval = (t: Timer) => {
		clear(t);
		cleared.set(t, (cleared.get(t) ?? 0) + 1);
		const set = timer_of.get(t);
		if (set !== undefined) let_go(set);
		const h = throwing.get(t);
		if (h !== undefined) throw new ReleaseThrew(h);
	};
	const s: Scope = scope();
	const holds = new Map<number, Held>();
	const runs = new Map<number, Run>();
	let cleaned = false;
	let thrown: (number | string)[] | null = null;
	let expected: { e: Event; step: number; first: boolean }[] = [];
	let next = 0;
	let differed: string | null = null;
	const differ = (d: string) => {
		differed ??= d;
	};
	const heard = (e: Event): number | null => {
		if (differed !== null) return null;
		const want = expected[next];
		if (want === undefined || JSON.stringify(want.e) !== JSON.stringify(e)) {
			differ(
				`${said(e)} in the code, ${want === undefined ? 'nothing more' : said(want.e)} in the design`
			);
			return null;
		}
		next++;
		return want.first ? want.step : null;
	};

	const let_go = (h: number): void => {
		heard({ kind: 'release', h });
	};

	const give = (h: number, throws: boolean): void => {
		const kind = (h - 1) % 3;
		if (kind === 0) {
			const target = new Target(h, throws, let_go);
			let pings = 0;
			const release = s.on(target, 'ping', () => pings++, { capture: true });
			holds.set(h, {
				release,
				held: () => {
					const before = pings;
					target.dispatchEvent(new Event('ping'));
					return pings > before;
				},
				removes: () => target.removes
			});
		} else if (kind === 1) {
			const emitter = new Emitter(h, throws, let_go);
			const release = s.on(emitter, 'ping', () => {});
			holds.set(h, {
				release,
				held: () => emitter.fns.size > 0,
				removes: () => emitter.removes
			});
		} else {
			const before = new Set(timers.pending());
			const release = s.timeout(() => {}, 1000);
			const timer = timers.pending().find((t) => !before.has(t));
			if (timer !== undefined) timer_of.set(timer, h);
			if (timer !== undefined && throws) throwing.set(timer, h);
			holds.set(h, {
				release,
				held: () => timer !== undefined && !timer.cleared,
				removes: () => (timer === undefined ? 0 : (cleared.get(timer) ?? 0))
			});
		}
	};

	const start = (n: number, closes: boolean): void => {
		let land: (ok: boolean) => void = () => {};
		const run: Run = { out: 'waiting', worked: false, land: (ok) => land(ok) };
		runs.set(n, run);
		s.task(() => {
			run.worked = true;
			if (closes)
				try {
					s.close();
					thrown = [];
				} catch (error) {
					thrown = throws_in(error);
				}
			return new Promise<string>((resolve, reject) => {
				land = (ok) => (ok ? resolve('answer') : reject(new Error('formal rig: work failed')));
			});
		}).then(
			(v) => (run.out = v === STALE ? 'stale' : 'answered'),
			() => (run.out = 'failed')
		);
	};

	/** Does inside the code what the design's step from `a` to `b` does there. */
	const inside = (a: S, b: S): void => {
		const [kind, n] = b.act;
		if (kind === 'release') {
			const throws = a.hold[n - 1] === 'live' && a.throwing[n - 1]!;
			let threw = false;
			try {
				holds.get(n)!.release();
			} catch (error) {
				threw = error instanceof ReleaseThrew && error.d === n;
				if (!threw) throw error;
			}
			if (threw !== throws)
				differ(
					`hold ${n}'s release ${threw ? 'threw' : 'did not throw'} in the code, ${throws ? 'throws' : 'does not'} in the design`
				);
		} else if (kind === 'give') give(n, b.throwing[n - 1]!);
		else if (kind === 'task') start(n, false);
		else if (kind === 'task_closes') start(n, true);
		else if (kind === 'lands' || kind === 'fails') runs.get(n)!.land(kind === 'lands');
		else if (kind === 'close') s.close();
		else if (kind === 'throw') throw new CleanupThrew();
	};

	s.signal.addEventListener('abort', () => {
		const step = heard({ kind: 'abort' });
		if (step === null) return;
		const a = states[step]!;
		const b = states[step + 1];
		if (b === undefined || a.phase !== 'heard') return;
		try {
			inside(a, b);
		} catch (error) {
			differ(
				`the listener on the signal threw: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	});
	s.defer(() => {
		cleaned = true;
		const step = heard({ kind: 'cleanup' });
		if (step === null) return;
		inside(states[step - 1]!, states[step]!);
	});

	try {
		for (let i = 1; i < states.length;) {
			const a = states[i - 1]!;
			if (a.phase !== 'none') return `step ${i}: the design is inside a close where the app acts`;
			let r = i;
			while (states[r]!.phase !== 'none') r++;
			expected = [];
			next = 0;
			for (let k = i; k <= r; k++)
				events_of(states[k - 1]!, states[k]!).forEach((e, n) =>
					expected.push({ e, step: k, first: n === 0 })
				);
			const b = states[i]!;
			thrown = null;
			if (b.act[0] === 'close')
				try {
					s.close();
					thrown = [];
				} catch (error) {
					thrown = throws_in(error);
				}
			else inside(a, b);
			await settle();
			const end = states[r]!;
			const where = `steps ${i} to ${r} (${describe_step(a, b)})`;
			const seen = differed as string | null;
			if (seen !== null) return `${where}: ${seen}`;
			if (next < expected.length)
				return `${where}: the design's ${said(expected[next]!.e)} never came in the code`;
			if (s.closed !== end.closed)
				return `${where}: the scope is ${s.closed ? '' : 'not '}closed in the code, ${end.closed ? '' : 'not '}in the design`;
			if (s.signal.aborted !== end.aborted)
				return `${where}: the signal is ${s.signal.aborted ? '' : 'not '}aborted in the code, ${end.aborted ? '' : 'not '}in the design`;
			if (cleaned !== (end.cleanup === 'ran'))
				return `${where}: the cleanup ${cleaned ? 'ran' : 'did not run'} in the code, ${end.cleanup === 'ran' ? 'ran' : 'did not'} in the design`;
			for (let h = 1; h <= end.hold.length; h++) {
				const x = holds.get(h);
				const held = x?.held() ?? false;
				const want = end.hold[h - 1] === 'live';
				if (held !== want)
					return `${where}: hold ${h} is ${held ? '' : 'not '}held in the code, ${want ? '' : 'not '}in the design`;
				const removes = x?.removes() ?? 0;
				if (removes !== end.frees[h - 1])
					return `${where}: hold ${h} was let go ${removes} times in the code, ${end.frees[h - 1]} in the design`;
			}
			for (let n = 1; n <= end.task.length; n++) {
				const run = runs.get(n);
				const out = run?.out ?? 'none';
				if (out !== end.task[n - 1])
					return `${where}: task ${n} is ${out} in the code, ${end.task[n - 1]} in the design`;
				if ((run?.worked ?? false) !== end.worked[n - 1])
					return `${where}: task ${n}'s work ${run?.worked ? 'ran' : 'did not run'} in the code, ${end.worked[n - 1] ? 'ran' : 'did not'} in the design`;
			}
			const closes = b.act[0] === 'task_closes' || (b.act[0] === 'close' && !a.closed);
			if (closes) {
				const code = thrown === null ? 'nothing (it never returned)' : listed(thrown);
				const design = listed(end.thrown);
				if (code !== design)
					return `${where}: the close threw ${code} in the code, ${design} in the design`;
			}
			i = r + 1;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		g.clearInterval = clear;
		timers.uninstall();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	return walk_all(NAME, plan, (path) => walk(plan, path), describe_step, stop_at_first);
}
