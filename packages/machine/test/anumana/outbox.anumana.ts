/**
 * Outbox (internal/formal/designs/Outbox.tla, promises/OutboxPromise.tla) on the real `outbox()`,
 * in order and not, sending by `fetch` to a receiver that applies an id once and drops a second
 * copy. A try fails, or is applied with its reply lost; the policy gives two tries and a deadline of
 * 1 s. The user puts an item, or puts it again while its send is out, in every order.
 */
import {
	always,
	can,
	clock,
	eventually,
	model,
	net,
	notChecked,
	pick,
	random,
	reaches,
	setting,
	settled,
	state
} from 'anumana';
import type { NetFailure, NetRequest } from 'anumana';
import { outbox, type Outbox } from '../../src/outbox.ts';
import { policy } from '../../src/policy.ts';

/** Of one send, in ms. */
const DEADLINE = 1000;
const ATTEMPTS = 2;
/** The most failures in one run: two items with two tries each could have four. */
const FAILURES = 2;
const RETRIES = 'waits between tries, and all else the design of the retries says (OutboxRetries)';

type Id = 'a' | 'b' | 'c';
type Answer = 'out' | 'true' | 'false';

/** An item: the outbox names it by its id. */
class Item {
	readonly id: Id;

	constructor(id: Id) {
		this.id = id;
	}
}

/** The real outbox, its receiver, and everything each did. */
class OutboxWorld {
	readonly #ids: readonly [Id, ...Id[]];
	#box: Outbox<Item>;
	/** When the first try of each item began. */
	#began: Partial<Record<Id, number>> = {};
	seen = state({
		in_order: false,
		/** The receiver: how often it applied each id, and whether it dropped a second copy. */
		applied: {} as Partial<Record<Id, number>>,
		dropped: false,
		/** What each `put()` of an item answered. A second one joins the first. */
		puts: {} as Partial<Record<Id, Answer[]>>,
		put_order: [] as Id[],
		/** The items in the order of their first try. */
		started: [] as Id[],
		tries: {} as Partial<Record<Id, number>>,
		/** The items with a try that has not ended. */
		sending: [] as Id[],
		/** The items whose deadline came. */
		late: [] as Id[],
		gave_up: {} as Partial<Record<Id, number>>,
		printed: 0
	});

