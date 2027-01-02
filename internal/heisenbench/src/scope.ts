/**
 * THE GATE'S SCOPE (./unmeasured.ts with `--base`): which bench files and which packages' node tests
 * a pull request has to run for the gate to reach the verdict a run of all of them reaches.
 *
 * The verdict fails on five things, and a scoped run must fail on each whenever a full run does:
 *
 *   - an exemption that names no function any more, and a file the transform cannot read: the
 *     inventory and the gate step decide them, and both always run;
 *   - a new function no exemption names that no bench and no replayable test measures, and a
 *     function with a complexity contract that nothing measures: only a bench or a test whose module
 *     graph runs that function's file can measure it, so each such function is checked (`plan`) with
 *     every bench and package that runs its file;
 *   - a bench case that throws: only a bench whose module graph reads a changed file can start to
 *     throw (one that throws on the base fails the base's own full run, on every push to main).
 *
 * The module graph is read from the files git tracks: every import, `import()`, re-export and
 * relative path written in a file (a fixture read with `new URL('./x', import.meta.url)` too) is an
 * edge, a workspace package named by its specifier is followed through its package.json `exports`
 * and `imports` (a built `dist/` file stands for its `src/` file), and a path that names a folder
 * holds every file under it; the specifiers the bench preload stubs lead to their stubs (./stubs.ts),
 * and a package's package.json is an edge of every import resolved through it. A change the graph
 * cannot place (the lockfile, the root package.json, a root config) runs everything, and so does a
 * change to a file the gate's own run loads (`gate_closure`), but the exemption ledger, which only
 * the gate step reads. A Markdown file outside every package is placed: a bench that names it reads
 * it.
 *
 * @packageDocumentation
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { ISLAND_FILES, ISLAND_STUB, STUBS_DIR, stub_of } from './stubs.ts';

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
	/^\.oxlintrc\.json$/,
	/^\.oxfmtrc\.json$/,
	/^\.gitignore$/,
	/^\.vscode\//,
	/^LICENSE$/
];

/** The exemption ledger, which the gate step reads at the head of every run. */
export const LEDGER = 'internal/heisenbench/unmeasured.json';

const CODE_EXT = /\.(?:[cm]?[jt]sx?|svelte|svx)$/;
const SPEC_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g;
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
		return [...(hit.length ? hit : [`${from.dir}/`]), `${from.dir}/package.json`];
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
	return [...(hit.length ? hit : [`${unit.dir}/`]), `${unit.dir}/package.json`];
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
	const stub_files = (name: string) => [`${STUBS_DIR}${name}.native.ts`, `${STUBS_DIR}${name}.ts`];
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
			if (path.startsWith('..')) return;
			if (spec.endsWith('/')) {
				const dir = path.replace(/\/$/, '');
				if (dirs.has(dir)) add([`${dir}/`]);
			} else add(resolve_path(path, files, dirs));
		};
		for (const m of text.matchAll(SPEC_RE)) {
			const spec = m[1]!.split('?')[0]!;
			const stub = stub_of(spec, file);
			if (stub !== null) add(stub_files(stub));
			if (spec.startsWith('.')) relative(spec);
			else if (!spec.startsWith('/') && !spec.includes(':'))
				add(resolve_bare(spec, from, units, files, dirs));
		}
		for (const m of text.matchAll(URL_RE)) relative(m[1]!.split('?')[0]!);
		if (text.includes(ISLAND_FILES)) add(stub_files(ISLAND_STUB));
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

/** `everything` when a changed path is one the gate's own run loads (`gate`, ./scope.ts
 *  `gate_closure`) or sits outside every unit and is not inert; else the changed paths. A Markdown
 *  file outside every unit is placed like a unit's file (a bench that names it reads it), and the
 *  exemption ledger widens nothing: the gate step, which every run has, reads it at the head. */
export function changes_of(
	changed: readonly string[],
	units: readonly Unit[],
	gate: ReadonlySet<string>
): Changes {
	const paths = new Set<string>();
	for (const path of changed) {
		if (path === LEDGER) continue;
		if (gate.has(path)) return { everything: true, because: path };
		if (unit_of(path, units)) {
			paths.add(path);
			continue;
		}
		if (INERT.some((re) => re.test(path))) continue;
		if (path.endsWith('.md')) {
			paths.add(path);
			continue;
		}
		return { everything: true, because: path };
	}
	return { everything: false, paths };
}

/** Whether `reached` (one reach) holds one of `wanted`, a path or a folder (`dir/`) of it. */
export function reaches_any(reached: ReadonlySet<string>, wanted: ReadonlySet<string>): boolean {
	for (const w of wanted) if (reached.has(w)) return true;
	return false;
}

/** The files the gate's own run loads: every code file of the gate (internal/heisenbench, but its
 *  tests, which the workflow runs in a step of their own) and every package's tsdown config (which decides
 *  what the macros compile for a bench), and all they run. A change to one can change any bench or
 *  test run. */
export function gate_closure(graph: Graph): Set<string> {
	const roots = [...graph.keys()].filter(
		(f) =>
			(f.startsWith('internal/heisenbench/') &&
				!f.startsWith('internal/heisenbench/test/') &&
				CODE_EXT.test(f)) ||
			/^packages\/[^/]+\/tsdown\.config\.ts$/.test(f)
	);
	return reach(roots, graph).run;
}

/** Every bench file of the repository's packages: `packages/<pkg>/bench/*.bench.ts`. */
export function bench_roots(graph: Graph): string[] {
	return [...graph.keys()]
		.filter((f) => /^packages\/[^/]+\/bench\/[^/]+\.bench\.ts$/.test(f))
		.sort();
}

/** Every package's node-test roots: its test files and its vitest config, for each package that
 *  has one (`packages/<pkg>/vitest.config.ts`). */
export function test_roots(graph: Graph): { pkg: string; roots: string[] }[] {
	const files = [...graph.keys()].sort();
	const packages = files
		.filter((f) => /^packages\/[^/]+\/vitest\.config\.ts$/.test(f))
		.map((f) => f.split('/')[1]!);
	return packages.map((pkg) => ({
		pkg,
		roots: files.filter(
			(f) =>
				(f.startsWith(`packages/${pkg}/test/`) && /\.test\.[cm]?[jt]s$/.test(f)) ||
				f === `packages/${pkg}/vitest.config.ts`
		)
	}));
}

/** What one bench file or one package's tests reach (`reach`). */
export type Reached = { run: ReadonlySet<string>; read: ReadonlySet<string> };

/** What a scoped run runs: the functions whose verdict it checks (each new function no exemption
 *  names, and every contracted function), the bench files that read a changed file or run a checked
 *  function's file, and the packages whose tests run a checked function's file. */
export function plan(o: {
	changed: ReadonlySet<string>;
	benches: readonly { file: string; reached: Reached }[];
	tests: readonly { pkg: string; reached: Reached }[];
	fresh: readonly string[];
	contracts: readonly string[];
}): { checked: Set<string>; benches: string[]; packages: string[] } {
	const checked = new Set([...o.fresh, ...o.contracts]);
	const files = new Set([...checked].map(file_of_function));
	return {
		checked,
		benches: o.benches
			.filter((b) => reaches_any(b.reached.read, o.changed) || reaches_any(b.reached.run, files))
			.map((b) => b.file),
		packages: o.tests.filter((t) => reaches_any(t.reached.run, files)).map((t) => t.pkg)
	};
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
