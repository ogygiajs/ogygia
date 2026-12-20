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
 *
 * A taker picks the turn after the newest, or the floor when that is higher. While the lock is
 * used as above, the floor's own `.held` file exists until the floor is raised past it, so picking
 * the floor finds it taken, or re-checks the floor after the create and backs off; it succeeds
 * only when the floor's turn file is truly gone (deleted by hand). Every back-off therefore follows
 * progress made by another taker, and a take never loops on a floor no turn file reaches.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
	existsSync,
	linkSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { join } from 'node:path';

export interface FileLockOptions {
	/** How long `acquire` waits for a live holder before it throws. */
	wait_ms?: number;
	/** How often `acquire` looks again while it waits. */
	poll_ms?: number;
	/** Called at each step of a take, by name: a seam for tests that order processes by hand. */
	step?: (name: string) => void;
	/** How a wait asks the system about a holder's process: a seam for tests that reuse a process id by hand. */
	processes?: Processes;
}

/** The readers a wait uses to judge a holder: is its process id alive, and when did that process start. */
interface Processes {
	alive: (pid: number) => boolean;
	start_time: (pid: number) => string | null;
}

interface Holder {
	pid: number;
	/** The start time the holder wrote, or null for a holder that could not read it. */
	start: string | null;
}

/**
 * A start time read during one wait, so a wait does not ask the system again at every poll. Only a
 * start that matches the holder's is answered from it: a different one is read again, since the
 * process id may have been reused by the holder now written.
 */
interface SeenStart {
	start: string | null;
	at: number;
}

/**
 * How long a start time read during a wait is trusted while its process stays alive. A process
 * seen dead drops its entry at once; this limit bounds how long a reuse that falls between two
 * polls, never seen dead, goes unnoticed.
 */
const START_TRUSTED_MS = 2_000;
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
		// @why macOS lstart has one-second resolution: a process id reused within the same second reads as the same start, so its holder counts as alive and the wait goes on, erring safe (test: file-lock.test.ts › a holder whose process id now belongs to a later process is taken over)
		const said = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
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

const SYSTEM: Processes = { alive: process_alive, start_time };

function holder_alive(holder: Holder, seen: Map<number, SeenStart>, processes: Processes): boolean {
	if (!(holder.pid > 0) || !processes.alive(holder.pid)) {
		seen.delete(holder.pid);
		return false;
	}
	if (holder.start === null) return true;
	let now = seen.get(holder.pid);
	if (now === undefined || now.start !== holder.start || Date.now() - now.at >= START_TRUSTED_MS) {
		now = { start: processes.start_time(holder.pid), at: Date.now() };
		seen.set(holder.pid, now);
	}
	return now.start === null || now.start === holder.start;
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
	#key: string | null = null;
	#wait_ms: number;
	#poll_ms: number;
	#step: (name: string) => void;
	#processes: Processes;
	#turn: number | null = null;

	constructor(path: string, options: FileLockOptions = {}) {
		this.path = path;
		this.#wait_ms = options.wait_ms ?? 20 * 60_000;
		this.#poll_ms = options.poll_ms ?? 100;
		this.#step = options.step ?? (() => {});
		this.#processes = options.processes ?? SYSTEM;
	}

	/** One try: true when this lock now holds `path`. Ends the turn of a holder that died. */
	try_acquire(): boolean {
		return this.#try(new Map());
	}

	#try(seen: Map<number, SeenStart>): boolean {
		if (this.#turn !== null) throw new Error(`${this.path} is already held by this lock`);
		const key = this.#resolve();
		const offer = join(this.path, `offer.${process.pid}.${randomUUID()}`);
		writeFileSync(offer, record());
		try {
			for (;;) {
				const turn = this.#newest();
				if (turn >= 0 && !existsSync(this.#free(turn))) {
					const holder = this.#holder(turn);
					if (holder === null) continue;
					if (holder_alive(holder, seen, this.#processes)) return false;
					this.#step('dead holder seen');
					create(this.#free(turn), null);
					this.#step('dead holder turn ended');
				}
				const chosen = Math.max(turn + 1, this.#floor());
				this.#step('turn chosen');
				if (!create(this.#held(chosen), offer)) continue;
				try {
					if (chosen < this.#floor()) {
						rmSync(this.#held(chosen), { force: true });
						continue;
					}
					this.#turn = chosen;
					HELD_HERE.set(key, this);
					this.#trim(chosen);
					return true;
				} catch (error) {
					if (this.#turn === chosen) this.#end();
					else rmSync(this.#held(chosen), { force: true });
					throw error;
				}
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
		const here = HELD_HERE.get(this.#resolve());
		if (here !== undefined && here !== this)
			throw new Error(
				`${this.path} is already held by another FileLock in this thread, so waiting for it here would never end; release that lock first, or pass it to this caller`
			);
		const deadline = Date.now() + this.#wait_ms;
		const seen = new Map<number, SeenStart>();
		while (!this.#try(seen)) {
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
		if (!this.#end())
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

	/** Creates the lock directory and returns its real path: the key for locks held in this thread. */
	#resolve(): string {
		mkdirSync(this.path, { recursive: true });
		this.#key = realpathSync(this.path);
		return this.#key;
	}

	/** Ends this holder's turn; false when another process had already ended it. */
	#end(): boolean {
		const turn = this.#turn;
		if (turn === null) return true;
		this.#turn = null;
		if (this.#key !== null && HELD_HERE.get(this.#key) === this) HELD_HERE.delete(this.#key);
		return create(this.#free(turn), null);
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

	/**
	 * The lowest turn that may still be taken: every turn below it was removed, or soon will be. A
	 * `floor` that holds no whole number is no floor, so a take never picks a turn that is not one.
	 */
	#floor(): number {
		const text = read_or_null(join(this.path, 'floor'))?.trim();
		return text !== undefined && /^\d+$/.test(text) ? Number(text) : 0;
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
