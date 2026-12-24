/**
 * MailboxWaits (was internal/formal/designs/MailboxWaits.tla) on the real `mailbox()`: two
 * handlers, each posted (one that runs, or one that throws as it starts) or asked. A handler may
 * have two waits out at once (its turn wait, and one from outside its turn: a `Promise.all`'s
 * second half, or a timer it left), a wait may reject, and a handler's code may end or fail while a
 * wait is out. The box may belong to an owner already closed. The app's work and the handlers'
 * code are deferreds of the model's own, settled by its actions.
 */
import { defineModel, defineSpec, end, fails, me, need, wait, type CallHandle } from 'anumana';
import { mailbox, type Mailbox, type Turn } from '../../src/mailbox.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';

type H = 'h1' | 'h2';
type Form = 'post' | 'throws' | 'ask';
type Pc = 'queued' | 'running' | 'out' | 'done' | 'failed' | 'dropped' | 'stale' | 'threw';
type Which = 1 | 2;

interface Deferred {
	ok: (value: unknown) => void;
	no: (error: Error) => void;
}

/** One handler's code: it holds its turn, and its body settles when the model says. */
class Handler {
	turn: Turn | null = null;
	body: Deferred | null = null;
	#ran: H[];
	#h: H;
	#throws: boolean;

	constructor(ran: H[], h: H, throws: boolean) {
		this.#ran = ran;
		this.#h = h;
		this.#throws = throws;
	}

	/** What the box runs in the handler's turn. */
	run = (turn: Turn): Promise<unknown> => {
		this.#ran.push(this.#h);
		if (this.#throws) throw new Error('throws');
		this.turn = turn;
		return new Promise(this.#keep);
	};

	/** Its turn wait gave STALE: the handler returns STALE, as `if ((await turn.wait(x)) === STALE) return` does. */
	heard = (value: unknown): void => {
		if (value === STALE) this.body?.ok(STALE);
	};

	#keep = (ok: (value: unknown) => void, no: (error: Error) => void): void => {
		this.body = { ok, no };
	};
}

/** The real box, its owner, the handlers' code and the app's work. */
class Waits {
	#ran: H[] = [];
	#owner: Scope = scope();
	#box: Mailbox;
	#handlers: Partial<Record<H, Handler>> = {};
	#work: Partial<Record<string, Deferred>> = {};

	constructor(owner_closed: boolean) {
		if (owner_closed) this.#owner.close();
		this.#box = mailbox(this.#owner);
	}

	get closed(): boolean {
		return this.#box.closed;
	}

	post(h: H, form: 'post' | 'throws'): void {
		this.#box.post(this.#handler(h, form === 'throws').run);
	}

	ask(h: H): Promise<unknown> {
		return this.#box.ask(this.#handler(h, false).run);
	}

