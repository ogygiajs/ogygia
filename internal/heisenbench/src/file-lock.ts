/**
 * A lock shared by processes on one machine, kept in the file system: one holder at a time, the
 * rest wait. A holder that died is taken over; a wait that outlasts its limit throws.
 */
import { randomUUID } from 'node:crypto';
import { linkSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

export interface FileLockOptions {
	/** How long `acquire` waits for a live holder before it throws. */
	wait_ms?: number;
	/** How often `acquire` looks again while it waits. */
	poll_ms?: number;
	/** Called at each step of a takeover, by name: a seam for tests that order processes by hand. */
	step?: (name: string) => void;
}

const SLEEPER = new Int32Array(new SharedArrayBuffer(4));

function process_alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
}

function read_or_null(file: string): string | null {
	try {
		return readFileSync(file, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw error;
	}
}

export class FileLock {
	readonly path: string;
	#wait_ms: number;
	#poll_ms: number;
	#step: (name: string) => void;
	#token: string | null = null;

	constructor(path: string, options: FileLockOptions = {}) {
		this.path = path;
		this.#wait_ms = options.wait_ms ?? 20 * 60_000;
		this.#poll_ms = options.poll_ms ?? 100;
		this.#step = options.step ?? (() => {});
	}

	/** One try: true when this lock now holds `path`. Takes it from a holder that died. */
	try_acquire(): boolean {
		if (this.#token !== null) throw new Error(`${this.path} is already held by this lock`);
		const offer = `${this.path}.${process.pid}.${randomUUID()}`;
		const token = `${process.pid} ${offer}\n`;
		writeFileSync(offer, token);
		try {
			for (;;) {
				try {
					linkSync(offer, this.path);
					this.#token = token;
					return true;
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
				}
				const seen = read_or_null(this.path);
				if (seen === null) continue;
				const holder = Number.parseInt(seen, 10);
				if (holder > 0 && process_alive(holder)) return false;
				this.#step('dead holder seen');
				this.#break_dead(seen);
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
					`waited ${this.#wait_ms} ms for ${this.path}, held by process ${Number.parseInt(read_or_null(this.path) ?? '', 10)}; stop that process, or remove the lock if it is not working`
				);
			Atomics.wait(SLEEPER, 0, 0, this.#poll_ms);
		}
	}

	release(): void {
		if (this.#token === null) throw new Error(`${this.path} is not held by this lock`);
		if (read_or_null(this.path) === this.#token) rmSync(this.path, { force: true });
		this.#token = null;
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

	#break_dead(seen: string): void {
		const aside = `${this.path}.${process.pid}.${randomUUID()}`;
		try {
			renameSync(this.path, aside);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
			throw error;
		}
		this.#step('moved aside');
		if (readFileSync(aside, 'utf8') !== seen) linkSync(aside, this.path);
		rmSync(aside, { force: true });
	}
}
