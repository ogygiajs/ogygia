/**
 * Where Heisenbench comes from, and where the bench files are.
 *
 * Heisenbench is the `heisenbench` package from npm, in the catalog (pnpm-workspace.yaml) and installed
 * for this package. A bench file imports its API as `@bench/heisenbench/bench`; `link_heisenbench` makes
 * that name resolve by linking the root `node_modules/@bench/heisenbench` to the Heisenbench that runs:
 *
 * - `HEISENBENCH_DIR` set: that directory (the bench repo's runner sets it to its own Heisenbench, so a
 *   bench run and its types use the Heisenbench that measures).
 * - otherwise: the installed package.
 *
 * The link lives under the repository root, or under `HEISENBENCH_LINK_ROOT` when that is set (a test
 * that runs the gate on a stand-in Heisenbench sets it, so the link every other test reads stays put).
 */
import { randomBytes } from 'node:crypto';
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	renameSync,
	rmSync,
	symlinkSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT: string = fileURLToPath(new URL('../../../', import.meta.url));

/** A Heisenbench package's command line: its built `dist/cli.js`, or `src/cli.ts` in a source checkout. */
function cli_in(dir: string): string | null {
	for (const at of [join(dir, 'dist', 'cli.js'), join(dir, 'src', 'cli.ts')])
		if (existsSync(at)) return at;
	return null;
}

/** The Heisenbench package directory: `HEISENBENCH_DIR`, else the installed package. */
export function heisenbench_dir(): string {
	const from_env = process.env.HEISENBENCH_DIR;
	if (from_env) {
		const dir = resolve(from_env);
		if (cli_in(dir) === null)
			throw new Error(
				`HEISENBENCH_DIR=${from_env} is not a Heisenbench package (no dist/cli.js or src/cli.ts)`
			);
		return dir;
	}
	return dirname(
		createRequire(new URL('../package.json', import.meta.url)).resolve('heisenbench/package.json')
	);
}

/** The command line of the Heisenbench package in `dir` (see {@link heisenbench_dir}). */
export function heisenbench_cli_file(dir: string): string {
	const cli = cli_in(dir);
	if (cli === null)
		throw new Error(`${dir} is not a Heisenbench package (no dist/cli.js or src/cli.ts)`);
	return cli;
}

/** Point `node_modules/@bench/heisenbench` (at the repository root, or `HEISENBENCH_LINK_ROOT`) at `dir`. Safe to call from several processes at once. */
export function link_heisenbench(dir: string): void {
	const root = process.env.HEISENBENCH_LINK_ROOT
		? resolve(process.env.HEISENBENCH_LINK_ROOT)
		: REPO_ROOT;
	const link = join(root, 'node_modules', '@bench', 'heisenbench');
	mkdirSync(dirname(link), { recursive: true });
	let stat = null;
	try {
		stat = lstatSync(link);
	} catch {
		stat = null;
	}
	if (stat && !stat.isSymbolicLink()) throw new Error(`${link} exists and is not a link`);
	// @why a delete then a create lets a second process create the link in between (EEXIST), and a reader see no link at all; a rename replaces it in one step (test: processes linking heisenbench at the same moment all succeed)
	const temporary = `${link}.${process.pid}.${randomBytes(4).toString('hex')}`;
	symlinkSync(relative(dirname(link), dir), temporary, 'dir');
	try {
		renameSync(temporary, link);
	} catch (error) {
		rmSync(temporary, { force: true });
		throw error;
	}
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
