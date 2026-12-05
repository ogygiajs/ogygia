import fs from 'node:fs';
import path from 'node:path';

let root: string | null | undefined;
let configured: string | undefined;

/** Point the cache at a project (the Vite plugin calls this with the app root at config time). */
export function configure_build_cache(project_root: string): void {
	if (configured === project_root) return;
	configured = project_root;
	root = undefined;
}

/** Test hook: force the cache root (or `null` to disable, `undefined` to re-probe). */
export function __set_build_cache_root(dir: string | null | undefined): void {
	root = dir;
	if (dir === undefined) configured = undefined;
}

function cache_root(): string | null {
	if (root !== undefined) return root;
	try {
		const d = path.join(configured ?? process.cwd(), 'node_modules', '.ogygia');
		fs.mkdirSync(d, { recursive: true });
		root = d;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a read-only install runs with no cache; the work is redone each build
	} catch {
		root = null;
	}
	return root;
}

/** Each file's modified time, or `-1` for a file that cannot be read: what a kept entry records of
 *  the files it was made from. */
export function file_stamps(files: readonly string[]): number[] {
	return files.map((f) => {
		try {
			return fs.statSync(f).mtimeMs;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a file that is gone has no time, and an entry made from it is made again
		} catch {
			return -1;
		}
	});
}

/** Whether every one of `files` still has the time `stamps` recorded for it ({@link file_stamps}).
 *  An entry made from no files is always unchanged. */
export function files_unchanged(
	files: readonly string[] | undefined,
	stamps: readonly number[] | undefined
): boolean {
	if (!files?.length) return true;
	if (stamps === undefined || stamps.length !== files.length) return false;
	const now = file_stamps(files);
	return now.every((t, i) => t !== -1 && t === stamps[i]);
}

export class BuildCache<T> {
	readonly namespace: string;

	constructor(namespace: string) {
		this.namespace = namespace;
	}

	/** This namespace's DIRECTORY, for artifact trees the consumer manages itself (git checkouts).
	 *  Returns the ensured absolute path, or `null` when the cache is unavailable. */
	dir(): string | null {
		const r = cache_root();
		if (!r) return null;
		try {
			const d = path.join(r, this.namespace);
			fs.mkdirSync(d, { recursive: true });
			return d;
			// oxlint-disable-next-line ogygia/no-silent-failures -- no cache directory is a miss; the caller does the work itself
		} catch {
			return null;
		}
	}

	/** The absolute path `key`'s entry lives at, or `null` when the cache is unavailable. */
	file(key: string): string | null {
		const d = this.dir();
		return d === null ? null : path.join(d, `${key}.json`);
	}

	get(key: string): T | null {
		const f = this.file(key);
		if (!f) return null;
		try {
			return JSON.parse(fs.readFileSync(f, 'utf8')) as T;
			// oxlint-disable-next-line ogygia/no-silent-failures -- an absent or torn entry is a miss; the caller recomputes and sets it
		} catch {
			return null;
		}
	}

	/** Write `key`'s entry whole (a temp file, then a rename). Returns the path it wrote, or `null`
	 *  when nothing was written. */
	set(key: string, value: T): string | null {
		const f = this.file(key);
		if (!f) return null;
		try {
			const tmp = `${f}.${process.pid}.tmp`;
			fs.writeFileSync(tmp, JSON.stringify(value));
			fs.renameSync(tmp, f);
			return f;
			// oxlint-disable-next-line ogygia/no-silent-failures -- best effort; a failed write is a miss next time, and the caller is told
		} catch {
			return null;
		}
	}
}
