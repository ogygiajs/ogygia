/**
 * THE GATE'S SCOPE (./unmeasured.ts with `--base`): which bench files and which packages' node tests
 * a pull request has to run for the gate to reach the verdict a run of all of them reaches.
 *
 * The verdict fails on three things only:
 *
 *   - an exemption that names no function any more: the inventory decides it, and it always runs;
 *   - a new function no exemption names that no bench and no replayable test measures: only a bench
 *     or a test whose module graph holds that function's file can measure it;
 *   - a bench case that throws: only a bench whose module graph holds a changed file can start to
 *     throw (one that throws on the base fails the base's own full run).
 *
 * The module graph is read from the files git tracks: every import, `import()`, re-export and
 * relative path written in a file (a fixture read with `new URL('./x', import.meta.url)` too) is an
 * edge, a workspace package named by its specifier is followed through its package.json `exports`
 * and `imports` (a built `dist/` file stands for its `src/` file), and a path that names a folder
 * holds every file under it. A change the graph cannot place (the lockfile, the root package.json,
 * a tsconfig, the gate itself) runs everything.
 *
 * @packageDocumentation
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';

/** A workspace member: its folder (relative to the repository, `/`-separated) and its package.json. */
export interface Unit {
	dir: string;
	name: string | null;
	exports: unknown;
	imports: unknown;
}

/** The module graph: each file's edges, a file path or a folder (`dir/`, every file under it). */
export type Graph = ReadonlyMap<string, ReadonlySet<string>>;

/** Root paths whose change cannot change a bench or test run: they never widen the scope. */
const INERT: readonly RegExp[] = [
	/^\.changeset\//,
	/^\.github\/(?!workflows\/heisenbench\.yml$)/,
	/^[^/]+\.md$/,
	/^\.oxlintrc\.json$/,
	/^\.oxfmtrc\.json$/,
	/^\.gitignore$/,
	/^\.vscode\//,
	/^LICENSE$/
];

const CODE_EXT = /\.(?:[cm]?[jt]sx?|svelte|svx)$/;
const SPEC_RE =
	/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bexport\s*\*\s*from\s*)['"]([^'"\n]+)['"]/g;