	constructor(ids: readonly [Id, ...Id[]], in_order: boolean, failures: readonly NetFailure[]) {
		this.#ids = ids;
		this.seen.in_order = in_order;
		net.serve(this.#receive.bind(this), { disable: ['late bodies'], failures });
		console.error = this.#printed.bind(this);
		console.warn = this.#printed.bind(this);
		this.#box = outbox<Item>({
			name: 'model',
			id: OutboxWorld.#id,
			inOrder: in_order,
			retry: policy({ attempts: ATTEMPTS, backoff: 0, jitter: 0, deadline: DEADLINE }),
			giveUp: this.#give_up.bind(this),
			send: this.#send.bind(this)
		});
	}

	/** Puts an item, or puts it a second time while its send is out. */
	put(): void {
		const open = this.#ids.filter(this.#may_put.bind(this));
		if (open.length === 0) return;
		const id = pick(...(open as [Id, ...Id[]]));
		const puts = (this.seen.puts[id] ??= []);
		if (puts.push('out') === 1) this.seen.put_order.push(id);
		void this.#box.put(new Item(id)).then(this.#answered.bind(this, puts, puts.length - 1));
	}

	all_answered(): boolean {
		return !Object.values(this.seen.puts).flat().includes('out');
	}

	true_means_applied(): boolean {
		return this.#put_ids().every(this.#applied_if_true.bind(this));
	}

	applied_once(): boolean {
		return Object.values(this.seen.applied).every(OutboxWorld.#is_one);
	}

	in_put_order(): boolean {
		return !this.seen.in_order || this.seen.started.every(this.#as_put.bind(this));
	}

	one_at_a_time(): boolean {
		return !this.seen.in_order || this.seen.sending.length <= 1;
	}

	starts_at_once(): boolean {
		return this.seen.in_order || this.seen.started.length === this.seen.put_order.length;
	}

	one_send_per_item(): boolean {
		const sending = this.seen.sending;
		return (
			new Set(sending).size === sending.length &&
			Object.values(this.seen.tries).every(OutboxWorld.#within_attempts)
		);
	}

	sending_without_gap(): boolean {
		return (Object.keys(this.seen.tries) as Id[]).every(this.#sending_while_out.bind(this));
	}

	given_up_had_every_try(): boolean {
		return this.#put_ids().every(this.#every_try_if_given_up.bind(this));
	}

	puts_agree(): boolean {
		return Object.values(this.seen.puts).every(OutboxWorld.#one_answer);
	}

	/** It sees only deadlines that abort a try: a deadline that does nothing breaks
	 *  `one_timer_per_send` instead. */
	late_given_up(): boolean {
		return this.seen.late.every(this.#all_false.bind(this));
	}

	given_up_once(): boolean {
		return this.#put_ids().every(this.#heard_once_if_false.bind(this));
	}

	prints_nothing(): boolean {
		return this.seen.printed === 0;
	}

	one_timer_per_send(): boolean {
		return clock.timers.length === this.seen.sending.length;
	}

	deadline_from_first_try(): boolean {
		return clock.timers.every(this.#set_once_per_item.bind(this));
	}

	deadline_on_a_try(): boolean {
		return this.seen.late.length > 0;
	}

	applied_reply_lost(): boolean {
		return this.seen.puts.a?.[0] === 'true' && this.seen.dropped;
	}

	/** Not put yet, or put once and still out. */
	#may_put(id: Id): boolean {
		const puts = this.seen.puts[id];
		return puts === undefined || (puts.length === 1 && puts[0] === 'out');
	}

	#put_ids(): Id[] {
		return Object.keys(this.seen.puts) as Id[];
	}

	#applied_if_true(id: Id): boolean {
		return !this.seen.puts[id]?.includes('true') || (this.seen.applied[id] ?? 0) > 0;
	}

	#as_put(id: Id, i: number): boolean {
		return id === this.seen.put_order[i];
	}

	#sending_while_out(id: Id): boolean {
		return this.seen.sending.includes(id) === (this.seen.puts[id]?.[0] === 'out');
	}

	#every_try_if_given_up(id: Id): boolean {
		return (
			this.seen.puts[id]?.[0] !== 'false' ||
			this.seen.late.includes(id) ||
			this.seen.tries[id] === ATTEMPTS
		);
	}

	#all_false(id: Id): boolean {
		return this.seen.puts[id]?.every(OutboxWorld.#is_false) === true;
	}

	#heard_once_if_false(id: Id): boolean {
		return (this.seen.gave_up[id] ?? 0) === (this.seen.puts[id]?.[0] === 'false' ? 1 : 0);
	}

	/** A timer that starts again is another one. No time passes between two tries, so nothing else shows it. */
	#set_once_per_item(timer: { readonly id: number }): boolean {
		return timer.id <= this.seen.started.length;
	}

	#receive(request: NetRequest): string {
		const id = request.body as Id;
		if (id in this.seen.applied) {
			this.seen.dropped = true;
			return 'dropped';
		}
		this.seen.applied[id] = (this.seen.applied[id] ?? 0) + 1;
		return 'applied';
	}

	async #send(item: Item, signal: AbortSignal): Promise<void> {
		const id = item.id;
		const s = this.seen;
		if (s.tries[id] === undefined) {
			s.started.push(id);
			this.#began[id] = performance.now();
		}
		s.tries[id] = Math.min((s.tries[id] ?? 0) + 1, ATTEMPTS + 1);
		s.sending.push(id);
		const late = this.#late.bind(this, id);
		signal.addEventListener('abort', late);
		try {
			const answer = await fetch('/apply', { method: 'POST', body: id, signal });
			if (!answer.ok) throw new Error(`status ${answer.status}`);
		} catch (error) {
			this.#maybe_late(id);
			throw error;
		} finally {
			signal.removeEventListener('abort', late);
			s.sending.splice(s.sending.indexOf(id), 1);
		}
	}

	/** The time is up, but another timer of the same moment went off first: the clock gives the
	 *  earliest time it can be, so this is never too early, and no rule may need it to be exact. */
	#maybe_late(id: Id): void {
		const up = performance.now() - (this.#began[id] ?? 0) >= DEADLINE;
		if (up && !this.seen.late.includes(id)) this.#late(id);
	}

	#late(id: Id): void {
		this.seen.late.push(id);
	}

	#give_up(item: Item): void {
		this.seen.gave_up[item.id] = (this.seen.gave_up[item.id] ?? 0) + 1;
	}

	#answered(puts: Answer[], i: number, done: boolean): void {
		puts[i] = done ? 'true' : 'false';
	}

	#printed(): void {
		this.seen.printed++;
	}

	static #id(this: void, item: Item): Id {
		return item.id;
	}

	static #is_one(this: void, n: number | undefined): boolean {
		return n === 1;
	}

	static #within_attempts(this: void, n: number | undefined): boolean {
		return (n ?? 0) <= ATTEMPTS;
	}

	static #one_answer(this: void, puts: Answer[] | undefined): boolean {
		return new Set(puts).size === 1;
	}

	static #is_false(this: void, answer: Answer): boolean {
		return answer === 'false';
	}
}

