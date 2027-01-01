/**
 * THE MAILBOX WAITS RIG (internal/notes/FORMAL.md, "Rigs"): a real `mailbox()` driven along every
 * step of the design MailboxWaits (internal/formal/designs/MailboxWaits.tla).
 *
 * Each walk has a box of its own, its owner a scope of its own (closed before the box is made when
 * the design's box starts closed). A handler is the rig's: posted with `post`, or with `ask` when
 * the design's handler is asked. One whose code throws throws as it starts. Any other takes its turn
 * and then waits, on a plain `await` that keeps the turn, for the design's next step of it: post
 * another handler, wait, end (giving back a value), fail (rejecting), or, while out, end without
 * hearing its wait. Its waits are never awaited: the handler calls `turn.wait(work)` and hears what
 * it gives on its own, so its code goes on as the design's does. Its turn wait is called in its
 * turn; its second wait is called from outside it, on the same turn, by the rig. Each wait's work
 * is the rig's, settled (resolved or rejected, as the design's wait settled) on the design's step
 * that hands the wait back (the code settles the work and hands it back in one run of microtasks, so
 * the design's step between them is the code's wait still out). A wait that gives STALE to a handler
 * that is out ends it, giving back STALE. A wait from outside a turn once the box closed gives STALE
 * at once and leaves no trace of whose it was; any handler's is the same to the code, so the rig
 * takes the first that may. The owner's close is the scope's `close()`. After each step the code's
 * microtasks run out.
 *
 * Then it compares each handler (not posted, queued, dropped, running, out, stale, done, failed or
 * threw, from what its own code did), each of its waits (none, out, or settled and not yet heard),
 * the order handlers started, which throws went to the poster and which were reported
 * (`machine_mailbox_handler_failed`), which rejections were left unhandled, and what each ask
 * resolved or rejected to, with the design's. Any other message the code says is a difference.
 */
import { mailbox, scope, STALE, type Turn } from '../src/index.ts';
import { Said, settle, walk_all, type Plan, type State } from './formal-rig.ts';

export const NAME = 'MailboxWaits';

type Job = { kind: string; h: number; i: number };
type M = {
	pc: string[];
	holder: number;
	queue: Job[];
	closed: boolean;
	posted: number[];
	started: number[];
	waited: number[];
	w: string[][];
	form: string[];
	said: string[];
	answer: string[];
	side: boolean;
};

type Step =
	| { kind: 'post'; g: number; by: number }
	| { kind: 'close' }
	| { kind: 'outside' | 'lets_go' | 'waits' | 'ends' | 'fails'; h: number }
	| { kind: 'settles' | 'taken_back'; h: number; i: number };

const ids = (s: M) => s.pc.map((_, i) => i + 1);
const UNHEARD = ['settled', 'rejected'];

