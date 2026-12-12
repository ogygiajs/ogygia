/**
 * THE STAGE RIG (internal/notes/FORMAL.md, "Rigs"): a real `stage(owner, { build, commit })` on a
 * real `scope()`, driven along every step of the design Stage
 * (internal/formal/designs/Stage.tla). The lines it walks: the build (async, its value, `STALE`
 * or its throw), `Staging.discard` (while building, inside the app's commit, in the window where
 * the signal aborts, once committed or discarded), `Staging.signal`, `ready`, `commit()` (at the
 * top, inside the app's commit, and where the signal aborts), the app's `commit` and its `undo`,
 * and the owner's `close()` (at the top and inside the app's commit). It walks no `name` option,
 * no build that throws or returns before it awaits, no owner closed before the stage is made, and
 * no discard or undo step that does more than return or throw.
 *
 * Each walk has an owner and a stage of its own. The build is the rig's: it keeps its `Staging`,
 * listens to its signal, and lands or throws on the design's step. A discard or undo step is the
 * rig's own code: called, it must be the step the design calls next, and it returns or throws as
 * the design's does. The app's commit and the signal's listener are the rig's too: each takes the
 * app's steps the design takes inside it (a commit, a step given, the owner closed), then returns
 * or throws. A call into the code runs to its end, so the rig reads ahead from the walk: the steps
 * the design takes on its own in that call (the close's cleanup, a run going on) are passed over
 * as the code reaches the next call into the rig's code. After each of the rig's acts, once the
 * code's microtasks ran out, it compares the owner's `closed`, the signal's `aborted`, what `ready`
 * settled with, what each `commit()` answered (true, false, or the app's throw), and how many
 * times the code said `machine_stage_step_failed`, with the design's.
 */
import { scope, stage, STALE, type Scope, type Stage, type Staging } from '../src/index.ts';
import { Said, settle, walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'Stage';

type S = {
	st: string;
	closed: boolean;
	build: string;
	ready: string;
	kind: string[];
	run: number[];
	after: string;
	fn: string;
	win: boolean;
	order: number[];
	said: number;
	threw: number;
	answer: string;
	commits: number;
	aborted: boolean;
};

type Kind =
	| 'step'
	| 'give'
	| 'close'
	| 'enter'
	| 'land'
	| 'stale'
	| 'throw'
	| 'cleanup'
	| 'returns'
	| 'commit_throws'
	| 'run_ends'
	| 'refused';

/** Which step of the design `s` to `t` is. */
function kind_of(s: S, t: S): Kind {
	if (t.order.length > s.order.length) return 'step';
	if (t.kind.length > s.kind.length) return 'give';
	if (!s.closed && t.closed) return 'close';
	if (t.commits > s.commits) return 'enter';
	if (s.build === 'running' && t.build !== 'running')
		return t.build === 'landed' ? 'land' : t.build === 'stale' ? 'stale' : 'throw';
	if (s.win && !t.win) return 'cleanup';
	if (s.fn === 'commit' && t.fn === 'none') return t.after === 'true' ? 'returns' : 'commit_throws';
	if (s.after !== 'none' && s.run.length === 0) return 'run_ends';
	return 'refused';
}

/** The design's steps the code takes on its own, with no call into the rig's code. */
const SILENT: ReadonlySet<Kind> = new Set(['cleanup', 'run_ends']);

const quiet = (s: S): boolean =>
	s.fn === 'none' && !s.win && s.run.length === 0 && s.after === 'none';

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const t = b as unknown as S;
	switch (kind_of(s, t)) {
		case 'step':
			return `step ${t.order[t.order.length - 1]} ${t.threw > s.threw ? 'throws' : 'returns'}`;
		case 'give':
			return `the app gives ${t.kind[t.kind.length - 1]} step ${t.kind.length}`;
		case 'close':
			return 'the owner closes';
		case 'enter':
			return 'commit() runs the app’s commit';
		case 'land':
			return 'the build lands';
		case 'stale':
			return 'the build gives STALE';
		case 'throw':
			return 'the build throws';
		case 'cleanup':
			return 'the close runs the stage’s cleanup';
		case 'returns':
			return 'the app’s commit returns';
		case 'commit_throws':
			return 'the app’s commit throws';
		case 'run_ends':
			return 'the stage goes on';
		case 'refused':
			return 'commit() is refused';
	}
};

const BUILT = { built: true };

class BuildThrew extends Error {
	constructor() {
		super('formal rig: the build throws');
	}
}

class CommitThrew extends Error {
	constructor() {
		super('formal rig: the app’s commit throws');
	}
}

class StepThrew extends Error {
	constructor(d: number) {
		super(`formal rig: step ${d} throws`);
	}
}

