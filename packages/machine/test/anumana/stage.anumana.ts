/**
 * Stage (was internal/formal/designs/Stage.tla) on the real `stage()`: a build that fetches (it
 * lands, gives STALE or fails), up to three discard steps given (some throw), a commit whose app
 * code returns, throws or closes the owner, `ready`, and the owner closing, in every order.
 */
import {
	any,
	call,
	defineModel,
	defineSpec,
	end,
	fails,
	need,
	spawn,
	wait,
	type ProcHandle
} from 'anumana';
import { scope, type Scope } from '../../src/scope.ts';
import { stage, type Stage, type Staging } from '../../src/stage.ts';
import { STALE } from '../../src/stale.ts';

type How = 'returns' | 'throws' | 'closes';

/** The real stage, its owner, and app code whose steps report themselves. */
class StageRig {
	readonly #owner: Scope = scope();
	readonly #step: (id: string) => void;
	readonly #commit: (built: unknown) => void;
	#stage: Stage<unknown> | null = null;
	#staging: Staging | null = null;
	#how: How = 'returns';
	#given = 0;

	constructor(
		step: (id: string) => void,
		commit: (built: unknown) => void,
		said: (code: string) => void
	) {
		this.#step = step;
		this.#commit = commit;
		console.error = () => said('machine_stage_step_failed');
	}

	make(): void {
		this.#stage = stage(this.#owner, {
			build: async (staging) => {
				this.#staging = staging;
				const r = await fetch('http://localhost/build', { signal: staging.signal });
				const got = (await r.json()) as string;
				return got === 'stale' ? STALE : got;
			},
			commit: (built, undo) => {
				this.#commit(built);
				undo(this.#made_step('u1', false));
				undo(this.#made_step('u2', false));
				if (this.#how === 'throws') throw new Error('commit throws');
				if (this.#how === 'closes') this.#owner.close();
			}
		});
		this.#stage.ready.catch(StageRig.#heard);
	}

	static #heard(this: void): void {}

	give(throws: boolean): void {
		this.#staging?.discard(this.#made_step(`d${++this.#given}`, throws));
	}

	commit(how: How): boolean {
		this.#how = how;
		return this.#stage?.commit() ?? false;
	}

	async ready(): Promise<unknown> {
		const got = await this.#stage?.ready;
		return got === STALE ? 'stale' : got;
	}

	aborted(): boolean {
		return this.#staging?.signal.aborted ?? false;
	}

	close(): void {
		this.#owner.close();
	}

	#made_step(id: string, throws: boolean): () => void {
		return () => {
			this.#step(id);
			if (throws) throw new Error(`${id} throws`);
		};
	}
}

type Phase = 'none' | 'building' | 'built' | 'committing' | 'committed' | 'discarded';

interface S {
	phase: Phase;
	given: number;
	steps: { id: string; throws: boolean }[];
	ready: null | 'v' | 'stale' | 'throws';
	owner_closed: boolean;
	build: ProcHandle | null;
}

/** Runs steps newest first; one that throws is said once, and the others still run. */
function run(steps: readonly { id: string; throws: boolean }[]): void {
	for (const step of [...steps].reverse()) {
		call('step', step.id);
		if (step.throws) call('said', 'machine_stage_step_failed');
	}
}

function discard(s: S): void {
	if (s.phase === 'committed' || s.phase === 'discarded') return;
	s.phase = 'discarded';
	const steps = s.steps;
	s.steps = [];
	run(steps);
	if (s.build !== null) end(s.build);
	s.build = null;
}

function* build(s: S) {
	const got = yield* call<string>('fetch', 'GET /build');
	s.build = null;
	if (typeof got !== 'string') {
		discard(s);
		s.ready = 'throws';
	} else if (got === 'stale') {
		discard(s);
		s.ready = 'stale';
	} else {
		s.phase = 'built';
		s.ready = 'v';
	}
}

/** What `stage()` promises: a change switched in whole or given back whole, never half. */
export const StageSpec = defineSpec({
	of: StageRig,
	state: { phase: 'none', given: 0, steps: [], ready: null, owner_closed: false, build: null } as S,
	outside: {
		step: { returns: [undefined] },
		commit: { returns: [undefined] },
		said: { returns: [undefined] },
		fetch: { resolves: ['v', 'stale'] }
	},
	actions: {
		make(s: S) {
			need(s.phase === 'none' && !s.owner_closed);
			s.phase = 'building';
			s.build = spawn(build(s), 'build');
		},
		give(s: S, throws: boolean) {
			need(s.phase !== 'none' && s.given < 3);
			const step = { id: `d${++s.given}`, throws };
			if (s.phase === 'discarded') run([step]);
			else if (s.phase !== 'committed') s.steps.push(step);
		},
		commit(s: S, how: How) {
			need(s.phase !== 'none');
			if (s.phase !== 'built' || s.owner_closed) return false;
			s.phase = 'committing';
			call('commit', 'v');
			const undo = [
				{ id: 'u1', throws: false },
				{ id: 'u2', throws: false }
			];
			if (how === 'throws') {
				run(undo);
				discard(s);
				return fails(any);
			}
			if (how === 'closes') s.owner_closed = true;
			s.phase = 'committed';
			s.steps = [];
			return true;
		},
		*ready(s: S) {
			need(s.phase !== 'none');
			yield wait('ready', () => s.ready !== null);
			if (s.ready === 'throws') return fails(any);
			return s.ready;
		},
		aborted: (s: S) =>
			s.phase === 'committed' || s.phase === 'discarded' || (s.phase !== 'none' && s.owner_closed),
		close(s: S) {
			if (s.owner_closed) return;
			s.owner_closed = true;
			if (s.phase === 'building') s.ready = 'stale';
			if (s.phase === 'building' || s.phase === 'built') discard(s);
		}
	}
});

export default defineModel({
	spec: StageSpec,
	create: (ctx) =>
		new StageRig(
			ctx.outside('step') as (id: string) => void,
			ctx.outside('commit') as (built: unknown) => void,
			ctx.outside('said') as (code: string) => void
		),
	faults: { net: ['fails'], most: 1 },
	limits: { steps: 7, each: { ready: 1, close: 1, commit: 2 } }
});
