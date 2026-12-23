/**
 * ScopeHolds (internal/formal/designs/ScopeHolds.tla, promises/ScopeHoldsPromise.tla) on one real
 * scope, made with one cleanup and one listener on its signal, both the app's. Hold 1 is a capture
 * listener on a real `EventTarget`, given as `{ capture: true }`, hold 2 a listener on a
 * Node-style emitter, hold 3 a timer of 1 s, which may fire. A hold whose release throws lets go,
 * then throws. A task's work waits until the app lands it, with an answer or a failure; its work
 * may close its own scope before it returns. The app gives a hold, calls an early release, starts
 * a task, lands one or closes the scope; in the listener on the signal and in the cleanup it does
 * one of those (the cleanup may also throw), or nothing.
 */
import { always, can, model, notChecked, pick, reaches, state } from 'anumana';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';

/** The timer hold. */
const TIMER_HOLD = 3;
const TIMER_MS = 1000;

type Status = 'live' | 'unset' | 'released' | 'fired';

interface Hold {
	throws: boolean;
	status: Status;
	/** The removals (or the timer's clears) the code made of it. */
	removes: number;
}

interface Task {
	out: 'waiting' | 'stale' | 'answered' | 'failed';
	worked: boolean;
	/** Its work waits on the app's landing. */
	landed: boolean;
	/** What it must answer: its work landed while its scope was open. */
	due: 'answered' | 'failed' | null;
}

/** A release's or the cleanup's throw (the cleanup's is 0), as the close throws it. */
class Threw extends Error {
	readonly h: number;

	constructor(h: number) {
		super(`model: ${h === 0 ? 'the cleanup' : `hold ${h}'s release`} throws`);
		this.h = h;
	}
}

/** A real `EventTarget` that tells its removals and counts the listeners it has. */
class Target extends EventTarget {
	readonly #told: (h: number) => void;
	readonly #h: number;
	readonly #throws: boolean;
	listeners = 0;

	constructor(h: number, throws: boolean, told: (h: number) => void) {
		super();
		this.#h = h;
		this.#throws = throws;
		this.#told = told;
	}

	override addEventListener(
		type: string,
		fn: EventListenerOrEventListenerObject | null,
		options?: boolean | AddEventListenerOptions
	): void {
		super.addEventListener(type, fn, options);
		this.listeners++;
	}

	override removeEventListener(
		type: string,
		fn: EventListenerOrEventListenerObject | null,
		options?: boolean | EventListenerOptions
	): void {
		super.removeEventListener(type, fn, options);
		this.listeners--;
		this.#told(this.#h);
		if (this.#throws) throw new Threw(this.#h);
	}
}

/** A Node-style emitter that tells its removals. */
class Emitter {
	readonly #told: (h: number) => void;
	readonly #h: number;
	readonly #throws: boolean;
	listeners = 0;

	constructor(h: number, throws: boolean, told: (h: number) => void) {
		this.#h = h;
		this.#throws = throws;
		this.#told = told;
	}

	on(): void {
		this.listeners++;
	}

	off(): void {
		this.listeners--;
		this.#told(this.#h);
		if (this.#throws) throw new Threw(this.#h);
	}
}

/** The real scope, what it holds, its tasks, and what each close did. */
class HoldsWorld {
	#scope: Scope = scope();
	#releases: (() => void)[] = [];
	#targets: (Target | Emitter | null)[] = [];
	#lands: ((ok: boolean) => void)[] = [];
	/** The timer hold's handle, and whether its clear throws. */
	#timer: unknown = null;
	#timer_throws = false;
	#set_timeout: typeof setTimeout;
	#clear_interval: typeof clearInterval;
	/** An early release of the app's is running (any other removal is the close's). */
	#early = false;
	/** What threw in the close running now. */
	#threw: number[] = [];
	seen = state({
		holds: [] as Hold[],
		tasks: [] as Task[],
		cleanup: false,
		freed_before_signal: false,
		set_after_close: false,
		ran_closed: false,
		held_after_release: false,
		answered_closed: false,
		throw_lost: false,
		stale_while_open: false,
		/** An early release let go of a hold at once, inside the listener on the signal. */
		released_in_listener: false,
		/** A task's work closed its own scope this step. */
		work_closed: false
	});

