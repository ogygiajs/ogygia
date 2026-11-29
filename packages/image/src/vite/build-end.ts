/**
 * The build's end: the one moment after the prerender and before the adapter, when the build makes
 * every file a prerendered page names and points the pages at them (./build-files.ts).
 *
 * Where it falls depends on who builds the legs (each bundler environment's build):
 * - Vite, after every app build hook (`buildApp`) has run, or a single `vite.build()`: Kit 2
 *   prerenders inside its server leg's `writeBundle` and adapts in its `closeBundle`, so the end is
 *   the server leg's own `writeBundle` (`order: 'post'`), right after Kit's. Another plugin's
 *   `writeBundle` that fails first keeps it from running, so the end runs as that one fails: it says
 *   its own failure (`image_owed_end`), and the other plugin's error goes on. Vite closes the bundle
 *   all the same, so an end that failed fails the close too, before Kit's, with the error the write
 *   failed with: the adapter never runs, and no error is lost;
 * - an app build hook: Kit 3 builds every leg and prerenders inside its own `buildApp`, then adapts
 *   in a later one (`order: 'post'`, listed after this plugin), so the end is owed until this
 *   plugin's last `buildApp` before that one, which runs between the two;
 * - a watch rebuild of legs an app build hook built: Kit 3 rebuilds, prerenders and adapts straight
 *   from its watcher, after every plugin hook, so no hook falls between its prerender and its
 *   adapter. The end runs as the server leg is written, before the prerender, and is late: the
 *   prerender names only files a build has made, found by the names an end gave them, and fails on
 *   any other (`image_watch_rebuild`).
 *
 * An app build that fails never reaches its last `buildApp`. If it is watched, its server leg starts
 * again: an end still owed runs then, before the rebuild. If that end fails, it says so
 * (`image_owed_end`) and the rebuild goes on: a page that still names the missing file fails it.
 *
 * Each app build is its own: the hooks of one share the context Vite calls them with, and a server
 * leg is the one bundle whose `options` hook asked for it. So an app build may start at any time,
 * whatever the last one left, and no hook of one ends another.
 *
 * Under watch one leg builds many times, and a build's hooks, up to its write's, all run before the
 * next build's. Its close may not: Vite does not wait for it, it may come while a later build
 * prerenders, and nothing in it says which build it is of. So an end is due only between its own
 * build's code and that build's write, passed or failed, and under watch no close has a part in it.
 *
 * @packageDocumentation
 */
import { lock, machine } from '@ogygia/machine';
import { OgygiaError, warn } from '../messages.ts';

/** What an app build's ends named their files by, for a later rebuild to find them: the source id in
 *  place of the one a page names (a remote image's bytes', a card's shown images'), by that one
 *  (../handoff.ts `EndedRun.renamed`). */
export type Names = Map<string, string>;

/** A server leg's end: makes the files, adding each name to `names` as it is made, then points the
 *  prerendered pages at them. `late`: it runs before the prerender (a watch rebuild of legs an app
 *  build hook built), whose pages find the files the build has made by `names`. */
export type End = (names: Names, late: boolean) => Promise<void>;

/** A server leg of one app build: one bundle, under watch with every rebuild of it. */
export interface ServerLeg {
	/** It starts (and again for each rebuild, under watch). True: its end runs late. */
	start(): Promise<boolean>;
	/** Its code is made, not written yet: its end is due. */
	made(end: End): void;
	/** It was written: its end runs now, or is owed until the app build hooks reach their last. */
	written(): Promise<void>;
	/** Another plugin failed its write, with `error`: if this plugin's write has not come and the leg
	 *  prerendered as it was written (Kit 2), its end runs now, and says it if it fails. */
	broke(error: unknown): Promise<void>;
	/** Its bundle closes (not under watch): an end that failed fails this too, with what its write
	 *  failed with. */
	closed(): void;
}

type EndStates = {
	outside: {};
	inside: {};
	waiting: { end: End };
	ending: {};
	ended: { failed: { error: unknown } | null };
};

const END_STEPS = {
	outside: ['inside'],
	inside: ['waiting', 'ended', 'outside'],
	waiting: ['waiting', 'ending'],
	ending: ['ended'],
	ended: []
} as const;

const END = machine<EndStates>()({ name: 'image build end', initial: 'outside', steps: END_STEPS });

function say_failed(error: unknown): void {
	warn('image_owed_end', { reason: (error as Error).message });
}

class AppBuild {
	readonly #life = END.create();
	readonly #turn = lock();
	readonly #names: Names = new Map();

	open(): void {
		this.#life.go('inside');
	}

