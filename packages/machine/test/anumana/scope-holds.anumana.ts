/**
 * ScopeHolds (the JSDoc of `Scope` in src/scope.ts) on one real scope: listeners on a DOM target
 * and on a Node-style emitter (their removal may throw), a timer of 1 s, their early releases and
 * the close. "Listens until the scope closes (or the returned function is called); on a closed
 * scope it does not listen at all." A close aborts its signal first, then lets go what it holds
 * in the order it came, each once, and throws what a removal threw once all have gone. Each target
 * says when a listener is added or removed, and the signal when it aborts, so the order is checked.
 * Tasks: "a closed scope gives `STALE` without running `work`", and closing settles a waiting task
 * with `STALE` right then; its answer lands only while the scope is open.
 */
import {
	call,
	defineModel,
	defineSpec,
	need,
	wait,
	waiting,
	end,
	ref,
	sleep,
	spawn,
	type CreateContext,
	type ProcHandle,
	type Ref
} from 'anumana';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE } from '../../src/stale.ts';

type Target = 'dom' | 'dom-throws' | 'emitter' | 'emitter-throws';
const TIMER_MS = 1000;

interface Hold {
	h: number;
	timer: boolean;
	throws: boolean;
	st: 'live' | 'unset' | 'released' | 'freed' | 'fired';
	proc: ProcHandle | null;
}

interface S {
	closed: boolean;
	holds: Hold[];
	/** Tasks made, by number from 1: the calls still waiting on their work. */
	tasks: number;
}

/** What a removal that throws throws. */
class Removal extends Error {
	readonly h: number;

	constructor(h: number) {
		super(`removal ${h}`);
		this.h = h;
	}
}

/** A DOM target that says each listener added and removed. */
class Dom extends EventTarget {
	readonly #h: number;
	readonly #throws: boolean;
	readonly #said: (what: string, h: number) => void;

	constructor(h: number, throws: boolean, said: (what: string, h: number) => void) {
		super();
		this.#h = h;
		this.#throws = throws;
		this.#said = said;
	}

	override addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
		this.#said('added', this.#h);
		super.addEventListener(...args);
	}

	override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>): void {
		super.removeEventListener(...args);
		this.#said('removed', this.#h);
		if (this.#throws) throw new Removal(this.#h);
	}
}

/** A Node-style emitter that says each listener added and removed. */
class Emitter {
	readonly #h: number;
	readonly #throws: boolean;
	readonly #said: (what: string, h: number) => void;

	constructor(h: number, throws: boolean, said: (what: string, h: number) => void) {
		this.#h = h;
		this.#throws = throws;
		this.#said = said;
	}

	on(_type: string, _listener: () => void): void {
		this.#said('added', this.#h);
	}

	off(_type: string, _listener: () => void): void {
		this.#said('removed', this.#h);
		if (this.#throws) throw new Removal(this.#h);
	}
}

/** The scope, the holds given to it, and their early releases. */
class Holds {
	#scope: Scope = scope();
	#given = 0;
	#tasks = 0;
	#answers: Record<number, (answer: string) => void> = {};
	#said: (what: string, h: number) => void;

	constructor(ctx: CreateContext) {
		this.#said = ctx.outside('said') as (what: string, h: number) => void;
		const aborted = ctx.outside('aborted') as () => void;
		this.#scope.signal.addEventListener('abort', () => aborted());
	}

	/** "Listens to `type` on `target` until the scope closes (or the returned function is
	 *  called)." Its early release (one of this model's own, so each hold's is its own value). */
	on(target: Target): () => number[] {
		const h = ++this.#given;
		const throws = target.endsWith('throws');
		const release = target.startsWith('dom')
			? this.#scope.on(new Dom(h, throws, this.#said), 'ping', Holds.#nothing)
			: this.#scope.on(new Emitter(h, throws, this.#said), 'ping', Holds.#nothing);
		return Holds.#threw.bind(undefined, release);
	}

	/** "Runs `fn` once, after `when`, unless the scope closes first (or the returned function is
	 *  called)." */
	timeout(): () => number[] {
		const h = ++this.#given;
		const release = this.#scope.timeout(this.#said.bind(null, 'fired', h), TIMER_MS);
		return Holds.#threw.bind(undefined, release);
	}

	/** An early release runs: what it threw. */
	release(release: () => number[]): number[] {
		return release();
	}

