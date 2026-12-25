/**
 * Queue (internal/formal/designs/Queue.tla, promises/QueuePromise.tla) on the real plain `queue()`
 * with a `max` of 1 and an owner: three jobs are pushed in turn, each with no deadline or one, and
 * a start that throws or not. A started job's work ends 2 ms later and releases its place; the app
 * releases a place again, cancels a job and closes the owner, in every order.
 */
import { always, can, eventually, model, notChecked, pick, reaches, state } from 'anumana';
import { queue, type Place, type Queue } from '../../src/queue.ts';
import { scope, type Scope } from '../../src/scope.ts';

const MAX = 1;
/** How long a started job's work holds its place. */
const WORK_MS = 2;
/** A deadline that comes before a work's end, or at the same moment as one. */
const DEADLINES = ['none', 1, WORK_MS] as const;
const NO_DEADLINE = ['none'] as const;

/** How many jobs a run pushes, and the deadlines each may have. */
class Sizes {
	readonly jobs: number;
	readonly deadlines: readonly [(typeof DEADLINES)[number], ...(typeof DEADLINES)[number][]];

	constructor(jobs: number, deadlines: Sizes['deadlines']) {
		this.jobs = jobs;
		this.deadlines = deadlines;
	}
}

/** Two jobs, with every deadline, cancel and close. */
const TWO = new Sizes(2, DEADLINES);
/** Three jobs with no deadline: the order of starts, and what a start that throws leaves. */
const THREE = new Sizes(3, NO_DEADLINE);

type Status = 'new' | 'waiting' | 'started' | 'threw' | 'released' | 'stale';

/** A job: the queue tells jobs apart by identity. */
class Job {
	readonly n: number;

	constructor(n: number) {
		this.n = n;
	}
}

/** The real queue, its owner, the jobs, and what each heard. */
class QueueWorld {
	readonly #sizes: Sizes;
	#owner: Scope = scope();
	/** Owns the model's own timers: each job's work, and the moment of each deadline. */
	#timers: Scope = scope();
	#jobs: Job[] = [];
	#places: (Place | null)[] = [];
	#deadlines: number[] = [];
	#queue: Queue<Job>;
	seen = state({
		st: [] as Status[],
		throws: [] as boolean[],
		again: [] as boolean[],
		started: [] as number[],
		holding: 0,
		closed: false,
		threw: 0,
		said: 0,
		stale_started: false,
		started_due: false,
		started_touched: false,
		waited_past_deadline: false,
		releasing: false,
		/** In this step, a work's end at a deadline's moment passed the due job over. */
		passed_over: false
	});