function step_of(s: M, t: M): Step {
	if (t.posted.length > s.posted.length) {
		const g = t.posted[t.posted.length - 1]!;
		const by = s.holder !== 0 && s.pc[s.holder - 1] === 'running' ? s.holder : 0;
		return { kind: 'post', g, by };
	}
	if (t.closed && !s.closed) return { kind: 'close' };
	const find = (test: (h: number) => boolean) => ids(s).find(test);
	if (t.side && !s.side) {
		const may = (h: number) => ['out', 'done'].includes(s.pc[h - 1]!) && s.w[h - 1]![1] === 'none';
		const h = find((h) => may(h) && t.w[h - 1]![1] !== 'none') ?? find(may);
		if (h !== undefined) return { kind: 'outside', h };
	}
	const w = find((h) => t.waited[h - 1]! > s.waited[h - 1]!);
	if (w !== undefined) return { kind: 'waits', h: w };
	const e = find((h) => s.pc[h - 1] === 'running' && ['done', 'failed'].includes(t.pc[h - 1]!));
	if (e !== undefined) return { kind: t.pc[e - 1] === 'done' ? 'ends' : 'fails', h: e };
	const l = find((h) => s.pc[h - 1] === 'out' && t.pc[h - 1] === 'done');
	if (l !== undefined) return { kind: 'lets_go', h: l };
	for (const h of ids(s))
		for (const i of [1, 2]) {
			const [a, b] = [s.w[h - 1]![i - 1]!, t.w[h - 1]![i - 1]!];
			if (a === 'waiting' && UNHEARD.includes(b)) return { kind: 'settles', h, i };
			if (UNHEARD.includes(a) && b !== a) return { kind: 'taken_back', h, i };
		}
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const WORDS = {
	outside: 'waits again, from outside its turn',
	lets_go: 'ends while out, without hearing its wait',
	waits: 'waits',
	ends: 'ends',
	fails: 'fails (rejects)'
};

export const describe_step = (s: State, t: State): string => {
	const m = t as unknown as M;
	const step = step_of(s as unknown as M, m);
	if (step.kind === 'close') return 'the owner closes';
	if (step.kind === 'post')
		return `${step.by === 0 ? 'the app' : `handler ${step.by}`} posts handler ${step.g} (${m.form[step.g - 1]})`;
	if (step.kind === 'settles')
		return `handler ${step.h}'s wait ${step.i} ${m.w[step.h - 1]![step.i - 1] === 'rejected' ? 'rejects' : 'settles'}`;
	if (step.kind === 'taken_back') return `handler ${step.h}'s wait ${step.i} is handed back`;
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

/** A handler's code rejects, as the design's handler fails. */
class HandlerFailed extends Error {
	readonly h: number;
	constructor(h: number) {
		super(`formal rig: handler ${h} rejects`);
		this.h = h;
	}
}

type Command =
	| { kind: 'post'; g: number; form: string }
	| { kind: 'wait' | 'end' | 'fail' | 'stale' };

/** A wait of a handler: its work, which the rig settles on the design's step, and what it gave. */
type Wait = {
	settle: (rejects: boolean) => void;
	settled: boolean;
	heard: 'none' | 'value' | 'error' | 'stale';
};

/** What a promise the rig holds settled to: none yet, STALE, a value or an error. */
type Answer = { now: string };

function answer_of(p: Promise<unknown>): Answer {
	const a: Answer = { now: 'none' };
	void p.then(
		(v) => (a.now = v === STALE ? 'stale' : 'value'),
		() => (a.now = 'error')
	);
	return a;
}

/** Rejections no one handled while a walk runs, by the handler whose code rejected. */
const unhandled: number[] = [];
const hear = (reason: unknown) => void unhandled.push((reason as HandlerFailed).h);

/** Walks `path` of `plan` on a box of its own; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as M);
	const n = states[0]!.pc.length;
	const said = new Said();
	const owner = scope();
	if (states[0]!.closed) owner.close();
	const box = mailbox(owner);
	const code = {
		status: Array.from({ length: n }, () => 'new'),
		started: [] as number[],
		thrown: Array.from({ length: n }, () => false),
		waits: Array.from({ length: n }, () => [null, null] as (Wait | null)[]),
		turns: new Map<number, Turn>(),
		answers: new Map<number, Answer>()
	};
	const forms: string[] = Array.from({ length: n }, () => 'post');
	const commands = new Map<number, (c: Command) => void>();
	const next = (h: number) => new Promise<Command>((r) => commands.set(h, r));

	const command = (h: number, c: Command): string | null => {
		const give = commands.get(h);
		if (give === undefined) return `handler ${h} is not waiting for its next step`;
		commands.delete(h);
		give(c);
		return null;
	};

	/** Handler `h` waits on work of the rig's, in place `i`, through `turn`: it hears what that gives
	 *  on its own, as the design's handler hears its wait. */
	const wait = (h: number, i: number, turn: Turn) => {
		let done!: (v: string) => void;
		let fail!: (e: unknown) => void;
		const work = new Promise<string>((res, rej) => ((done = res), (fail = rej)));
		const w: Wait = {
			settle: (rejects) => {
				w.settled = true;
				if (rejects) fail(new Error('formal rig: work rejects'));
				else done('w');
			},
			settled: false,
			heard: 'none'
		};
		code.waits[h - 1]![i - 1] = w;
		const heard = (how: Wait['heard']) => {
			w.heard = how;
			if (code.waits[h - 1]![i - 1] === w) code.waits[h - 1]![i - 1] = null;
			const st = code.status[h - 1];
			if (st !== 'out') return;
			if (how !== 'stale') code.status[h - 1] = 'running';
			else {
				code.status[h - 1] = 'stale';
				command(h, { kind: 'stale' });
			}
		};
		turn.wait(work).then(
			(v) => heard(v === STALE ? 'stale' : 'value'),
			() => heard('error')
		);
	};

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
			} else if (c.kind === 'fail') {
				code.status[h - 1] = 'failed';
				throw new HandlerFailed(h);
			} else if (c.kind === 'stale') return STALE;
			else {
				code.status[h - 1] = 'out';
				wait(h, 1, turn);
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

	said.install();
	unhandled.length = 0;
	const others = process.listeners('unhandledRejection');
	process.removeAllListeners('unhandledRejection');
	process.on('unhandledRejection', hear);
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
				case 'lets_go':
					refused = command(step.h, { kind: 'end' });
					break;
				case 'fails':
					refused = command(step.h, { kind: 'fail' });
					break;
				case 'settles':
					break;
				case 'taken_back': {
					const w = code.waits[step.h - 1]![step.i - 1];
					if (w === null || w === undefined)
						return `step ${k}: handler ${step.h} has no wait ${step.i} out`;
					w.settle(s.w[step.h - 1]![step.i - 1] === 'rejected');
					break;
				}
				case 'outside': {
					const turn = code.turns.get(step.h);
					if (turn === undefined) return `step ${k}: handler ${step.h} has no turn`;
					wait(step.h, 2, turn);
					break;
				}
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
		process.off('unhandledRejection', hear);
		for (const l of others) process.on('unhandledRejection', l);
		said.uninstall();
	}
}

