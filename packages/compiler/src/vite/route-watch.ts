import { registry, type Registry, type Scope } from '@ogygia/machine';
import type { FileEvent } from '../kit.ts';
import { bug } from 'anumana/code';

// @why chokidar (Vite's watcher) drops a path's `change` that comes within 50 ms of the one it reported, with no trailing event (test: test/vite-hooks.test.ts › a save the watcher reports half-written is read again once it is written)
const WATCHER_DROPS_CHANGES_MS = 50;

/** DEV: a dev server a file event is heard on, and the scope it serves in (closed when it closes). */
export interface RouteServer<S> {
	readonly scope: Scope;
	readonly server: S;
}

interface SecondRead<S> {
	readonly file: string;
	readonly event: FileEvent;
	readonly at: RouteServer<S>;
	readonly life: Scope;
}

/**
 * DEV: what each watched file event changed in the route answers, read when the event comes and
 * once more after the watcher's quiet window, while the dev server it was heard on is open. The
 * answers are the program's, read once for every server, so each change is `invalidate`d on every
 * open dev server. A save that truncates the file and then writes it is reported at the truncate,
 * so a first read can be a write in progress, and an add the watcher drops in a new folder leaves
 * only a sibling's create to list it: the second read is the same event read again (a create lists
 * its folders again). A delete ends the file's second reads still pending.
 * A file has one second read per server, after the last event that server heard of it, as the
 * strongest of those events (`watchChange` hears each event once per environment). When any read
 * finds a change, the event a watcher may have dropped is `replay`ed, as the strongest event it
 * heard, on every open server that heard the file before and has not read it again yet, so each
 * updates what it ran from the file as it does for any event: the read is shared, so another
 * server's read can be the one that sees the change.
 */
export class RouteWatch<S> {
	readonly #changed: (file: string, event: FileEvent) => readonly string[];
	readonly #invalidate: (id: string) => void;
	readonly #replay: (server: S, file: string, event: FileEvent) => void;
	readonly #waits: Registry<SecondRead<S>> = registry<SecondRead<S>>();

	constructor(
		changed: (file: string, event: FileEvent) => readonly string[],
		invalidate: (id: string) => void,
		replay: (server: S, file: string, event: FileEvent) => void
	) {
		this.#changed = changed;
		this.#invalidate = invalidate;
		this.#replay = replay;
	}

	/** The watcher reported `event` at `file`, on `at` (`null`: no dev server is serving yet). */
	heard(file: string, event: FileEvent, at: RouteServer<S> | null): void {
		const changed = this.#read(file, event);
		if (event === 'delete') {
			if (!bug('delete_leaves_second_read'))
				for (const wait of this.#waits.snapshot()) if (wait.file === file) wait.life.close();
			return;
		}
		let strongest = event;
		if (at)
			for (const wait of this.#waits.snapshot())
				if (wait.file === file && wait.at === at && wait.event === 'create') strongest = 'create';
		if (changed) this.#found(file, at);
		if (bug('half_written_kept') || !at) return;
		for (const wait of this.#waits.snapshot())
			if (wait.file === file && wait.at === at) wait.life.close();
		const life = at.scope.child();
		const wait: SecondRead<S> = { file, event: strongest, at, life };
		this.#waits.add(wait, life);
		life.timeout(() => {
			if (this.#read(file, bug('create_read_as_update') ? 'update' : strongest))
				this.#found(file, null);
			life.close();
		}, WATCHER_DROPS_CHANGES_MS * 2);
	}

	/** A read found `file` changed: each second read of it still pending ends, and every server
	 *  one was pending on heard the file before, so is replayed with the strongest event it heard
	 *  of it (`heard`: the one that just reported it, not replayed). */
	#found(file: string, heard: RouteServer<S> | null): void {
		for (const wait of this.#waits.snapshot())
			if (wait.file === file) {
				wait.life.close();
				if (wait.at !== heard) this.#replay(wait.at.server, file, wait.event);
			}
	}

	#read(file: string, event: FileEvent): boolean {
		const ids = this.#changed(file, event);
		for (const id of ids) this.#invalidate(id);
		return ids.length > 0;
	}
}
