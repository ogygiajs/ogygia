/**
 * THE MAILBOX RIG (internal/notes/FORMAL.md, "Rigs"): a real `mailbox()` driven along every step of
 * the design Mailbox (internal/formal/designs/Mailbox.tla).
 *
 * Each walk has a box of its own, its owner a scope of its own. A handler is the rig's: posted with
 * `post`, or with `ask` when the design's handler is asked. One whose code throws throws as it starts.
 * Any other takes its turn and then waits, on a plain `await` that keeps the turn, for the design's
 * next step of it: post another handler, wait on `turn.wait(work)`, or end (giving back a value). Its
 * work is the rig's, settled on the design's step that takes the handler back (the code settles the
 * work and takes the handler back in one run of microtasks, so the design's step between them is the
 * code's wait still out). A wait that gives STALE ends the handler, giving back STALE. A handler that
 * ended waits again on its own turn's `wait`, from outside any turn, on work the rig settles on the
 * design's step. The owner's close is the scope's `close()`. After each step the code's microtasks
 * run out.
 *
 * Then it compares each handler (not posted, queued, dropped, running, waiting with its work out or
 * settled, stale, done or threw, from what its own code did), the order handlers started, which
 * throws went to the poster and which were reported (`machine_mailbox_handler_failed`), what each
 * ask resolved to, and the late wait, with the design's. Any other message the code says is a
 * difference.
 */
