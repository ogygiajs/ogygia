/**
 * Scope (internal/formal/designs/Scope.tla, promises/ScopePromise.tla) on four real scopes:
 * `top`, its children `mid` and `side` (side the newer) and mid's child `leaf`. The app gives a
 * scope a cleanup or closes an open one. Each cleanup a close runs is the app's code: there it
 * closes an open scope (and throws on what that close threw), and in one model it may also do
 * nothing or throw, in the other give a scope the next cleanup. A cleanup run at once, given to a
 * closed scope, does nothing. Each scope's signal has a listener that checks what a close did
 * before it aborted.
 */
import { always, can, model, notChecked, pick, state } from 'anumana';
import { scope, type Scope } from '../../src/scope.ts';

type Name = 'top' | 'mid' | 'side' | 'leaf';
const NAMES = ['top', 'mid', 'side', 'leaf'] as const;
const CLEANUPS = 3;

/** Each scope's children, oldest first. */
const KIDS: Record<Name, readonly Name[]> = {
	top: ['mid', 'side'],
	mid: ['leaf'],
	side: [],
	leaf: []
};

interface Cleanup {
	to: Name;
	/** Given while its scope was open: one of the scope's own, run by its close. */
	held: boolean;
	runs: number;
}

/** A cleanup's throw, named by its number. */
class CleanupThrew extends Error {
	readonly d: number;

	constructor(d: number) {
		super(`model: cleanup ${d} throws`);
		this.d = d;
	}
}

/** The four real scopes and every cleanup given to them. */
class ScopeWorld {
	/** What a cleanup may do besides nothing and a close: throw, or give the next cleanup. */
	readonly #also: 'throw' | 'give';
	#scopes: Record<Name, Scope>;
	/** The closes the app's and the cleanups' own calls started this step: any other close of a
	 *  scope was its parent's. */
	#direct = new Set<Name>();
	/** The cleanups that threw in the app's close running now. */
	#threw: number[] = [];
	seen = state({
		cleanups: [] as Cleanup[],
		ran_twice: false,
		left_held: false,
		oldest_first: false,
		parent_first: false,
		closed_waits: false,
		signal_early: false,
		siblings_oldest_first: false,
		signal_late: false,
		throw_lost: false
	});

	constructor(also: 'throw' | 'give') {
		this.#also = also;
		const top = scope();
		const mid = top.child();
		this.#scopes = { top, mid, side: top.child(), leaf: mid.child() };
		for (const n of NAMES)
			this.#scopes[n].signal.addEventListener('abort', this.#aborted.bind(this, n));
	}

	give(): void {
		this.#new_step();
		if (this.seen.cleanups.length >= CLEANUPS) return;
		// (a cleanup given to a closed scope runs at once: the model of gives has it)
		const to = this.#also === 'give' ? [...NAMES] : NAMES.filter(this.#is_open.bind(this));
		if (to.length === 0) return;
		this.#give(pick(...(to as [Name, ...Name[]])));
	}

