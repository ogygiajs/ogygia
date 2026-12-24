/**
 * The build's end: the one moment after the prerender and before the adapter, when the build makes
 * every file a prerendered page names and points the pages at them (./build-files.ts).
 *
 * Where it falls depends on who builds the legs (each bundler environment's build):
 * - Vite, after every app build hook (`buildApp`) has run, or a single `vite.build()`: Kit 2
 *   prerenders inside its server leg's `writeBundle` and adapts in its `closeBundle`, so the end is
 *   the server leg's own `writeBundle` (`order: 'post'`), right after Kit's. Vite closes the bundle
 *   however its write ended, so Kit adapts though the end failed. Another plugin's `writeBundle` that
 *   fails first keeps the end from running, and this plugin does not hear of it;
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
 * (`image_owed_end`) and the rebuild goes on: a page that still names the missing file fails it. No
 * hook tells a build that failed from one in which another plugin's `buildApp` still runs, so what it
 * says holds of both; the second fails at its last `buildApp` too, with the same error.
 *
 * Each app build is its own: the hooks of one share the context Vite calls them with, and the hooks
 * of one bundle the options the bundler hands them (./index.ts), so a bundle another plugin builds
 * with the leg's plugins is a leg of its own, and no rebuild of it. So an app build may start at any
 * time, whatever the last one left, and no hook of one ends another.
 *
 * Under watch an app build's end is owned once its server leg was written to its environment's own
 * output folder, or rebuilds: no other bundle takes the leg's place, and one that starts after has no
 * run and no end.
 *
 * Under watch one leg builds many times, and a build's hooks, up to its write's, all run before the
 * next build's. Its close may not: Vite does not wait for it, it may come while a later build
 * prerenders, and nothing in it says which build it is of. So no close has a part in an end.
 *
 * @packageDocumentation
 */
import { lock } from '@ogygia/machine';
import { bug } from 'anumana/code';
import { warn } from '../messages.ts';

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
	/** It was written, to the output folder of its environment (`own`) or to another: its end runs
	 *  now, or is owed until the app build hooks reach their last. */
	written(end: End, own: boolean): Promise<void>;
}

type EndStates = {
	outside: {};
	inside: {};
	waiting: { end: End; owned: boolean };
	ending: { owned: boolean };
	ended: { failed: { error: unknown } | null; owned: boolean };
};

const END_STEPS = {
	outside: ['inside'],
	inside: ['waiting', 'ended', 'outside'],
	waiting: ['waiting', 'ending'],
	ending: ['ended'],
	ended: []
} as const;

const END = $machine<EndStates>()({
	name: 'image build end',
	initial: 'outside',
	steps: END_STEPS
});

class AppBuild {
	readonly #life = $machine.$run(END);
	readonly #turn = lock();
	readonly #names: Names = new Map();

	open(): void {
		this.#life.$go('inside');
	}

	get owes(): boolean {
		const { kind } = this.#life.now;
		return kind === 'inside' || kind === 'waiting' || kind === 'ending';
	}

	get owned(): boolean {
		const { now } = this.#life;
		return now.kind !== 'outside' && now.kind !== 'inside' && now.owned;
	}

	async restarted(): Promise<boolean> {
		if (this.#life.now.kind === 'outside') {
			if (bug('kit2_late')) return true;
			return false;
		}
		this.#life.$move('inside', 'ended', { failed: null, owned: true });
		await this.#alone(async () => {
			const failed = bug('restart_skips_owed')
				? (null as { error: unknown } | null)
				: await this.#end_owed();
			if (bug('restart_failure_throws')) {
				if (failed) throw failed.error;
			} else if (!bug('owed_failure_unsaid') && failed)
				warn('image_owed_end', { reason: (failed.error as Error).message });
		});
		return true;
	}

	async written(end: End, late: boolean, owned: boolean): Promise<void> {
		if (this.owned && !owned && !late) return;
		if (this.#life.$move('inside', 'waiting', { end, owned })) return;
		if (this.#life.$move('waiting', 'waiting', { end, owned })) return;
		await this.#alone(() => this.#make(end, late));
	}

	async close(): Promise<void> {
		if (this.#life.$move('inside', 'outside')) return;
		await this.#alone(async () => {
			if (!bug('close_skips_owed')) await this.#end_owed();
			const now = this.#life.now;
			if (!bug('failure_swallowed') && now.kind === 'ended' && now.failed) throw now.failed.error;
			if (bug('close_never_settles')) await new Promise<never>(() => {});
		});
	}

	#make(end: End, late: boolean): Promise<void> {
		if (bug('names_cleared_late') || !late) this.#names.clear();
		return end(this.#names, late);
	}

	async #end_owed(): Promise<{ error: unknown } | null> {
		const now = this.#life.now;
		if (now.kind !== 'waiting') return null;
		const { owned } = now;
		this.#life.$go('ending', { owned });
		let failed: { error: unknown } | null = null;
		try {
			await this.#make(now.end, false);
		} catch (error) {
			failed = { error };
		}
		this.#life.$go('ended', { failed, owned });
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

type LegStates = {
	new: {};
	started: {};
	rebuilding: { late: boolean };
};

const LEG_STEPS = {
	new: ['started'],
	started: ['rebuilding'],
	rebuilding: ['rebuilding']
} as const;

const LEG = $machine<LegStates>()({ name: 'image server leg', initial: 'new', steps: LEG_STEPS });

class Leg implements ServerLeg {
	readonly #build: AppBuild;
	readonly #watched: boolean;
	readonly #life = $machine.$run(LEG);

	constructor(build: AppBuild, watched: boolean) {
		this.#build = build;
		this.#watched = watched;
	}

	async start(): Promise<boolean> {
		if (this.#life.$move('new', 'started') || !this.#watched) return false;
		const late = bug('late_never')
			? (await this.#build.restarted(), false)
			: await this.#build.restarted();
		this.#life.$go('rebuilding', { late });
		return late;
	}

	written(end: End, own: boolean): Promise<void> {
		const now = this.#life.now;
		const late = now.kind === 'rebuilding' && now.late;
		return this.#build.written(end, late, own && this.#watched);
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
		return bug('short_never') ? false : short;
	}

	/** A server leg of the app build that started last, or null: its end is owned, so a bundle that
	 *  starts now has none. */
	leg(watched: boolean): ServerLeg | null {
		return this.#build.owned ? null : new Leg(this.#build, watched);
	}

	/** The app build hooks called with `app` (the app build that started last, if a tool calls its hooks
	 *  with contexts of their own) reach this plugin's last one before the adapter: an end that build
	 *  owes runs now, and one that failed fails it. */
	close(app: object): Promise<void> {
		return (bug('close_current') ? this.#build : (this.#builds.get(app) ?? this.#build)).close();
	}
}