import { mailbox, scope, STALE, type Turn } from '../src/index.ts';
import { Said, settle, walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'Mailbox';

type Job = { kind: string; h: number };
type M = {
	pc: string[];
	holder: number;
	queue: Job[];
	closed: boolean;
	posted: number[];
	started: number[];
	waited: number[];
	form: string[];
	said: string[];
	answer: string[];
	late: [] | [number, string];
};

type Step =
	| { kind: 'post'; g: number; by: number }
	| { kind: 'close' }
	| { kind: 'late_wait' | 'late_settles' | 'waits' | 'ends' | 'settles' | 'taken_back'; h: number };

const ids = (s: M) => s.pc.map((_, i) => i + 1);

function step_of(s: M, t: M): Step {
	if (t.posted.length > s.posted.length) {
		const g = t.posted[t.posted.length - 1]!;
		const by = s.holder !== 0 && s.pc[s.holder - 1] === 'running' ? s.holder : 0;
		return { kind: 'post', g, by };
	}
	if (t.closed && !s.closed) return { kind: 'close' };
	if (s.late.length === 0 && t.late.length === 2) return { kind: 'late_wait', h: t.late[0] };
	if (s.late[1] === 'waiting' && t.late[1] === 'value')
		return { kind: 'late_settles', h: t.late[0]! };
	const find = (test: (h: number) => boolean) => ids(s).find(test);
	const w = find((h) => t.waited[h - 1]! > s.waited[h - 1]!);
	if (w !== undefined) return { kind: 'waits', h: w };
	const e = find((h) => s.pc[h - 1] === 'running' && t.pc[h - 1] === 'done');
	if (e !== undefined) return { kind: 'ends', h: e };
	const st = find((h) => s.pc[h - 1] === 'waiting' && t.pc[h - 1] === 'settled');
	if (st !== undefined) return { kind: 'settles', h: st };
	const b = find((h) => s.pc[h - 1] === 'settled' && t.pc[h - 1] !== 'settled');
	if (b !== undefined) return { kind: 'taken_back', h: b };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const WORDS = {
	late_wait: 'waits again, after it ended',
	late_settles: "'s late wait settles",
	waits: 'waits',
	ends: 'ends',
	settles: "'s work settles",
	taken_back: 'is taken back'
};

export const describe_step = (s: State, t: State): string => {
	const m = t as unknown as M;
	const step = step_of(s as unknown as M, m);
	if (step.kind === 'close') return 'the owner closes';
	if (step.kind === 'post')
		return `${step.by === 0 ? 'the app' : `handler ${step.by}`} posts handler ${step.g} (${m.form[step.g - 1]})`;
	return `handler ${step.h} ${WORDS[step.kind]}`;
};

/** A handler's code throws as it starts, as the design's handler does. */
class HandlerThrew extends Error {
	readonly h: number;
	constructor(h: number) {
		super(`formal rig: handler ${h} throws`);
		this.h = h;
	}
}

type Command = { kind: 'post'; g: number; form: string } | { kind: 'wait' } | { kind: 'end' };

/** Work the rig settles on the design's step. */
type Work = { promise: Promise<string>; settle: () => void; settled: boolean };

function work(): Work {
	let settle!: (v: string) => void;
	const promise = new Promise<string>((r) => (settle = r));
	const w: Work = { promise, settle: () => ((w.settled = true), settle('w')), settled: false };
	return w;
}

/** What a promise the rig holds resolved to: none yet, STALE or a value. */
type Answer = { now: string };

function answer_of(p: Promise<unknown>): Answer {
	const a: Answer = { now: 'none' };
	void p.then((v) => (a.now = v === STALE ? 'stale' : 'value'));
	return a;
}

/** Walks `path` of `plan` on a box of its own; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as M);
	const n = states[0]!.pc.length;
	const said = new Said();
	const owner = scope();
	const box = mailbox(owner);
	const code = {
		status: Array.from({ length: n }, () => 'new'),
		started: [] as number[],
		thrown: Array.from({ length: n }, () => false),
		works: new Map<number, Work>(),
		turns: new Map<number, Turn>(),
		answers: new Map<number, Answer>(),
		late: null as { h: number; work: Work; answer: Answer } | null
	};
	const forms: string[] = Array.from({ length: n }, () => 'post');
	const commands = new Map<number, (c: Command) => void>();
	const next = (h: number) => new Promise<Command>((r) => commands.set(h, r));

	const handler = (h: number) => (turn: Turn) => {
		code.started.push(h);
		code.turns.set(h, turn);
		code.status[h - 1] = 'running';
		if (forms[h - 1] === 'throws') {
			code.status[h - 1] = 'threw';
			throw new HandlerThrew(h);
		}
		return steps(h, turn);
	};

	const steps = async (h: number, turn: Turn) => {
		for (;;) {
			const c = await next(h);
			if (c.kind === 'post') post(c.g, c.form);
			else if (c.kind === 'end') {
				code.status[h - 1] = 'done';
				return `v${h}`;
			} else {
				const w = work();
				code.works.set(h, w);
				code.status[h - 1] = 'waiting';
				const got = await turn.wait(w.promise);
				if (got === STALE) {
					code.status[h - 1] = 'stale';
					return STALE;
				}
				code.status[h - 1] = 'running';
			}
		}
	};

	const post = (g: number, form: string) => {
		forms[g - 1] = form;
		code.status[g - 1] = 'queued';
		if (form === 'ask') {
			code.answers.set(g, answer_of(box.ask(handler(g))));
			return;
		}
		try {
			box.post(handler(g));
		} catch (error) {
			if (!(error instanceof HandlerThrew)) throw error;
			code.thrown[error.h - 1] = true;
		}
	};

	const command = (h: number, c: Command): string | null => {
		const give = commands.get(h);
		if (give === undefined) return `handler ${h} is not waiting for its next step`;
		commands.delete(h);
		give(c);
		return null;
	};

	said.install();
	try {
		for (let k = 1; k < states.length; k++) {
			const s = states[k - 1]!;
			const t = states[k]!;
			const step = step_of(s, t);
			let refused: string | null = null;
			switch (step.kind) {
				case 'post':
					if (step.by === 0) post(step.g, t.form[step.g - 1]!);
					else refused = command(step.by, { kind: 'post', g: step.g, form: t.form[step.g - 1]! });
					break;
				case 'close':
					owner.close();
					break;
				case 'waits':
					refused = command(step.h, { kind: 'wait' });
					break;
				case 'ends':
					refused = command(step.h, { kind: 'end' });
					break;
				case 'settles':
					break;
				case 'taken_back':
					code.works.get(step.h)?.settle();
					break;
				case 'late_wait': {
					const turn = code.turns.get(step.h);
					if (turn === undefined) return `step ${k}: handler ${step.h} has no turn`;
					const w = work();
					code.late = { h: step.h, work: w, answer: answer_of(turn.wait(w.promise)) };
					break;
				}
				case 'late_settles':
					code.late?.work.settle();
					break;
			}
			if (refused !== null) return `step ${k}: ${refused}`;
			await settle();
			const d = differs(t, code, box.closed, said);
			if (d !== null) return `step ${k} (${describe_step(s, t)}): ${d}`;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		owner.close();
		await settle();
		said.uninstall();
	}
}

/** Handler `h`'s state in the code, in the design's words. */
function pc_of(
	h: number,
	code: { status: string[]; works: Map<number, Work> },
	closed: boolean
): string {
	const st = code.status[h - 1]!;
	if (st === 'queued') return closed ? 'dropped' : 'queued';
	if (st === 'waiting') return code.works.get(h)!.settled ? 'ready' : 'waiting';
	return st;
}

/** What the code shows that the design's `t` does not, or null. */
function differs(
	t: M,
	code: {
		status: string[];
		started: number[];
		thrown: boolean[];
		works: Map<number, Work>;
		answers: Map<number, Answer>;
		late: { h: number; answer: Answer } | null;
	},
	closed: boolean,
	said: Said
): string | null {
	const reported = said.with('machine_mailbox_handler_failed');
	for (let h = 1; h <= t.pc.length; h++) {
		const got = pc_of(h, code, closed);
		const want = t.pc[h - 1] === 'settled' ? 'waiting' : t.pc[h - 1];
		if (got !== want) return `handler ${h} is ${got} in the code, ${t.pc[h - 1]} in the design`;
		const heard = reported.filter((l) => (l.cause as HandlerThrew).h === h).length;
		const how =
			heard === 0 && !code.thrown[h - 1]
				? 'none'
				: heard === 1 && !code.thrown[h - 1]
					? 'reported'
					: heard === 0
						? 'poster'
						: 'reported and thrown';
		if (how !== t.said[h - 1])
			return `handler ${h}'s throw is ${how} in the code, ${t.said[h - 1]} in the design`;
		if (t.form[h - 1] === 'ask') {
			const a = code.answers.get(h)?.now ?? 'none';
			if (a !== t.answer[h - 1])
				return `handler ${h}'s ask answered ${a} in the code, ${t.answer[h - 1]} in the design`;
		}
	}
	if (JSON.stringify(code.started) !== JSON.stringify(t.started))
		return `handlers started ${code.started.join(' ')} in the code, ${t.started.join(' ')} in the design`;
	const late = code.late === null ? [] : [code.late.h, code.late.answer.now];
	const want = t.late.length === 0 ? [] : [t.late[0], t.late[1] === 'waiting' ? 'none' : t.late[1]];
	if (JSON.stringify(late) !== JSON.stringify(want))
		return `the late wait is ${JSON.stringify(late)} in the code, ${JSON.stringify(t.late)} in the design`;
	const other = said.lines.find((l) => !l.text.includes('machine_mailbox_handler_failed'));
	if (other !== undefined) return `the code said ${other.text}`;
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	return walk_all(NAME, plan, (path) => walk(plan, path), describe_step, stop_at_first);
}