	close(): void {
		this.#new_step();
		const open = NAMES.filter(this.#is_open.bind(this));
		if (open.length === 0) return;
		const n = pick(...(open as [Name, ...Name[]]));
		this.#threw = [];
		let thrown: number[] = [];
		try {
			this.#close(n);
		} catch (error) {
			thrown = ScopeWorld.#throws_in(error);
		}
		if (
			thrown.toSorted(ScopeWorld.#ascending).join() !==
			this.#threw.toSorted(ScopeWorld.#ascending).join()
		)
			this.seen.throw_lost = true;
	}

	/** Each scope: whether it is closed and its signal aborted. */
	view(): Record<string, [boolean, boolean]> {
		const out: Record<string, [boolean, boolean]> = {};
		for (const n of NAMES) out[n] = [this.#scopes[n].closed, this.#scopes[n].signal.aborted];
		return out;
	}

	runs_once(): boolean {
		return !this.seen.ran_twice;
	}

	nothing_left(): boolean {
		return !this.seen.left_held && this.seen.cleanups.every(this.#ran_if_closed.bind(this));
	}

	newest_first(): boolean {
		return !this.seen.oldest_first;
	}

	child_first(): boolean {
		return !this.seen.parent_first;
	}

	at_once_when_closed(): boolean {
		return !this.seen.closed_waits;
	}

	children_before_signal(): boolean {
		return !this.seen.signal_early;
	}

	siblings_newest_first(): boolean {
		return !this.seen.siblings_oldest_first;
	}

	signal_before_rest(): boolean {
		return !this.seen.signal_late;
	}

	throws_what_threw(): boolean {
		return !this.seen.throw_lost;
	}

	#new_step(): void {
		this.#direct.clear();
	}

	#give(n: Name): void {
		const d = this.seen.cleanups.length + 1;
		const closed = this.#scopes[n].closed;
		this.seen.cleanups.push({ to: n, held: !closed, runs: 0 });
		this.#scopes[n].defer(this.#cleanup.bind(this, d));
		if (closed && this.seen.cleanups[d - 1]!.runs !== 1) this.seen.closed_waits = true;
	}

	#close(n: Name): void {
		if (!this.#scopes[n].closed) this.#direct.add(n);
		this.#scopes[n].close();
	}

	#cleanup(d: number): void {
		const c = this.seen.cleanups[d - 1]!;
		if (++c.runs > 1) this.seen.ran_twice = true;
		if (!c.held) return;
		const s = this.#scopes[c.to];
		if (!s.signal.aborted) this.seen.signal_late = true;
		if (!KIDS[c.to].every(this.#done.bind(this))) this.seen.parent_first = true;
		if (this.seen.cleanups.some(this.#newer_not_run.bind(this, c.to, d)))
			this.seen.oldest_first = true;
		const acts = NAMES.filter(this.#is_open.bind(this)).map(ScopeWorld.#closes);
		if (this.#also === 'throw') acts.push('nothing', 'throw');
		else if (this.seen.cleanups.length < CLEANUPS) acts.push(...NAMES.map(ScopeWorld.#gives));
		// (a cleanup of the model of gives does nothing only when it can do nothing else: the model
		// of throws has every order of cleanups that do nothing)
		if (acts.length === 0) acts.push('nothing');
		const act = pick(...(acts as [string, ...string[]]));
		if (act === 'throw') {
			this.#threw.push(d);
			throw new CleanupThrew(d);
		}
		const [what, n] = act.split(' ') as [string, Name];
		if (what === 'close') this.#close(n);
		else if (what === 'give') this.#give(n);
	}

	#aborted(n: Name): void {
		if (!KIDS[n].every(this.#done.bind(this))) this.seen.signal_early = true;
		// (a close of mid that its parent made: top turned to side first)
		if (n === 'mid' && !this.#direct.has('mid') && !this.#scopes.side.closed)
			this.seen.siblings_oldest_first = true;
	}

	/** Closed, and every cleanup of its own ran. */
	#done(n: Name): boolean {
		return (
			this.#scopes[n].closed &&
			!this.seen.cleanups.some(ScopeWorld.#held_not_run.bind(undefined, n))
		);
	}

	#is_open(n: Name): boolean {
		return !this.#scopes[n].closed;
	}

	#ran_if_closed(c: Cleanup): boolean {
		return !this.#scopes[c.to].closed || c.runs === 1;
	}

	/** A cleanup of the same scope, given after `d`, that has not run as `d` runs. */
	#newer_not_run(n: Name, d: number, c: Cleanup, i: number): boolean {
		return i + 1 > d && c.to === n && c.held && c.runs === 0;
	}

	static #held_not_run(this: void, n: Name, c: Cleanup): boolean {
		return c.to === n && c.held && c.runs === 0;
	}

	static #closes(this: void, n: Name): string {
		return `close ${n}`;
	}

	static #gives(this: void, n: Name): string {
		return `give ${n}`;
	}

	/** Each cleanup's throw inside what a close threw, out of the AggregateErrors around them. */
	static #throws_in(this: void, error: unknown): number[] {
		if (error instanceof CleanupThrew) return [error.d];
		if (error instanceof AggregateError) return error.errors.flatMap(ScopeWorld.#throws_in);
		return [-1];
	}

	static #ascending(this: void, a: number, b: number): number {
		return a - b;
	}
}

/** The rules both models are held to. */
function rules(w: ScopeWorld): void {
	state(w.view.bind(w), 'scopes');
	can('the app gives a scope a cleanup', w.give.bind(w));
	can('the app closes a scope', w.close.bind(w));
	always('each cleanup runs once', w.runs_once.bind(w));
	always('a closed scope holds nothing: every cleanup given to it ran', w.nothing_left.bind(w));
	always('a scope’s cleanups run newest first', w.newest_first.bind(w));
	always(
		'its children close, and their cleanups run, before a scope’s own cleanups',
		w.child_first.bind(w)
	);
	always(
		'a cleanup given to a closed scope runs at once, even while a child is closing',
		w.at_once_when_closed.bind(w)
	);
	always('a scope’s signal aborts once its children are closed', w.children_before_signal.bind(w));
	always('a close closes its children newest first', w.siblings_newest_first.bind(w));
	always('a scope’s cleanups run after its signal aborted', w.signal_before_rest.bind(w));
	always(
		'the app’s close throws each cleanup’s throw made inside it, once',
		w.throws_what_threw.bind(w)
	);
}

function throws(): void {
	const w = new ScopeWorld('throw');
	rules(w);
	notChecked(
		'a cleanup that gives a cleanup: the model of gives has it',
		'every close returns (close_spins, return_bottom_only): a close that never returns spins in one step, which waits for anumana’s loop budget (F4)',
		'listeners, timers, tasks and disposables (ScopeHolds), and `await using`',
		`more than ${CLEANUPS} cleanups, or a tree other than top, mid, side and leaf`
	);
}

function gives(): void {
	const w = new ScopeWorld('give');
	rules(w);
	notChecked(
		'a cleanup that throws: the model of throws has it',
		'every close returns (close_spins, return_bottom_only): waits for anumana’s loop budget (F4)',
		'listeners, timers, tasks and disposables (ScopeHolds), and `await using`',
		`more than ${CLEANUPS} cleanups, or a tree other than top, mid, side and leaf`
	);
}

model('scope: cleanups throw', { steps: 7 }, throws);
model('scope: cleanups give', { steps: 7 }, gives);