const RELATIVE_RE = /['"`](\.\.?\/[^'"`\s$]*)['"`]/g;
const URL_RE = /\b(?:new\s+URL|import\.meta\.glob)\s*\(\s*\[?\s*['"`](\.\.?\/[^'"`\s$]*)['"`]/g;
/** A file whose loose relative strings are paths (a test, a bench, a config, a script): in other
 *  source a string like `'../'` is as often logic as a path. */
const LOOSE_PATHS =
	/(?:^|\/)(?:test|tests|bench|e2e|scripts)\/|(?:^|\/)[^/]*\.config\.[cm]?[jt]s$|\.(?:test|spec|bench)\.[cm]?[jt]s$/;
const TRY_EXT = ['', '.ts', '.js', '.svelte', '.mts', '.mjs', '/index.ts', '/index.js'];

/** The unit a repository path sits in: the deepest unit folder that holds it, or null. */
export function unit_of(path: string, units: readonly Unit[]): Unit | null {
	let best: Unit | null = null;
	for (const u of units)
		if (path.startsWith(`${u.dir}/`) && (!best || u.dir.length > best.dir.length)) best = u;
	return best;
}

/** Every string leaf of a package.json `exports` or `imports` value (every condition). */
function leaves(value: unknown): string[] {
	if (typeof value === 'string') return [value];
	if (value && typeof value === 'object') return Object.values(value).flatMap(leaves);
	return [];
}

/** The files a repository path names: itself or the file an extension or index makes of it, a
 *  built `dist/` file's `src/` file, or the folder it names (`dir/`); empty when it names nothing. */
export function resolve_path(
	path: string,
	files: ReadonlySet<string>,
	dirs: ReadonlySet<string>
): string[] {
	const tries = [path];
	if (/\/dist\//.test(`/${path}`)) tries.push(path.replace(/(^|\/)dist\//, '$1src/'));
	for (const p of tries) {
		const bare = p.replace(/\.d\.ts$/, '').replace(/\.(?:js|mjs|cjs)$/, '');
		for (const candidate of [p, bare])
			for (const ext of TRY_EXT) if (files.has(candidate + ext)) return [candidate + ext];
		if (dirs.has(p)) return [`${p}/`];
	}
	return [];
}

/** The targets of a bare specifier: a workspace package's `exports` entry (or its `imports` for a
 *  `#` specifier of `from`'s own package), each leaf resolved; the whole package when the entry is
 *  not found; nothing for a package outside the workspace. */
export function resolve_bare(
	spec: string,
	from: Unit | null,
	units: readonly Unit[],
	files: ReadonlySet<string>,
	dirs: ReadonlySet<string>
): string[] {
	if (spec.startsWith('#')) {
		if (!from) return [];
		const entry = (from.imports as Record<string, unknown> | undefined)?.[spec];
		const hit = leaves(entry).flatMap((l) =>
			resolve_path(normalize(join(from.dir, l)).split(sep).join('/'), files, dirs)
		);
		return hit.length ? hit : [`${from.dir}/`];
	}
	const parts = spec.split('/');
	const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
	const unit = units.find((u) => u.name === name);
	if (!unit) return [];
	const sub = spec.slice(name.length);
	const key = `.${sub}`;
	const exp = unit.exports;
	const entry =
		typeof exp === 'string' ||
		(exp && typeof exp === 'object' && !Object.keys(exp).some((k) => k.startsWith('.')))
			? key === '.'
				? exp
				: undefined
			: (exp as Record<string, unknown> | undefined)?.[key];
	const hit = leaves(entry).flatMap((l) =>
		resolve_path(normalize(join(unit.dir, l)).split(sep).join('/'), files, dirs)
	);
	return hit.length ? hit : [`${unit.dir}/`];
}

/** Each file's edges: the specifiers and relative paths written in it, resolved. */
export function module_graph(
	texts: ReadonlyMap<string, string>,
	units: readonly Unit[]
): Map<string, Set<string>> {
	const files = new Set(texts.keys());
	const dirs = new Set<string>();
	for (const f of files)
		for (let d = dirname(f); d !== '.' && !dirs.has(d); d = dirname(d)) dirs.add(d);
	const out = new Map<string, Set<string>>();
	for (const [file, text] of texts) {
		const to = new Set<string>();
		const from = unit_of(file, units);
		const add = (targets: readonly string[]) => {
			for (const t of targets) if (t !== file) to.add(t);
		};
		const relative = (spec: string) => {
			const path = normalize(join(dirname(file), spec))
				.split(sep)
				.join('/');
			if (!path.startsWith('..')) add(resolve_path(path.replace(/\/$/, ''), files, dirs));
		};
		for (const m of text.matchAll(SPEC_RE)) {
			const spec = m[1]!.split('?')[0]!;
			if (spec.startsWith('.')) relative(spec);
			else if (!spec.startsWith('/') && !spec.includes(':'))
				add(resolve_bare(spec, from, units, files, dirs));
		}
		for (const m of text.matchAll(URL_RE)) relative(m[1]!.split('?')[0]!);
		if (LOOSE_PATHS.test(file))
			for (const m of text.matchAll(RELATIVE_RE)) {
				const spec = m[1]!.split('?')[0]!;
				if (/[^./]/.test(spec)) relative(spec);
			}
		out.set(file, to);
	}
	return out;
}

/** What `roots` can reach through `graph`: `run`, the files they import and each import of those in
 *  turn (code a run can execute); `read`, those and every file under a folder one names (a folder
 *  is read, not run: its files' own imports are not followed). */
export function reach(
	roots: readonly string[],
	graph: Graph
): { run: Set<string>; read: Set<string> } {
	const all = [...graph.keys()];
	const run = new Set<string>();
	const read = new Set<string>();
	const dirs = new Set<string>();
	const todo = [...roots];
	for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
		if (at.endsWith('/')) {
			if (dirs.has(at)) continue;
			dirs.add(at);
			for (const f of all) if (f.startsWith(at)) read.add(f);
			continue;
		}
		if (run.has(at)) continue;
		run.add(at);
		read.add(at);
		for (const next of graph.get(at) ?? []) todo.push(next);
	}
	return { run, read };
}

/** What the changed files ask of the gate: `everything` with the path that asks for it, or the
 *  changed paths a graph can place. */
export type Changes =
	| { everything: true; because: string }
	| { everything: false; paths: Set<string> };

/** `everything` when a changed path sits in the gate itself (internal/heisenbench) or outside every
 *  unit and is not inert; else the changed paths. */
export function changes_of(changed: readonly string[], units: readonly Unit[]): Changes {
	const paths = new Set<string>();
	for (const path of changed) {
		if (path.startsWith('internal/heisenbench/')) return { everything: true, because: path };
		if (unit_of(path, units)) {
			paths.add(path);
			continue;
		}
		if (INERT.some((re) => re.test(path))) continue;
		return { everything: true, because: path };
	}
	return { everything: false, paths };
}

/** Whether `reached` (one reach) holds one of `wanted`, a path or a folder (`dir/`) of it. */
export function reaches_any(reached: ReadonlySet<string>, wanted: ReadonlySet<string>): boolean {
	for (const w of wanted) if (reached.has(w)) return true;
	return false;
}

/** The source file of a function id (`packages/core/src/x.ts > f` → `packages/core/src/x.ts`). */
export const file_of_function = (id: string): string => id.slice(0, id.indexOf(' > '));

/** Every workspace member of the repository at `root`, from pnpm-workspace.yaml's globs (`*`
 *  segments, `!` exclusions). */
export function workspace_units(root: string): Unit[] {
	const yaml = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
	const globs: string[] = [];
	for (const line of yaml.slice(yaml.indexOf('packages:')).split('\n').slice(1)) {
		const m = /^\s+-\s+'([^']+)'/.exec(line);
		if (m) globs.push(m[1]!);
		else if (/^\S/.test(line)) break;
	}
	const excluded = new Set(globs.filter((g) => g.startsWith('!')).map((g) => g.slice(1)));
	const dirs = new Set<string>();
	const expand = (base: string, parts: readonly string[]): void => {
		if (!parts.length) {
			if (existsSync(join(root, base, 'package.json'))) dirs.add(base);
			return;
		}
		const [head, ...rest] = parts;
		if (head !== '*') return expand(base ? `${base}/${head}` : head!, rest);
		const at = join(root, base);
		if (!existsSync(at)) return;
		for (const e of readdirSync(at, { withFileTypes: true }))
			if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
				expand(`${base}/${e.name}`, rest);
	};
	for (const g of globs) if (!g.startsWith('!')) expand('', g.split('/'));
	return [...dirs]
		.filter((d) => !excluded.has(d))
		.sort()
		.map((dir) => {
			const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as {
				name?: string;
				exports?: unknown;
				imports?: unknown;
			};
			return { dir, name: pkg.name ?? null, exports: pkg.exports, imports: pkg.imports };
		});
}

/** Every file git tracks under `root` and every untracked one it does not ignore, each code file
 *  with its text (any other file with none: a graph node with no edges of its own). */
export function tracked_files(root: string): Map<string, string> {
	const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 1 << 28
	});
	const out = new Map<string, string>();
	for (const path of listed.split('\n')) {
		if (!path || !existsSync(join(root, path))) continue;
		out.set(path, CODE_EXT.test(path) ? readFileSync(join(root, path), 'utf8') : '');
	}
	return out;
}

/** The repository paths that differ between `base` and the working tree, untracked files too. */
export function changed_files(root: string, base: string): string[] {
	const run = (args: string[]) =>
		execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
			.split('\n')
			.filter(Boolean);
	return [
		...new Set([
			...run(['diff', '--name-only', '--no-renames', base]),
			...run(['ls-files', '--others', '--exclude-standard'])
		])
	].sort();
}