/** Walks `path` of `plan` on an owner and a stage of their own; what differed, or null. */
function walk_one(plan: Plan, path: number[], said: Said): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as S);
	let k = 1;
	let differed: string | null = null;
	const differ = (d: string) => {
		differed ??= `step ${k} (${k < states.length ? describe_step(states[k - 1]!, states[k]!) : 'the walk’s end'}): ${d}`;
	};
	const kind = (): Kind | null => (k < states.length ? kind_of(states[k - 1]!, states[k]!) : null);
	const pass_silent = () => {
		for (let at = kind(); at !== null && SILENT.has(at); at = kind()) k++;
	};
	const owner: Scope = scope();
	const rig: {
		staging?: Staging;
		land?: (v: unknown) => void;
		fail?: (e: unknown) => void;
	} = {};
	let ready = 'pending';
	const said_before = said.with('machine_stage_step_failed').length;

	const step = (d: number) => () => {
		if (differed !== null) return;
		pass_silent();
		if (kind() !== 'step') return differ(`the code calls step ${d}, the design does not`);
		const s = states[k - 1]!;
		const t = states[k]!;
		const want = t.order[t.order.length - 1];
		if (want !== d) return differ(`the code calls step ${d}, the design step ${want}`);
		k++;
		if (t.threw > s.threw) throw new StepThrew(d);
	};

	/** commit(), as the app calls it: what it answered. */
	const commit = (st: Stage<unknown>): string => {
		try {
			return st.commit() ? 'true' : 'false';
		} catch (error) {
			return error instanceof CommitThrew ? 'threw' : `something else: ${String(error)}`;
		}
	};

	/** The app's steps the design takes inside the app's code: in its commit (`undo` given), or
	 *  where the signal aborts. */
	const app_steps = (st: Stage<unknown>, undo: ((f: () => void) => void) | null): void => {
		for (;;) {
			if (differed !== null) return;
			const at = kind();
			if (at === null) return;
			const t = states[k]!;
			if (at === 'give') {
				k++;
				const d = t.kind.length;
				if (t.kind[d - 1] === 'undo') {
					if (undo === null)
						return differ('the design gives an undo step outside the app’s commit');
					undo(step(d));
				} else rig.staging!.discard(step(d));
			} else if (at === 'refused' || at === 'enter') {
				k++;
				const ran = entered;
				const answer = commit(st);
				if (at === 'refused' && answer !== 'false')
					return differ(`commit() answered ${answer} in the code, false in the design`);
				if (at === 'enter' && entered === ran)
					return differ('commit() is refused in the code, the design runs the app’s commit');
			} else if (at === 'close' && undo !== null) {
				k++;
				owner.close();
			} else if (at === 'cleanup' && undo !== null) k++;
			else return;
		}
	};

	let st: Stage<unknown> | null = null;
	let in_commit = false;
	let entered = 0;
	st = stage<unknown>(owner, {
		build: (g) => {
			rig.staging = g;
			g.signal.addEventListener('abort', () => {
				if (differed !== null || st === null) return;
				if (!states[k - 1]!.win) return;
				app_steps(st, null);
			});
			return new Promise((resolve, reject) => {
				rig.land = resolve;
				rig.fail = reject;
			});
		},
		commit: (built, undo) => {
			entered++;
			if (differed !== null) return;
			const s = states[k - 1]!;
			if (s.fn !== 'commit' || in_commit)
				return differ('the code runs the app’s commit, the design refuses');
			if (built !== BUILT) return differ('the app’s commit is handed what the build did not make');
			in_commit = true;
			try {
				app_steps(st!, undo);
			} finally {
				in_commit = false;
			}
			if (differed !== null) return;
			pass_silent();
			const at = kind();
			if (at === 'returns') {
				k++;
				return;
			}
			if (at === 'commit_throws') {
				k++;
				throw new CommitThrew();
			}
			differ('the app’s commit ends where the design goes on inside it');
		}
	});
	st.ready.then(
		(v) => {
			ready = v === STALE ? 'stale' : v === BUILT ? 'value' : `something else: ${String(v)}`;
		},
		(e: unknown) => {
			ready = e instanceof BuildThrew ? 'rejected' : `something else: ${String(e)}`;
		}
	);

	const compare = (where: string, answer: string | null): string | null => {
		const t = states[k - 1]!;
		if (!quiet(t)) return `${where}: the code returned where the design still runs`;
		if (owner.closed !== t.closed)
			return `${where}: the owner is ${owner.closed ? '' : 'not '}closed in the code, ${t.closed ? '' : 'not '}in the design`;
		if (rig.staging!.signal.aborted !== t.aborted)
			return `${where}: the signal is ${rig.staging!.signal.aborted ? '' : 'not '}aborted in the code, ${t.aborted ? '' : 'not '}in the design`;
		if (ready !== t.ready)
			return `${where}: ready is ${ready} in the code, ${t.ready} in the design`;
		if (answer !== null && answer !== t.answer)
			return `${where}: commit() answered ${answer} in the code, ${t.answer} in the design`;
		const told = said.with('machine_stage_step_failed').length - said_before;
		if (told !== t.said)
			return `${where}: machine_stage_step_failed said ${told} times in the code, ${t.said} in the design`;
		return null;
	};

	return (async () => {
		await settle();
		const start = compare('as it starts', null);
		if (start !== null) return start;
		while (k < states.length) {
			const at = kind()!;
			const from = k;
			const t = states[k]!;
			const what = describe_step(states[k - 1]!, t);
			let answer: string | null = null;
			k++;
			if (at === 'close') owner.close();
			else if (at === 'refused' || at === 'enter') {
				const ran = entered;
				answer = commit(st);
				if (at === 'enter' && entered === ran)
					return `step ${from} (${what}): commit() is refused in the code, the design runs the app’s commit`;
			} else if (at === 'give') rig.staging!.discard(step(t.kind.length));
			else if (at === 'land') rig.land!(BUILT);
			else if (at === 'stale') rig.land!(STALE);
			else if (at === 'throw') rig.fail!(new BuildThrew());
			else return `step ${from} (${what}): the app acts where the design is not quiet`;
			await settle();
			if (differed !== null) return differed;
			pass_silent();
			const d = compare(`steps ${from} to ${k - 1} (${what})`, answer);
			if (d !== null) return d;
		}
		return null;
	})();
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const said = new Said();
	said.install();
	try {
		return await walk_all(
			NAME,
			plan,
			(path) =>
				walk_one(plan, path, said).catch(
					(error: unknown) =>
						`a step threw: ${error instanceof Error ? error.stack : String(error)}`
				),
			describe_step,
			stop_at_first
		);
	} finally {
		said.uninstall();
	}
}
