/**
 * The FILE STORE: every file made from a recipe, kept on disk by its key (the recipe's file name,
 * ./recipe.ts `recipe_file`, which names its source by content), so the next ask is a file read. One
 * store per place it runs:
 *
 * - the build and the dev server (the plugin hands its process the build cache's folder,
 *   `node_modules/.ogygia/image/files/v<encoder>-<libvips>/`): a warm build or a CI run with the
 *   cache kept encodes nothing it made before, and Kit's prerender, which runs in a worker of the
 *   same process, reads the same folder. Kept to {@link BUILD_STORE_MAX};
 * - a live server: a folder under the system's temporary folder that only this user owns, one per
 *   encoder and libvips version, kept to {@link RUNTIME_STORE_MAX} while it runs.
 *
 * Every user of one folder in a process shares one store ({@link FileStore.shared}), so the size
 * holds for a dev server's whole run; each process (the build, its prerender worker) keeps its own
 * count, so the cap is per process, not across them. Either way the least recently used files go
 * first past the size, files unused for a month go at start (a file found is marked used, at most
 * once a day), and another version's folder goes once no server has used it for a week. A file that
 * cannot be written is not kept (`image_store_write_failed`): the caller still has its bytes.
 *
 * Server and build only (Node).
 *
 * @packageDocumentation
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { BroadcastChannel, getEnvironmentData, setEnvironmentData } from 'node:worker_threads';
import { cache, clock, random, type Cache } from '@ogygia/machine';
import type { Kept } from './maker.ts';
import { said, warn } from './messages.ts';
import { ENCODER_VERSION } from './source-id.ts';
import { DEFAULT_AVIF_EFFORT } from './config.ts';

/** The name of the channel a build's prerender tells it each recipe on, as it notes it: the build
 *  starts the file at once. */
export function built_channel(minted: string): string {
	return `ogygia-image-build:${minted}`;
}

/** Note a recipe's path in the build's `minted` file, its folder made again if the build's end
 *  removed it (a `vite build --watch` rebuild prerenders again), and tell the build. */
export function note_built(minted: string, recipe_path: string): void {
	fs.mkdirSync(path.dirname(minted), { recursive: true });
	fs.appendFileSync(minted, `${recipe_path}\n`);
	const channel = new BroadcastChannel(built_channel(minted));
	channel.postMessage(recipe_path);
	channel.close();
}

const ORIGIN_FILE = 'origin.txt';

/** Note the origin Kit prerenders at (`kit.prerender.origin`: the origin of every page's URL while
 *  it prerenders) beside the build's notes. The first one noted stays: one build, one origin. */
export function note_origin(minted: string, origin: string): void {
	fs.mkdirSync(path.dirname(minted), { recursive: true });
	try {
		fs.writeFileSync(path.join(path.dirname(minted), ORIGIN_FILE), origin, { flag: 'wx' });
		// oxlint-disable-next-line ogygia/no-silent-failures -- a file already there holds the origin this build noted first
	} catch {}
}

/** The origin the build's prerender noted, or '' when nothing was prerendered. */
export function origin_of(minted: string): string {
	try {
		return fs.readFileSync(path.join(path.dirname(minted), ORIGIN_FILE), 'utf8');
		// oxlint-disable-next-line ogygia/no-silent-failures -- no file: no page was prerendered
	} catch {
		return '';
	}
}

function version_dir(vips: string, avif_effort: number): string {
	const effort = avif_effort === DEFAULT_AVIF_EFFORT ? '' : `-avif${avif_effort}`;
	return `v${ENCODER_VERSION}${effort}-${vips}`;
}
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * 24 * HOUR_MS;
const MONTH_MS = 30 * 24 * HOUR_MS;
const USED = '.used';

/** The most a live server's store keeps on disk, in bytes. */
export const RUNTIME_STORE_MAX: number = 512 * 1024 * 1024;
/** The most the build cache's store keeps, in bytes. */
export const BUILD_STORE_MAX: number = 2 * 1024 * 1024 * 1024;

