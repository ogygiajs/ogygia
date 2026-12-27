/**
 * Policy (internal/formal/designs/Policy.tla, promises/PolicyPromise.tla) on the real
 * `under_policy()` under a real `policy()`: four tries, waits of 0 then 2 s (the last repeating),
 * no jitter, a deadline of 7 s. Each try is held until the app answers or fails it, a second may
 * pass while one is out, and the caller's signal may abort at any time, in every order.
 */
import { always, can, eventually, model, notChecked, pick, random, reaches, state } from 'anumana';
import { policy, under_policy } from '../../src/policy.ts';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';

const ATTEMPTS = 4;
/** The wait before the second try, then before every later one. */
const WAITS = [0, 2000] as const;
const DEADLINE = 7000;
/** How much time may pass at once while a try is out: a second, or three. */
const TICKS = [1000, 3000] as const;

type Answer = 'none' | 'value' | 'error' | 'timeout' | 'stale' | 'other';

/** A try's failure, naming the try. */
class TryFailed extends Error {
	readonly n: number;

	constructor(n: number) {
		super(`try ${n} fails`);
		this.n = n;
	}
}

/** One try the app holds: it answers or fails when the app says. */
class Try {
	readonly n: number;
	readonly resolve: (value: string) => void;
	readonly reject: (error: unknown) => void;

	constructor(n: number, resolve: (value: string) => void, reject: (error: unknown) => void) {
		this.n = n;
		this.resolve = resolve;
		this.reject = reject;
	}
}

/** The wait the policy holds after try `n` failed. */
function wait_after(n: number): number {
	return WAITS[Math.min(n, WAITS.length) - 1]!;
}

/** A real run under a real policy, the app's tries, and what the run gave. */
class PolicyWorld {
	#caller = new AbortController();
	/** Owns the model's own timers: the seconds that pass while a try is out. */
	#owner: Scope = scope();
	#try: Try | null = null;
	seen = state({
		tries: 0,
		phase: 'trying' as 'trying' | 'waiting' | 'done',
		/** When the last try failed, and when the wait after it ends. */
		failed_at: 0,
		due: 0,
		ticking: false,
		left: false,
		answer: 'none' as Answer,
		answered_at: 0,
		/** What the run owes at once after this step's failure, if anything. */
		owed: 'none' as Answer,
		aborted: [] as boolean[],
		wrong_wait: false,
		started_late: false,
		wait_overran: false,
		/** In this step, the deadline came while a try was out. */
		deadline_on_try: false,
		/** In this step, a wait that would pass the deadline ended the run out of time at once. */
		out_early: false
	});

	constructor() {
		under_policy(
			policy({ attempts: ATTEMPTS, backoff: [...WAITS], jitter: 0, deadline: DEADLINE }),
			this.#work.bind(this),
			this.#caller.signal
		).then(this.#answered.bind(this), this.#threw.bind(this));
	}

	answers(): void {
		this.#new_step();
		const t = this.#try;
		if (t === null || this.seen.phase !== 'trying') return;
		this.#try = null;
		t.resolve('answer');
	}

	fails(): void {
		this.#new_step();
		const t = this.#try;
		if (t === null || this.seen.phase !== 'trying') return;
		this.#try = null;
		const now = performance.now();
		const wait = wait_after(t.n);
		this.seen.failed_at = now;
		if (t.n >= ATTEMPTS) this.seen.owed = 'error';
		else if (now + wait >= DEADLINE) this.seen.owed = 'timeout';
		else if (wait > 0) {
			this.seen.phase = 'waiting';
			this.seen.due = now + wait;
		}
		t.reject(new TryFailed(t.n));
	}

	tick(): void {
		this.#new_step();
		if (this.seen.phase !== 'trying' || this.seen.ticking) return;
		const fits = TICKS.filter(PolicyWorld.#before_deadline.bind(undefined, performance.now()));
		if (fits.length === 0) return;
		const ms = pick(...(fits as [number, ...number[]]));
		this.seen.ticking = true;
		this.#owner.timeout(this.#ticked.bind(this), ms);
	}

	leave(): void {
		this.#new_step();
		if (this.seen.answer !== 'none' || this.seen.left) return;
		this.seen.left = true;
		this.#caller.abort();
	}

	tries_capped(): boolean {
		return this.seen.tries <= ATTEMPTS;
	}

	waits_its_wait(): boolean {
		return !this.seen.wrong_wait;
	}

	none_after_deadline(): boolean {
		return !this.seen.started_late;
	}

	ended_tries_aborted(): boolean {
		return this.seen.answer === 'none' || this.seen.aborted.every(Boolean);
	}

	value_in_time(): boolean {
		return this.seen.answer !== 'value' || this.seen.answered_at < DEADLINE;
	}

	left_is_stale(): boolean {
		return !this.seen.left || this.seen.answer === 'stale';
	}

	answers_at_once(): boolean {
		return this.seen.owed === 'none' || this.seen.answer === this.seen.owed;
	}

	/** Each answer only when its cause holds, as TLA's Answers says. */
	answers_its_cause(): boolean {
		const s = this.seen;
		switch (s.answer) {
			case 'other':
				return false;
			case 'error':
				return s.tries === ATTEMPTS;
			case 'stale':
				return s.left;
			case 'timeout':
				return s.answered_at >= DEADLINE || s.owed === 'timeout';
			default:
				return true;
		}
	}

	wait_ends_on_time(): boolean {
		return !this.seen.wait_overran;
	}

	answered(): boolean {
		return this.seen.answer !== 'none';
	}

	deadline_on_a_try(): boolean {
		return this.seen.deadline_on_try;
	}

	out_of_time_early(): boolean {
		return this.seen.out_early;
	}

	/** The witnesses of `reaches` say what happened in this step only: kept, they would split every later state in two. */
	#new_step(): void {
		this.seen.deadline_on_try = false;
		this.seen.out_early = false;
	}

	#work(signal: AbortSignal): Promise<string> {
		const n = ++this.seen.tries;
		const now = performance.now();
		if (n > 1 && now - this.seen.failed_at !== wait_after(n - 1)) this.seen.wrong_wait = true;
		if (now >= DEADLINE) this.seen.started_late = true;
		this.seen.phase = 'trying';
		this.seen.due = 0;
		this.seen.aborted.push(false);
		signal.addEventListener('abort', this.#aborted.bind(this, n - 1));
		return new Promise(this.#hold.bind(this, n));
	}

	#hold(n: number, resolve: (value: string) => void, reject: (error: unknown) => void): void {
		this.#try = new Try(n, resolve, reject);
	}

	#aborted(i: number): void {
		this.seen.aborted[i] = true;
	}

