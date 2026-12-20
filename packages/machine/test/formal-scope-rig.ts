/**
 * THE SCOPE RIG (internal/notes/FORMAL.md, "Rigs"): four real scopes, `top = scope()`,
 * `mid = top.child()`, `side = top.child()` (made after mid, so the newer) and
 * `leaf = mid.child()`, driven along every step of the design Scope
 * (internal/formal/designs/Scope.tla). The lines it walks: `child()`, `defer(cleanup)` (on an open
 * scope and on a closed one), `close()` (from the app and from inside a cleanup) and `signal`. It
 * walks no listener, timer, observer, `adopt`, `task` or `await using`: listeners, timers and tasks
 * are the ScopeHolds rig's (formal-scope-holds-rig.ts).
 *
 * Each walk has scopes of its own. A cleanup is the rig's own code: given as the design gives it
 * (`defer`), it does, when the code calls it, what the design's step that runs it does: nothing,
 * close the scope the step names (`shut`: open, closed or still closing; and throw on what that close
 * threw), give a scope a cleanup, or throw. The app's close closes the scope its step names too. Each scope's
 * signal has a listener of the rig's that does nothing but say it aborted. A close runs to its end
 * inside the app's one call, so the rig reads ahead from the walk: the app's step and the design's
 * steps after it up to the next rest are one call of the code, and the cleanups the code runs and
 * the signals it aborts in that call, in order, must be the ones those steps run and abort, in
 * order. After the call it compares each scope's `closed` and `signal.aborted`, and what the app's
 * close threw (each cleanup's throw, out of the AggregateErrors around it, once), with the design's.
 */
import { scope, type Scope } from '../src/index.ts';
import { walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'Scope';

const SCOPES = ['top', 'mid', 'side', 'leaf'] as const;
type Name = (typeof SCOPES)[number];

type Frame = { scope: Name; phase: string; list: number[]; errs: number[] };
type S = {
	closed: Record<Name, boolean>;
	owner: string[];
	order: number[];
	stack: Frame[];
	aborted: Record<Name, boolean>;
	threw: number[];
	thrown: number[];
	shut: Name | 'none';
};

/** What the code does that the rig hears: a cleanup runs, or a scope's signal aborts. */
type Event = { kind: 'run'; d: number } | { kind: 'abort'; s: Name };

/** A rig cleanup's throw, as the design's cleanup throws. */
class CleanupThrew extends Error {
	readonly d: number;
	constructor(d: number) {
		super(`formal rig: cleanup ${d} throws`);
		this.d = d;
	}
}

const said = (e: Event): string =>
	e.kind === 'run' ? `cleanup ${e.d} runs` : `${e.s}'s signal aborts`;

/** The events of the step from `s` to `t`: the cleanups it runs, in order, then the signals it
 *  aborts. */
function events_of(s: S, t: S): Event[] {
	const runs: Event[] = t.order.slice(s.order.length).map((d) => ({ kind: 'run', d }));
	const aborts: Event[] = SCOPES.filter((x) => t.aborted[x] && !s.aborted[x]).map((x) => ({
		kind: 'abort',
		s: x
	}));
	return [...runs, ...aborts];
}

/** The cleanup a step of the app's or of a cleanup's gives, and to which scope, or null. */
function given(s: S, t: S): { d: number; to: Name } | null {
	const i = t.owner.findIndex((o, k) => s.owner[k] === 'none' && o !== 'none');
	return i < 0 ? null : { d: i + 1, to: t.owner[i] as Name };
}

/** The scope a step opens a close of (a frame pushed), or null. */
const opened = (s: S, t: S): Name | null =>
	t.stack.length > s.stack.length ? t.stack[t.stack.length - 1]!.scope : null;

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const t = b as unknown as S;
	const g = given(s, t);
	const o = opened(s, t);
	const what = events_of(s, t).map(said);
	if (s.stack.length === 0) {
		if (g !== null)
			return `the app gives ${g.to} cleanup ${g.d}${what.length ? `: ${what.join(', ')}` : ''}`;
		return `the app closes ${t.shut}${o === null ? ' (closed already)' : ''}${what.length ? `: ${what.join(', ')}` : ''}`;
	}
	const top = s.stack[s.stack.length - 1]!;
	if (top.phase === 'cleanups' && top.list.length > 0 && t.order.length > s.order.length) {
		const d = t.order[s.order.length]!;
		if (t.shut !== 'none')
			return `cleanup ${d} closes ${t.shut}${o === null ? ' (closed already)' : ''}`;
		if (g !== null) return `cleanup ${d} gives ${g.to} cleanup ${g.d}`;
		if (t.threw.length > s.threw.length) return `cleanup ${d} throws`;
		return `cleanup ${d} runs`;
	}
	return `${top.scope}'s close goes on${what.length ? `: ${what.join(', ')}` : ''}`;
};

