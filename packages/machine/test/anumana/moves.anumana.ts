/**
 * Moves (internal/formal/designs/Moves.tla) on the real `Run`, its observers and its visits'
 * cleanups: the app moves a machine, and each of two observers, told a move, and each cleanup of a
 * visit left, may move it again at once, nested, up to three moves in all (the hand bound that
 * stands for every move returning).
 */
import './rules-on.ts';
import { always, can, model, notChecked, pick, reaches, state } from 'anumana';
import { create, define, observe, type Run, type State } from '../../src/run.ts';

const STEPS: Readonly<Record<string, readonly string[]>> = { a: ['b', 'c'], b: ['c'], c: ['a'] };
const OBSERVERS = [0, 1] as const;
const MAX_MOVES = 3;

/** The real machine, two observers, a cleanup on each visit, and what each heard and ran. */
class MovesWorld {
	#machine: Run = create(define({ name: 'm', initial: 'a', steps: { ...STEPS } }) as never) as Run;
	seen = state({
		/** Every move made, in the order made. */
		log: [] as string[],
		heard: [[], []] as string[][],
		/** By visit (the machine's epoch): how often its cleanup ran; absent, none was set. */
		ran: {} as Record<number, number>,
		epoch: 0
	});

	constructor() {
		for (const o of OBSERVERS) observe(this.#hear.bind(this, o));
		this.#keep_visit();
	}

	app_moves(): void {
		if (this.seen.log.length >= MAX_MOVES) return;
		this.#move(pick(...this.#legal()));
	}

	heard_in_order(): boolean {
		return this.seen.heard.every(this.#prefix_of_log.bind(this));
	}

	heard_all(): boolean {
		return this.seen.heard.every(this.#same_as_log.bind(this));
	}

	cleanup_once(): boolean {
		return Object.values(this.seen.ran).every(MovesWorld.#at_most_once);
	}

	cleanup_ran(): boolean {
		return Object.entries(this.seen.ran).every(this.#ran_if_left.bind(this));
	}

	nested_twice(): boolean {
		return (
			this.seen.log.length === MAX_MOVES && Object.keys(this.seen.ran).length === MAX_MOVES + 1
		);
	}

	#hear(o: number, _: string, from: State, to: State | null): void {
		this.seen.heard[o]!.push(`${from.kind}>${to?.kind ?? 'stop'}`);
		this.#maybe_nest();
	}

	#clean(visit: number): void {
		this.seen.ran[visit] = (this.seen.ran[visit] ?? 0) + 1;
		this.#maybe_nest();
	}

	/** Once the bound is reached, no choice: a pick then only makes runs that end alike. */
	#maybe_nest(): void {
		if (this.seen.log.length >= MAX_MOVES) return;
		const to = pick('none', ...this.#legal());
		if (to !== 'none') this.#move(to);
	}

	/** The steps the machine can take from where it is now. */
	#legal(): [string, ...string[]] {
		return STEPS[String(this.#machine.$kind)] as [string, ...string[]];
	}

	#move(to: string): void {
		this.seen.log.push(`${String(this.#machine.$kind)}>${to}`);
		this.#machine.$go(to);
		this.#keep_visit();
	}

	/** Sets the cleanup of the visit the machine is in, once. */
	#keep_visit(): void {
		const epoch = this.#machine.epoch;
		this.seen.epoch = epoch;
		if (epoch in this.seen.ran) return;
		this.seen.ran[epoch] = 0;
		this.#machine.visit().defer(this.#clean.bind(this, epoch));
	}

	#prefix_of_log(heard: readonly string[]): boolean {
		return heard.every(MovesWorld.#at_same_place.bind(undefined, this.seen.log));
	}

	#same_as_log(heard: readonly string[]): boolean {
		return heard.join() === this.seen.log.join();
	}

	#ran_if_left([visit, ran]: [string, number]): boolean {
		return Number(visit) === this.seen.epoch || ran === 1;
	}

	static #at_same_place(this: void, log: readonly string[], move: string, i: number): boolean {
		return log[i] === move;
	}

	static #at_most_once(this: void, ran: number): boolean {
		return ran <= 1;
	}
}

function setup(): void {
	const w = new MovesWorld();
	can('the app moves the machine', w.app_moves.bind(w));
	always('every observer hears moves in the order they were made', w.heard_in_order.bind(w));
	always(
		'every observer hears every move, also one made while observers were told',
		w.heard_all.bind(w)
	);
	always('the cleanup of a visit runs at most once', w.cleanup_once.bind(w));
	always('the cleanup of every visit left ran', w.cleanup_ran.bind(w));
	reaches('three moves, two of them nested', w.nested_twice.bind(w));
	notChecked(
		'that every move returns (MovesReturn): code that loops for ever needs a step budget, and here every observer and cleanup stops moving after three moves',
		'visits passed through inside a nested move before any code could set their cleanup: a cleanup is set on the visit current when each move returns',
		'more than two observers, or a stop() told to observers'
	);
}

model('moves', { steps: 3 }, setup);
