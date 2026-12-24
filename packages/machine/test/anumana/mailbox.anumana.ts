/**
 * Mailbox (was internal/formal/designs/Mailbox.tla) on the real `mailbox()`: three handlers posted
 * or asked, each of one kind (it returns, throws, posts another, waits on a fetch with its turn
 * given up, or holds its turn across one), and the owner closing, in every order.
 */
import { any, call, defineModel, defineSpec, fails, need, spawn, wait } from 'anumana';
import { mailbox, type Mailbox, type Turn } from '../../src/mailbox.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';

type Kind = 'returns' | 'throws' | 'posts' | 'waits' | 'holds';
const NAMES = ['j1', 'j2', 'j3'];

/** The real box, the owner that closes it, and handlers made from their kind. */
class BoxRig {
	readonly #owner: Scope = scope();
	readonly #box: Mailbox = mailbox(this.#owner);
	readonly #ran: (n: string) => void;
	readonly #back: (n: string, got: string) => void;
	#made = 0;

	constructor(
		ran: (n: string) => void,
		back: (n: string, got: string) => void,
		said: (code: string) => void
	) {
		this.#ran = ran;
		this.#back = back;
		(globalThis as { reportError?: (e: unknown) => void }).reportError = () =>
			said('machine_mailbox_handler_failed');
	}

	post(kind: Kind): void {
		this.#box.post(this.#handler(kind, NAMES[this.#made++]!));
	}

	async ask(kind: Kind): Promise<unknown> {
		const got = await this.#box.ask(this.#handler(kind, NAMES[this.#made++]!));
		return got === STALE ? 'stale' : got;
	}

	close(): void {
		this.#owner.close();
	}

	#handler(kind: Kind, n: string): (turn: Turn) => unknown {
		return (turn) => {
			this.#ran(n);
			if (kind === 'throws') throw new Error(`${n} throws`);
			if (kind === 'posts') {
				this.#box.post(this.#handler('returns', `${n}.p`));
				this.#ran(`${n} posted`);
			}
			if (kind === 'waits') return this.#waits(turn, n);
			if (kind === 'holds') return this.#holds(n);
			return 'v';
		};
	}

	async #holds(n: string): Promise<void> {
		await fetch(`http://localhost/h/${n}`);
		this.#back(n, 'held');
	}

	async #waits(turn: Turn, n: string): Promise<void> {
		const work = fetch(`http://localhost/w/${n}`).then((r) => r.json() as Promise<string>);
		const got = await turn.wait(work);
		this.#back(n, got === STALE ? 'stale' : String(got));
	}
}

type Item = { start: true; n: string; kind: Kind; asked: boolean } | { start: false; n: string };
/** Who `close` answers STALE: a handler waiting on its work, or an ask not started. */
type Waiting = { handler: boolean; n: string; asked: boolean };

interface S {
	made: number;
	holder: string | null;
	queue: Item[];
	waiting: Waiting[];
	draining: boolean;
	closed: boolean;
	/** What each ask hears. */
	answers: Record<string, 'v' | 'done' | 'throws' | 'stale'>;
}

function* holder(s: S, n: string, asked: boolean) {
	yield call('fetch', `GET /h/${n}`);
	call('back', n, 'held');
	if (asked) s.answers[n] = 'done';
	ended(s, n);
}

function* waiter(s: S, n: string, asked: boolean) {
	yield call('fetch', `GET /w/${n}`);
	if (s.closed) return;
	if (s.holder === null) s.holder = n;
	else {
		s.queue.push({ start: false, n });
		yield wait('back in line', () => s.holder === n || s.closed);
		if (s.holder !== n) return;
	}
	s.waiting = s.waiting.filter((w) => !(w.handler && w.n === n));
	call('back', n, 'ok');
	if (asked) s.answers[n] = 'done';
	ended(s, n);
}

/** Runs a handler in its turn; what it ends with. */
function start(s: S, n: string, kind: Kind, asked: boolean): 'v' | 'throws' | 'waits' {
	s.holder = n;
	call('ran', n);
	if (kind === 'throws') {
		ended(s, n);
		return 'throws';
	}
	if (kind === 'posts') {
		post(s, `${n}.p`, 'returns', false);
		call('ran', `${n} posted`);
	}
	if (kind === 'holds') {
		spawn(holder(s, n, asked), 'holding');
		return 'waits';
	}
	if (kind === 'waits') {
		s.waiting.push({ handler: true, n, asked });
		spawn(waiter(s, n, asked), 'handler');
		end_turn(s);
		return 'waits';
	}
	ended(s, n);
	return 'v';
}

function ended(s: S, n: string): void {
	if (s.holder === n) end_turn(s);
}

/** The turn is free: the queue hands it out, one handler at a time. */
function end_turn(s: S): void {
	s.holder = null;
	if (s.draining) return;
	s.draining = true;
	while (s.holder === null) {
		const next = s.queue.shift();
		if (next === undefined) break;
		if (!next.start) {
			s.holder = next.n;
			break;
		}
		if (next.asked) s.waiting = s.waiting.filter((w) => w.handler || w.n !== next.n);
		const out = start(s, next.n, next.kind, next.asked);
		if (next.asked && out !== 'waits') s.answers[next.n] = out;
		else if (out === 'throws') call('report', 'machine_mailbox_handler_failed');
	}
	s.draining = false;
}

/** A post: now when the box is idle, else queued; nothing once closed. */
function post(s: S, n: string, kind: Kind, asked: boolean): 'v' | 'throws' | 'waits' | 'queued' {
	if (s.holder !== null) {
		s.queue.push({ start: true, n, kind, asked });
		return 'queued';
	}
	return start(s, n, kind, asked);
}

/** What `mailbox()` promises: one turn at a time, in the order posted, and nothing waits once closed. */
export const MailboxSpec = defineSpec({
	of: BoxRig,
	state: {
		made: 0,
		holder: null,
		queue: [],
		waiting: [],
		draining: false,
		closed: false,
		answers: {}
	} as S,
	outside: {
		ran: { returns: [undefined] },
		back: { returns: [undefined] },
		report: { returns: [undefined] },
		fetch: { resolves: ['ok'] }
	},
	actions: {
		post(s: S, kind: Kind) {
			need(s.made < NAMES.length);
			const n = NAMES[s.made++]!;
			if (s.closed) return;
			if (post(s, n, kind, false) === 'throws') return fails(any);
		},
		*ask(s: S, kind: Kind) {
			need(s.made < NAMES.length);
			const n = NAMES[s.made++]!;
			if (s.closed) return 'stale';
			const out = post(s, n, kind, true);
			if (out === 'queued') s.waiting.push({ handler: false, n, asked: true });
			else if (out !== 'waits') s.answers[n] = out;
			yield wait('asked', () => s.answers[n] !== undefined);
			const got = s.answers[n];
			if (got === 'throws') return fails(any);
			return got === 'done' ? undefined : got;
		},
		close(s: S) {
			if (s.closed) return;
			s.closed = true;
			s.queue = [];
			for (const w of s.waiting) {
				if (!w.handler) s.answers[w.n] = 'stale';
				else {
					call('back', w.n, 'stale');
					if (w.asked) s.answers[w.n] = 'done';
				}
			}
			s.waiting = [];
		}
	}
});

export default defineModel({
	spec: MailboxSpec,
	create: (ctx) =>
		new BoxRig(
			ctx.outside('ran') as (n: string) => void,
			ctx.outside('back') as (n: string, got: string) => void,
			ctx.outside('report') as (code: string) => void
		),
	limits: { steps: 7, each: { close: 1 } }
});
