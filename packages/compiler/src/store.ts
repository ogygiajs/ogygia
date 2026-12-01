/**
 * The FILE STORE: files kept on disk by key, so the next ask is a file read. One folder is one
 * store, at most `max` bytes of it: past it, the least recently kept or found go first, files unused
 * for a month go at start (a file found is marked used, at most once a day), and a write an ended
 * process left half done goes after an hour.
 *
 * Every user of one folder in a process shares one store ({@link FileStore.shared}), so the size
 * holds for a dev server's whole run; each process (the build, its prerender worker) keeps its own
 * count, so the cap is per process, not across them. A file that cannot be written is not kept:
 * the store says so once per streak of failed writes, and the caller still has its bytes.
 *
 * `@ogygia/image` keeps the files it makes here, and `memo()` (./memo.ts) the bytes a prerendered
 * route makes. Server and build only (Node).
 *
 * @packageDocumentation
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { cache, clock, random, say, type Cache, type Say } from '@ogygia/machine';
import { warn } from './memo-messages.ts';

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MONTH_MS = 30 * 24 * HOUR_MS;

/** The mark a store touches as it writes, so a tidy of the folders beside it knows it is in use. */
export const USED = '.used';

/** The most a store keeps on disk by default, in bytes. */
export const STORE_MAX: number = 2 * 1024 * 1024 * 1024;

/** A kept file, opened to read. */
export interface KeptFile {
	body: ReadableStream<Uint8Array>;
	size: number;
}

/** What a store says when a write fails, once per streak of failed writes: `dir` is its folder. */
export type WriteFailed = (dir: string, reason: string) => void;

const store_write_failed: WriteFailed = (dir, reason) =>
	warn('build_store_write_failed', { dir, reason });

const said: Say = say();

/** Files by key, in one folder, at most `max` bytes of them: past it, the least recently kept or
 *  found go first. A store counts the files it kept or found; {@link load} counts the ones already
 *  there, the oldest as the least recently used. `failed` says a write that failed (default:
 *  `build_store_write_failed`). */
export class FileStore {
	readonly dir: string;
	#files: Cache<string, number>;
	#failed: WriteFailed;
	#counted: Promise<void> = Promise.resolve();

