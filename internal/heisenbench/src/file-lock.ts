/**
 * A lock shared by processes on one machine, kept in the file system: one holder at a time, the
 * rest wait. A holder that died is taken over; a wait that outlasts its limit throws.
 *
 * The lock is a directory of turns. Turn `n` is taken by creating `<n>.held` (a hard link of a file
 * that already holds the taker's process id, so it never exists half written; the link fails when
 * the name exists, so one process at most takes a turn). Turn `n` ends when `<n>.free` is created:
 * by its holder on release, or by anyone who finds the holder's process dead. Turn `n + 1` is taken
 * only once `<n>.free` exists. No file is ever moved, replaced or removed, so nothing a process
 * read can change under it: a dead holder stays dead, an ended turn stays ended, and at most one
 * turn, the newest, is ever not ended.
 */
import { randomUUID } from 'node:crypto';
import {
	existsSync,
	linkSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { join } from 'node:path';

export interface FileLockOptions {
	/** How long `acquire` waits for a live holder before it throws. */
	wait_ms?: number;
	/** How often `acquire` looks again while it waits. */
	poll_ms?: number;
	/** Called at each step of a takeover, by name: a seam for tests that order processes by hand. */
	step?: (name: string) => void;
}

const SLEEPER = new Int32Array(new SharedArrayBuffer(4));
const HELD = /^(\d+)\.held$/;

function process_alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
}

/** Creates `file`; false when it already exists. */
function create(file: string, from: string | null): boolean {
	try {
		if (from === null) writeFileSync(file, '', { flag: 'wx' });
		else linkSync(from, file);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
		throw error;
	}
}

export class FileLock {
	readonly path: string;
	#wait_ms: number;
	#poll_ms: number;
	#step: (name: string) => void;
	#turn: number | null = null;

	constructor(path: string, options: FileLockOptions = {}) {
		this.path = path;
		this.#wait_ms = options.wait_ms ?? 20 * 60_000;
		this.#poll_ms = options.poll_ms ?? 100;
		this.#step = options.step ?? (() => {});
	}

	/** One try: true when this lock now holds `path`. Ends the turn of a holder that died. */
	try_acquire(): boolean {
		if (this.#turn !== null) throw new Error(`${this.path} is already held by this lock`);
		mkdirSync(this.path, { recursive: true });
		const offer = join(this.path, `offer.${process.pid}.${randomUUID()}`);
		writeFileSync(offer, `${process.pid}\n`);
		try {
			for (;;) {
				const turn = this.#newest();
				if (turn >= 0 && !existsSync(this.#free(turn))) {
					if (this.#holder_alive(turn)) return false;
					this.#step('dead holder seen');
					create(this.#free(turn), null);
					this.#step('dead holder turn ended');
				}
				if (create(this.#held(turn + 1), offer)) {
					this.#turn = turn + 1;
					return true;
				}
			}
		} finally {
			rmSync(offer, { force: true });
		}
	}

	/** Holds `path`, waiting for a live holder up to the limit. */
	acquire(): void {
		const deadline = Date.now() + this.#wait_ms;
		while (!this.try_acquire()) {
			if (Date.now() > deadline)
				throw new Error(
					`waited ${this.#wait_ms} ms for ${this.path}, held by process ${this.#holder(this.#newest())}; stop that process, or remove the lock if it is not working`
				);
			Atomics.wait(SLEEPER, 0, 0, this.#poll_ms);
		}
	}

	/** Ends this holder's turn. Throws when another process ended it, taking this live holder for dead. */
	release(): void {
		const turn = this.#turn;
		if (turn === null) throw new Error(`${this.path} is not held by this lock`);
		this.#turn = null;
		if (!create(this.#free(turn), null))
			throw new Error(
				`${this.path}: turn ${turn} of process ${process.pid} was ended by another process while it held the lock`
			);
	}

	/** Runs `work` while holding `path`. */
	hold<T>(work: () => T): T {
		this.acquire();
		try {
			return work();
		} finally {
			this.release();
		}
	}

	#held(turn: number): string {
		return join(this.path, `${turn}.held`);
	}

	#free(turn: number): string {
		return join(this.path, `${turn}.free`);
	}

	/** The newest turn taken, or -1. */
	#newest(): number {
		let newest = -1;
		for (const name of readdirSync(this.path)) {
			const match = HELD.exec(name);
			if (match) newest = Math.max(newest, Number(match[1]));
		}
		return newest;
	}

	#holder(turn: number): number {
		return Number.parseInt(readFileSync(this.#held(turn), 'utf8'), 10);
	}

	#holder_alive(turn: number): boolean {
		const holder = this.#holder(turn);
		return holder > 0 && process_alive(holder);
	}
}