/** Everything that can happen to two items. No run reaches the limit on steps. */
function two_items(in_order: boolean): void {
	random(0);
	const w = new OutboxWorld(['a', 'b'], in_order, ['fails', 'responseLost']);
	can('an item is put', w.put.bind(w));
	settled('once idle, every put has its answer', w.all_answered.bind(w));
	always('a put that answers true was applied', w.true_means_applied.bind(w));
	always('the receiver applies an item once', w.applied_once.bind(w));
	if (in_order) {
		always('in order: sends start in the order of their puts', w.in_put_order.bind(w));
		always('in order: one send at a time', w.one_at_a_time.bind(w));
	} else always('not in order: every send starts in its put', w.starts_at_once.bind(w));
	always(
		'one send per item, with no more tries than the policy allows',
		w.one_send_per_item.bind(w)
	);
	always(
		'an item is being sent from its first try until its answer, without a gap',
		w.sending_without_gap.bind(w)
	);
	always(
		'an item that is given up before its deadline had every try',
		w.given_up_had_every_try.bind(w)
	);
	always('both puts of an item get the same answer', w.puts_agree.bind(w));
	always('a send whose deadline came is given up', w.late_given_up.bind(w));
	always('giveUp hears an item once, and only when its put answers false', w.given_up_once.bind(w));
	always('the outbox prints nothing', w.prints_nothing.bind(w));
	always(
		'one deadline timer for each send that is out, and no other timer',
		w.one_timer_per_send.bind(w)
	);
	always(
		'a deadline counts from the first try: an item sets one timer in all',
		w.deadline_from_first_try.bind(w)
	);
	eventually('every put gets its answer', w.all_answered.bind(w));
	reaches('a deadline comes while a try is out', w.deadline_on_a_try.bind(w));
	reaches(
		'an item is applied, its reply is lost, and the second try is dropped',
		w.applied_reply_lost.bind(w)
	);
	notChecked(
		'three items: the model of three has them, for the order of sends only and without failures',
		`more than ${FAILURES} failures in one run`,
		"that the outbox itself applies an item once: only a change to this model's own receiver breaks that rule",
		'the order of sends with two items: its planted bug needs three',
		'a waitUntil, a giveUp that puts or throws, and a put after a send ended',
		RETRIES
	);
}

/** Two items sent in the order of their puts, one at a time. */
function two_in_order(): void {
	two_items(true);
}

/** Two items sent at once. */
function two_at_once(): void {
	two_items(false);
}

/** Three items without failures: with two, there is only one next in line. */
function three_items(): void {
	random(0);
	const w = new OutboxWorld(['a', 'b', 'c'], setting('in order', [true, false]), []);
	can('an item is put', w.put.bind(w));
	always('in order: sends start in the order of their puts', w.in_put_order.bind(w));
	notChecked('everything but the order in which sends start', 'failures', RETRIES);
}

model('outbox: in order', { steps: 14, failures: FAILURES }, two_in_order);
model('outbox: at once', { steps: 14, failures: FAILURES }, two_at_once);
model('outbox: three items', { steps: 5 }, three_items);