/** Files made from recipes, by key, in one folder, at most `max` bytes of them: past it, the least
 *  recently kept or found go first. A store counts the files it kept or found; {@link load} counts
 *  the ones already there, the oldest as the least recently used. */
export class FileStore {
	readonly dir: string;
	#files: Cache<string, number>;
	#counted: Promise<void> = Promise.resolve();

	constructor(dir: string, max: number = BUILD_STORE_MAX) {
		this.dir = dir;
		this.#files = cache<string, number>({
			name: 'image file store',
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

	/** The file of `key`, when it is made: its path and size. A file last used over a day ago is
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

	/** The file of `key` opened to read, when it is made: its bytes as a stream, and its size. */
	async open(key: string): Promise<Kept | null> {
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

	static #open = new Map<string, FileStore>();

	/** The one store of `dir` in this process, the files already there counted as it opens: every
	 *  user of the folder (the endpoint, the build's writer) keeps it to one `max`. */
	static shared(dir: string, max: number = BUILD_STORE_MAX): FileStore {
		let store = FileStore.#open.get(dir);
		if (!store) {
			store = new FileStore(dir, max);
			FileStore.#open.set(dir, store);
			// oxlint-disable-next-line ogygia/no-silent-failures -- load catches each read it cannot make: a folder it could not count is counted at the next start
			store.#counted = store.load().catch(() => {});
		}
		return store;
	}

	/** Keep `data` as the file of `key` (written whole, then moved in: a reader never sees half).
	 *  False when it could not be written (said once per streak of failed writes: `image_store_write_failed`). */
	async keep(key: string, data: Uint8Array): Promise<boolean> {
		await this.#counted;
		const file = this.file(key);
		const tmp = `${file}.${process.pid}.${random.uuid()}.tmp`;
		try {
			await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
			await fs.promises.writeFile(tmp, data, { mode: 0o600 });
			await fs.promises.rename(tmp, file);
		} catch (e) {
			said.once(`image_store_write_failed ${this.dir}`, () =>
				warn('image_store_write_failed', { dir: this.dir, reason: (e as Error).message })
			);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a half-written file that is not there needs no removing
			void fs.promises.rm(tmp, { force: true }).catch(() => {});
			return false;
		}
		this.#files.set(file, data.byteLength);
		said.ok(`image_store_write_failed ${this.dir}`);
		// oxlint-disable-next-line ogygia/no-silent-failures -- the mark only spares this folder from a newer server's tidy: a miss shows as a file made again
		await touch(path.join(this.dir, USED)).catch(() => {});
		return true;
	}

	/** Mark the folder in use (so a newer server's tidy spares it) before this store answers a find or
	 *  keeps a file: the mark's write is the store's own work, never left running past it. */
	mark_used(): Promise<void> {
		const marked = this.#counted.then(() => touch(path.join(this.dir, USED)));
		// oxlint-disable-next-line ogygia/no-silent-failures -- the mark only spares this folder from a newer server's tidy: a miss shows as a file made again
		this.#counted = marked.catch(() => {});
		return this.#counted;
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

async function touch(file: string): Promise<void> {
	const now = new Date(clock.wall());
	try {
		await fs.promises.utimes(file, now, now);
	} catch {
		await fs.promises.writeFile(file, '', { mode: 0o600 });
	}
}

/** The folder a build's runs are in, under the image cache or {@link own_temp_root}. Not a store's
 *  version folder: no tidy removes it. */
export const RUNS_DIR = 'runs';

async function tidy_versions(root: string, dir: string): Promise<void> {
	const now = clock.wall();
	try {
		for (const name of await fs.promises.readdir(root)) {
			const other = path.join(root, name);
			if (other === dir || name === RUNS_DIR) continue;
			const used = await fs.promises
				.stat(path.join(other, USED))
				.catch(() => fs.promises.stat(other));
			if (now - used.mtimeMs > WEEK_MS)
				await fs.promises.rm(other, { recursive: true, force: true });
		}
		// oxlint-disable-next-line ogygia/no-silent-failures -- a tidy is housekeeping: what it could not remove stays until the next start tries again
	} catch {}
}

function open_store(root: string, dir: string, max: number): FileStore {
	const store = FileStore.shared(dir, max);
	// oxlint-disable-next-line ogygia/no-silent-failures -- the mark and the tidy are housekeeping: each catches its own failures
	void store.mark_used().then(() => tidy_versions(root, dir));
	return store;
}

/** Open the build cache's store under `cache` (the plugin's `BuildCache` folder), for files made
 *  with libvips `vips` and AVIF at `avif_effort` (each its own folder, so a warm build never keeps
 *  bytes made another way), and give its folder: marked as in use, kept to
 *  {@link BUILD_STORE_MAX}, the unused version folders beside it removed. */
export function open_build_store(
	cache: string,
	vips: string,
	avif_effort: number = DEFAULT_AVIF_EFFORT
): string {
	const dir = path.join(cache, version_dir(vips, avif_effort));
	fs.mkdirSync(dir, { recursive: true });
	open_store(cache, dir, BUILD_STORE_MAX);
	return dir;
}

/** Is `dir` a folder, not a link, that only this user owns and can open? */
export function owned(dir: string): boolean {
	const stat = fs.lstatSync(dir);
	if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
	if (typeof process.getuid !== 'function') return true;
	return stat.uid === process.getuid() && (stat.mode & 0o077) === 0;
}

const HOMES = 'ogygia-image-homes';

function homes(): readonly string[] {
	const held: unknown = getEnvironmentData(HOMES);
	return Array.isArray(held) ? held.filter((at): at is string => typeof at === 'string') : [];
}

function real_path(at: string): string {
	const rest: string[] = [];
	let head = at;
	while (fs.lstatSync(head, { throwIfNoEntry: false }) === undefined) {
		const up = path.dirname(head);
		if (up === head) break;
		rest.unshift(path.basename(head));
		head = up;
	}
	return path.join(fs.realpathSync(head), ...rest);
}

function within(home: string, at: string): boolean {
	const rel = path.relative(home, at);
	return rel !== '' && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}

/** Vouch for `dir`, a folder the image code chose or made in this process (the image cache, a
 *  build's own temporary folder): this thread, and every worker thread it starts from now on (Kit's
 *  prerender), takes a store or remote folder inside it from the environment ({@link ours}). Kept
 *  in the threads' own data, never in the environment, which any process can set. */
export function vouch(dir: string): void {
	const at = real_path(dir);
	const held = homes();
	if (!held.includes(at)) setEnvironmentData(HOMES, [...held, at]);
}

function own_temp_home(): string | null {
	const root = own_temp_root();
	try {
		return owned(root) ? real_path(root) : null;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that is not there or cannot be read is not this user's alone: nothing in it is taken
	} catch {
		return null;
	}
}

const WORKING_CACHE: readonly string[] = ['node_modules', '.ogygia', 'image'];

function working_cache_home(): string | null {
	const cache = path.join(process.cwd(), ...WORKING_CACHE);
	try {
		return fs.statSync(cache).isDirectory() ? real_path(cache) : null;
		// oxlint-disable-next-line ogygia/no-silent-failures -- no cache in the working folder: nothing in it is taken
	} catch {
		return null;
	}
}

function own_homes(): string[] {
	return [...homes(), own_temp_home(), working_cache_home()].filter((at) => at !== null);
}

/** Is `dir`, a store or remote folder the environment names, inside a folder the image code owns:
 *  one this process vouched for ({@link vouch}), this user's own temporary folder while it is
 *  this user's alone ({@link owned}), or the image cache a build run from the working folder keeps
 *  (`node_modules/.ogygia/image`, as `@ogygia/compiler`'s `BuildCache` places it), when it is there:
 *  a process the build starts in the app (a test runner's fork, a script) finds the app's own cache
 *  by where it is, never by the path it inherits, and makes nothing. It must be absolute and
 *  normal, and its links are resolved first, so a link cannot lead out. */
export function ours(dir: string): boolean {
	if (!path.isAbsolute(dir) || path.normalize(dir) !== dir) return false;
	let at: string;
	try {
		at = real_path(dir);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a path that cannot be resolved (a link to nothing) is not taken: the caller says so
	} catch {
		return false;
	}
	return own_homes().some((home) => within(home, at));
}

/** Is `minted`, the notes file of a build the environment names, a file in a run folder right
 *  under the `runs` folder of a folder the image code owns (as {@link ours} finds them), so noting
 *  in it, and making its folder, writes nothing outside? It must be absolute and normal; the `runs`
 *  folder is matched by its real path, so neither it nor the run folder may be a link, and the file,
 *  if it is there, must be a plain file. */
export function run_ours(minted: string): boolean {
	if (!path.isAbsolute(minted) || path.normalize(minted) !== minted) return false;
	const run = path.dirname(minted);
	try {
		const runs = real_path(path.dirname(run));
		if (!own_homes().some((home) => path.join(home, RUNS_DIR) === runs)) return false;
		const folder = fs.lstatSync(run, { throwIfNoEntry: false });
		const file = fs.lstatSync(minted, { throwIfNoEntry: false });
		return (folder === undefined || folder.isDirectory()) && (file === undefined || file.isFile());
		// oxlint-disable-next-line ogygia/no-silent-failures -- a path that cannot be resolved or read is not taken: the caller says so
	} catch {
		return false;
	}
}

/** The store of `dir`, the folder a build handed this process, when it is {@link ours}; else said
 *  (`image_folder_refused`) and this process's own live store ({@link runtime_store}), so nothing
 *  outside the image's folders is counted, aged out or written. */
export function handed_store(
	dir: string,
	vips: string,
	avif_effort: number = DEFAULT_AVIF_EFFORT
): FileStore | null {
	if (ours(dir)) return FileStore.shared(dir);
	warn('image_folder_refused', { folder: dir, kind: 'store' });
	return runtime_store(vips, os.tmpdir(), avif_effort);
}

/** This user's own folder under the system's temporary folder `tmp`: `<tmp>/ogygia-image-<uid>`. It
 *  is this user's alone only when {@link owned} says so. */
export function own_temp_root(tmp: string = os.tmpdir()): string {
	const uid = typeof process.getuid === 'function' ? process.getuid() : 'user';
	return path.join(tmp, `ogygia-image-${uid}`);
}

/** {@link own_temp_root}, made owner-only if it is not there: a folder another user made first keeps
 *  its owner, and {@link owned} says it is not this user's. */
export function make_own_temp_root(tmp: string = os.tmpdir()): string {
	const root = own_temp_root(tmp);
	try {
		fs.mkdirSync(root, { mode: 0o700 });
		// oxlint-disable-next-line ogygia/no-silent-failures -- an existing folder is checked by its caller
	} catch {}
	return root;
}

/** A live server's store: `<tmp>/ogygia-image-<uid>/<version>/`, made owner-only. Null (no store:
 *  each file is made per ask, flights still share one) when the folder is not safely this user's: a
 *  folder another user made first, or a link, could hand out bytes it chose. `vips` is the libvips
 *  version the files are made with (read where sharp is loaded: ./makers/sharp.ts), and
 *  `avif_effort` the AVIF effort. */
export function runtime_store(
	vips: string,
	tmp: string = os.tmpdir(),
	avif_effort: number = DEFAULT_AVIF_EFFORT
): FileStore | null {
	const root = make_own_temp_root(tmp);
	try {
		if (!owned(root)) {
			warn('image_store_unsafe', { dir: root });
			return null;
		}
		const dir = path.join(root, version_dir(vips, avif_effort));
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		if (!owned(dir)) {
			warn('image_store_unsafe', { dir });
			return null;
		}
		return open_store(root, dir, RUNTIME_STORE_MAX);
	} catch (e) {
		warn('image_store_unsafe', { dir: `${root} (${(e as Error).message})` });
		return null;
	}
}
