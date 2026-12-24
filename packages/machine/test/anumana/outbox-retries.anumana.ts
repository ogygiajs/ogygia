/**
 * OutboxRetries (was internal/formal/designs/OutboxRetries.tla) on the real `outbox()`: items a
 * and b, each its own id, two tries 10 ms apart and a 15 ms deadline, in order or not (a setting).
 * A failed try with a try left waits before the next; a wait that would end past the deadline is
 * given up at once; the deadline aborts a try still out. A put of an id still out joins its send;
 * once it ended, a later put is a new send. `waitUntil` holds each put's work until its send ends.
 * The receiver's answers are deferreds of the model's own, settled by its `answers`.
 */
import {
	any,
	call,
	defineModel,
	defineSpec,
	end,
	me,
	need,
	now,
	race,
	sleep,
	spawn,
	wait,
	type CallHandle
} from 'anumana';
import { outbox, type Outbox } from '../../src/outbox.ts';
import { policy } from '../../src/policy.ts';

type Item = 'a' | 'b';
const WAIT_MS = 10;
const DEADLINE_MS = 15;

interface Deferred {
	ok: (value: unknown) => void;
	no: (error: Error) => void;
}

/** The receiver: each try waits for the model's answer. */
class Receiver {
	tries: Partial<Record<Item, Deferred>> = {};

	send = (item: Item): Promise<unknown> => new Promise((ok, no) => (this.tries[item] = { ok, no }));
}

/** The work handed to `waitUntil`, and how much of it is still out. */
class Platform {
	out = 0;

	wait_until = (work: Promise<unknown>): void => {
		this.out++;
		void work.then(this.#done);
	};

	#done = (): void => {
		this.out--;
	};
}

/** The real outbox, its receiver and its platform. */
class Sends {
	#receiver = new Receiver();
	#platform = new Platform();
	#box: Outbox<Item>;

	constructor(in_order: boolean, give_up: (item: Item, error: unknown) => void) {
		this.#box = outbox<Item>({
			send: this.#receiver.send,
			id: Sends.#id,
			retry: policy({ attempts: 2, backoff: [WAIT_MS], jitter: 0, deadline: DEADLINE_MS }),
			inOrder: in_order,
			giveUp: give_up,
			waitUntil: this.#platform.wait_until
		});
	}

	put(item: Item): Promise<boolean> {
		return this.#box.put(item);
	}

	/** The receiver answers the try out for `item`: it applied it, or it did not. */
	answers(item: Item, how: 'applied' | 'fails'): void {
		const t = this.#receiver.tries[item];
		if (t === undefined) throw new Error(`no try of ${item} is out`);
		delete this.#receiver.tries[item];
		if (how === 'applied') t.ok(undefined);
		else t.no(new Error('not applied'));
	}

	/** The puts' work `waitUntil` still holds. */
	held(): number {
		return this.#platform.out;
	}

	static #id(this: void, item: Item): string {
		return item;
	}
}

interface Send {
	ph: 'line' | 'trying' | 'waiting';
	tries: number;
	/** The receiver's answer to the try out, once it came. */
	answer: 'applied' | 'fails' | null;
	puts: CallHandle[];
}

interface S {
	in_order: boolean;
	sends: Partial<Record<Item, Send>>;
	line: Item[];
}

const out = (s: S): Item[] =>
	(['a', 'b'] as const).filter((i) => s.sends[i] !== undefined && s.sends[i]!.ph !== 'line');

/** The send of `i` ended: every put of it hears how. With `inOrder`, the next in line starts. */
function ended(s: S, i: Item, done: boolean): void {
	const send = s.sends[i]!;
	delete s.sends[i];
	if (!done) call('giveUp', i, any);
	for (const p of send.puts) end(p, done);
	if (!s.in_order) return;
	const next = s.line.shift();
	if (next !== undefined) start(s, next);
}

function start(s: S, i: Item): void {
	s.sends[i]!.ph = 'trying';
	spawn(deliver(s, i), 'send');
}

/** One send: its tries race its deadline. A failed try with a try left waits, unless the wait
 *  would end past the deadline. */
function* deliver(s: S, i: Item) {
	const t0 = now();
	const send = s.sends[i]!;
	const r = yield race({
		tries: function* () {
			for (let n = 1; ; n++) {
				send.ph = 'trying';
				send.tries = n;
				send.answer = null;
				yield wait('try', () => send.answer !== null);
				if (send.answer === 'applied') return true;
				if (n >= 2 || now() - t0 + WAIT_MS >= DEADLINE_MS) return false;
				send.ph = 'waiting';
				yield sleep(WAIT_MS, 'between');
			}
		},
		late: sleep(DEADLINE_MS, 'deadline')
	});
	ended(s, i, 'tries' in r ? r.tries === true : false);
}

export const OutboxRetriesSpec = defineSpec({
	of: Sends,
	settings: { in_order: [false, true] },
	state: (settings): S => ({ in_order: settings['in_order'] === true, sends: {}, line: [] }),
	outside: { giveUp: { returns: [undefined] } },
	actions: {
		held: (s) => (['a', 'b'] as const).reduce((n, i) => n + (s.sends[i]?.puts.length ?? 0), 0),
		*put(s, i: Item) {
			const send = s.sends[i];
			if (send !== undefined) send.puts.push(me());
			else {
				s.sends[i] = { ph: 'line', tries: 0, answer: null, puts: [me()] };
				if (!s.in_order || (s.line.length === 0 && out(s).length === 0)) start(s, i);
				else s.line.push(i);
			}
			yield wait('put');
			return undefined;
		},
		answers(s, i: Item, how: 'applied' | 'fails') {
			const send = s.sends[i];
			need(send !== undefined && send.ph === 'trying' && send.answer === null);
			send!.answer = how;
		}
	},
	owed: {
		answers: (s) => out(s).some((i) => s.sends[i]!.ph === 'trying' && s.sends[i]!.answer === null)
	}
});

export default defineModel({
	spec: OutboxRetriesSpec,
	create: (ctx, settings) =>
		new Sends(
			settings['in_order'] === true,
			ctx.outside('giveUp') as (item: Item, error: unknown) => void
		),
	random: { values: [0.5] },
	limits: { steps: 7, each: { put: 3 } }
});
