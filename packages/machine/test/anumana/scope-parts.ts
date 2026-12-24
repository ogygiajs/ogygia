/**
 * What the two Scope models share (scope.anumana.ts, scope-gives.anumana.ts): four real scopes
 * (top; its children mid and side, side the newer; mid's child leaf), cleanups given to them and
 * their closes. A cleanup's own code is chosen when it is given (a wrapper method per kind): it
 * does nothing, throws, closes a scope, or gives a scope a cleanup that does nothing. Each cleanup
 * says it ran, and each signal says it aborted, through the spec's outside entries, so their
 * order is checked. What a call threw comes back as the numbers of the cleanups that threw, in
 * order (an AggregateError read through).
 */
import { call, type CreateContext } from 'anumana';
import { scope, type Scope } from '../../src/scope.ts';

export type Name = 'top' | 'mid' | 'side' | 'leaf';
const NAMES: readonly Name[] = ['top', 'mid', 'side', 'leaf'];

type Plan = { does: 'nothing' | 'throw' } | { does: 'close' | 'give'; target: Name };

/** What a close or a cleanup threw: a cleanup's number, or the errors of an AggregateError. */
type Thrown = number | Thrown[];

export interface S {
	closed: Record<Name, boolean>;
	closing: Record<Name, boolean>;
	/** Each scope's children still linked, oldest first. */
	kids: Record<Name, Name[]>;
	parent: Record<Name, Name | null>;
	/** The cleanups each scope holds, oldest first, by number. */
	held: Record<Name, number[]>;
	plans: Record<number, Plan>;
	given: number;
	/** A scope whose close is waited on, and the parent that waits (src/scope.ts `_owed`). */
	owed: Partial<Record<Name, Name>>;
	/** What a waiting parent had caught when it stopped (`_held`). */
	caught: Partial<Record<Name, Thrown[] | null>>;
}

export const INITIAL: S = {
	closed: { top: false, mid: false, side: false, leaf: false },
	closing: { top: false, mid: false, side: false, leaf: false },
	kids: { top: ['mid', 'side'], mid: ['leaf'], side: [], leaf: [] },
	parent: { top: null, mid: 'top', side: 'top', leaf: 'mid' },
	held: { top: [], mid: [], side: [], leaf: [] },
	plans: {},
	given: 0,
	owed: {},
	caught: {}
};

/** The four scopes; each method names the scope it is called on. */
export class Tree {
	#scopes: Record<Name, Scope>;
	#given = 0;
	#ran: (d: number) => void;

	constructor(ctx: CreateContext) {
		const top = scope();
		const mid = top.child();
		this.#scopes = { top, mid, side: top.child(), leaf: mid.child() };
		this.#ran = ctx.outside('ran') as (d: number) => void;
		const aborted = ctx.outside('abort') as (n: Name) => void;
		for (const n of NAMES) this.#scopes[n].on(this.#scopes[n].signal, 'abort', () => aborted(n));
	}

	/** "Closes it: its children, then its signal, then its cleanups (newest first). Safe to call
	 *  twice." What it threw. */
	close(on: Name): number[] {
		return Tree.#threw(() => this.#scopes[on].close());
	}

	closed(on: Name): boolean {
		return this.#scopes[on].closed;
	}

	/** Gives `on` a cleanup that does nothing. What it threw (run at once on a closed scope). */
	defer(on: Name): number[] {
		return this.#give(on, { does: 'nothing' });
	}

	/** Gives `on` a cleanup that throws. */
	defer_throw(on: Name): number[] {
		return this.#give(on, { does: 'throw' });
	}

	/** Gives `on` a cleanup that closes `target`. */
	defer_close(on: Name, target: Name): number[] {
		return this.#give(on, { does: 'close', target });
	}

	/** Gives `on` a cleanup that gives `target` a cleanup that does nothing. */
	defer_give(on: Name, target: Name): number[] {
		return this.#give(on, { does: 'give', target });
	}

