/**
 * The build's end: the one moment after the prerender and before the adapter, when the build makes
 * every file a prerendered page names and points the pages at them (./build-files.ts).
 *
 * Where it falls depends on who builds the legs (each bundler environment's build):
 * - Vite, after every app build hook (`buildApp`) has run, or a single `vite.build()`: Kit 2
 *   prerenders inside its server leg's `writeBundle` and adapts in its `closeBundle`, so the end is
 *   the server leg's own `writeBundle` (`order: 'post'`), right after Kit's;
 * - an app build hook: Kit 3 builds every leg and prerenders inside its own `buildApp`, then adapts
 *   in a later one (`order: 'post'`, listed after this plugin), so the end is owed until this
 *   plugin's last `buildApp` before that one, which runs between the two;
 * - a watch rebuild of legs an app build hook built: Kit 3 rebuilds, prerenders and adapts straight
 *   from its watcher, after every plugin hook, so no hook falls between its prerender and its
 *   adapter. The end runs as the server leg is written, before the prerender, and is late: the
 *   prerender names only files a build has made, found by the names an end gave them, and fails on
 *   any other (`image_watch_rebuild`).
 *
 * An end leaves no marked file in the prerendered output, however it ends, and no mark in the
 * environment, so nothing prerendered after it is marked; a server leg whose bundle closes with no
 * end (a hook before it failed) leaves none either. Every build and rebuild ends before its adapter,
 * and no build starts while another that shares the output may still mark pages or adapt.
 *
 * An app build that fails says nothing (it never reaches its last `buildApp`), but under watch its
 * server leg starts again: that is a rebuild. An end still owed then runs before it. If that end
 * fails, it says so and the rebuild goes on: a page that still names the missing file fails it.
 *
 * Which build a hook belongs to is never guessed: a server leg is the one bundle whose `options`
 * hook asked for it, and the app build hooks of one build share the context Vite calls them with.
 * A hook of a build that another replaced is refused (`image_build_ended`).
 *
 * A build that starts while another runs is refused (`image_build_running`), and the other goes on.
 * The other runs:
 * - while a bundle of it is open (any environment's), or its end runs;
 * - once its last `buildApp` before the adapter passed, until the adapter's is over;
 * - once a watch rebuild of it ran late: no hook comes after that rebuild's adapter, and closing the
 *   watcher does not wait for it;
 * - if its hooks stopped short (it failed, or it still goes on): while a worker started since its
 *   first hook is alive. Kit prerenders in one. The build that replaces it ends only once none is.
 * A build whose adapter failed counts as one that still adapts. A watched build that is over stands
 * beside the next, and its rebuilds are refused until that one is over.
 *
 * @packageDocumentation
 */
import type { Worker } from 'node:worker_threads';
import { lock, machine, scope, type Scope } from '@ogygia/machine';
import { OgygiaError } from '../messages.ts';

/** What an app build's ends named their files by, for a later rebuild to find them: the source id in
 *  place of the one a page names (a remote image's bytes', a card's shown images'), by that one
 *  (../handoff.ts `EndedRun.renamed`). */
export type Names = Map<string, string>;

/** A server leg's end. */
export interface End {
	/** Makes the files, adding each name to `names` as it is made, then points the prerendered pages
	 *  at them. `late`: it runs before the prerender (a watch rebuild of legs an app build hook
	 *  built), whose pages find the files the build has made by `names`. */
	make(names: Names, late: boolean): Promise<void>;
	/** Throws if a prerendered page holds a mark. */
	check(): void;
}

/** A server leg of one app build: one bundle, under watch with every rebuild of it. */
export interface ServerLeg {
	/** It starts (and again for each rebuild, under watch). True: its end runs late. */
	start(): Promise<boolean>;
	/** It was written: its end runs now, or is owed until the app build hooks reach their last. */
	written(end: End): Promise<void>;
	/** Its bundle closed (under watch, at the end of each build of it). */
	closed(): void;
}

/** Another environment's bundle of one app build, while it is open. */
export interface Bundle {
	start(): void;
	closed(): void;
}

type EndStates = {
	outside: {};
	inside: {};
	building: {};
	waiting: { end: End };
	ending: {};
	ended: { end: End; failed: { error: unknown } | null };
	late: { end: End | null; failed: { error: unknown } | null };
};

const END_STEPS = {
	outside: ['inside'],
	inside: ['building', 'outside'],
	building: ['waiting', 'late', 'outside'],
	waiting: ['waiting', 'ending'],
	ending: ['ended'],
	ended: ['late'],
	late: ['late']
} as const;