	readonly #max_holds: number;
	readonly #max_tasks: number;

	constructor(holds: number, tasks: number) {
		this.#max_holds = holds;
		this.#max_tasks = tasks;
		const g = globalThis as unknown as Record<string, unknown>;
		this.#set_timeout = setTimeout;
		this.#clear_interval = clearInterval;
		g.setTimeout = this.#timeout_set.bind(this);
		g.clearInterval = this.#timer_cleared.bind(this);
		this.#scope.defer(this.#cleanup.bind(this));
		this.#scope.signal.addEventListener('abort', this.#heard.bind(this));
	}

	give(): void {
		this.#new_step();
		if (this.seen.holds.length >= this.#max_holds) return;
		this.#give(pick(false, true));
	}

	release(): void {
		this.#new_step();
		const live = this.#live();
		if (live.length === 0) return;
		this.#release(pick(...(live as [number, ...number[]])));
	}

	start(): void {
		this.#new_step();
		if (this.seen.tasks.length >= this.#max_tasks) return;
		this.#start(!this.#scope.closed && pick(false, true));
	}

	land(): void {
		this.#new_step();
		const out = this.seen.tasks.flatMap(HoldsWorld.#if_working);
		if (out.length === 0) return;
		const t = pick(...(out as [number, ...number[]]));
		const ok = pick(true, false);
		const task = this.seen.tasks[t]!;
		task.landed = true;
		if (!this.#scope.closed) task.due = ok ? 'answered' : 'failed';
		this.#lands[t]!(ok);
	}

	close(): void {
		this.#new_step();
		if (this.#scope.closed) return;
		this.#close();
	}

	/** Whether each hold is still held, as the code holds it, and whether the scope is closed. */
	view(): { closed: boolean; aborted: boolean; held: boolean[] } {
		return {
			closed: this.#scope.closed,
			aborted: this.#scope.signal.aborted,
			held: this.seen.holds.map(this.#held.bind(this))
		};
	}

	runs_once(): boolean {
		return this.seen.holds.every(HoldsWorld.#once);
	}

	let_go(): boolean {
		return !this.#scope.closed || !this.seen.holds.some(this.#held.bind(this));
	}

	never_set(): boolean {
		return !this.seen.set_after_close;
	}

	stale_without_running(): boolean {
		return !this.seen.ran_closed;
	}

	released_at_once(): boolean {
		return !this.seen.held_after_release;
	}

	signal_first(): boolean {
		return !this.seen.freed_before_signal;
	}

	stale_once_closed(): boolean {
		return !this.#scope.closed || !this.seen.tasks.some(HoldsWorld.#is_waiting);
	}

	answers_while_open(): boolean {
		return !this.seen.answered_closed;
	}

	throws_what_threw(): boolean {
		return !this.seen.throw_lost;
	}

	stale_only_closed(): boolean {
		return !this.seen.stale_while_open;
	}

	work_closed(): boolean {
		return this.seen.work_closed;
	}

	released_in_listener(): boolean {
		return this.seen.released_in_listener;
	}

	#new_step(): void {
		this.seen.released_in_listener = false;
		this.seen.work_closed = false;
	}

	#give(throws: boolean): void {
		const h = this.seen.holds.length + 1;
		const closed = this.#scope.closed;
		this.seen.holds.push({ throws, status: closed ? 'unset' : 'live', removes: 0 });
		const told = this.#told.bind(this);
		if (h === 1) {
			const target = new Target(h, throws, told);
			this.#targets.push(target);
			this.#releases.push(this.#scope.on(target, 'ping', HoldsWorld.#nothing, { capture: true }));
		} else if (h === 2) {
			const emitter = new Emitter(h, throws, told);
			this.#targets.push(emitter);
			this.#releases.push(this.#scope.on(emitter, 'ping', HoldsWorld.#nothing));
		} else {
			this.#targets.push(null);
			this.#timer = null;
			this.#timer_throws = throws;
			this.#releases.push(this.#scope.timeout(this.#fired.bind(this, h), TIMER_MS));
		}
		if (closed && this.#held(this.seen.holds[h - 1]!, h - 1)) this.seen.set_after_close = true;
	}

	#release(h: number): void {
		this.seen.holds[h - 1]!.status = 'released';
		this.#early = true;
		try {
			this.#releases[h - 1]!();
		} catch {
			// (a release that throws let go first: what it threw is the app's)
		} finally {
			this.#early = false;
		}
		if (this.#held(this.seen.holds[h - 1]!, h - 1)) this.seen.held_after_release = true;
	}

	#start(closes: boolean): void {
		const t = this.seen.tasks.length;
		const closed = this.#scope.closed;
		this.seen.tasks.push({ out: 'waiting', worked: false, landed: false, due: null });
		void this.#scope
			.task(this.#work.bind(this, t, closes))
			.then(this.#settled.bind(this, t), this.#failed.bind(this, t));
		if (closed && this.seen.tasks[t]!.worked) this.seen.ran_closed = true;
	}

	#work(t: number, closes: boolean): Promise<string> {
		this.seen.tasks[t]!.worked = true;
		if (closes) {
			this.seen.work_closed = true;
			this.#close();
		}
		return new Promise(this.#waits.bind(this, t));
	}

	#waits(t: number, resolve: (v: string) => void, reject: (e: Error) => void): void {
		this.#lands[t] = HoldsWorld.#lands_with.bind(undefined, resolve, reject);
	}

	#settled(t: number, value: unknown): void {
		const task = this.seen.tasks[t]!;
		task.out = value === STALE ? 'stale' : 'answered';
		if (task.out === 'stale' && !this.#scope.closed) this.seen.stale_while_open = true;
		this.#heard_out(task);
	}

	#failed(t: number): void {
		const task = this.seen.tasks[t]!;
		task.out = 'failed';
		this.#heard_out(task);
	}

	/** A task answered or failed only while its scope is open, and as its work landed then. */
	#heard_out(task: Task): void {
		if (task.out !== 'stale' && this.#scope.closed) this.seen.answered_closed = true;
		if (task.due !== null && task.out !== task.due) this.seen.answered_closed = true;
	}

	#close(): void {
		this.#threw = [];
		let thrown: number[] = [];
		try {
			this.#scope.close();
		} catch (error) {
			thrown = HoldsWorld.#throws_in(error);
		}
		const sorted = thrown.toSorted(HoldsWorld.#ascending).join();
		if (sorted !== this.#threw.toSorted(HoldsWorld.#ascending).join()) this.seen.throw_lost = true;
	}

	/** The listener on the signal: the app's code. */
	#heard(): void {
		const live = this.#live().length;
		this.#act(false);
		if (this.#live().length < live && this.#scope.closed) this.seen.released_in_listener = true;
	}

	/** The cleanup: the app's code. */
	#cleanup(): void {
		this.seen.cleanup = true;
		if (this.#act(true)) {
			this.#threw.push(0);
			throw new Threw(0);
		}
	}

	/** Does what the app's code inside a close does; true: it throws. */
	#act(may_throw: boolean): boolean {
		const acts = ['nothing', 'close', ...this.#live().map(HoldsWorld.#releases_of)];
		if (this.seen.holds.length < this.#max_holds) acts.push('give');
		if (this.seen.tasks.length < this.#max_tasks) acts.push('task');
		if (may_throw) acts.push('throw');
		const act = pick(...(acts as [string, ...string[]]));
		if (act === 'throw') return true;
		if (act === 'give') this.#give(false);
		else if (act === 'task') this.#start(false);
		else if (act === 'close') this.#scope.close();
		else if (act !== 'nothing') this.#release(Number(act.split(' ')[1]));
		return false;
	}

	/** A removal the code made of hold `h`: one the close made comes once its signal aborted. */
	#told(h: number): void {
		const hold = this.seen.holds[h - 1]!;
		hold.removes++;
		if (this.#early) return;
		if (hold.status === 'live') hold.status = 'released';
		if (!this.#scope.signal.aborted) this.seen.freed_before_signal = true;
		if (hold.throws) this.#threw.push(h);
	}

	#timeout_set(fn: () => void, ms?: number): unknown {
		const handle = this.#set_timeout(fn, ms);
		this.#timer ??= handle;
		return handle;
	}

	#timer_cleared(handle: unknown): void {
		this.#clear_interval(handle as Parameters<typeof clearInterval>[0]);
		if (handle !== this.#timer || this.seen.holds.length < TIMER_HOLD) return;
		this.#told(TIMER_HOLD);
		if (this.#timer_throws) throw new Threw(TIMER_HOLD);
	}

	#fired(h: number): void {
		this.seen.holds[h - 1]!.status = 'fired';
	}

	/** The holds the app may still let go early: given while open, not let go yet. */
	#live(): number[] {
		return this.seen.holds.flatMap(HoldsWorld.#if_live);
	}

	/** Hold `i`, as the code holds it: a listener still on its target, or a timer still set. */
	#held(hold: Hold, i: number): boolean {
		const target = this.#targets[i];
		if (target !== undefined && target !== null) return target.listeners > 0;
		return this.#timer !== null && hold.status !== 'fired' && hold.removes === 0;
	}

	static #once(this: void, hold: Hold): boolean {
		return hold.removes <= 1;
	}

	static #if_live(this: void, hold: Hold, i: number): number[] {
		return hold.status === 'live' ? [i + 1] : [];
	}

	static #if_working(this: void, task: Task, i: number): number[] {
		return task.worked && !task.landed ? [i] : [];
	}

	static #is_waiting(this: void, task: Task): boolean {
		return task.out === 'waiting';
	}

	static #releases_of(this: void, h: number): string {
		return `release ${h}`;
	}

	static #lands_with(
		this: void,
		resolve: (v: string) => void,
		reject: (e: Error) => void,
		ok: boolean
	): void {
		if (ok) resolve('answer');
		else reject(new Error('model: the work failed'));
	}

