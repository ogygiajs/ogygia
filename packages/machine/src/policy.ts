/**
 * How work that fails is tried again, named once: how many tries, how long to wait between them,
 * how much to spread those waits, and when to stop trying at all.
 *
 *   const peer = policy({ attempts: 4, backoff: [200, 1000, 5000], jitter: 0.2, deadline: 30_000 });
 *
 * A policy is plain data (frozen), checked when it is made, so a wrong number fails where it is
 * written, not on the first failure in production. Name it for what it protects (`peer`, `store`,
 * `sink`): its numbers are then tuned in one place, with their reason beside them. The outbox and
 * `flights({ retry })` run their tries under one (`under_policy`); work with tries of its own (a
 * machine's `retrying` state) reads its waits from one (`backoffAfter`).
 */
import { bug } from 'anumana/code';
import { clock, random as randomness, timers } from './ports.ts';
import { machine_error } from './messages.ts';
import { Life, MAX_TIMEOUT_MS } from './scope.ts';
import { STALE, type Stale } from './stale.ts';

export interface Policy {
	/** Tries in all, the first one included: a whole number of 1 or more. */
	readonly attempts: number;
	/** The wait before each try after the first, in ms: a list (the wait before the second try,
	 *  the third, …; its last one repeats), or one number that doubles with each try. */
	readonly backoff: number | readonly number[];
	/** 0 to 1: each wait is cut by up to this share of it, at random, so many senders that failed
	 *  together do not all try again at the same moment. */
	readonly jitter: number;
	/** The most time all the tries may take, in ms from the first: a try still out then is aborted,
	 *  and none starts after it. `Infinity` for no limit. */
	readonly deadline: number;
	/** How many tries after the first a whole set of senders may spend together (a page's regions,
	 *  a client's calls), read by the {@link retryBudget} they share. Left out: no cap. */
	readonly budget?: Budget;
}

/** The numbers of a {@link retryBudget}: the tries after the first that its senders may spend, in
 *  all, at most the larger of `floor` and `share` of their first tries. */
export interface Budget {
	/** 0 to 1: the retries per first try, so many senders failing together (an outage) retry a
	 *  little, not each as much as it alone would. */
	readonly share: number;
	/** A whole number of 0 or more: the retries spendable however few the first tries, so a sender
	 *  that fails alone early keeps its tries. */
	readonly floor: number;
	/** How long, in ms, a first try and a retry count: older ones are forgotten, so an outage that
	 *  spent the budget does not leave a sender that fails alone later with no retries. Left out:
	 *  they count for the budget's whole life. */
	readonly window?: number;
}

function bad(option: string, value: unknown, rule: string): Error {
	return machine_error('machine_bad_option', {
		option: `policy ${option}`,
		value: Array.isArray(value) ? `[${value.join(', ')}]` : String(value),
		rule
	});
}

const is_wait = (ms: unknown): boolean => typeof ms === 'number' && ms >= 0 && ms <= MAX_TIMEOUT_MS;

function make_policy(p: Partial<Policy> = {}): Policy {
	const attempts = p.attempts ?? STANDARD.attempts;
	if (!Number.isInteger(attempts) || attempts < 1)
		throw bad('attempts', attempts, 'a whole number of 1 or more');
	const backoff = p.backoff ?? STANDARD.backoff;
	if (Array.isArray(backoff) ? backoff.length === 0 || !backoff.every(is_wait) : !is_wait(backoff))
		throw bad('backoff', backoff, 'a wait of 0 to 2147483647 ms, or a list of them');
	const jitter = p.jitter ?? STANDARD.jitter;
	if (!(typeof jitter === 'number' && jitter >= 0 && jitter <= 1))
		throw bad('jitter', jitter, 'a share of 0 to 1');
	const deadline = p.deadline ?? STANDARD.deadline;
	if (
		!(typeof deadline === 'number' && deadline > 0 && (deadline === Infinity || is_wait(deadline)))
	)
		throw bad('deadline', deadline, 'a time of more than 0 ms, or Infinity');
	const budget = p.budget;
	if (budget !== undefined) {
		const { share, floor, window } = budget;
		if (!(typeof share === 'number' && share >= 0 && share <= 1))
			throw bad('budget.share', share, 'a share of 0 to 1');
		if (!Number.isInteger(floor) || floor < 0)
			throw bad('budget.floor', floor, 'a whole number of 0 or more');
		if (window !== undefined && !(typeof window === 'number' && window > 0))
			throw bad('budget.window', window, 'a time of more than 0 ms, or Infinity');
	}
	return Object.freeze({
		attempts,
		backoff: Array.isArray(backoff) ? Object.freeze([...backoff]) : backoff,
		jitter,
		deadline,
		...(budget === undefined
			? {}
			: {
					budget: Object.freeze({
						share: budget.share,
						floor: budget.floor,
						...(budget.window === undefined ? {} : { window: budget.window })
					})
				})
	});
}

