import { bug } from 'anumana/code';
import * as rt from './run.ts';
import { definition } from './run.ts';
import { machine_error, report } from './messages.ts';
import type { Life, Scope } from './scope.ts';
import { STALE, type Stale } from './stale.ts';

/** What a build is handed: the owner's signal, and a way to give back a change it made. */
export interface Staging {
	/** Aborts when the owner closes (or once the stage ended). */
	readonly signal: AbortSignal;
	/** Runs `step` unless the stage commits: when the owner closes first, the build fails or gives
	 *  `STALE`, or the commit throws. At once when that has already happened. */
	readonly discard: (step: () => void) => void;
}

export interface StageOptions<B> {
	/** Names the stage in messages. Default `stage`. */
	name?: string;
	/** Builds the change off to the side: no live writes, or only ones it gives back (`discard`). */
	build: (staging: Staging) => B | PromiseLike<B>;
	/** Switches the change in, in one synchronous step. `undo` gives back a step already taken,
	 *  should a later one throw. */
	commit: (built: B, undo: (step: () => void) => void) => void;
}

export interface Stage<B> {
	/** What the build made, once it is made; `STALE` when the owner closed first or the build gave
	 *  `STALE` (the stage is then discarded). Rejects with the build's error. */
	readonly ready: Promise<B | Stale>;
	/** Switches the change in: true once done, false when refused (not built yet, the owner closed,
	 *  or already committed or discarded). Throws what `commit` threw, after putting it back. */
	commit(): boolean;
}

type StageStates = {
	building: {};
	built: { value: unknown };
	committing: {};
	committed: {};
	discarded: {};
};
const stage_steps = {
	building: ['built', 'discarded'],
	built: ['committing', 'discarded'],
	committing: ['committed', 'discarded'],
	committed: [],
	discarded: []
} as const;

/** @internal The stage machine as a production build carries it (what `$machine` would write for
 *  it: test/stage-definition.test.ts holds it to `define`'s reading of the steps). */
export const STAGE_COMPILED: Parameters<typeof rt.compiled> = ['stage', 5, 0, [18, 20, 24, 0, 0]];

// @why a bundler folds a gate written in its own module before it splits chunks, never one imported from another, so an imported gate keeps define in every production boot (test: test/stage-definition.test.ts › a production bundle of stage carries no define, though stage loads in a chunk of its own)
const RULES: boolean =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

const BUILDING = (RULES ? 'building' : 0) as 'building';
const BUILT = (RULES ? 'built' : 1) as 'built';
const COMMITTING = (RULES ? 'committing' : 2) as 'committing';
const COMMITTED = (RULES ? 'committed' : 3) as 'committed';
const DISCARDED = (RULES ? 'discarded' : 4) as 'discarded';

const stage_machine: rt.Def<StageStates, typeof stage_steps, 'building'> = RULES
	? definition<StageStates>()({ name: 'stage', initial: 'building', steps: stage_steps })
	: (rt.compiled(...STAGE_COMPILED) as rt.Def<StageStates, typeof stage_steps, 'building'>);

class Staged<B> implements Stage<B> {
	readonly ready: Promise<B | Stale>;
	_name: string;
	_commit: (built: B, undo: (step: () => void) => void) => void;
	_m = rt.create(stage_machine);
	_life: Life;
	_steps: (() => void)[] = [];

	constructor(owner: Scope | Life, o: StageOptions<B>) {
		for (const option of ['build', 'commit'] as const)
			if (typeof o[option] !== 'function')
				throw machine_error('machine_bad_option', {
					option,
					value: typeof o[option],
					rule: 'a function'
				});
		this._name = o.name ?? 'stage';
		this._commit = o.commit;
		const life = (this._life = (owner as Life).child());
		life.defer(() => {
			const kind = this._m.$kind;
			if (
				bug('close_discards_committing')
					? kind !== COMMITTED
					: kind === BUILDING || (!bug('close_skips_built') && kind === BUILT)
			)
				this._discard();
		});
		const staging: Staging = {
			signal: life.signal,
			discard: (step) => {
				const kind = this._m.$kind;
				if (!bug('late_give_kept') && kind === DISCARDED) run([step], this._name);
				else if (kind !== COMMITTED) this._steps.push(step);
			}
		};
		this.ready = (
			bug('close_keeps_ready')
				? (Promise.resolve(o.build(staging)) as never)
				: life.task(() => o.build(staging))
		).then(
			(built) => {
				if (built === STALE) {
					if (!bug('stale_keeps_building')) this._discard();
				} else this._m.$move((RULES ? 'building' : 0) as 'building', BUILT, { value: built });
				if (bug('ready_stale_on_value')) return STALE as never;
				if (bug('land_keeps_ready')) return new Promise<never>(() => {});
				return built;
			},
			(error: unknown) => {
				this._discard();
				throw error;
			}
		);
	}

