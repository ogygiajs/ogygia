/**
 * Waits (internal/formal/designs/Waits.tla, over the stage machine's steps) on the real `Run`:
 * two waiters wait for any state while the machine goes, moves from a state it may have left, and
 * stops, in every order. A wait settles with its state, or STALE once that state can no longer come.
 */
import { always, can, model, notChecked, pick, reaches, state } from 'anumana';
import { create, define, type Run, type State } from '../../src/run.ts';
import { STALE, type Stale } from '../../src/stale.ts';

const STEPS: Readonly<Record<string, readonly string[]>> = {
	building: ['built', 'discarded'],
	built: ['committing', 'discarded'],
	committing: ['committed', 'discarded'],
	committed: [],
	discarded: []
};
const STATES = Object.keys(STEPS) as [string, ...string[]];
const TARGETS = ['built', 'committing', 'committed', 'discarded'] as const;
const PAIRS = Object.entries(STEPS).flatMap(pairs_of) as [string, ...string[]];
const WAITERS = ['w1', 'w2'] as const;
type Waiter = (typeof WAITERS)[number];

function pairs_of([from, tos]: [string, readonly string[]]): string[] {
	return tos.map(pair.bind(null, from));
}

function pair(from: string, to: string): string {
	return `${from}>${to}`;
}

/** The states `s` reaches in one or more steps, read from the steps as written. */
function reach(s: string): string[] {
	const out = new Set<string>();
	const todo = [...STEPS[s]!];
	for (let x = todo.pop(); x !== undefined; x = todo.pop())
		if (!out.has(x)) {
			out.add(x);
			todo.push(...STEPS[x]!);
		}
	return [...out];
}

interface Wait {
	kind: string;
	status: 'pending' | 'value' | 'stale';
	got: string;
}

/** The real machine, two waiters, and what each wait and move gave. */
class WaitsWorld {
	#machine: Run = create(
		define({ name: 'stage', initial: 'building', steps: { ...STEPS } }) as never
	) as Run;
	seen = state({
		state: 'building',
		stopped: false,
		waits: {} as Partial<Record<Waiter, Wait>>,
		stale_too_soon: false,
		moved_after_stop: false,
		moved_from_elsewhere: false
	});

	wait(): void {
		const w = pick(...WAITERS);
		const kind = pick(...STATES);
		if (this.seen.waits[w] !== undefined) return;
		const wait: Wait = { kind, status: 'pending', got: '' };
		this.seen.waits[w] = wait;
		void this.#machine.$wait(kind).then(this.#settled.bind(this, wait));
	}

	go(): void {
		const to = pick(...TARGETS);
		if (!STEPS[this.seen.state]!.includes(to)) return;
		const was = this.seen.state;
		this.#machine.$go(to);
		this.#moved(was);
	}

	move(): void {
		const [from, to] = pick(...PAIRS).split('>') as [string, string];
		const was = this.seen.state;
		const moved = this.#machine.$move(from, to);
		if (moved && was !== from) this.seen.moved_from_elsewhere = true;
		this.#moved(was);
	}

	stop(): void {
		this.seen.stopped = true;
		this.#machine.stop();
	}

	never_hangs(): boolean {
		return Object.values(this.seen.waits).every(this.#can_still_come.bind(this));
	}

	value_is_its_state(): boolean {
		return Object.values(this.seen.waits).every(WaitsWorld.#got_its_kind);
	}

	stale_only_when_out(): boolean {
		return !this.seen.stale_too_soon;
	}

	no_move_after_stop(): boolean {
		return !this.seen.moved_after_stop;
	}

	moves_only_from_its_from(): boolean {
		return !this.seen.moved_from_elsewhere;
	}

	got_three_steps_away(): boolean {
		return Object.values(this.seen.waits).some(WaitsWorld.#got_committed);
	}

	#moved(was: string): void {
		const now = String(this.#machine.$kind);
		if (this.seen.stopped && now !== was) this.seen.moved_after_stop = true;
		this.seen.state = now;
	}

	#settled(wait: Wait, value: State | Stale): void {
		if (value === STALE) {
			wait.status = 'stale';
			if (!this.seen.stopped && reach(this.seen.state).includes(wait.kind))
				this.seen.stale_too_soon = true;
		} else {
			wait.status = 'value';
			wait.got = value.kind;
		}
	}

	#can_still_come(wait: Wait): boolean {
		return (
			wait.status !== 'pending' ||
			(!this.seen.stopped && reach(this.seen.state).includes(wait.kind))
		);
	}

	static #got_its_kind(this: void, wait: Wait): boolean {
		return wait.status !== 'value' || wait.got === wait.kind;
	}

	static #got_committed(this: void, wait: Wait): boolean {
		return wait.status === 'value' && wait.kind === 'committed';
	}
}

function setup(): void {
	const w = new WaitsWorld();
	can('a waiter waits for a state', w.wait.bind(w));
	can('the machine goes along a step', w.go.bind(w));
	can('move(from, to) is called', w.move.bind(w));
	can('the machine stops', w.stop.bind(w));
	always('no wait is left out once its state cannot come', w.never_hangs.bind(w));
	always('a wait settles with the state it waited for', w.value_is_its_state.bind(w));
	always('STALE only when the state is out of reach', w.stale_only_when_out.bind(w));
	always('no move after stop()', w.no_move_after_stop.bind(w));
	always('move(from, to) moves only while still in from', w.moves_only_from_its_from.bind(w));
	reaches('a wait for a state three steps away gets it', w.got_three_steps_away.bind(w));
	notChecked(
		'a wait for a state the machine does not have (dev throws, production gives STALE)',
		'states with timeouts, and data carried into a state',
		'more than two waits on one machine, one each'
	);
}

model('waits', { steps: 6 }, setup);