/** Handler `h`'s wait `i` in the code, in the design's words (a wait settled in the design and not
 *  yet handed back is still out in the code). */
function wait_of(w: Wait | null): string {
	if (w === null || w.heard !== 'none') return 'none';
	return w.settled ? 'ready' : 'waiting';
}

/** What the code shows that the design's `t` does not, or null. */
function differs(
	t: M,
	code: {
		status: string[];
		started: number[];
		thrown: boolean[];
		waits: (Wait | null)[][];
		answers: Map<number, Answer>;
	},
	closed: boolean,
	said: Said
): string | null {
	const reported = said.with('machine_mailbox_handler_failed');
	for (let h = 1; h <= t.pc.length; h++) {
		const st = code.status[h - 1]!;
		const got = st === 'queued' && closed ? 'dropped' : st;
		if (got !== t.pc[h - 1])
			return `handler ${h} is ${got} in the code, ${t.pc[h - 1]} in the design`;
		for (const i of [1, 2]) {
			const want = t.w[h - 1]![i - 1]!;
			const has = wait_of(code.waits[h - 1]![i - 1]!);
			if (has !== (UNHEARD.includes(want) ? 'waiting' : want))
				return `handler ${h}'s wait ${i} is ${has} in the code, ${want} in the design`;
		}
		const heard = reported.filter((l) => (l.cause as HandlerThrew).h === h).length;
		const left = unhandled.filter((x) => x === h).length;
		const ways = [
			...(code.thrown[h - 1] ? ['poster'] : []),
			...Array.from({ length: heard }, () => 'reported'),
			...Array.from({ length: left }, () => 'unhandled')
		];
		const how = ways.length === 0 ? 'none' : ways.join(' and ');
		if (how !== t.said[h - 1])
			return `handler ${h}'s failure is ${how} in the code, ${t.said[h - 1]} in the design`;
		if (t.form[h - 1] === 'ask') {
			const a = code.answers.get(h)?.now ?? 'none';
			if (a !== t.answer[h - 1])
				return `handler ${h}'s ask answered ${a} in the code, ${t.answer[h - 1]} in the design`;
		}
	}
	if (JSON.stringify(code.started) !== JSON.stringify(t.started))
		return `handlers started ${code.started.join(' ')} in the code, ${t.started.join(' ')} in the design`;
	const other = said.lines.find((l) => !l.text.includes('machine_mailbox_handler_failed'));
	if (other !== undefined) return `the code said ${other.text}`;
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	return walk_all(NAME, plan, (path) => walk(plan, path), describe_step, stop_at_first);
}
