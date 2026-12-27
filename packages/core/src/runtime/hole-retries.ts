import { backoffAfter, graph, random, retryBudget } from '@ogygia/machine';
import type { Life, MachineGraph, Policy, RetryBudget, Spent } from '@ogygia/machine';
import { bug } from 'anumana/code';
import { stream } from '../policies.ts';

const roll = (max: number): number => (max > 0 ? random.float() : 0);

type Waiter = {
	readonly hole: object;
	readonly together: boolean;
	readonly at_least: number;
	readonly go: (go: boolean) => void;
};

const page_retry = $machine<{
	calm: {};
	waiting: { tries: number; asked: number };
	trying: { tries: number; going: Set<object>; failed: Set<object>; spent: Spent };
}>()({
	name: 'page-retry',
	initial: 'calm',
	steps: {
		calm: ['waiting'],
		waiting: ['waiting', 'trying', 'calm'],
		trying: ['waiting', 'calm']
	}
});

/** The page's retry machine as data (test/machine-steps.test.ts holds each step to where it is
 *  taken). */
export function page_retry_graph(): MachineGraph {
	return graph(page_retry);
}

/** What a page's holes ask of its retries ({@link HoleRetries}). */
export interface PageRetries {
	tried(): void;
	wait(hole: object, together: boolean, at_least: number, signal: AbortSignal): Promise<boolean>;
	answered(hole: object): void;
	failed(hole: object): void;
	left(hole: object): void;
}

/**
 * THE RETRIES OF A PAGE'S HOLES (#2371): one per page visit, made by its first hole ask
 * (./session.ts `PageVisit.retries`). A hole whose try failed does not ask again on its own timer:
 * it waits here with the page's other failed holes, and the page tries for them all.
 *
 * `calm`: no try is due. `waiting`: the page's next try is due after its backoff (spread at random,
 * and at least what a 429 asked for). `trying`: the try is out, with every waiting hole that rides a
 * batch (one request), else the hole that began to wait first; the rest wait for its answer,
 * however long it takes, up to the time the server may take for one region (`stream`), after which
 * it counts as failed. Its answer lets every waiting hole ask, each after a short random delay; its failure sets
 * the next wait. A try whose holes send nothing for it (they wait to be seen or clicked, they left
 * the page) is handed back, not spent, and the next waiting hole is tried at once. A try the policy's tries or the page's budget (the policy's `budget`) refuse gives
 * every waiting hole up. So ten holes in a blip all fill, however slow the server is to come back,
 * and ten failing for good send twelve requests, not thirty.
 */
export class HoleRetries implements PageRetries {
	readonly #rule: Policy;
	readonly #life: Life;
	readonly #budget: RetryBudget;
	readonly #phase = $machine.$run(page_retry);
	#waiting: Waiter[] = [];