	/** "Closes it: its children, then its signal, then what it holds and its cleanups. Throws what
	 *  the releases of what it holds threw." */
	/** "Runs `work` for this scope": its work says it ran, and waits for the world's answer. */
	task(): Promise<unknown> {
		const n = ++this.#tasks;
		return this.#scope.task(this.#work.bind(this, n));
	}

	#work(n: number): Promise<string> {
		this.#said('work', n);
		return new Promise(this.#keep.bind(this, n));
	}

	#keep(n: number, resolve: (answer: string) => void): void {
		this.#answers[n] = resolve;
	}

	/** Task `n`'s work answers. */
	static land(this: void, real: Holds, n: 1 | 2): void {
		real.#answers[n]?.(`answer ${n}`);
	}

	close(): number[] {
		return Holds.#threw(this.#scope.close.bind(this.#scope));
	}

	closed(): boolean {
		return this.#scope.closed;
	}

	static #nothing(this: void): void {}

	static #threw(this: void, run: () => void): number[] {
		try {
			run();
			return [];
		} catch (error) {
			return Holds.#numbers(error);
		}
	}

	static #numbers(this: void, error: unknown): number[] {
		if (error instanceof AggregateError) return error.errors.flatMap(Holds.#numbers);
		if (error instanceof Removal) return [error.h];
		throw error;
	}

	static make(this: void, ctx: CreateContext): Holds {
		return new Holds(ctx);
	}
}

function* fires(s: S, h: number) {
	yield sleep(TIMER_MS, 'timer');
	const x = s.holds[h - 1]!;
	x.st = 'fired';
	x.proc = null;
	void call_said('fired', h);
}

function call_said(what: string, h: number): unknown {
	return call('said', what, h);
}

/** Lets `x` go: what its removal threw. */
function free(x: Hold): number[] {
	if (x.timer) {
		if (x.proc !== null) end(x.proc);
		x.proc = null;
		return [];
	}
	void call_said('removed', x.h);
	return x.throws ? [x.h] : [];
}

function give(s: S, timer: boolean, throws: boolean): Ref<'release'> {
	const h = s.holds.length + 1;
	const x: Hold = { h, timer, throws, st: s.closed ? 'unset' : 'live', proc: null };
	s.holds.push(x);
	if (!s.closed) {
		if (timer) x.proc = spawn(fires(s, h), 'timer');
		else void call_said('added', h);
	}
	return ref('release', h);
}

const spec = defineSpec({
	of: Holds.make,
	state: { closed: false, holds: [], tasks: 0 } as S,
	actions: {
		on: (s: S, target: Target) => give(s, false, target.endsWith('throws')),
		timeout: (s: S) => give(s, true, false),
		/** "The returned function" lets go at once what is still held, once. */
		release(s: S, release: Ref<'release'>) {
			const x = s.holds[(release.key as number) - 1]!;
			if (x.st !== 'live') return [];
			x.st = 'released';
			return free(x);
		},
		close(s: S) {
			if (s.closed) return [];
			s.closed = true;
			void call('aborted');
			for (const n of [1, 2]) for (const h of waiting(`task ${n}`)) end(h, STALE);
			const threw: number[] = [];
			for (const x of s.holds.filter((y) => y.st === 'live')) {
				x.st = 'freed';
				threw.push(...free(x));
			}
			return threw;
		},
		closed: (s: S) => s.closed,
		/** "Closing aborts `signal` and settles the task with `STALE` right then, even when `work`
		 *  never finishes: an answer only lands while its scope is open. A closed scope gives
		 *  `STALE` without running `work`." */
		*task(s: S) {
			const n = ++s.tasks;
			if (s.closed) return STALE;
			void call_said('work', n);
			yield wait(`task ${n}`);
			return undefined;
		}
	},
	world: {
		/** Task `n`'s work answers while its scope is open. */
		'work.lands'(s: S, n: 1 | 2) {
			const h = waiting(`task ${n}`)[0];
			need(h !== undefined);
			end(h!, `answer ${n}`);
		}
	},
	outside: { said: { returns: [undefined] }, aborted: { returns: [undefined] } },
	always: {
		/** Each hold is let go at most once (the targets say each removal). */
		runs_once: (s: S) => s.holds.every((x) => x.st !== 'live' || !s.closed)
	}
});

export default defineModel({
	spec,
	create: Holds.make,
	world: { 'work.lands': Holds.land },
	limits: { steps: 7, each: { on: 2, timeout: 1, close: 2, task: 2 } }
});