const END = machine<EndStates>()({ name: 'image build end', initial: 'outside', steps: END_STEPS });

type HookStates = { none: {}; running: {}; failed: {}; adapting: {}; over: {}; replaced: {} };

const HOOK_STEPS = {
	none: ['running', 'replaced'],
	running: ['failed', 'adapting', 'replaced'],
	failed: ['replaced'],
	adapting: ['over'],
	over: ['replaced'],
	replaced: []
} as const;

const HOOKS = machine<HookStates>()({
	name: 'image app build hooks',
	initial: 'none',
	steps: HOOK_STEPS
});

class Workers {
	static readonly #open = new Set<Workers>();
	static #listening: Scope | null = null;

	readonly #alive = new Set<Worker>();

	constructor() {
		Workers.#open.add(this);
		if (Workers.#listening) return;
		Workers.#listening = scope();
		Workers.#listening.on(process, 'worker', (worker: Worker) => {
			const open = [...Workers.#open];
			for (const own of open) own.#alive.add(worker);
			worker.once('exit', () => {
				for (const own of open) own.#alive.delete(worker);
			});
		});
	}

	get alive(): boolean {
		return this.#alive.size > 0;
	}

	close(): void {
		Workers.#open.delete(this);
		if (Workers.#open.size > 0) return;
		Workers.#listening?.close();
		Workers.#listening = null;
	}
}

class AppBuild {
	readonly #app: object | null;
	readonly #life = END.create();
	readonly #hooks = HOOKS.create();
	readonly #turn = lock();
	readonly #names: Names = new Map();
	readonly #workers: Workers | null;
	readonly #left: Workers | null;
	readonly #bundles = new Set<object>();
	#leg: Leg | null = null;

	constructor(app: object | null, left: Workers | null) {
		this.#app = app;
		this.#left = left;
		this.#workers = app === null ? null : (left ?? new Workers());
		if (app === null) return;
		this.#life.go('inside');
		this.#hooks.go('running');
	}

	get over(): boolean {
		const { kind } = this.#hooks.now;
		return kind === 'none' || kind === 'over';
	}