/** The state of a policy's {@link Budget}, shared by every sender that spends it. */
export interface RetryBudget {
	/** A first try went out: it adds its share to what may be retried. */
	tried(): void;
	/** May one more try after a failed one go out? Spends it and returns it when it may, else
	 *  false. Always spends for a policy with no budget. */
	retry(): Spent | false;
	/** The retry `spent` (what {@link RetryBudget.retry} returned) got its answer, or was never
	 *  sent: it is not spent, since the budget caps the retries a failing peer is sent. Told again,
	 *  or once the window forgot it, it changes nothing. */
	answered(spent: Spent): void;
}

/** A retry a {@link RetryBudget} spent: only {@link RetryBudget.answered} reads it. */
export interface Spent {
	readonly at: number;
}

function forget_before(times: readonly { at: number }[], since: number): number {
	let old = 0;
	while (old < times.length && times[old].at < since) old++;
	return old;
}

class Retries implements RetryBudget {
	#first: { at: number }[] = [];
	#spent: Spent[] = [];
	readonly #budget: Budget | undefined;
	constructor(budget: Budget | undefined) {
		this.#budget = budget;
	}
	tried(): void {
		const b = this.#budget;
		if (b === undefined) return;
		const at = clock.mono();
		this.#forget(at - (b.window ?? Infinity));
		this.#first.push({ at });
	}
	retry(): Spent | false {
		const b = this.#budget;
		const spent: Spent = { at: clock.mono() };
		if (b === undefined) return spent;
		this.#forget(spent.at - (b.window ?? Infinity));
		if (this.#spent.length >= Math.max(b.floor, Math.floor(b.share * this.#first.length)))
			return false;
		this.#spent.push(spent);
		return spent;
	}
	answered(spent: Spent): void {
		const at = this.#spent.indexOf(spent);
		if (at !== -1) this.#spent.splice(at, 1);
	}
	#forget(since: number): void {
		const first = forget_before(this.#first, since);
		if (first > 0) this.#first = this.#first.slice(first);
		const spent = forget_before(this.#spent, since);
		if (spent > 0) this.#spent = this.#spent.slice(spent);
	}
}

/**
 * One budget for the retries of many senders under `p` (its `budget` numbers), held by their common
 * owner (a page, a client): each first try adds to it, each retry asks it. The numbers stay in the
 * policy, plain and frozen; the count lives here, so two owners never share one by accident.
 *
 *   const retries = retryBudget(peer); // peer = policy({ ..., budget: { share: 0.2, floor: 2 } })
 *   retries.tried();                   // a request went out
 *   if (!retries.retry()) give_up();   // it failed: one more only while the budget lasts
 */
export function retryBudget(p: Policy): RetryBudget {
	return new Retries(p.budget);
}

// @why each wait is cut by up to half, so senders that failed together retry over a wider span (test: test/policy-spread.test.ts › a thousand senders failing together retry at most 150 per 10 ms at the peak)
const STANDARD: Policy = Object.freeze({
	attempts: 4,
	backoff: Object.freeze([200, 1000, 5000]),
	jitter: 0.5,
	deadline: 30_000
});

/** A retry policy, checked and frozen; what it leaves out is the standard one's. `policy.standard`
 *  is that one. */
export const policy: { (p?: Partial<Policy>): Policy; readonly standard: Policy } =
	/* @__PURE__ */ Object.assign(make_policy, { standard: STANDARD });

/** The wait before try `n + 1`, once try `n` (1 for the first; 0 counts as 1) failed: a number of
 *  0 to the timer limit, however many tries. `random` is 0 to 1; left out, it is drawn, and only
 *  when the policy has jitter to spread (one with none draws nothing). */
export function backoffAfter(
	p: Policy,
	n: number,
	random: number = p.jitter > 0 ? randomness.float() : 0
): number {
	const b = p.backoff;
	const tries = Math.max(1, n);
	// (0 doubles to 0 forever: never 0 * 2^n, which is NaN once 2^n is Infinity)
	let base: number;
	if (typeof b !== 'number')
		base =
			bug('last_wait_zero') && tries > b.length
				? 0
				: b[Math.min(bug('wait_next_slot') ? tries + 1 : tries, b.length) - 1];
	else base = b === 0 ? 0 : b * 2 ** (tries - 1);
	return Math.min(MAX_TIMEOUT_MS, Math.round(base * (1 - p.jitter * random)));
}

/** What tries that ran out of time failed with: the deadline, and the last try's own error. */
export function out_of_time(deadline: number, error: unknown): DOMException {
	return new DOMException(
		`no try was done within ${deadline} ms${error === undefined ? '' : ` (last: ${String(error)})`}`,
		'TimeoutError'
	);
}

/**
 * A timer of the tries that keeps a Node process alive, unlike a scope's own: the work between two
 * tries is still work out, as a try in flight is (whose socket holds the process). Without it a
 * process with nothing else to do exits in the wait, and the send is neither done nor given up.
 */
function alive(tries: Life, fn: () => void, ms: number): void {
	tries.on_close(timers.cancel, timers.keep(fn, ms));
}

/**
 * Runs `work` under `p`: its answer once a try gives one; after a try fails, the next one after the
 * policy's wait (at once when it is 0: no timer, the same turn of the loop); the last try's error
 * once the tries run out, or a `TimeoutError` (`out_of_time`) once the deadline passes, which also
 * aborts the try out. `signal` (the caller's) ends it early: the try out is aborted and it answers
 * `STALE`. Each try's signal aborts with either.
 */
export async function under_policy<T>(
	p: Policy,
	work: (signal: AbortSignal) => T,
	signal?: AbortSignal
): Promise<Awaited<T> | Stale> {
	if (signal?.aborted) return STALE;
	const tries = new Life();
	let left = false;
	if (signal !== undefined) tries.listen(signal, 'abort', () => ((left = true), tries.close()));
	const started = p.deadline === Infinity ? 0 : clock.mono();
	if (p.deadline !== Infinity)
		alive(tries, bug('deadline_keeps_try') ? () => {} : () => tries.close(), p.deadline);
	let error: unknown = undefined;
	try {
		for (let n = 1; ; n++) {
			try {
				const answer = await tries.task(work);
				if (!tries.closed) return answer as Awaited<T>;
			} catch (e) {
				error = e;
			}
			if (!bug('leave_times_out') && left) return STALE;
			if (tries.closed) {
				if (bug('stale_unasked') || bug('timeout_stales')) return STALE;
				throw out_of_time(p.deadline, error);
			}
			if (bug('last_fail_unanswered')) {
				if (n >= p.attempts) await new Promise(() => {});
			} else if (bug('tries_start_over')) {
				if (n >= p.attempts) n = 0;
			} else if (
				bug('fail_first_try') ||
				(bug('one_more_try') ? n > p.attempts : n >= (bug('error_early') ? 1 : p.attempts))
			)
				throw error;
			const wait = backoffAfter(p, n);
			// (a wait that ends past the deadline is a try that would only be aborted: out of time)
			if (
				p.deadline !== Infinity &&
				(bug('no_early_out') ? false : clock.mono() - started + wait >= p.deadline)
			)
				throw bug('error_at_deadline') ? error : out_of_time(p.deadline, error);
			if (!bug('no_wait') && wait > 0) {
				await (bug('leave_waits')
					? new Promise<void>((r) => timers.keep(r, wait))
					: tries.task(
							() =>
								new Promise<void>(
									bug('wait_never_ends')
										? () => alive(tries, () => {}, wait)
										: (r) => alive(tries, r, wait)
								)
						));
				if (left) return STALE;
				if (tries.closed) throw out_of_time(p.deadline, error);
			}
		}
	} finally {
		tries.close();
	}
}
