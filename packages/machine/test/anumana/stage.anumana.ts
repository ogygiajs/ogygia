/**
 * Stage (internal/formal/designs/Stage.tla, promises/StagePromise.tla) on the real `stage()` on a
 * real `scope()`: the build is a request whose answer is a value, STALE or a throw; it gives discard
 * steps; `commit()` is called and the owner closes at any time. The app's commit and the signal's
 * listener take the app's steps inside them (give a step, call `commit()`, close the owner), and
 * every step returns or throws, in every order.
 */
import { always, can, eventually, model, net, notChecked, pick, reaches, state } from 'anumana';
import { scope, type Scope } from '../../src/scope.ts';
import { stage, type Stage, type Staging } from '../../src/stage.ts';
import { STALE, type Stale } from '../../src/stale.ts';

/** Discard and undo steps given in one run. */
const MAX_STEPS = 3;

type Kind = 'discard' | 'undo';
type Built = { built: true };

const BUILT: Built = { built: true };

/** The build's throw. */
class BuildThrew extends Error {}

/** The app's commit's throw. */
class CommitThrew extends Error {}

/** A step's throw. */
class StepThrew extends Error {}

/** A real stage on a real owner, the app's build, commit and steps, and what each gave. */
class StageWorld {
	#owner: Scope = scope();
	#staging: Staging | null = null;
	#stage: Stage<Built | Stale> | null = null;
	seen = state({
		made: false,
		/** The owner's close was called. */
		closed: false,
		closed_before_land: false,
		build: 'running' as 'running' | 'landed' | 'stale' | 'threw',
		ready: 'pending' as 'pending' | 'value' | 'stale' | 'rejected',
		kinds: [] as Kind[],
		/** Run at once as it was given: the stage had ended. */
		late: [] as boolean[],
		throws: [] as boolean[],
		ran: [] as number[],
		order: [] as number[],
		threw: 0,
		said: 0,
		committed: false,
		commit_threw: false,
		app_commits: 0,
		app_commit_refused: false,
		rethrow_lost: false,
		aborted: false,
		/** In this step, a commit closed the owner from inside the app's commit. */
		closed_inside_commit: false
	});

	constructor() {
		net.serve(StageWorld.#answer, { stateless: true, disable: ['late bodies'] });
		console.error = this.#said.bind(this);
	}

	make(): void {
		this.#new_step();
		if (this.#stage !== null) return;
		this.seen.made = true;
		this.#stage = stage(this.#owner, {
			build: this.#build.bind(this),
			commit: this.#app_commit.bind(this)
		});
		this.#stage.ready.then(this.#ready.bind(this), this.#rejected.bind(this));
	}