	#ticked(): void {
		this.#new_step();
		this.seen.ticking = false;
	}

	static #before_deadline(this: void, now: number, ms: number): boolean {
		return now + ms < DEADLINE;
	}

	#answered(value: unknown): void {
		this.#end(value === STALE ? 'stale' : value === 'answer' ? 'value' : 'other');
	}

	#threw(error: unknown): void {
		if (error instanceof TryFailed) this.#end(error.n === this.seen.tries ? 'error' : 'other');
		else if (error instanceof DOMException && error.name === 'TimeoutError') this.#end('timeout');
		else this.#end('other');
	}

	#end(answer: Answer): void {
		const now = performance.now();
		if (answer === 'timeout' && this.seen.phase === 'waiting' && this.seen.due < now)
			this.seen.wait_overran = true;
		if (answer === 'timeout' && this.seen.phase === 'trying' && this.#try !== null)
			this.seen.deadline_on_try = true;
		if (answer === 'timeout' && this.seen.owed === 'timeout') this.seen.out_early = true;
		this.seen.answer = answer;
		this.seen.answered_at = now;
		this.seen.phase = 'done';
		this.#owner.close();
	}
}

function setup(): void {
	random(0);
	const w = new PolicyWorld();
	can('the try out answers', w.answers.bind(w));
	can('the try out fails', w.fails.bind(w));
	can('time passes while a try is out', w.tick.bind(w));
	can("the caller's signal aborts", w.leave.bind(w));
	always('no more tries than attempts', w.tries_capped.bind(w));
	always(
		"each try after a failure waits the list's wait for it (the last one repeats)",
		w.waits_its_wait.bind(w)
	);
	always('no try starts at or after the deadline', w.none_after_deadline.bind(w));
	always('once the run answered, every try’s signal is aborted', w.ended_tries_aborted.bind(w));
	always('a try’s answer is the run’s only before the deadline', w.value_in_time.bind(w));
	always("after the caller's abort, the run answers STALE at once", w.left_is_stale.bind(w));
	always(
		"the last try's failure answers its error at once, and a wait that would pass the deadline a TimeoutError at once",
		w.answers_at_once.bind(w)
	);
	always(
		"the run answers the last try's error only after every try, STALE only once the caller left, a TimeoutError only once out of time, and nothing else but the try's value",
		w.answers_its_cause.bind(w)
	);
	always('the deadline never finds a wait past its time', w.wait_ends_on_time.bind(w));
	eventually('the run answers', w.answered.bind(w));
	reaches('the deadline comes while a try is out', w.deadline_on_a_try.bind(w));
	reaches(
		'a wait that would pass the deadline ends the run out of time at once',
		w.out_of_time_early.bind(w)
	);
	notChecked(
		'jitter, a backoff that doubles, and a retry budget (retryBudget)',
		'work that throws before it returns a promise, and a caller signal aborted before the run',
		'time passing during a wait: only while a try is out, a second or three at a time'
	);
}

model('policy', { steps: 8 }, setup);
