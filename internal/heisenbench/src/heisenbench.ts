/**
 * Where Heisenbench comes from, and where the bench files are.
 *
 * Heisenbench lives in ogygiajs/bench (packages/heisenbench), not on npm. A bench file imports its API as
 * `@bench/heisenbench/bench`; `link_heisenbench` makes that name resolve by linking the root
 * `node_modules/@bench/heisenbench` to a Heisenbench checkout:
 *
 * - `HEISENBENCH_DIR` set: that directory (the bench repo's runner sets it to its own packages/heisenbench, so a
 *   bench run and its types use the Heisenbench that measures).
 * - otherwise: a clone of the bench repo at the ref pinned in this package's package.json, kept in
 *   the gitignored `.heisenbench/` at the repository root and installed once per ref.
 *
 * The checkout stays outside node_modules on purpose: Node strips TypeScript types only outside
 * node_modules, and Heisenbench ships its source as .ts.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
	existsSync,
	linkSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT: string = fileURLToPath(new URL('../../../', import.meta.url));

export interface HeisenbenchPin {
	repo: string;
	ref: string;
}

function read_pin(): HeisenbenchPin {
	const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
		heisenbench: HeisenbenchPin;
	};
	return pkg.heisenbench;
}

function run(cmd: string, args: string[], cwd: string): void {
	execFileSync(cmd, args, { cwd, stdio: 'inherit' });
}

function has_commit(dir: string, ref: string): boolean {
	try {
		execFileSync('git', ['cat-file', '-e', `${ref}^{commit}`], { cwd: dir, stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

/** The Heisenbench package directory (packages/heisenbench of a bench checkout), fetched when needed. */
export function heisenbench_dir(): string {
	const from_env = process.env.HEISENBENCH_DIR;
	if (from_env) {
		const dir = resolve(from_env);
		if (!existsSync(join(dir, 'src', 'cli.ts')))
			throw new Error(`HEISENBENCH_DIR=${from_env} is not a Heisenbench package (no src/cli.ts)`);
		return dir;
	}
	return heisenbench_checkout(join(REPO_ROOT, '.heisenbench'), read_pin());
}

const LOCK_WAIT_MS = 20 * 60_000;
const LOCK_POLL_MS = 100;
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

/**
 * Takes the lock `file` from a holder that died, and only from that one: when a live process took
 * the lock since `seen` was read, its lock is put back.
 */
function break_dead_lock(file: string, seen: string): void {
	const aside = `${file}.${process.pid}.${randomUUID()}`;
	try {
		renameSync(file, aside);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
		throw error;
	}
	if (readFileSync(aside, 'utf8') !== seen) linkSync(aside, file);
	rmSync(aside, { force: true });
}

/** Links `offer` (a file that holds this process's token) as `file`, the lock, once no live process holds it. */
function take_lock(file: string, offer: string): void {
	const deadline = Date.now() + LOCK_WAIT_MS;
	for (;;) {
		try {
			linkSync(offer, file);
			return;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
		}
		const seen = read_or_null(file);
		if (seen === null) continue;
		const holder = Number.parseInt(seen, 10);
		if (!(holder > 0) || !process_alive(holder)) {
			break_dead_lock(file, seen);
			continue;
		}
		if (Date.now() > deadline)
			throw new Error(
				`waited ${LOCK_WAIT_MS / 60_000} minutes for process ${holder} to finish preparing the Heisenbench checkout (it holds ${file}); stop it, or remove that file if it is not preparing one`
			);
		Atomics.wait(SLEEPER, 0, 0, LOCK_POLL_MS);
	}
}

/**
 * Runs `work` while holding the lock `file`, which every process that prepares the same checkout
 * takes: one prepares, the rest wait for it. A lock whose process died is taken over; a wait that
 * outlasts `LOCK_WAIT_MS` throws.
 */
function with_lock<T>(file: string, work: () => T): T {
	const offer = `${file}.${process.pid}.${randomUUID()}`;
	const token = `${process.pid} ${offer}\n`;
	writeFileSync(offer, token);
	try {
		take_lock(file, offer);
	} finally {
		rmSync(offer, { force: true });
	}
	try {
		return work();
	} finally {
		if (read_or_null(file) === token) rmSync(file, { force: true });
	}
}

/**
 * The Heisenbench package directory of a bench checkout at `pin`, kept in `cache` and fetched when
 * needed. Safe to call from several processes at once: they share one checkout, prepared once.
 */
export function heisenbench_checkout(cache: string, pin: HeisenbenchPin): string {
	const clone = join(cache, 'bench');
	const stamp = join(cache, 'ready');
	const ready = (): boolean => read_or_null(stamp)?.trim() === pin.ref;
	if (!ready()) {
		mkdirSync(cache, { recursive: true });
		with_lock(join(cache, 'lock'), () => {
			if (!ready()) prepare(clone, stamp, pin);
		});
	}
	return join(clone, 'packages', 'heisenbench');
}

function prepare(clone: string, stamp: string, pin: HeisenbenchPin): void {
	if (!existsSync(join(clone, '.git'))) {
		run(
			'git',
			['clone', '--quiet', '--filter=blob:none', '--no-checkout', pin.repo, clone],
			dirname(clone)
		);
	}
	if (!has_commit(clone, pin.ref)) run('git', ['fetch', '--quiet', 'origin', pin.ref], clone);
	run('git', ['checkout', '--quiet', '--force', pin.ref], clone);
	run('pnpm', ['install', '--frozen-lockfile', '--filter', 'heisenbench'], clone);
	writeFileSync(stamp, `${pin.ref}\n`);
}

/** Point `node_modules/@bench/heisenbench` (at the repository root) at `dir`. */
export function link_heisenbench(dir: string): void {
	const link = join(REPO_ROOT, 'node_modules', '@bench', 'heisenbench');
	mkdirSync(dirname(link), { recursive: true });
	let stat = null;
	try {
		stat = lstatSync(link);
	} catch {
		stat = null;
	}
	if (stat) {
		if (!stat.isSymbolicLink()) throw new Error(`${link} exists and is not a link`);
		rmSync(link);
	}
	symlinkSync(relative(dirname(link), dir), link, 'dir');
}

/** Every package with bench files: its directory and its `bench/*.bench.ts` files. */
export function bench_packages(): Array<{ dir: string; files: string[] }> {
	const packages = join(REPO_ROOT, 'packages');
	const out: Array<{ dir: string; files: string[] }> = [];
	for (const name of readdirSync(packages).sort()) {
		const bench = join(packages, name, 'bench');
		if (!existsSync(bench)) continue;
		const files = readdirSync(bench)
			.filter((f) => f.endsWith('.bench.ts'))
			.sort()
			.map((f) => join(bench, f));
		if (files.length > 0) out.push({ dir: join(packages, name), files });
	}
	return out;
}