	give(): void {
		this.#new_step();
		if (this.#staging === null || this.seen.kinds.length >= MAX_STEPS) return;
		this.#give('discard', this.#staging.discard);
	}

	commit(): void {
		this.#new_step();
		if (this.#stage !== null) this.#call_commit();
	}

	close(): void {
		this.#new_step();
		if (this.#stage !== null && !this.seen.closed) this.#close();
	}

	each_step_runs_once(): boolean {
		return this.seen.ran.every(StageWorld.#at_most_once);
	}

	all_given_back(): boolean {
		return !this.#discarded() || this.seen.ran.every(StageWorld.#once);
	}

	newest_first_undo_first(): boolean {
		const held = this.seen.order.filter(this.#held.bind(this));
		return held.every(this.#in_order.bind(this, held));
	}

	committed_keeps(): boolean {
		return !this.seen.committed || this.seen.order.length === 0;
	}

	said_once(): boolean {
		return this.seen.said === this.seen.threw;
	}

	signal_aborts_once_ended(): boolean {
		return !(this.seen.committed || this.#discarded()) || this.seen.aborted;
	}

	/** It cannot break while the machine's own guard stands: a commit() past the guard makes an
	 *  illegal move, which throws, and `throws_on` sees that. */
	commit_refused(): boolean {
		return !this.seen.app_commit_refused;
	}

	throws_on(): boolean {
		return !this.seen.rethrow_lost;
	}

	/** As TLA's ReadyAnswers: STALE when the owner closed first or the build gave STALE, else
	 *  the build's value or its rejection. */
	ready_answers(): boolean {
		const s = this.seen;
		if (s.ready === 'pending') return true;
		if (s.closed_before_land || s.build === 'stale') return s.ready === 'stale';
		if (s.build === 'landed') return s.ready === 'value';
		return s.build === 'threw' && s.ready === 'rejected';
	}

	ready_settles(): boolean {
		return !this.seen.made || this.seen.ready !== 'pending';
	}

	closed_by_its_commit(): boolean {
		return this.seen.closed_inside_commit;
	}

	/** The witnesses of `reaches` say what happened in this step only: kept, they would split every later state in two. */
	#new_step(): void {
		this.seen.closed_inside_commit = false;
	}

	/** The stage gave back what it made: the owner closed, the build gave STALE or threw, or the
	 *  app's commit threw, and no commit returned. */
	#discarded(): boolean {
		const s = this.seen;
		return (
			!s.committed && (s.closed || s.ready === 'stale' || s.ready === 'rejected' || s.commit_threw)
		);
	}

	#held(i: number): boolean {
		return !this.seen.late[i];
	}

	/** Undo steps first, newest first, then discard steps, newest first. */
	#in_order(held: readonly number[], step: number, at: number): boolean {
		if (at === 0) return true;
		const before = held[at - 1]!;
		const kinds = this.seen.kinds;
		if (kinds[before] === 'discard' && kinds[step] === 'undo') return false;
		return kinds[before] !== kinds[step] || before > step;
	}

	#give(kind: Kind, give: (step: () => void) => void): void {
		const i = this.seen.kinds.length;
		this.seen.kinds.push(kind);
		this.seen.late.push(false);
		this.seen.throws.push(pick(false, true));
		this.seen.ran.push(0);
		try {
			give(this.#step.bind(this, i));
		} finally {
			this.seen.late[i] = this.seen.ran[i]! > 0;
		}
	}

	#step(i: number): void {
		this.seen.ran[i]!++;
		this.seen.order.push(i);
		if (!this.seen.throws[i]) return;
		this.seen.threw++;
		throw new StepThrew(`step ${i} throws`);
	}

	#close(): void {
		this.seen.closed = true;
		if (this.seen.build === 'running') this.seen.closed_before_land = true;
		this.#owner.close();
	}

	#call_commit(): void {
		const before = this.seen.app_commits;
		const threw = this.seen.commit_threw;
		try {
			if (this.#stage?.commit() === true) this.seen.committed = true;
			if (this.seen.commit_threw !== threw) this.seen.rethrow_lost = true;
		} catch (error) {
			if (!(error instanceof CommitThrew) || this.seen.app_commits === before)
				this.seen.rethrow_lost = true;
		}
	}

	#build(staging: Staging): Promise<Built | Stale> {
		this.#staging = staging;
		staging.signal.addEventListener('abort', this.#on_abort.bind(this));
		return fetch('/build').then(StageWorld.#text).then(this.#landed.bind(this));
	}

	#landed(text: string): Built | Stale {
		if (text === 'stale') {
			this.seen.build = 'stale';
			return STALE;
		}
		if (text === 'throws') {
			this.seen.build = 'threw';
			throw new BuildThrew('the build throws');
		}
		this.seen.build = 'landed';
		return BUILT;
	}

	#app_commit(_built: Built | Stale, undo: (step: () => void) => void): void {
		const s = this.seen;
		if (s.build !== 'landed' || s.closed || s.app_commits > 0) s.app_commit_refused = true;
		s.app_commits++;
		const acts: [string, ...string[]] = ['none', 'commit'];
		if (s.kinds.length < MAX_STEPS) acts.push('undo', 'discard');
		if (s.kinds.length + 1 < MAX_STEPS) acts.push('two undos');
		if (!s.closed) acts.push('close');
		const act = pick(...acts);
		if (act === 'two undos') {
			this.#give('undo', undo);
			this.#give('undo', undo);
		} else if (act === 'undo') this.#give('undo', undo);
		else if (act === 'discard' && this.#staging !== null)
			this.#give('discard', this.#staging.discard);
		else if (act === 'commit') this.#call_commit();
		else if (act === 'close') {
			this.#close();
			s.closed_inside_commit = true;
		}
		if (pick('returns', 'throws') === 'returns') return;
		s.commit_threw = true;
		throw new CommitThrew('the app’s commit throws');
	}

	#on_abort(): void {
		this.seen.aborted = true;
		const acts: [string, ...string[]] = ['none', 'commit'];
		if (this.seen.kinds.length < MAX_STEPS) acts.push('discard');
		const act = pick(...acts);
		if (act === 'discard' && this.#staging !== null) this.#give('discard', this.#staging.discard);
		else if (act === 'commit') this.#call_commit();
	}

	#ready(value: Built | Stale): void {
		this.seen.ready = value === STALE ? 'stale' : 'value';
	}

	#rejected(): void {
		this.seen.ready = 'rejected';
	}

	#said(): void {
		this.seen.said++;
	}

	static #answer(this: void): string {
		return pick('value', 'stale', 'throws');
	}

	static #text(this: void, response: Response): Promise<string> {
		return response.text();
	}

	static #at_most_once(this: void, n: number): boolean {
		return n <= 1;
	}

	static #once(this: void, n: number): boolean {
		return n === 1;
	}
}

function setup(): void {
	const w = new StageWorld();
	can('the app makes the stage', w.make.bind(w));
	can('the build gives a discard step', w.give.bind(w));
	can('commit() is called', w.commit.bind(w));
	can('the owner closes', w.close.bind(w));
	always('each step runs at most once', w.each_step_runs_once.bind(w));
	always(
		'a stage given back runs every step it holds, and runs a step given later at once',
		w.all_given_back.bind(w)
	);
	always(
		'steps given back run undo steps first, then discard steps, each newest first',
		w.newest_first_undo_first.bind(w)
	);
	always(
		'a commit that returns runs no step: what it switched in stays',
		w.committed_keeps.bind(w)
	);
	always('each step that throws is said once', w.said_once.bind(w));
	always('once the stage ended, its signal is aborted', w.signal_aborts_once_ended.bind(w));
	always(
		"the app's commit runs once, only once the build landed and while the owner is open",
		w.commit_refused.bind(w)
	);
	always("commit() throws only what the app's commit threw", w.throws_on.bind(w));
	always(
		"ready is STALE when the owner closed before the build landed or the build gave STALE, else the build's value or its rejection",
		w.ready_answers.bind(w)
	);
	eventually('once the stage is made, ready settles', w.ready_settles.bind(w));
	reaches("a commit closes the owner from inside the app's commit", w.closed_by_its_commit.bind(w));
	notChecked(
		"the owner's close of a built stage returning (close_hangs): a close that never returns spins, and anumana has no sync step budget",
		'a build that throws or returns before it awaits, and an owner closed before the stage is made',
		`more than ${MAX_STEPS} discard and undo steps, or a step that does more than return or throw`,
		'the name option'
	);
}

model('stage', { steps: 8 }, setup);