	next(app: object): AppBuild {
		const left = this.over ? null : this.#workers;
		const build = new AppBuild(app, left);
		if (!(this.over && this.#leg?.watched)) this.#hooks.go('replaced');
		return build;
	}

	bundle(): Bundle {
		const own = {};
		return {
			start: () => void this.#bundles.add(own),
			closed: () => void this.#bundles.delete(own)
		};
	}

	check_idle(): void {
		const { kind } = this.#hooks.now;
		const runs =
			this.#bundles.size > 0 ||
			this.#leg?.open ||
			this.#life.now.kind === 'ending' ||
			this.#life.now.kind === 'late' ||
			kind === 'adapting' ||
			(!this.over && this.#workers?.alive);
		if (runs) throw new OgygiaError('image_build_running');
	}

	get stands(): boolean {
		return this.#hooks.now.kind !== 'replaced';
	}

	get marks(): boolean {
		return this.#life.now.kind === 'outside';
	}

	blocks(build: AppBuild): boolean {
		return !!this.#leg?.open && (this.marks || build.marks);
	}

	async start(leg: Leg): Promise<boolean> {
		const other = this.#leg !== null && this.#leg !== leg ? this.#leg : null;
		const { kind } = this.#life.now;
		if (other?.open || (other?.watched && kind !== 'outside'))
			throw new OgygiaError('image_build_running');
		this.#leg = leg;
		if (kind === 'outside' || this.#life.move('inside', 'building') || !leg.watched) return false;
		this.#life.move('building', 'late', { end: null, failed: null });
		await this.#alone(async () => {
			try {
				await this.#end_owed();
			} catch (error) {
				console.error((error as Error).message);
			}
			const now = this.#life.now;
			if (now.kind === 'ended') this.#life.go('late', { end: now.end, failed: now.failed });
		});
		return true;
	}

	async written(leg: Leg, end: End, late: boolean): Promise<void> {
		if (this.#leg !== leg) throw new OgygiaError('image_build_ended');
		if (late)
			return this.#alone(async () => {
				await end.make(this.#names, true);
				const now = this.#life.now;
				if (now.kind === 'late') this.#life.go('late', { end, failed: now.failed });
			});
		if (this.#life.move('building', 'waiting', { end })) return;
		if (this.#life.move('waiting', 'waiting', { end })) return;
		await this.#alone(() => this.#make(end));
	}

	async close(app: object): Promise<void> {
		this.#own(app);
		try {
			await this.#close();
		} catch (error) {
			this.#hooks.move('running', 'failed');
			throw error;
		}
		this.#hooks.move('running', 'adapting');
	}

	hooks_over(app: object): void {
		this.#own(app);
		if (this.#hooks.move('adapting', 'over')) this.#workers?.close();
	}

	#own(app: object): void {
		if (this.#app !== app || !this.stands) throw new OgygiaError('image_build_ended');
	}

	async #close(): Promise<void> {
		if (this.#life.move('inside', 'outside') || this.#life.move('building', 'outside')) return;
		await this.#alone(async () => {
			if (await this.#end_owed()) return;
			const now = this.#life.now;
			if (now.kind !== 'ended' && now.kind !== 'late') return;
			if (now.failed) throw now.failed.error;
			now.end?.check();
		});
	}

	#make(end: End): Promise<void> {
		if (this.#left?.alive) throw new OgygiaError('image_build_running');
		this.#names.clear();
		return end.make(this.#names, false);
	}

	async #end_owed(): Promise<boolean> {
		const now = this.#life.now;
		if (now.kind !== 'waiting') return false;
		const { end } = now;
		this.#life.go('ending');
		try {
			await this.#make(end);
			this.#life.go('ended', { end, failed: null });
		} catch (error) {
			this.#life.go('ended', { end, failed: { error } });
			throw error;
		}
		return true;
	}

	async #alone(run: () => Promise<void>): Promise<void> {
		const token = await this.#turn.acquire();
		try {
			await run();
		} finally {
			this.#turn.free(token);
		}
	}
}

type LegStates = { made: {}; open: {}; closed: {} };

const LEG_STEPS = { made: ['open'], open: ['closed'], closed: ['open'] } as const;

const LEG = machine<LegStates>()({ name: 'image server leg', initial: 'made', steps: LEG_STEPS });

class Leg implements ServerLeg {
	readonly watched: boolean;
	readonly #all: BuildEnd;
	readonly #build: AppBuild;
	readonly #life = LEG.create();
	#late = false;

	constructor(all: BuildEnd, build: AppBuild, watched: boolean) {
		this.#all = all;
		this.#build = build;
		this.watched = watched;
	}

	get open(): boolean {
		return this.#life.now.kind === 'open';
	}

	async start(): Promise<boolean> {
		this.#all.may_start(this.#build);
		const late = this.#build.start(this);
		if (!this.open) this.#life.go('open');
		return (this.#late = await late);
	}

	written(end: End): Promise<void> {
		return this.#build.written(this, end, this.#late);
	}

	closed(): void {
		this.#life.move('open', 'closed');
	}
}

export class BuildEnd {
	#build = new AppBuild(null, null);
	#standing: AppBuild[] = [];

	/** The app build hooks start (this plugin's first `buildApp`), called with the context `app`: a
	 *  new app build, refused while another runs. True: it replaces one whose hooks stopped short. */
	open(app: object): boolean {
		for (const build of [this.#build, ...this.#standing]) build.check_idle();
		const short = !this.#build.over;
		const next = this.#build.next(app);
		this.#standing = [...this.#standing, this.#build].filter((build) => build.stands);
		this.#build = next;
		return short;
	}

	/** A server leg of the app build that runs now (its bundle's `options` hook). */
	leg(watched: boolean): ServerLeg {
		return new Leg(this, this.#build, watched);
	}

	/** Another environment's bundle of the app build that runs now (its `options` hook). */
	bundle(): Bundle {
		return this.#build.bundle();
	}

	/** Throws unless a server leg of `build` may start: `build` is not replaced, no newer one runs, and
	 *  no other marks pages now. */
	may_start(build: AppBuild): void {
		if (!build.stands) throw new OgygiaError('image_build_ended');
		const others = [this.#build, ...this.#standing].filter((other) => other !== build);
		const newer = build !== this.#build && !this.#build.over;
		if (newer || others.some((other) => other.blocks(build)))
			throw new OgygiaError('image_build_running');
	}

	/** The app build hooks reach this plugin's last one before the adapter: an end still owed runs
	 *  now, one that failed fails it, and so does a page that holds a mark. */
	close(app: object): Promise<void> {
		return this.#build.close(app);
	}

	/** The app build hooks are over, the adapter's too. */
	over(app: object): void {
		this.#build.hooks_over(app);
	}
}
