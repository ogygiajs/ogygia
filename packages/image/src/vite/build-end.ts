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
 *   plugin's last `buildApp`, which runs between the two;
 * - a watch rebuild of legs an app build hook built: Kit 3 rebuilds, prerenders and adapts straight
 *   from its watcher, after every plugin hook, so no hook falls between its prerender and its
 *   adapter. The end runs as the server leg is written, before the prerender, and is late: the
 *   prerender names only files a build has made, found by what the last end named them by, and
 *   fails on any other (`image_watch_rebuild`).
 *
 * The app build says nothing when it fails (it just never reaches its last `buildApp`), but under
 * watch its server leg starts again, and that is the news: the leg that starts again is a rebuild,
 * and an end still owed runs then, before it. So no wait is for a hook that may never come: a wait
 * is only ever for an end that runs now.
 *
 * One end runs at a time, whichever build's. Each app build has a life of its own, and a new one
 * ends the last's: what the old build still waits to do is refused (`image_build_superseded`), and
 * an end it is running is over before the new build starts.
 *
 * @packageDocumentation
 */
import { lock, machine, scope, type Lock, type Scope } from '@ogygia/machine';
import { OgygiaError } from '../messages.ts';

/** What a build's end leaves a later rebuild to find its files by: the source id each file was named
 *  by in place of the one a page names (a remote image's bytes', a card's shown images'), by that
 *  one (../handoff.ts `BuildHandoff.renamed`). */
export type Named = Readonly<Record<string, string>>;

/** The build's end: makes the files, then points the prerendered pages at them, and gives back what
 *  names them. `last` is the last build's, when it runs before the prerender (a watch rebuild of
 *  legs an app build hook built): the pages find the last build's files by it. */
export type End = (last: Named | null) => Promise<Named>;

/** A server leg of one app build. */
export interface ServerLeg {
	/** It was written: its end runs now, or is owed until the app build hooks reach their last, or,
	 *  for a watch rebuild of legs they built, runs late. */
	written(end: End): Promise<void>;
}

type EndStates = {
	outside: {};
	inside: {};
	building: {};
	waiting: { end: End };
	ending: {};
	ended: { last: Named; failed: { error: unknown } | null };
};

const END_STEPS = {
	outside: ['inside'],
	inside: ['building', 'outside'],
	building: ['waiting', 'ended', 'outside'],
	waiting: ['waiting', 'ending'],
	ending: ['ended'],
	ended: ['ended']
} as const;

const END = machine<EndStates>()({ name: 'image build end', initial: 'outside', steps: END_STEPS });

class AppBuild {
	readonly #life = END.create();
	readonly #scope: Scope = scope();
	readonly #ends: Lock;

	constructor(ends: Lock) {
		this.#ends = ends;
	}

	open(): Promise<void> {
		this.#life.go('inside');
		return this.#alone(async () => {});
	}

	over(): void {
		this.#scope.close();
		this.#life.stop();
	}

	async started(watched: boolean): Promise<ServerLeg> {
		if (!this.#life.move('inside', 'building') && watched) {
			this.#life.move('building', 'ended', { last: {}, failed: null });
			await this.#alone(() => this.#end_owed());
		}
		return { written: (end) => this.#written(end, watched) };
	}

	async #written(end: End, watched: boolean): Promise<void> {
		if (this.#life.move('building', 'waiting', { end })) return;
		if (!watched && this.#life.move('waiting', 'waiting', { end })) return;
		await this.#alone(async () => {
			await this.#end_owed();
			const now = this.#life.now;
			if (!watched || now.kind !== 'ended') {
				await end(null);
				return;
			}
			const last = await end(now.last);
			this.#life.go('ended', { last, failed: now.failed });
		});
	}

	async close(): Promise<void> {
		if (this.#life.move('inside', 'outside') || this.#life.move('building', 'outside')) return;
		await this.#alone(async () => {
			await this.#end_owed();
			const now = this.#life.now;
			if (now.kind === 'ended' && now.failed) throw now.failed.error;
		});
	}

	async #end_owed(): Promise<void> {
		const now = this.#life.now;
		if (now.kind !== 'waiting') return;
		this.#life.go('ending');
		try {
			this.#life.go('ended', { last: await now.end(null), failed: null });
		} catch (error) {
			this.#life.go('ended', { last: {}, failed: { error } });
			throw error;
		}
	}

	async #alone(run: () => Promise<void>): Promise<void> {
		const { signal } = this.#scope;
		const token = await this.#ends.acquire(signal).catch((): never => {
			throw new OgygiaError('image_build_superseded');
		});
		try {
			if (signal.aborted) throw new OgygiaError('image_build_superseded');
			await run();
		} finally {
			this.#ends.free(token);
		}
	}
}

export class BuildEnd {
	readonly #ends = lock();
	#build = new AppBuild(this.#ends);

	/** The app build hooks start (this plugin's first `buildApp`): a new app build, once an end the
	 *  last one is running is over. */
	open(): Promise<void> {
		this.#build.over();
		this.#build = new AppBuild(this.#ends);
		return this.#build.open();
	}

	/** A server leg starts (`watched` under `vite build --watch`). One that starts again under watch
	 *  is a rebuild: an end still owed, or running, is over before it goes on. */
	started(watched: boolean): Promise<ServerLeg> {
		return this.#build.started(watched);
	}

	/** The app build hooks reach this plugin's last `buildApp`: an end still owed runs now, and one
	 *  that failed fails it. */
	close(): Promise<void> {
		return this.#build.close();
	}
}