	constructor(rule: Policy, life: Life) {
		this.#rule = rule;
		this.#life = life;
		this.#budget = retryBudget(rule);
		life.defer(() => this.#phase.stop());
	}

	/** A hole's first ask went out: it adds to the budget the page's retries draw on. */
	tried(): void {
		this.#budget.tried();
	}

	/**
	 * A hole whose try failed waits for the page's next try: true once it may ask (the page's try,
	 * an answer to it, or the page ended: the next page's retries are its own), false once the page
	 * gives it up. `together`: it rides a batch. `at_least`: ms the server asked it to wait (a 429's
	 * `Retry-After`), 0 for none. `signal` aborts once the hole stops waiting (an answer came another
	 * way, it left the page): it leaves the wait, so the page's try never goes to a hole that will
	 * not ask.
	 */
	async wait(
		hole: object,
		together: boolean,
		at_least: number,
		signal: AbortSignal
	): Promise<boolean> {
		const go = $await(
			this.#life.task(
				() =>
					new Promise<boolean>((go) => {
						if (signal.aborted) return go(false);
						const waiter: Waiter = { hole, together, at_least, go };
						this.#waiting.push(waiter);
						signal.addEventListener(
							'abort',
							() => {
								this.#waiting = this.#waiting.filter((w) => w !== waiter);
								go(false);
							},
							{ once: true, signal: this.#life.signal }
						);
						const s = this.#phase.now;
						if (s.kind === 'calm') this.#wait_for(0);
						else if (s.kind === 'trying') this.failed(hole);
						else if (at_least > s.asked) this.#wait_for(s.tries);
					})
			),
			true
		);
		return go;
	}

	/** A hole's try got its answer: when the page sent it, every waiting hole may ask, the ones that
	 *  ride a batch at one moment (one batch), the rest each a moment apart. */
	answered(hole: object): void {
		const s = this.#phase.now;
		if (s.kind !== 'trying' || !s.going.has(hole)) return;
		this.#budget.answered(s.spent);
		this.#phase.$go('calm');
		const waiting = this.#waiting;
		this.#waiting = [];
		const spread = backoffAfter(this.#rule, 1, 0) * this.#rule.jitter;
		const batch = waiting.filter((w) => w.together);
		if (bug('answer_frees_lone_only') ? batch.length < 0 : batch.length > 0)
			this.#life.later(
				() => {
					for (const w of batch) w.go(true);
				},
				Math.round(spread * roll(spread))
			);
		for (const w of waiting)
			if (!w.together) this.#life.later(w.go, Math.round(spread * roll(spread)), true);
	}

	/** A hole's try failed and it does not wait (a hole that waits says so by waiting): when it was
	 *  the last one out of the page's try, the next wait starts. */
	failed(hole: object): void {
		const s = this.#phase.now;
		if (s.kind !== 'trying' || !s.going.delete(hole)) return;
		s.failed.add(hole);
		if (s.going.size === 0) this.#wait_for(s.tries);
	}

	/** A hole the page's try went to sends nothing for it (it waits to be seen or clicked, it left
	 *  the page): when no hole of the try sent one, the try is handed back, not spent, and the next
	 *  waiting hole is tried at once. */
	left(hole: object): void {
		const s = this.#phase.now;
		if (s.kind !== 'trying' || !s.going.delete(hole) || s.going.size > 0) return;
		if (s.failed.size > 0) return this.#wait_for(s.tries);
		if (!bug('left_keeps_spend')) this.#budget.answered(s.spent);
		this.#wait_for(bug('left_counts_try') ? s.tries : s.tries - 1, 0);
	}

	#wait_for(tries: number, backoff = backoffAfter(this.#rule, tries + 1)): void {
		if (tries + 1 >= this.#rule.attempts) return this.#give_up();
		let asked = 0;
		for (const w of this.#waiting) if (w.at_least > asked) asked = w.at_least;
		const spread = Math.round(asked * (1 + this.#rule.jitter * roll(this.#rule.jitter)));
		this.#phase.$go('waiting', { tries, asked });
		if (!bug('try_timer_lost'))
			this.#phase.visit().later(() => this.#try(tries), Math.max(backoff, spread));
	}

	#try(tries: number): void {
		const waiting = this.#waiting;
		const spent = waiting.length > 0 && this.#budget.retry();
		if (!spent) return this.#give_up();
		const batch = waiting.filter((w) => w.together);
		const going = batch.length > 0 ? batch : waiting.slice(0, 1);
		this.#waiting = waiting.filter((w) => !going.includes(w));
		this.#phase.$go('trying', {
			tries: tries + 1,
			going: new Set(going.map((w) => w.hole)),
			failed: new Set<object>(),
			spent
		});
		this.#phase.visit().later(() => this.#wait_for(tries + 1), stream.deadline);
		for (const w of going) w.go(true);
	}

	#give_up(): void {
		this.#phase.$go('calm');
		const waiting = this.#waiting;
		this.#waiting = [];
		if (bug('give_up_one')) waiting[0]?.go(false);
		else for (const w of waiting) w.go(false);
	}
}