/** Each cleanup's throw inside what a close threw, out of the AggregateErrors around them. */
function throws_in(error: unknown): (number | string)[] {
	if (error instanceof CleanupThrew) return [error.d];
	if (error instanceof AggregateError) return error.errors.flatMap(throws_in);
	return [`something else: ${error instanceof Error ? error.message : String(error)}`];
}

const by_text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Walks `path` of `plan` on scopes of their own; what differed, or null. */
function walk(plan: Plan, path: number[]): string | null {
	const states = path.map((i) => plan.states[i]! as unknown as S);
	const top = scope();
	const mid = top.child();
	const scopes: Record<Name, Scope> = { top, mid, side: top.child(), leaf: mid.child() };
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
	const cleanup = (d: number) => () => {
		const step = heard({ kind: 'run', d });
		if (step === null) return;
		const s = states[step - 1]!;
		const t = states[step]!;
		if (s.stack.length === 0) return;
		const g = given(s, t);
		if (t.shut !== 'none') scopes[t.shut].close();
		else if (g !== null) scopes[g.to].defer(cleanup(g.d));
		else if (t.threw.length > s.threw.length) throw new CleanupThrew(d);
	};
	for (const x of SCOPES)
		scopes[x].signal.addEventListener('abort', () => heard({ kind: 'abort', s: x }));
	try {
		for (let i = 1; i < states.length;) {
			const s = states[i - 1]!;
			if (s.stack.length !== 0) return `step ${i}: the design is inside a close where the app acts`;
			let r = i;
			while (states[r]!.stack.length !== 0) r++;
			expected = [];
			next = 0;
			for (let k = i; k <= r; k++)
				events_of(states[k - 1]!, states[k]!).forEach((e, n) =>
					expected.push({ e, step: k, first: n === 0 })
				);
			const t = states[i]!;
			const g = given(s, t);
			let thrown: (number | string)[] | null = null;
			if (g !== null) scopes[g.to].defer(cleanup(g.d));
			else {
				if (t.shut === 'none') return `step ${i}: the app closes no scope`;
				try {
					scopes[t.shut].close();
					thrown = [];
				} catch (error) {
					thrown = throws_in(error);
				}
			}
			const end = states[r]!;
			const where = `steps ${i} to ${r} (${describe_step(s, t)})`;
			const seen = differed as string | null;
			if (seen !== null) return `${where}: ${seen}`;
			if (next < expected.length)
				return `${where}: the design's ${said(expected[next]!.e)} never came in the code`;
			for (const x of SCOPES) {
				if (scopes[x].closed !== end.closed[x])
					return `${where}: ${x} is ${scopes[x].closed ? '' : 'not '}closed in the code, ${end.closed[x] ? '' : 'not '}in the design`;
				if (scopes[x].signal.aborted !== end.aborted[x])
					return `${where}: ${x}'s signal is ${scopes[x].signal.aborted ? '' : 'not '}aborted in the code, ${end.aborted[x] ? '' : 'not '}in the design`;
			}
			if (thrown !== null) {
				const code = thrown.map(String).sort(by_text).join(', ') || 'nothing';
				const design = end.thrown.map(String).sort(by_text).join(', ') || 'nothing';
				if (code !== design)
					return `${where}: the app's close threw ${code} in the code, ${design} in the design`;
			}
			i = r + 1;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	return walk_all(NAME, plan, (path) => walk(plan, path), describe_step, stop_at_first);
}