	_discard(): void {
		const kind = this._m.$kind;
		if (kind === COMMITTED || (!bug('rerun_on_late_throw') && kind === DISCARDED)) return;
		if (!bug('rerun_on_late_throw') || kind !== DISCARDED) this._m.$go(DISCARDED);
		const steps = this._steps;
		if (!bug('rerun_on_late_throw')) this._steps = [];
		run(steps, this._name);
		this._life.close();
	}

	commit(): boolean {
		const s = this._m.now;
		if (
			(bug('commit_unbuilt') ? s.kind !== BUILT && s.kind !== BUILDING : s.kind !== BUILT) ||
			(!bug('commit_after_close') && this._life.closed)
		)
			return false;
		this._m.$go(COMMITTING);
		const undo: (() => void)[] = [];
		try {
			this._commit((s as { value?: unknown }).value as B, (step) => void undo.push(step));
		} catch (error) {
			if (bug('discard_before_undo')) {
				this._discard();
				run(undo, this._name);
			} else {
				run(bug('undo_oldest_first') ? undo.reverse() : undo, this._name);
				this._discard();
			}
			if (bug('throw_returns_false')) return false;
			throw error;
		}
		if (bug('commit_runs_undo')) run(undo, this._name);
		this._m.$go(COMMITTED);
		if (bug('commit_runs_discards')) run(this._steps, this._name);
		this._steps = [];
		if (!bug('commit_keeps_life')) this._life.close();
		return true;
	}
}

function run(steps: (() => void)[], name: string): void {
	if (bug('discard_oldest_first')) {
		for (let i = 0; i < steps.length; i++) {
			try {
				steps[i]();
			} catch (error) {
				report('machine_stage_step_failed', { name }, error);
			}
		}
	} else {
		for (let i = steps.length - 1; i >= 0; i--) {
			try {
				steps[i]();
			} catch (error) {
				if (!bug('step_throw_unsaid')) report('machine_stage_step_failed', { name }, error);
				if (bug('stage_throw_stops_rest')) return;
			}
		}
	}
}

/**
 * A change that takes several steps, built off to the side and then switched in with one
 * synchronous step, or thrown away whole, owned by `owner`. Live state is never half-changed.
 *
 *   const next = stage(visit, {
 *     name: 'navigation',
 *     build: async ({ signal, discard }) => {
 *       const page = await fetch_page(url, signal);
 *       const sheet = inert_sheet(page);        // a change off to the side: styles nothing yet
 *       discard(() => sheet.remove());          // taken back unless the stage commits
 *       return { page, sheet };
 *     },
 *     commit: ({ page, sheet }, undo) => {
 *       sheet.media = 'all';
 *       undo(() => (sheet.media = 'not all')); // put back if a later step of the commit throws
 *       swap_in(page);
 *     }
 *   });
 *   if ((await next.ready) === STALE) return; // the visit was left: everything built is discarded
 *   next.commit();                            // false: refused (not built, or the visit was left)
 *
 * - When the owner closes before the commit (a newer navigation, a refresh that took over), every
 *   `discard` step the build gave runs, newest first, and `ready` is `STALE`. A build still running
 *   then gets a closed signal, and a `discard` step it gives afterwards runs at once: a build that
 *   lands late leaves nothing behind.
 * - `commit()` runs `commit` once, synchronously, so nothing interleaves inside it. It is refused
 *   (`false`) until the build is ready, once the owner closed, and after a first commit. A commit
 *   that closes the owner itself (switching the page in moves the navigation on) is still a commit:
 *   nothing it switched in is discarded. After a commit, a `discard` step is dropped: the change is
 *   live.
 * - A `commit` that throws puts back what it already changed (its `undo` steps, newest first), then
 *   discards what the build made, and `commit()` throws its error. A build that throws discards
 *   too, and `ready` rejects with its error. A build that gives `STALE` discards the same way, and
 *   `ready` is `STALE`.
 * - A `discard` or `undo` step that throws does not stop the others; it is said once
 *   (`machine_stage_step_failed`).
 * - A stage that committed or was discarded leaves nothing on its owner: its life there is a child
 *   scope of the owner, closed once it ends.
 */
export function stage<B>(owner: Scope | Life, options: StageOptions<B>): Stage<B> {
	return new Staged<B>(owner, options);
}
