/**
 * A lock shared by processes on one machine, kept in the file system: one holder at a time, the
 * rest wait. A holder that died is taken over; a wait that outlasts its limit throws. A wait in a
 * thread that already holds the lock through another `FileLock` could never end, so it throws at
 * once.
 *
 * The lock is a directory of turns. Turn `n` is taken by creating `<n>.held` (a hard link of a file
 * that already holds the taker's process id and start time, so it never exists half written; the
 * link fails when the name exists, so one process at most takes a turn). Turn `n` ends when
 * `<n>.free` is created: by its holder on release, or by anyone who finds the holder's process dead.
 * A holder is dead when no process has its id, or when the process with its id started at another
 * time (the id was reused). Turn `n + 1` is taken only once `<n>.free` exists. At most one turn, the
 * newest, is ever not ended.
 *
 * Old turns are removed so the directory stays small. The holder of turn `n` first writes `n` to
 * `floor` (replaced whole by a rename), then removes every turn file below `n`. A process whose view
 * went stale may then create a removed `<j>.held` again; it reads `floor` after the create, and
 * since `floor` was raised before `<j>.held` was removed, it sees `j` below the floor, removes its
 * own file and looks again, never taking turn `j`. A removed file a stale process reads is missing,
 * and a missing file means look again, never a holder or an ended turn.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
	existsSync,
	linkSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { join, resolve } from 'node:path';

export interface FileLockOptions {
	/** How long `acquire` waits for a live holder before it throws. */
	wait_ms?: number;
	/** How often `acquire` looks again while it waits. */
	poll_ms?: number;
	/** Called at each step of a take, by name: a seam for tests that order processes by hand. */
	step?: (name: string) => void;
}

interface Holder {
	pid: number;
	/** The start time the holder wrote, or null for a holder that could not read it. */
	start: string | null;
}

const SLEEPER = new Int32Array(new SharedArrayBuffer(4));
const TURN = /^(\d+)\.(held|free)$/;
const HELD = /^(\d+)\.held$/;
const HELD_HERE = new Map<string, FileLock>();
let own_record: string | null = null;

function process_alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
}

/** When process `pid` started, as the system says it, or null where that cannot be read. */
function start_time(pid: number): string | null {
	if (process.platform === 'linux') {
		try {
			const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
			return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null;
		} catch {
			// @why /proc/<pid>/stat is gone once the process is: a holder without a start time is judged by its id alone (test: file-lock.test.ts › a lock file from before start times, holding only a live process id, still holds)
			return null;
		}
	}
	try {
		const said = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
			env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }
		}).trim();
		return said === '' ? null : said;
	} catch {
		// @why where ps is missing (Windows) or the process is gone it fails: a holder is then judged by its id alone (test: file-lock.test.ts › a lock file from before start times, holding only a live process id, still holds)
		return null;
	}
}

/** What this process writes into a turn it takes: its id, and its start time where readable. */
function record(): string {
	if (own_record === null) {
		const start = start_time(process.pid);
		own_record = start === null ? `${process.pid}\n` : `${process.pid}:${start}\n`;
	}
	return own_record;
}

/** The holder written in `text`: `pid:start`, or `pid` alone from a holder without a start time. */
function parse_holder(text: string): Holder {
	const line = text.trim();
	const colon = line.indexOf(':');
	if (colon < 0) return { pid: Number.parseInt(line, 10), start: null };
	return { pid: Number.parseInt(line.slice(0, colon), 10), start: line.slice(colon + 1) || null };
}

function holder_alive(holder: Holder): boolean {
	if (!(holder.pid > 0) || !process_alive(holder.pid)) return false;
	if (holder.start === null) return true;
	const now = start_time(holder.pid);
	return now === null || now === holder.start;
}

/** The text of `file`, or null when it does not exist. */
function read_or_null(file: string): string | null {
	try {
		return readFileSync(file, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw error;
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
	#key: string;
	#wait_ms: number;
	#poll_ms: number;
	#step: (name: string) => void;
	#turn: number | null = null;

	constructor(path: string, options: FileLockOptions = {}) {
		this.path = path;
		this.#key = resolve(path);
		this.#wait_ms = options.wait_ms ?? 20 * 60_000;
		this.#poll_ms = options.poll_ms ?? 100;
		this.#step = options.step ?? (() => {});
	}

	/** One try: true when this lock now holds `path`. Ends the turn of a holder that died. */
	try_acquire(): boolean {
		if (this.#turn !== null) throw new Error(`${this.path} is already held by this lock`);
		mkdirSync(this.path, { recursive: true });
		const offer = join(this.path, `offer.${process.pid}.${randomUUID()}`);
		writeFileSync(offer, record());
		try {
			for (;;) {
				const turn = this.#newest();
				if (turn >= 0 && !existsSync(this.#free(turn))) {
					const holder = this.#holder(turn);
					if (holder === null) continue;
					if (holder_alive(holder)) return false;
					this.#step('dead holder seen');
					create(this.#free(turn), null);
					this.#step('dead holder turn ended');
				}
				this.#step('turn chosen');
				if (!create(this.#held(turn + 1), offer)) continue;
				if (turn + 1 < this.#floor()) {
					rmSync(this.#held(turn + 1), { force: true });
					continue;
				}
				this.#turn = turn + 1;
				HELD_HERE.set(this.#key, this);
				this.#trim(turn + 1);
				return true;
			}
		} finally {
			rmSync(offer, { force: true });
		}
	}

	/**
	 * Holds `path`, waiting for a live holder up to the limit. Throws at once when another
	 * `FileLock` in this thread holds `path`: that holder cannot let go while this thread waits.
	 */
	acquire(): void {
		const here = HELD_HERE.get(this.#key);
		if (here !== undefined && here !== this)
			throw new Error(
				`${this.path} is already held by another FileLock in this thread, so waiting for it here would never end; release that lock first, or pass it to this caller`
			);
		const deadline = Date.now() + this.#wait_ms;
		while (!this.try_acquire()) {
			if (Date.now() > deadline) {
				const holder = this.#holder(this.#newest());
				throw new Error(
					`waited ${this.#wait_ms} ms for ${this.path}, held by process ${holder?.pid ?? 'unknown'}; stop that process, or remove the lock if it is not working`
				);
			}
			Atomics.wait(SLEEPER, 0, 0, this.#poll_ms);
		}
	}

	/** Ends this holder's turn. Throws when another process ended it, taking this live holder for dead. */
	release(): void {
		const turn = this.#turn;
		if (turn === null) throw new Error(`${this.path} is not held by this lock`);
		this.#turn = null;
		if (HELD_HERE.get(this.#key) === this) HELD_HERE.delete(this.#key);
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

	/** The holder of `turn`, or null when its file was removed: a newer turn exists. */
	#holder(turn: number): Holder | null {
		const text = read_or_null(this.#held(turn));
		return text === null ? null : parse_holder(text);
	}

	/** The lowest turn that may still be taken: every turn below it was removed, or soon will be. */
	#floor(): number {
		const text = read_or_null(join(this.path, 'floor'));
		return text === null ? 0 : Number.parseInt(text, 10);
	}

	/** Raises the floor to `turn`, this holder's, then removes every turn file below it. */
	#trim(turn: number): void {
		const next = join(this.path, `floor.${process.pid}.${randomUUID()}`);
		writeFileSync(next, `${turn}\n`);
		renameSync(next, join(this.path, 'floor'));
		for (const name of readdirSync(this.path)) {
			const match = TURN.exec(name);
			if (match && Number(match[1]) < turn) rmSync(join(this.path, name), { force: true });
		}
	}
}
