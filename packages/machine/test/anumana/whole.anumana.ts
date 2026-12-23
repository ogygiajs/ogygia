/**
 * Whole (internal/formal/designs/Whole.tla, promises/StalePromise.tla) on the real `scope.task()`
 * and `whole()`: a task waits on two parts at once (`Promise.all`), each a request whose answer is
 * a value or STALE, in any order, while the scope may close first.
 */
import { always, can, eventually, model, net, notChecked, pick, reaches, state } from 'anumana';
import type { NetRequest } from 'anumana';
import { scope, type Scope } from '../../src/scope.ts';
import { STALE, type Stale } from '../../src/stale.ts';

const PARTS = ['p1', 'p2'] as const;
type Part = (typeof PARTS)[number];
type Settled = 'pending' | 'value' | 'stale';

/** A real scope, a task on two parts, and what each settled with. */
class WholeWorld {
	#scope: Scope = scope();
	seen = state({
		started: false,
		open: true,
		parts: { p1: 'pending', p2: 'pending' } as Record<Part, Settled>,
		result: 'pending' as Settled | 'threw',
		late_answer: false
	});

	constructor() {
		net.serve(this.#answer.bind(this), { stateless: true, disable: ['late bodies'] });
	}

	start(): void {
		if (this.seen.started) return;
		this.seen.started = true;
		this.#scope.task(this.#work.bind(this)).then(this.#settled.bind(this), this.#threw.bind(this));
	}

	close(): void {
		if (!this.seen.open) return;
		this.seen.open = false;
		this.#scope.close();
	}

	fresh(): boolean {
		return this.seen.result !== 'value' || !Object.values(this.seen.parts).includes('stale');
	}

	never_hangs(): boolean {
		return !this.seen.started || this.seen.open || this.seen.result !== 'pending';
	}

	no_late_answer(): boolean {
		return !this.seen.late_answer;
	}

	settles(): boolean {
		return !this.seen.started || this.seen.result !== 'pending';
	}

	never_throws(): boolean {
		return this.seen.result !== 'threw';
	}

	closed_after_parts(): boolean {
		return !this.seen.open && !Object.values(this.seen.parts).includes('pending');
	}

	#answer(request: NetRequest): string {
		return `${request.url}:${pick('value', 'stale')}`;
	}

	#work(): Promise<unknown[]> {
		return Promise.all(PARTS.map(this.#part.bind(this)));
	}

	async #part(p: Part): Promise<string | Stale> {
		const text = await (await fetch(`/${p}`)).text();
		const got = text.endsWith(':stale') ? 'stale' : 'value';
		this.seen.parts[p] = got;
		return got === 'stale' ? STALE : got;
	}

	#settled(value: unknown): void {
		this.seen.result = value === STALE ? 'stale' : 'value';
		if (value !== STALE && !this.seen.open) this.seen.late_answer = true;
	}

	#threw(): void {
		this.seen.result = 'threw';
	}
}

function setup(): void {
	const w = new WholeWorld();
	can('the task starts', w.start.bind(w));
	can('the scope closes', w.close.bind(w));
	always('a result is fresh only if no part was STALE', w.fresh.bind(w));
	always('a close settles the task at once', w.never_hangs.bind(w));
	always('work that lands after the close gives no answer', w.no_late_answer.bind(w));
	always('the task never rejects', w.never_throws.bind(w));
	eventually('once every part settled, the task settles', w.settles.bind(w));
	reaches('the scope closes after every part settled', w.closed_after_parts.bind(w));
	notChecked(
		'more than two parts, and parts that reject',
		'a task whose work throws, or closes its own scope before it returns'
	);
}

model('whole', { steps: 6 }, setup);
