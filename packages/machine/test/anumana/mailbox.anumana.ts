/**
 * Mailbox (internal/formal/designs/Mailbox.tla, promises/MailboxPromise.tla) on the real
 * `mailbox()` of a real `scope()`: handlers are posted in turn, each one that runs, one whose code
 * throws as it starts, or one asked. A handler asks for its next move (wait, or end) and waits on
 * its work by requests, so every move it owes comes; a handler that ended may wait again, and the
 * owner closes, in every order. One model has two handlers of every form and the close; the other
 * three handlers, none asked, and no close.
 */
import { always, can, eventually, model, net, notChecked, pick, reaches, state } from 'anumana';
import type { NetRequest } from 'anumana';
import { mailbox, type Mailbox, type Turn } from '../../src/mailbox.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';

/** Waits in one run, a late one included. */
const MAX_WAITS = 1;

type Form = 'post' | 'throws' | 'ask';

/** How many handlers a run posts, and the forms each may take. */
class Sizes {
	readonly handlers: number;
	readonly forms: readonly [Form, ...Form[]];

	constructor(handlers: number, forms: Sizes['forms']) {
		this.handlers = handlers;
		this.forms = forms;
	}
}

/** Two handlers of every form, and the owner's close. */
const TWO = new Sizes(2, ['post', 'throws', 'ask']);
/** Three handlers, none asked, and no close: the order of turns, and a queue past a throw. */
const THREE = new Sizes(3, ['post', 'throws']);
type Pc =
	| 'new'
	| 'queued'
	| 'running'
	| 'waiting'
	| 'settled'
	| 'done'
	| 'dropped'
	| 'stale'
	| 'threw';
type Late = 'none' | 'waiting' | 'value' | 'stale';

/** What the box keeps, read for the state: who holds the turn, and its queue. */
interface BoxInside {
	_holder: unknown;
	_queue: { held: unknown }[] | null;
	_head: number;
	_waiting: Set<unknown> | null;
}

/** A handler's code that throws as it starts. */
class HandlerThrew extends Error {}

/** The real mailbox, its owner, three handlers, and what each did and heard. */
class MailboxWorld {
	readonly #sizes: Sizes;
	#owner: Scope = scope();
	#box: Mailbox = mailbox(this.#owner);
	#turns: (Turn | null)[] = [];
	/** The turn when the late work settled, until the box heard it. */
	#before_late: string | null = null;
	seen = state({
		pc: [] as Pc[],
		form: [] as Form[],
		answer: [] as ('none' | 'value' | 'stale' | 'rejected')[],
		posted: [] as number[],
		started: [] as number[],
		/** The handlers ahead of each one in the queue when its wait settled. */
		ahead: [] as number[][],
		waits: 0,
		closed: false,
		late: 'none' as Late,
		said: 0,
		threw_queued: 0,
		thrown_lost: false,
		two_turns: false,
		dropped_ran: false,
		cut_line: false,
		late_took_turn: false,
		/** In this step, a handler got its turn back behind one queued before its wait settled. */
		resumed_behind: false
	});