	#give(on: Name, plan: Plan): number[] {
		return Tree.#threw(() => this.#defer(on, plan));
	}

	#defer(on: Name, plan: Plan): void {
		const d = ++this.#given;
		this.#scopes[on].defer(() => {
			this.#ran(d);
			if (plan.does === 'throw') throw new Cleanup(d);
			if (plan.does === 'close') this.#scopes[plan.target].close();
			if (plan.does === 'give') this.#defer(plan.target, { does: 'nothing' });
		});
	}

	static #threw(this: void, run: () => void): number[] {
		try {
			run();
			return [];
		} catch (error) {
			return Tree.#numbers(error);
		}
	}

	static #numbers(this: void, error: unknown): number[] {
		if (error instanceof AggregateError) return error.errors.flatMap(Tree.#numbers);
		if (error instanceof Cleanup) return [error.d];
		throw error;
	}
}

/** What a cleanup that throws throws. */
class Cleanup extends Error {
	readonly d: number;

	constructor(d: number) {
		super(`cleanup ${d}`);
		this.d = d;
	}
}

export function make_tree(ctx: CreateContext): Tree {
	return new Tree(ctx);
}

function flat(t: Thrown): number[] {
	return Array.isArray(t) ? t.flatMap(flat) : [t];
}

/** What `close()` throws, as one value: the error itself, or an AggregateError of several. */
function as_thrown(errors: Thrown[]): Thrown | undefined {
	if (errors.length === 0) return undefined;
	return errors.length === 1 ? errors[0] : errors;
}

function unlink(s: S, k: Name): void {
	const p = s.parent[k];
	if (p === null) return;
	s.kids[p] = s.kids[p].filter((x) => x !== k);
	s.parent[k] = null;
}

/** `close()`: what it threw (empty: nothing). */
function close(s: S, n: Name): Thrown[] {
	if (s.closed[n]) return [];
	s.closed[n] = true;
	s.closing[n] = true;
	return finish(s, n, null) ?? [];
}

/** src/scope.ts `finish`: children newest first, the signal, the cleanups newest first, then the
 *  parent that waited on this close. Null: this close waits on a child's. */
function finish(s: S, l: Name, caught: Thrown[] | null): Thrown[] | null {
	let errors = caught;
	for (let k = s.kids[l].at(-1); k !== undefined; k = s.kids[l].at(-1)) {
		if (!s.closing[k]) {
			const t = as_thrown(close(s, k));
			if (t !== undefined) (errors ??= []).push(t);
		}
		if (s.closing[k]) {
			s.owed[k] = l;
			s.caught[l] = errors;
			return null;
		}
		if (s.kids[l].at(-1) === k) unlink(s, k);
	}
	void call('abort', l);
	const cleanups = s.held[l];
	s.held[l] = [];
	for (const d of cleanups.toReversed()) {
		const t = run(s, d);
		if (t !== undefined) (errors ??= []).push(t);
	}
	s.closing[l] = false;
	unlink(s, l);
	const owed = s.owed[l];
	if (owed === undefined) return errors;
	delete s.owed[l];
	const held = s.caught[owed] ?? null;
	delete s.caught[owed];
	const more = finish(s, owed, held);
	if (more === null) return errors;
	if (errors === null) return more;
	return [...errors, ...more];
}

/** A cleanup runs: what it threw. */
function run(s: S, d: number): Thrown | undefined {
	void call('ran', d);
	const plan = s.plans[d]!;
	if (plan.does === 'throw') return d;
	if (plan.does === 'close') return as_thrown(close(s, plan.target));
	if (plan.does === 'give') return give(s, plan.target, { does: 'nothing' });
	return undefined;
}

/** `defer()`: "on a closed scope it runs at once". What it threw. */
function give(s: S, on: Name, plan: Plan): Thrown | undefined {
	const d = ++s.given;
	s.plans[d] = plan;
	if (s.closed[on]) return run(s, d);
	s.held[on].push(d);
	return undefined;
}

export function close_scope(s: S, on: Name): number[] {
	return flat(close(s, on));
}

export function give_scope(s: S, on: Name, plan: Plan): number[] {
	const t = give(s, on, plan);
	return t === undefined ? [] : flat(t);
}

export const OUTSIDE = { ran: { returns: [undefined] }, abort: { returns: [undefined] } };

export const ALWAYS = {
	/** A closed scope holds no cleanup once its close is done. */
	nothing_left: (s: S): boolean =>
		Object.entries(s.held).every(
			([n, d]) => d.length === 0 || !s.closed[n as Name] || s.closing[n as Name]
		)
};
