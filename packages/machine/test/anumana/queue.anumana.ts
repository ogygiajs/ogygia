/**
 * Queue (was internal/formal/designs/Queue.tla) on the real plain `queue()`, max 1: three jobs
 * pushed in order, each with or without a deadline and with a start that returns or throws, then
 * cancelled, released (also twice) and the owner closing, in every order.
 */
import { call, defineModel, defineSpec, end, now, sleep, spawn, type ProcHandle } from 'anumana';
import { queue, type Place, type Queue } from '../../src/queue.ts';
import { scope, type Scope } from '../../src/scope.ts';

type N = 'j1' | 'j2' | 'j3';
const NAMES: readonly N[] = ['j1', 'j2', 'j3'];
/** How long a job with a deadline waits at most (ms). */
const DEADLINE = 10;

interface Job {
	n: N;
	throws: boolean;
}

/** The real queue, the places its starts handed out, and the owner that closes it. */
class QueueRig {
	readonly #owner: Scope = scope();
	readonly #places: Partial<Record<N, Place>> = {};
	readonly #jobs: Partial<Record<N, Job>> = {};
	readonly #queue: Queue<Job>;
	#pushed = 0;

	constructor(start: (n: N) => void, stale: (n: N) => void, said: (code: string) => void) {
		(globalThis as { reportError?: (e: unknown) => void }).reportError = () =>
			said('machine_queue_start_failed');
		this.#queue = queue<Job>({
			owner: this.#owner,
			max: 1,
			start: (job, place) => {
				this.#places[job.n] = place;
				start(job.n);
				if (job.throws) throw new Error(`${job.n} throws`);
			},
			stale: (job) => stale(job.n)
		});
	}

	get waiting(): number {
		return this.#queue.waiting;
	}

	get holding(): number {
		return this.#queue.holding;
	}

	push(timed: boolean, throws: boolean): void {
		const n = NAMES[this.#pushed++]!;
		const job: Job = { n, throws };
		this.#jobs[n] = job;
		this.#queue.push(job, timed ? performance.now() + DEADLINE : undefined);
	}

	cancel(n: N): void {
		const job = this.#jobs[n];
		if (job) this.#queue.cancel(job);
	}

	release(n: N): void {
		this.#places[n]?.release();
	}

	close(): void {
		this.#owner.close();
	}
}

interface Waiter {
	n: N;
	throws: boolean;
	/** Null: no deadline. */
	due: number | null;
}

interface S {
	pushed: number;
	line: Waiter[];
	/** The jobs whose place is still held. */
	holding: N[];
	/** The jobs that started (a place handed out, released or not). */
	started: N[];
	closed: boolean;
	timer: ProcHandle | null;
}

function timed(s: S): Waiter[] {
	return s.line.filter((w) => w.due !== null);
}

/** A job left the line: with the last deadline waiting, the timer goes. */
function untime(s: S, w: Waiter): void {
	if (w.due === null || timed(s).length > 0 || s.timer === null) return;
	end(s.timer);
	s.timer = null;
}

function leave(s: S, w: Waiter): void {
	s.line = s.line.filter((x) => x !== w);
	untime(s, w);
	call('stale', w.n);
}

function* deadline(s: S, ms: number) {
	yield sleep(ms, 'deadline');
	s.timer = null;
	for (const w of s.line.filter((x) => x.due !== null && x.due <= now())) leave(s, w);
	const next = timed(s)[0];
	if (next) s.timer = spawn(deadline(s, next.due! - now()), 'deadline');
}

/** First come, first served, while a place is free; a job past its deadline is passed over. */
function drain(s: S): void {
	if (s.closed) return;
	while (s.holding.length < 1 && s.line.length > 0) {
		const w = s.line.shift()!;
		untime(s, w);
		if (w.due !== null && w.due <= now()) {
			call('stale', w.n);
			continue;
		}
		s.holding.push(w.n);
		s.started.push(w.n);
		call('start', w.n);
		if (w.throws) {
			call('report', 'machine_queue_start_failed');
			s.holding = s.holding.filter((n) => n !== w.n);
		}
	}
}

/** What the plain queue promises: max 1 holds a place, first come first served, a wait never hangs. */
export const QueueSpec = defineSpec({
	of: QueueRig,
	state: { pushed: 0, line: [], holding: [], started: [], closed: false, timer: null } as S,
	outside: {
		start: { returns: [undefined] },
		stale: { returns: [undefined] },
		report: { returns: [undefined] }
	},
	actions: {
		waiting: (s: S) => s.line.length,
		holding: (s: S) => s.holding.length,
		push(s: S, timed_: boolean, throws: boolean) {
			const n = NAMES[s.pushed++]!;
			if (s.closed) return void call('stale', n);
			const w: Waiter = { n, throws, due: timed_ ? now() + DEADLINE : null };
			s.line.push(w);
			drain(s);
			if (w.due !== null && s.timer === null && s.line.includes(w))
				s.timer = spawn(deadline(s, DEADLINE), 'deadline');
		},
		cancel(s: S, n: N) {
			const w = s.line.find((x) => x.n === n);
			if (w) leave(s, w);
		},
		release(s: S, n: N) {
			if (!s.holding.includes(n)) return;
			s.holding = s.holding.filter((x) => x !== n);
			drain(s);
		},
		close(s: S) {
			if (s.closed) return;
			s.closed = true;
			for (const w of s.line.slice()) leave(s, w);
			if (s.timer !== null) end(s.timer);
			s.timer = null;
		}
	}
});

export default defineModel({
	spec: QueueSpec,
	create: (ctx) =>
		new QueueRig(
			ctx.outside('start') as (n: N) => void,
			ctx.outside('stale') as (n: N) => void,
			ctx.outside('report') as (code: string) => void
		),
	limits: { steps: 7, each: { push: 3, close: 1 } }
});