	constructor(sizes: Sizes) {
		this.#sizes = sizes;
		net.serve(this.#answer.bind(this), { stateless: true, disable: ['late bodies'] });
		console.error = this.#said.bind(this);
		(globalThis as { reportError?: unknown }).reportError = undefined;
	}

	post(): void {
		this.#new_step();
		if (this.seen.pc.length < this.#sizes.handlers) this.#post();
	}

	close(): void {
		this.#new_step();
		if (this.seen.closed) return;
		this.seen.closed = true;
		this.seen.pc = this.seen.pc.map(MailboxWorld.#dropped_if_queued);
		this.#owner.close();
	}

	late(): void {
		this.#new_step();
		if (this.seen.late !== 'none' || this.seen.waits >= MAX_WAITS) return;
		const done = this.seen.pc.flatMap(MailboxWorld.#if_done);
		if (done.length === 0) return;
		const n = pick(...(done as [number, ...number[]]));
		const before = this.#turn_view();
		this.seen.waits++;
		this.seen.late = this.seen.closed ? 'stale' : 'waiting';
		const work = fetch(`/late/${n}`).then(this.#late_landed.bind(this));
		void this.#turns[n]!.wait(work).then(this.#late_heard.bind(this));
		if (this.#turn_view() !== before) this.seen.late_took_turn = true;
	}

	/** The box as the turns see it: who holds the turn, and what waits in its queue. */
	box_view(): unknown {
		const box = this.#box as unknown as BoxInside;
		return {
			holder: this.#turns.indexOf(box._holder as Turn | null),
			queue: box._queue?.slice(box._head).map(this.#job_view.bind(this)) ?? null,
			waiting: box._waiting?.size ?? 0
		};
	}

	one_turn(): boolean {
		return !this.seen.two_turns && this.#running() <= 1;
	}

	in_order_posted(): boolean {
		return this.seen.started.every(this.#in_post_order.bind(this));
	}

	nothing_stuck(): boolean {
		return (
			this.seen.closed || this.#running() > 0 || !this.seen.pc.some(MailboxWorld.#queued_or_settled)
		);
	}

	settled_once_closed(): boolean {
		return (
			!this.seen.closed ||
			(!this.seen.pc.some(MailboxWorld.#out_of_turn) && this.seen.late !== 'waiting')
		);
	}

	throw_heard(): boolean {
		return !this.seen.thrown_lost && this.seen.said === this.seen.threw_queued;
	}

	ask_answered(): boolean {
		return this.seen.form.every(this.#ask_answered.bind(this));
	}

	dropped_never_runs(): boolean {
		return !this.seen.dropped_ran;
	}

	joins_at_the_back(): boolean {
		return !this.seen.cut_line;
	}

	late_takes_no_turn(): boolean {
		return !this.seen.late_took_turn;
	}

	all_heard(): boolean {
		return !this.seen.pc.some(MailboxWorld.#owed) && this.seen.late !== 'waiting';
	}

	resumed_behind_one(): boolean {
		return this.seen.resumed_behind;
	}

	/** The witnesses of `reaches` say what happened in this step only: kept, they would split every later state in two. */
	#new_step(): void {
		this.seen.resumed_behind = false;
	}

	#running(): number {
		return this.seen.pc.filter(MailboxWorld.#is_running).length;
	}

	#post(): void {
		const n = this.seen.pc.length;
		const form = pick(...this.#sizes.forms);
		this.seen.pc.push('new');
		this.seen.form.push(form);
		this.seen.answer.push('none');
		this.seen.ahead.push([]);
		this.#turns.push(null);
		this.seen.posted.push(n);
		const handler = this.#start.bind(this, n);
		if (form === 'ask')
			this.#box.ask(handler).then(this.#asked.bind(this, n), this.#ask_rejected.bind(this, n));
		else
			try {
				this.#box.post(handler);
				if (this.seen.pc[n] === 'threw') this.seen.thrown_lost = true;
			} catch (error) {
				if (!(error instanceof HandlerThrew) || this.seen.pc[n] !== 'threw')
					this.seen.thrown_lost = true;
			}
		if (this.seen.pc[n] === 'new') this.seen.pc[n] = this.seen.closed ? 'dropped' : 'queued';
	}

	#start(n: number, turn: Turn): Promise<unknown> {
		const s = this.seen;
		if (s.pc[n] === 'dropped') s.dropped_ran = true;
		if (this.#running() > 0) s.two_turns = true;
		const queued = s.pc[n] === 'queued';
		s.started.push(n);
		this.#turns[n] = turn;
		if (s.form[n] === 'throws') {
			s.pc[n] = 'threw';
			if (queued) s.threw_queued++;
			throw new HandlerThrew(`handler ${n} throws`);
		}
		s.pc[n] = 'running';
		return this.#body(n, turn);
	}

	async #body(n: number, turn: Turn): Promise<unknown> {
		for (;;) {
			const move = await (await fetch(`/move/${n}`)).text();
			if (move === 'end') {
				this.seen.pc[n] = 'done';
				return 'value';
			}
			if ((await this.#wait(n, turn)) === STALE) {
				this.seen.pc[n] = 'stale';
				return STALE;
			}
		}
	}

	async #wait(n: number, turn: Turn): Promise<unknown> {
		this.seen.pc[n] = 'waiting';
		this.seen.waits++;
		const got = await turn.wait(fetch(`/work/${n}`).then(this.#work_settled.bind(this, n)));
		if (got === STALE) return STALE;
		if (this.#running() > 0) this.seen.two_turns = true;
		if (this.seen.ahead[n]!.some(this.#still_queued.bind(this))) this.seen.cut_line = true;
		else if (this.seen.ahead[n]!.length > 0) this.seen.resumed_behind = true;
		this.seen.pc[n] = 'running';
		return got;
	}

	#work_settled(n: number, response: Response): Response {
		if (this.seen.pc[n] !== 'waiting') return response;
		this.seen.pc[n] = 'settled';
		this.seen.ahead[n] = this.seen.pc.flatMap(
			MailboxWorld.#if_queued_or_settled_but.bind(undefined, n)
		);
		return response;
	}

	#job_view(job: { held: unknown }): number {
		return job.held === null ? -1 : this.#turns.indexOf(job.held as Turn);
	}

	#still_queued(m: number): boolean {
		return this.seen.pc[m] === 'queued' || this.seen.pc[m] === 'settled';
	}

	#answer(request: NetRequest): string {
		if (!request.path.startsWith('/move/')) return 'done';
		return this.seen.waits < MAX_WAITS ? pick('end', 'wait') : 'end';
	}

	#asked(n: number, value: unknown): void {
		this.seen.answer[n] = value === STALE ? 'stale' : 'value';
	}

	#ask_rejected(n: number): void {
		this.seen.answer[n] = 'rejected';
	}

	/** The late work settles: the turn as it stands, to compare once the box heard it. */
	#late_landed(response: Response): Response {
		this.#before_late = this.#turn_view();
		return response;
	}

	#late_heard(value: unknown): void {
		this.seen.late = value === STALE ? 'stale' : 'value';
		if (this.#before_late !== null && this.#turn_view() !== this.#before_late)
			this.seen.late_took_turn = true;
		this.#before_late = null;
	}

	/** Who holds the turn and who is queued, as TLA's LateTakesNoTurn compares them. */
	#turn_view(): string {
		const view = this.box_view() as { holder: number; queue: unknown };
		return JSON.stringify([view.holder, view.queue]);
	}

	#said(): void {
		this.seen.said++;
	}

	#in_post_order(n: number, i: number): boolean {
		return i === 0 || this.seen.started[i - 1]! < n;
	}

	#ask_answered(form: Form, n: number): boolean {
		if (form !== 'ask') return true;
		const pc = this.seen.pc[n];
		const answer = this.seen.answer[n];
		if (pc === 'dropped' || pc === 'stale') return answer === 'stale';
		return pc !== 'done' || answer === 'value';
	}

	static #dropped_if_queued(this: void, pc: Pc): Pc {
		return pc === 'queued' ? 'dropped' : pc;
	}

	static #if_done(this: void, pc: Pc, n: number): number[] {
		return pc === 'done' ? [n] : [];
	}

	static #if_queued_or_settled_but(this: void, but: number, pc: Pc, n: number): number[] {
		return n !== but && (pc === 'queued' || pc === 'settled') ? [n] : [];
	}

	static #is_running(this: void, pc: Pc): boolean {
		return pc === 'running';
	}