	constructor(dir: string, max: number = STORE_MAX, failed: WriteFailed = store_write_failed) {
		this.dir = dir;
		this.#failed = failed;
		this.#files = cache<string, number>({
			name: 'file store',
			max,
			weigh: (size) => size,
			onEvict: (file, _size, why) => {
				if (why !== 'size') return;
				// oxlint-disable-next-line ogygia/no-silent-failures -- a file that could not be removed stays until the next load counts it again
				void fs.promises.rm(file, { force: true }).catch(() => {});
			}
		});
	}

	/** Where the file of `key` is kept. */
	file(key: string): string {
		const h = crypto.createHash('sha256').update(key).digest('base64url').slice(0, 32);
		return path.join(this.dir, h.slice(0, 2), h);
	}

	/** The file of `key`, when it is kept: its path and size. A file last used over a day ago is
	 *  marked used now, so its age at the next {@link load} is its last use, not its making. */
	async find(key: string): Promise<{ file: string; size: number } | null> {
		await this.#counted;
		const file = this.file(key);
		let size: number;
		try {
			const stat = await fs.promises.stat(file);
			if (!stat.isFile()) return null;
			size = stat.size;
			if (clock.wall() - stat.mtimeMs > DAY_MS)
				// oxlint-disable-next-line ogygia/no-silent-failures -- a mark that failed only lets the file age: it is made again after a month
				void touch_file(file).catch(() => {});
			// oxlint-disable-next-line ogygia/no-silent-failures -- no file is a miss: the caller makes it
		} catch {
			return null;
		}
		if (this.#files.get(file) === undefined) this.#files.set(file, size);
		return { file, size };
	}

	/** The file of `key` opened to read, when it is kept: its bytes as a stream, and its size. */
	async open(key: string): Promise<KeptFile | null> {
		const found = await this.find(key);
		if (!found) return null;
		try {
			const handle = await fs.promises.open(found.file);
			const body = Readable.toWeb(handle.createReadStream()) as ReadableStream<Uint8Array>;
			return { body, size: found.size };
			// oxlint-disable-next-line ogygia/no-silent-failures -- a file the store let go since it was found is a miss: it is made again
		} catch {
			return null;
		}
	}

	/** The bytes of the file of `key`, when it is kept. */
	async read(key: string): Promise<Uint8Array | null> {
		const found = await this.find(key);
		if (!found) return null;
		try {
			return new Uint8Array(await fs.promises.readFile(found.file));
			// oxlint-disable-next-line ogygia/no-silent-failures -- a file the store let go since it was found is a miss: it is made again
		} catch {
			return null;
		}
	}

	static #open = new Map<string, FileStore>();

	/** The one store of `dir` in this process, the files already there counted as it opens: every
	 *  user of the folder keeps it to one `max`. The first to open it sets `max` and `failed`. */
	static shared(dir: string, max: number = STORE_MAX, failed?: WriteFailed): FileStore {
		let store = FileStore.#open.get(dir);
		if (!store) {
			store = new FileStore(dir, max, failed);
			FileStore.#open.set(dir, store);
			// oxlint-disable-next-line ogygia/no-silent-failures -- load catches each read it cannot make: a folder it could not count is counted at the next start
			store.#counted = store.load().catch(() => {});
		}
		return store;
	}

	/** Keep `data` as the file of `key` (written whole, then moved in: a reader never sees half).
	 *  False when it could not be written (said once per streak of failed writes). */
	async keep(key: string, data: Uint8Array): Promise<boolean> {
		await this.#counted;
		const file = this.file(key);
		const tmp = `${file}.${process.pid}.${random.uuid()}.tmp`;
		const streak = `store_write_failed ${this.dir}`;
		try {
			await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
			await fs.promises.writeFile(tmp, data, { mode: 0o600 });
			await fs.promises.rename(tmp, file);
		} catch (e) {
			said.once(streak, () => this.#failed(this.dir, (e as Error).message));
			// oxlint-disable-next-line ogygia/no-silent-failures -- a half-written file that is not there needs no removing
			void fs.promises.rm(tmp, { force: true }).catch(() => {});
			return false;
		}
		this.#files.set(file, data.byteLength);
		said.ok(streak);
		// oxlint-disable-next-line ogygia/no-silent-failures -- the mark only spares this folder from a tidy of the folders beside it: a miss shows as a file made again
		void touch(path.join(this.dir, USED)).catch(() => {});
		return true;
	}

	/** Count the files already in the folder, oldest first: past `max`, the oldest go. Files older
	 *  than a month, and a write an ended process left half done, are removed. */
	async load(): Promise<void> {
		const now = clock.wall();
		const found: Array<[string, number, number]> = [];
		let shards: string[];
		try {
			shards = await fs.promises.readdir(this.dir);
			// oxlint-disable-next-line ogygia/no-silent-failures -- no folder yet holds nothing to count
		} catch {
			return;
		}
		for (const shard of shards) {
			if (shard === USED) continue;
			const at = path.join(this.dir, shard);
			try {
				for (const name of await fs.promises.readdir(at)) {
					const file = path.join(at, name);
					const stat = await fs.promises.stat(file);
					const age = now - stat.mtimeMs;
					if (age > MONTH_MS || (name.endsWith('.tmp') && age > HOUR_MS))
						await fs.promises.rm(file, { force: true });
					else if (!name.endsWith('.tmp')) found.push([file, stat.size, stat.mtimeMs]);
				}
				// oxlint-disable-next-line ogygia/no-silent-failures -- a shard that could not be read is counted at the next load
			} catch {}
		}
		found.sort((a, b) => a[2] - b[2]);
		for (const [file, size] of found) if (!this.#files.has(file)) this.#files.set(file, size);
	}
}

function touch_file(file: string): Promise<void> {
	const now = new Date(clock.wall());
	return fs.promises.utimes(file, now, now);
}

/** Mark `file` used now, made empty if it is not there. */
export async function touch(file: string): Promise<void> {
	const now = new Date(clock.wall());
	try {
		await fs.promises.utimes(file, now, now);
	} catch {
		await fs.promises.writeFile(file, '', { mode: 0o600 });
	}
}