	static #nothing(this: void): void {}

	/** Each throw inside what a close threw, out of the AggregateErrors around them. */
	static #throws_in(this: void, error: unknown): number[] {
		if (error instanceof Threw) return [error.h];
		if (error instanceof AggregateError) return error.errors.flatMap(HoldsWorld.#throws_in);
		return [-1];
	}

	static #ascending(this: void, a: number, b: number): number {
		return a - b;
	}
}

/** The rules both models are held to. */
function rules(w: HoldsWorld): void {
	state(w.view.bind(w), 'scope');
	can('the app closes the scope', w.close.bind(w));
	always(
		'the close throws each release’s and the cleanup’s throw, once',
		w.throws_what_threw.bind(w)
	);
}

function holds(): void {
	const w = new HoldsWorld(3, 0);
	rules(w);
	can('the app gives a hold', w.give.bind(w));
	can('the app calls a hold’s early release', w.release.bind(w));
	always('a hold is let go once', w.runs_once.bind(w));
	always('a closed scope holds nothing, even when a release threw', w.let_go.bind(w));
	always('nothing given to a closed scope is set', w.never_set.bind(w));
	always('an early release lets go at once', w.released_at_once.bind(w));
	always('the close lets go of what it holds once its signal aborted', w.signal_first.bind(w));
	reaches('the listener on the signal lets a hold go early', w.released_in_listener.bind(w));
	notChecked(
		'every close returns (release_spins): a close that never returns spins in one step, which waits for anumana’s loop budget (F4)',
		'tasks: the model of tasks has them',
		'child scopes and cleanup order (Scope), observers, `every`, `adopt` and `await using`',
		'more than 3 holds, a listener given with `once`, or a timer at a frame or when idle'
	);
}

function tasks(): void {
	const w = new HoldsWorld(0, 2);
	rules(w);
	can('the app starts a task', w.start.bind(w));
	can('a task’s work lands or fails', w.land.bind(w));
	always(
		'a task on a closed scope is STALE and its work never runs',
		w.stale_without_running.bind(w)
	);
	always('once closed, no task waits', w.stale_once_closed.bind(w));
	always('a task is STALE only once its scope closed', w.stale_only_closed.bind(w));
	always(
		'a task answers (or fails) only while its scope is open, and work that lands then answers',
		w.answers_while_open.bind(w)
	);
	reaches('a task’s work closes its own scope', w.work_closed.bind(w));
	notChecked(
		'every close returns: waits for anumana’s loop budget (F4)',
		'listeners and timers: the model of holds has them',
		'more than 2 tasks, or work that throws before it returns'
	);
}

model('scope holds', { steps: 7 }, holds);
model('scope holds: tasks', { steps: 7 }, tasks);