	constructor(sizes: Sizes) {
		this.#sizes = sizes;
		console.error = this.#said.bind(this);
		(globalThis as { reportError?: unknown }).reportError = undefined;
		this.#queue = queue<Job>({
			max: MAX,
			owner: this.#owner,
			start: this.#start.bind(this),
			stale: this.#stale.bind(this)
		});
	}

	push(): void {
		this.#new_step();
		const n = this.#jobs.length;
		if (n >= this.#sizes.jobs) return;
		const d = pick(...this.#sizes.deadlines);
		const job = new Job(n);
		this.#jobs.push(job);
		this.#places.push(null);
		this.seen.st.push('waiting');
		this.seen.throws.push(pick(false, true));
		this.seen.again.push(false);
		if (d === 'none') {
			this.#deadlines.push(Infinity);
			this.#queue.push(job);
			return;
		}
		this.#deadlines.push(performance.now() + d);
		this.#queue.push(job, this.#deadlines[n]);
		this.#timers.timeout(this.#deadline_came.bind(this, n), d);
	}

	again(): void {
		this.#new_step();
		const released = this.seen.st.flatMap(this.#released_once.bind(this));
		if (released.length === 0) return;
		const n = pick(...(released as [number, ...number[]]));
		this.seen.again[n] = true;
		this.#places[n]!.release();
	}

	cancel(): void {
		this.#new_step();
		const out = this.seen.st.flatMap(QueueWorld.#waiting_or_started);
		if (out.length === 0) return;
		const n = pick(...(out as [number, ...number[]]));
		this.#queue.cancel(this.#jobs[n]!);
	}

	close(): void {
		this.#new_step();
		if (this.seen.closed) return;
		this.seen.closed = true;
		this.#owner.close();
	}

	at_most_max(): boolean {
		return this.seen.holding <= MAX;
	}

	first_come(): boolean {
		return this.seen.started.every(QueueWorld.#after_the_one_before);
	}

	no_free_place_while_waiting(): boolean {
		return this.seen.closed || this.seen.holding >= MAX || !this.seen.st.includes('waiting');
	}

	nothing_waits_once_closed(): boolean {
		return !this.seen.closed || !this.seen.st.includes('waiting');
	}

	throw_reported(): boolean {
		return this.seen.said === this.seen.threw;
	}

	stale_never_starts(): boolean {
		return !this.seen.stale_started;
	}

	passed_over_once_due(): boolean {
		return !this.seen.started_due;
	}

	started_untouched(): boolean {
		return !this.seen.started_touched;
	}

	gone_at_its_deadline(): boolean {
		return !this.seen.waited_past_deadline;
	}

	/** The queue's own counts, which a rule reads. */
	counts(): number[] {
		return [this.#queue.holding, this.#queue.waiting];
	}

	counts_agree(): boolean {
		return (
			this.#queue.holding === this.seen.holding &&
			this.#queue.waiting === this.seen.st.filter(QueueWorld.#is_waiting).length
		);
	}

	nobody_waits(): boolean {
		return !this.seen.st.includes('waiting');
	}

	due_passed_over(): boolean {
		return this.seen.passed_over;
	}

	/** The witnesses of `reaches` say what happened in this step only: kept, they would split every later state in two. */
	#new_step(): void {
		this.seen.passed_over = false;
	}

	#released_once(status: Status, n: number): number[] {
		return status === 'released' && !this.seen.again[n] ? [n] : [];
	}

	#start(job: Job, place: Place): void {
		const n = job.n;
		const s = this.seen;
		if (s.st[n] === 'stale') s.stale_started = true;
		if (performance.now() >= this.#deadlines[n]!) s.started_due = true;
		s.started.push(n);
		if (s.throws[n]) {
			s.st[n] = 'threw';
			s.threw++;
			throw new Error(`job ${n} throws as it starts`);
		}
		s.st[n] = 'started';
		s.holding++;
		this.#places[n] = place;
		this.#timers.timeout(this.#work_ends.bind(this, n), WORK_MS);
	}

	#work_ends(n: number): void {
		this.#new_step();
		this.seen.st[n] = 'released';
		this.seen.holding--;
		this.seen.releasing = true;
		this.#places[n]!.release();
		this.seen.releasing = false;
	}

	#stale(job: Job): void {
		const s = this.seen;
		if (s.st[job.n] === 'started' || s.st[job.n] === 'released') s.started_touched = true;
		if (s.releasing) s.passed_over = true;
		s.st[job.n] = 'stale';
	}

	#deadline_came(n: number): void {
		this.#new_step();
		if (this.seen.st[n] === 'waiting') this.seen.waited_past_deadline = true;
	}

	#said(): void {
		this.seen.said++;
	}

	static #is_waiting(this: void, status: Status): boolean {
		return status === 'waiting';
	}

	static #waiting_or_started(this: void, status: Status, n: number): number[] {
		return status === 'waiting' || status === 'started' ? [n] : [];
	}

	static #after_the_one_before(this: void, n: number, i: number, all: readonly number[]): boolean {
		return i === 0 || all[i - 1]! < n;
	}
}

/** The rules every size of run is held to. */
function rules(w: QueueWorld): void {
	state(w.counts.bind(w), 'counts');
	always(`at most ${MAX} job holds a place`, w.at_most_max.bind(w));
	always('jobs start in the order pushed', w.first_come.bind(w));
	always('no place is free while a job waits', w.no_free_place_while_waiting.bind(w));
	always('a start that throws is reported once', w.throw_reported.bind(w));
	always('the queue counts the jobs holding a place and waiting', w.counts_agree.bind(w));
	eventually('every job pushed starts or is stale', w.nobody_waits.bind(w));
}

function two_jobs(): void {
	const w = new QueueWorld(TWO);
	can('the app pushes the next job', w.push.bind(w));
	can('a holder releases its place again', w.again.bind(w));
	can('the app cancels a job', w.cancel.bind(w));
	can('the owner closes', w.close.bind(w));
	rules(w);
	always('nothing waits once the owner closed', w.nothing_waits_once_closed.bind(w));
	always('a job told it is stale never starts', w.stale_never_starts.bind(w));
	always(
		'a job whose deadline came never starts, even before the timer runs',
		w.passed_over_once_due.bind(w)
	);
	always('a started job is never told it is stale', w.started_untouched.bind(w));
	always('a job still waiting at its deadline is stale by then', w.gone_at_its_deadline.bind(w));
	reaches("a work's end at a deadline's moment passes the due job over", w.due_passed_over.bind(w));
	notChecked(
		'the passes: priority, ready, windows and budget (QueueRules)',
		'an injected now, and a start that pushes, cancels or releases inside the drain',
		`more than ${TWO.jobs} jobs with deadlines, cancel and close (the model of three has none), or a max above ${MAX}`
	);
}

function three_jobs(): void {
	const w = new QueueWorld(THREE);
	can('the app pushes the next job', w.push.bind(w));
	can('a holder releases its place again', w.again.bind(w));
	rules(w);
	notChecked(
		'deadlines, cancel and close: the model of two jobs has them',
		`more than ${THREE.jobs} jobs, or a max above ${MAX}`
	);
}

model('queue', { steps: 8 }, two_jobs);
model('queue: three jobs', { steps: 8 }, three_jobs);