	static #queued_or_settled(this: void, pc: Pc): boolean {
		return pc === 'queued' || pc === 'settled';
	}

	static #out_of_turn(this: void, pc: Pc): boolean {
		return pc === 'queued' || pc === 'waiting' || pc === 'settled';
	}

	static #owed(this: void, pc: Pc): boolean {
		return pc === 'queued' || pc === 'running' || pc === 'waiting' || pc === 'settled';
	}
}

/** The rules every size of run is held to. */
function rules(w: MailboxWorld): void {
	state(w.box_view.bind(w), 'box');
	always('one handler holds the turn at a time', w.one_turn.bind(w));
	always('handlers first run in the order they were posted', w.in_order_posted.bind(w));
	always('the turn is never free while a handler is queued', w.nothing_stuck.bind(w));
	always(
		'once the owner closed, no wait or queued handler is left out',
		w.settled_once_closed.bind(w)
	);
	always(
		'a handler that throws at once throws to its poster; a queued one is reported once',
		w.throw_heard.bind(w)
	);
	always(
		'an ask is answered its value once done, STALE once dropped or stale',
		w.ask_answered.bind(w)
	);
	always('a handler dropped by the close never runs', w.dropped_never_runs.bind(w));
	always(
		'a handler whose wait settled gets its turn back after the handlers queued before it',
		w.joins_at_the_back.bind(w)
	);
	always('a wait from a handler that ended takes no turn', w.late_takes_no_turn.bind(w));
	eventually('every handler posted is done, dropped, stale or thrown', w.all_heard.bind(w));
}

function two_handlers(): void {
	const w = new MailboxWorld(TWO);
	can('the app posts the next handler', w.post.bind(w));
	can('the owner closes', w.close.bind(w));
	can('a handler that ended waits again', w.late.bind(w));
	rules(w);
	notChecked(
		'a handler that fails after it began, and its ask rejecting (MailboxWaits)',
		'box.wait from outside any turn, and a second wait of a handler already waiting',
		'a handler posting from its own turn: an app post while the turn is held takes the same path',
		`more than ${TWO.handlers} handlers with asks and the close (the model of three has neither), or more than ${MAX_WAITS} wait in one run`
	);
}

function three_handlers(): void {
	const w = new MailboxWorld(THREE);
	can('the app posts the next handler', w.post.bind(w));
	can('a handler that ended waits again', w.late.bind(w));
	rules(w);
	reaches(
		'a handler gets its turn back behind a handler queued before its wait settled',
		w.resumed_behind_one.bind(w)
	);
	notChecked(
		'asks and the close: the model of two handlers has them',
		`more than ${THREE.handlers} handlers, or more than ${MAX_WAITS} wait in one run`
	);
}

model('mailbox', { steps: 9 }, two_handlers);
model('mailbox: three handlers', { steps: 9 }, three_handlers);