	get owes(): boolean {
		const { kind } = this.#life.now;
		return kind === 'inside' || kind === 'waiting' || kind === 'ending';
	}

	async restarted(): Promise<boolean> {
		if (this.#life.now.kind === 'outside') return false;
		this.#life.move('inside', 'ended', { failed: null });
		await this.#alone(async () => {
			const failed = await this.#end_owed();
			if (failed) say_failed(failed.error);
		});
		return true;
	}

	async written(end: End, late: boolean): Promise<void> {
		if (this.#life.move('inside', 'waiting', { end })) return;
		if (this.#life.move('waiting', 'waiting', { end })) return;
		await this.#alone(() => this.#make(end, late));
	}

	async broke(end: End): Promise<void> {
		if (this.#life.now.kind === 'outside') await this.#alone(() => this.#make(end, false));
	}

	async close(): Promise<void> {
		if (this.#life.move('inside', 'outside')) return;
		await this.#alone(async () => {
			await this.#end_owed();
			const now = this.#life.now;
			if (now.kind === 'ended' && now.failed) throw now.failed.error;
		});
	}

	#make(end: End, late: boolean): Promise<void> {
		if (!late) this.#names.clear();
		return end(this.#names, late);
	}

	async #end_owed(): Promise<{ error: unknown } | null> {
		const now = this.#life.now;
		if (now.kind !== 'waiting') return null;
		this.#life.go('ending');
		let failed: { error: unknown } | null = null;
		try {
			await this.#make(now.end, false);
		} catch (error) {
			failed = { error };
		}
		this.#life.go('ended', { failed });
		return failed;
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

type LegStates = { new: {}; started: {}; rebuilding: { late: boolean } };

const LEG_STEPS = {
	new: ['started'],
	started: ['rebuilding'],
	rebuilding: ['rebuilding']
} as const;

const LEG = machine<LegStates>()({ name: 'image server leg', initial: 'new', steps: LEG_STEPS });

type DueStates = { none: {}; due: { end: End }; failed: { error: unknown } };

const DUE_STEPS = { none: ['due'], due: ['due', 'none', 'failed'], failed: ['due'] } as const;

const DUE = machine<DueStates>()({ name: 'image end due', initial: 'none', steps: DUE_STEPS });

class Leg implements ServerLeg {
	readonly #build: AppBuild;
	readonly #watched: boolean;
	readonly #life = LEG.create();
	readonly #due = DUE.create();

	constructor(build: AppBuild, watched: boolean) {
		this.#build = build;
		this.#watched = watched;
	}

	async start(): Promise<boolean> {
		if (this.#life.move('new', 'started') || !this.#watched) return false;
		const late = await this.#build.restarted();
		this.#life.go('rebuilding', { late });
		return late;
	}

	made(end: End): void {
		this.#due.go('due', { end });
	}

	async written(): Promise<void> {
		const due = this.#due.now;
		if (due.kind !== 'due') throw new OgygiaError('image_build_ended');
		const life = this.#life.now;
		try {
			await this.#build.written(due.end, life.kind === 'rebuilding' && life.late);
			this.#due.go('none');
		} catch (error) {
			this.#due.go('failed', { error });
			throw error;
		}
	}

	async broke(error: unknown): Promise<void> {
		const due = this.#due.now;
		if (due.kind !== 'due') return;
		try {
			await this.#build.broke(due.end);
			this.#due.go('none');
			// oxlint-disable-next-line ogygia/no-silent-failures -- say_failed reports it, and the write that failed goes on with its own error
		} catch (failed) {
			say_failed(failed);
			this.#due.go('failed', { error });
		}
	}

	closed(): void {
		const due = this.#due.now;
		if (due.kind === 'failed') throw due.error;
	}
}

export class BuildEnd {
	readonly #builds = new WeakMap<object, AppBuild>();
	#build = new AppBuild();

	/** The app build hooks start (this plugin's first `buildApp`), called with the context `app`: a
	 *  new app build. True: the one before it stopped short of its end (it failed, or still goes
	 *  on). */
	open(app: object): boolean {
		const short = this.#build.owes;
		this.#build = new AppBuild();
		this.#build.open();
		this.#builds.set(app, this.#build);
		return short;
	}

	/** A server leg of the app build that started last (its bundle's `options` hook). */
	leg(watched: boolean): ServerLeg {
		return new Leg(this.#build, watched);
	}

	/** The app build hooks called with `app` reach this plugin's last one before the adapter: an end
	 *  that build owes runs now, and one that failed fails it. */
	async close(app: object): Promise<void> {
		const build = this.#builds.get(app);
		if (!build) throw new OgygiaError('image_build_ended');
		await build.close();
	}
}
