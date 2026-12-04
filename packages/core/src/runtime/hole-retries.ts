import { backoffAfter, clock, random, retryBudget } from '@ogygia/machine';
import type { Life, Policy, RetryBudget } from '@ogygia/machine';

type Waiter = { readonly together: boolean; readonly go: (go: boolean) => void };

/** What a page's holes ask of its retries ({@link HoleRetries}). */
export interface PageRetries {
	tried(): void;
	wait(together: boolean, at_least: number, signal: AbortSignal): Promise<boolean>;
	answered(): void;
}

/**
 * THE RETRIES OF A PAGE'S HOLES (#2371): one per page visit (./session.ts `PageVisit.retries`).
 * A hole whose try failed does not ask again on its own timer: it waits here, with every other
 * hole of the page that failed meanwhile. One wait (its policy's backoff, spread at random, and at
 * least what a 429 asked for) and one try go for them all: every hole that rides a batch (one
 * request per batch), else the hole that failed first. The first answer any hole gets lets every
 * waiting hole ask at once: the server is back. A wait whose try the page's budget (the policy's
 * `budget`) or the policy's tries refuse gives every waiting hole up. So ten holes in a blip all
 * fill, and ten failing for good send twelve requests, not thirty.
 */
export class HoleRetries implements PageRetries {
	readonly #rule: Policy;
	readonly #life: Life;
	readonly #budget: RetryBudget;
	#waiting: Waiter[] = [];
	#timer: Life | null = null;
	#due = 0;
	#tries = 0;
	#asked = 0;

	constructor(rule: Policy, life: Life) {
		this.#rule = rule;
		this.#life = life;
		this.#budget = retryBudget(rule);
		life.defer(() => this.#release(true));
	}

	/** A hole's first ask went out: it adds to the budget the page's retries draw on. */
	tried(): void {
		this.#budget.tried();
	}

	/**
	 * A hole's try failed and its policy gives it another: true once it may ask (its try, or the
	 * server answered another hole), false once the page gives it up. `together`: it rides a batch.
	 * `at_least`: ms the server asked it to wait (a 429's `Retry-After`), 0 for none. `signal`
	 * aborts once the hole stops waiting (an answer came another way, it left the page): it leaves
	 * the wait, so the page's try never goes to a hole that will not ask. The page ending lets it
	 * ask: the next page's retries are its own.
	 */
	wait(together: boolean, at_least: number, signal: AbortSignal): Promise<boolean> {
		return new Promise<boolean>((go) => {
			if (signal.aborted) return go(false);
			const waiter: Waiter = { together, go };
			this.#waiting.push(waiter);
			signal.addEventListener('abort', () => this.#leave(waiter), { once: true });
			if (this.#timer === null || clock.mono() + at_least > this.#due) this.#arm(at_least);
		});
	}

	#leave(waiter: Waiter): void {
		const at = this.#waiting.indexOf(waiter);
		if (at === -1) return;
		this.#waiting.splice(at, 1);
		waiter.go(false);
	}

	/** A hole's try got its answer: every hole waiting asks now. */
	answered(): void {
		if (this.#timer !== null) this.#release(true);
	}

	#arm(at_least: number): void {
		this.#timer?.close();
		if (at_least > this.#asked) this.#asked = at_least;
		const asked = this.#asked;
		const spread = asked * (1 + this.#rule.jitter * random.float());
		const wait = Math.max(backoffAfter(this.#rule, this.#tries + 1), Math.round(spread));
		const timer = (this.#timer = this.#life.child());
		this.#due = clock.mono() + wait;
		timer.later(() => this.#fire(), wait);
	}

	#fire(): void {
		const waiting = this.#waiting;
		if (waiting.length === 0) return this.#release(true);
		if (this.#tries + 1 >= this.#rule.attempts || !this.#budget.retry())
			return this.#release(false);
		this.#tries++;
		this.#asked = 0;
		const batch = waiting.filter((w) => w.together);
		const going = batch.length > 0 ? batch : waiting.slice(0, 1);
		this.#waiting = waiting.filter((w) => !going.includes(w));
		this.#arm(0);
		for (const w of going) w.go(true);
	}

	#release(go: boolean): void {
		const waiting = this.#waiting;
		this.#timer?.close();
		this.#timer = null;
		this.#waiting = [];
		this.#tries = 0;
		this.#asked = 0;
		for (const w of waiting) w.go(go);
	}
}