	/** The holder waits in its turn. */
	wait(h: H): Promise<unknown> {
		const handler = this.#handlers[h];
		if (handler?.turn == null) throw new Error(`${h} has no turn`);
		const p = handler.turn.wait(this.#new_work(h, 1));
		p.then(handler.heard, Waits.#ignore);
		return p;
	}

	/** A wait from outside the handler's turn: it ends nobody's turn. */
	wait_outside(h: H): Promise<unknown> {
		const handler = this.#handlers[h];
		if (handler?.turn == null) throw new Error(`${h} has no turn`);
		return handler.turn.wait(this.#new_work(h, 2));
	}

	/** The handler's code ends: it returns, or rejects. */
	settles(h: H, how: 'done' | 'failed'): void {
		const body = this.#handlers[h]?.body;
		if (body == null) throw new Error(`${h} never ran`);
		if (how === 'done') body.ok('done');
		else body.no(new Error('handler'));
	}

	/** What one of a handler's waits waits on settles, with a value or a rejection. */
	work(h: H, i: Which, how: 'value' | 'rejects'): void {
		const w = this.#work[`${h}${i}`];
		if (w === undefined) throw new Error(`no work ${h}${i}`);
		delete this.#work[`${h}${i}`];
		if (how === 'value') w.ok('v');
		else w.no(new Error('work'));
	}

	close(): void {
		this.#owner.close();
	}

	/** The handlers whose code the box ran, in order. */
	started(): H[] {
		return [...this.#ran];
	}

	#handler(h: H, throws: boolean): Handler {
		const handler = new Handler(this.#ran, h, throws);
		this.#handlers[h] = handler;
		return handler;
	}

	#new_work(h: H, i: Which): Promise<unknown> {
		return new Promise((ok, no) => (this.#work[`${h}${i}`] = { ok, no }));
	}

	static #ignore(this: void): void {}
}

interface Wt {
	h: H;
	i: Which;
	call: CallHandle;
	/** waiting: its work is out; ready, rejected: settled, queued for the turn. */
	st: 'waiting' | 'ready' | 'rejected';
}

type Job = { kind: 'start'; h: H } | { kind: 'resume'; h: H; i: Which };

interface S {
	pc: Partial<Record<H, Pc>>;
	form: Partial<Record<H, Form>>;
	holder: H | null;
	queue: Job[];
	closed: boolean;
	waits: Wt[];
	asks: Partial<Record<H, CallHandle>>;
	started: H[];
	/** One wait from outside a turn in all. */
	side: boolean;
}

/** The handler's code settled: what its later waits give it is heard at once, with no turn. */
const ended = (s: S, h: H): boolean =>
	s.pc[h] === 'done' || s.pc[h] === 'failed' || s.pc[h] === 'stale';

/** A wait is heard: a rejection is heard as a value is, in the turn. */
function hear(s: S, w: Wt, rejected: boolean): void {
	s.waits = s.waits.filter((x) => x !== w);
	end(w.call, rejected ? fails({ message: 'work' }) : 'v');
}

/** The turn is free: jobs that give nobody the turn pass (a start that throws, reported; a wait
 *  of an ended handler, heard at once); the next takes it. A wait that takes the turn brings its
 *  handler's other queued waits into the same turn. */
function turn_freed(s: S): void {
	s.holder = null;
	while (s.holder === null) {
		const job = s.queue.shift();
		if (job === undefined) return;
		if (job.kind === 'start') {
			s.started.push(job.h);
			if (s.form[job.h] === 'throws') s.pc[job.h] = 'threw';
			else {
				s.holder = job.h;
				s.pc[job.h] = 'running';
			}
			continue;
		}
		const w = s.waits.find((x) => x.h === job.h && x.i === job.i)!;
		if (ended(s, job.h)) {
			hear(s, w, w.st === 'rejected');
			continue;
		}
		s.holder = job.h;
		s.pc[job.h] = 'running';
		hear(s, w, w.st === 'rejected');
		for (const q of s.queue)
			if (q.kind === 'resume' && q.h === job.h) {
				const other = s.waits.find((x) => x.h === q.h && x.i === q.i)!;
				hear(s, other, other.st === 'rejected');
			}
		s.queue = s.queue.filter((q) => q.kind === 'start' || q.h !== job.h);
	}
}

/** The handler's code ends: an ask hears it; the turn passes if it held it. */
function body_ends(s: S, h: H, how: 'done' | 'failed' | 'stale'): void {
	s.pc[h] = how;
	const ask = s.asks[h];
	if (ask !== undefined) {
		delete s.asks[h];
		end(ask, how === 'done' ? 'done' : how === 'stale' ? STALE : fails({ message: 'handler' }));
	}
	if (s.holder === h) turn_freed(s);
}

export const MailboxWaitsSpec = defineSpec({
	of: Waits,
	settings: { owner_closed: [false, true] },
	state: (settings): S => ({
		pc: {},
		form: {},
		holder: null,
		queue: [],
		closed: settings['owner_closed'] === true,
		waits: [],
		asks: {},
		started: [],
		side: false
	}),
	actions: {
		closed: (s) => s.closed,
		started: (s) => s.started,
		post(s, h: H, form: 'post' | 'throws') {
			need_new(s, h);
			s.form[h] = form;
			if (s.closed) return void (s.pc[h] = 'dropped');
			if (s.holder !== null) {
				s.pc[h] = 'queued';
				s.queue.push({ kind: 'start', h });
				return undefined;
			}
			s.started.push(h);
			if (form === 'throws') {
				s.pc[h] = 'threw';
				return fails({ message: 'throws' });
			}
			s.holder = h;
			s.pc[h] = 'running';
			return undefined;
		},
		*ask(s, h: H) {
			need_new(s, h);
			s.form[h] = 'ask';
			if (s.closed) {
				s.pc[h] = 'dropped';
				return STALE;
			}
			s.asks[h] = me();
			if (s.holder !== null) {
				s.pc[h] = 'queued';
				s.queue.push({ kind: 'start', h });
			} else {
				s.started.push(h);
				s.holder = h;
				s.pc[h] = 'running';
			}
			yield wait('asked');
			return undefined;
		},
		/** The holder waits: its turn ends first; once the owner closed, STALE at once. */
		*wait(s, h: H) {
			need(s.holder === h && s.pc[h] === 'running' && !s.waits.some((w) => w.h === h && w.i === 1));
			s.pc[h] = 'out';
			turn_freed(s);
			if (s.closed) {
				body_ends(s, h, 'stale');
				return STALE;
			}
			s.waits.push({ h, i: 1, call: me(), st: 'waiting' });
			yield wait('waiting');
			return undefined;
		},
		/** A wait from outside the turn, of a handler out or done: it ends nobody's turn. */
		*wait_outside(s, h: H) {
			need(
				!s.side &&
					(s.pc[h] === 'out' || s.pc[h] === 'done') &&
					!s.waits.some((w) => w.h === h && w.i === 2)
			);
			s.side = true;
			if (s.closed) return STALE;
			s.waits.push({ h, i: 2, call: me(), st: 'waiting' });
			yield wait('waiting');
			return undefined;
		},
		/** The handler's code ends: the holder returns or rejects; one out returns without hearing its wait. */
		settles(s, h: H, how: 'done' | 'failed') {
			need(
				(how === 'done' || s.form[h] === 'ask') &&
					((s.holder === h && s.pc[h] === 'running') || (s.pc[h] === 'out' && how === 'done'))
			);
			body_ends(s, h, how);
		},
		/** A wait's work settles; the box hands it back: at once to an ended handler or the holder,
		 *  with the turn on an idle box, else it queues. */
		work(s, h: H, i: Which, how: 'value' | 'rejects') {
			const w = s.waits.find((x) => x.h === h && x.i === i && x.st === 'waiting');
			need(w !== undefined);
			const rejected = how === 'rejects';
			if (ended(s, h) || s.holder === h) return hear(s, w!, rejected);
			if (s.holder === null) {
				s.holder = h;
				s.pc[h] = 'running';
				return hear(s, w!, rejected);
			}
			w!.st = rejected ? 'rejected' : 'ready';
			s.queue.push({ kind: 'resume', h, i });
			return undefined;
		},
		/** The owner closes: queued handlers are dropped, every wait gives STALE (a turn wait's
		 *  handler then returns STALE); the handler running goes on. */
		close(s) {
			need(!s.closed);
			s.closed = true;
			for (const job of s.queue)
				if (job.kind === 'start') {
					s.pc[job.h] = 'dropped';
					const ask = s.asks[job.h];
					if (ask !== undefined) end(ask, STALE);
					delete s.asks[job.h];
				}
			s.queue = [];
			const waits = s.waits;
			s.waits = [];
			for (const w of waits) {
				end(w.call, STALE);
				if (w.i === 1 && !ended(s, w.h)) body_ends(s, w.h, 'stale');
			}
		}
	},
	owed: {
		settles: (s) => s.holder !== null && s.pc[s.holder] === 'running',
		work: (s) => s.waits.some((w) => w.st === 'waiting')
	},
	eventually: {
		'every handler posted is done, failed, dropped, stale or thrown': (s) =>
			Object.values(s.pc).every(
				(p) => p === 'done' || p === 'failed' || p === 'dropped' || p === 'stale' || p === 'threw'
			)
	}
});

function need_new(s: S, h: H): void {
	need(s.pc[h] === undefined);
}

export default defineModel({
	spec: MailboxWaitsSpec,
	create: (_ctx, settings) => new Waits(settings['owner_closed'] === true),
	limits: { steps: 7, each: { wait: 2, wait_outside: 1, close: 1 } }
});
