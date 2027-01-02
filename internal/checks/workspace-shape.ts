#!/usr/bin/env node
/**
 * THE WORKSPACE KEEPS ITS SHAPE (AGENTS.md, How work lands). Five rules a reviewer used to hold:
 *
 * - a dependency more than one workspace member installs takes its version from the pnpm catalog
 *   (`"x": "catalog:"`), so the repository has one version of it (a peer range is exempt);
 * - no tracked `.mjs` file: scripts are `.ts`, run by plain Node;
 * - a package's code lives in `src/` (its tests, e2e suite, benches and build scripts beside it in
 *   `test/`, `e2e/`, `bench/`, `scripts/`; a `*.config.*` or `.d.ts` file at its root);
 * - no dependency cycle between the packages (`dependencies`, `peerDependencies`,
 *   `optionalDependencies`; a test-only `devDependencies` edge may point back);
 * - `packages/ogygia` depends only on `@ogygia/core` and `@ogygia/compiler` in its runtime
 *   dependency fields and no file under its `src/` forwards to another `@ogygia/*` package (no
 *   plugin subpath).
 *
 * The members are the root package.json and every one a `packages:` glob in pnpm-workspace.yaml
 * covers (read as YAML). A named catalog (`catalog:<name>`) counts as the catalog: it is a second
 * version on purpose, and its comment in pnpm-workspace.yaml says why. A workspace with no
 * `packages/*` member fails: the rules would run over nothing.
 *
 *   node internal/checks/workspace-shape.ts     name each break, failing when there is one
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parse_yaml } from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** The fields an install resolves; a peer range is the package's promise to apps, not a pin. */
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'];
/** Specs that name no registry version: a member, a local folder, an alias. */
const LOCAL_SPEC_RE = /^(workspace|file|link|npm|git\+?|https?):/;
const RUNTIME_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];
const PACKAGE_DIRS: ReadonlySet<string> = new Set(['src', 'test', 'e2e', 'bench', 'scripts']);
const CODE_RE = /\.(ts|js|svelte|mjs|cjs|mts|cts)$/;
const ROOT_FILE_OK_RE = /(\.config\.[a-z]+|\.d\.ts)$/;
const FRONT_DOOR: ReadonlySet<string> = new Set(['@ogygia/core', '@ogygia/compiler']);
const IDENT_RE = /[\w$]/;

/** One workspace member's package.json, by its directory. */
export interface Member {
	readonly dir: string;
	readonly json: {
		name?: string;
		[field: string]: unknown;
	};
}

/** What the check reads: the tracked files, their text where a rule reads it, and the members. */
export interface Workspace {
	readonly files: readonly string[];
	readonly members: readonly Member[];
	readonly texts?: Readonly<Record<string, string>>;
}

const deps_of = (m: Member, fields: readonly string[]): Array<[string, string]> =>
	fields.flatMap((f) => Object.entries((m.json[f] as Record<string, string> | undefined) ?? {}));

/** Every module specifier an import, export or require in `text` names, comments and strings skipped. */
function specifiers(text: string): string[] {
	const out: string[] = [];
	let i = 0;
	const n = text.length;
	const is_ident = (c: string | undefined): boolean => c !== undefined && IDENT_RE.test(c);
	const at_keyword = (word: string): boolean =>
		text.startsWith(word, i) &&
		!is_ident(text[i - 1]) &&
		text[i - 1] !== '.' &&
		!is_ident(text[i + word.length]);
	const read_quoted = (q: string): string => {
		i++;
		let value = '';
		while (i < n) {
			const c = text[i]!;
			if (c === '\\') {
				if (i + 1 < n) value += text[i + 1];
				i += 2;
				continue;
			}
			if (c === q) {
				i++;
				break;
			}
			value += c;
			i++;
		}
		return value;
	};
	const skip_quoted = (): void => {
		read_quoted(text[i]!);
	};
	const skip_template = (): void => {
		i++;
		while (i < n) {
			const c = text[i]!;
			if (c === '\\') {
				i += 2;
				continue;
			}
			if (c === '`') {
				i++;
				break;
			}
			i++;
		}
	};
	const skip_space = (): void => {
		while (i < n) {
			const c = text[i]!;
			if (c === '/' && text[i + 1] === '/') {
				i += 2;
				while (i < n && text[i] !== '\n') i++;
				continue;
			}
			if (c === '/' && text[i + 1] === '*') {
				i += 2;
				while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
				i = Math.min(n, i + 2);
				continue;
			}
			if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
				i++;
				continue;
			}
			break;
		}
	};
	const read_specifier = (): void => {
		skip_space();
		const q = text[i];
		if (q === "'" || q === '"') out.push(read_quoted(q));
	};
	const find_from = (): boolean => {
		while (i < n) {
			skip_space();
			if (i >= n) return false;
			const c = text[i]!;
			if (c === ';') return false;
			if (c === "'" || c === '"') {
				skip_quoted();
				continue;
			}
			if (c === '`') {
				skip_template();
				continue;
			}
			if (at_keyword('from')) {
				i += 'from'.length;
				return true;
			}
			if (is_ident(c)) {
				while (i < n && is_ident(text[i])) i++;
				continue;
			}
			i++;
		}
		return false;
	};
	const on_import = (): void => {
		i += 'import'.length;
		skip_space();
		const c = text[i];
		if (c === "'" || c === '"') {
			out.push(read_quoted(c));
			return;
		}
		if (c === '(') {
			i++;
			read_specifier();
			return;
		}
		if (c === '.') return;
		if (find_from()) read_specifier();
	};
	const on_export = (): void => {
		i += 'export'.length;
		skip_space();
		if (at_keyword('type')) {
			i += 'type'.length;
			skip_space();
		}
		const c = text[i];
		if (c !== '*' && c !== '{') return;
		if (find_from()) read_specifier();
	};
	const on_require = (): void => {
		i += 'require'.length;
		skip_space();
		if (text[i] !== '(') return;
		i++;
		read_specifier();
	};
	while (i < n) {
		const c = text[i]!;
		if (c === '/' && text[i + 1] === '/') {
			i += 2;
			while (i < n && text[i] !== '\n') i++;
			continue;
		}
		if (c === '/' && text[i + 1] === '*') {
			i += 2;
			while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++;
			i = Math.min(n, i + 2);
			continue;
		}
		if (c === "'" || c === '"') {
			skip_quoted();
			continue;
		}
		if (c === '`') {
			skip_template();
			continue;
		}
		if (at_keyword('import')) {
			on_import();
			continue;
		}
		if (at_keyword('export')) {
			on_export();
			continue;
		}
		if (at_keyword('require')) {
			on_require();
			continue;
		}
		i++;
	}
	return out;
}

/** Every break of the five rules, one line each. */
export function check_workspace(ws: Workspace): string[] {
	const problems: string[] = [];
	if (!ws.members.some((m) => /^packages\/[^/]+$/.test(m.dir)))
		problems.push(
			'pnpm-workspace.yaml: no packages/* member found, so every rule would pass over nothing'
		);
	const names = new Set(ws.members.map((m) => m.json.name).filter(Boolean));

	const users = new Map<string, Array<{ dir: string; spec: string }>>();
	for (const m of ws.members)
		for (const [dep, spec] of deps_of(m, DEP_FIELDS)) {
			if (names.has(dep) || LOCAL_SPEC_RE.test(spec)) continue;
			const list = users.get(dep) ?? [];
			list.push({ dir: m.dir, spec });
			users.set(dep, list);
		}
	for (const [dep, list] of [...users].sort(([a], [b]) => a.localeCompare(b))) {
		if (new Set(list.map((u) => u.dir)).size < 2) continue;
		for (const u of list)
			if (!u.spec.startsWith('catalog:'))
				problems.push(
					`${u.dir}/package.json: "${dep}": "${u.spec}" is used by ${list.length} members; take it from the catalog ("catalog:")`
				);
	}

	for (const f of ws.files)
		if (f.endsWith('.mjs')) problems.push(`${f}: a .mjs file; scripts are .ts, run by plain Node`);

	for (const f of ws.files) {
		const m = /^packages\/([^/]+)\/(.+)$/.exec(f);
		if (!m || !CODE_RE.test(f)) continue;
		const rest = m[2];
		const top = rest.split('/')[0];
		if (
			rest.includes('/')
				? PACKAGE_DIRS.has(top) || rest.endsWith('.d.ts')
				: ROOT_FILE_OK_RE.test(rest)
		)
			continue;
		problems.push(`${f}: package code outside src/ (or test/, e2e/, bench/, scripts/)`);
	}

	const packages = ws.members.filter((m) => /^packages\/[^/]+$/.test(m.dir));
	const by_name = new Map(packages.map((m) => [m.json.name, m]));
	const edges = new Map(
		packages.map((m) => [
			m.json.name as string,
			deps_of(m, RUNTIME_FIELDS)
				.map(([d]) => d)
				.filter((d) => by_name.has(d) && d !== m.json.name)
		])
	);
	const state = new Map<string, 'open' | 'done'>();
	const seen_cycles = new Set<string>();
	const visit = (name: string, trail: string[]) => {
		if (state.get(name) === 'done') return;
		if (state.get(name) === 'open') {
			const cycle = [...trail.slice(trail.indexOf(name)), name];
			const key = cycle.slice(0, -1).sort().join(' ');
			if (!seen_cycles.has(key)) {
				seen_cycles.add(key);
				problems.push(`a dependency cycle between packages: ${cycle.join(' → ')}`);
			}
			return;
		}
		state.set(name, 'open');
		for (const next of edges.get(name) ?? []) visit(next, [...trail, name]);
		state.set(name, 'done');
	};
	for (const name of [...edges.keys()].sort()) visit(name, []);

	const ogygia = ws.members.find((m) => m.dir === 'packages/ogygia');
	if (ogygia) {
		for (const field of RUNTIME_FIELDS)
			for (const [dep, spec] of deps_of(ogygia, [field]))
				if (!FRONT_DOOR.has(dep) && (field !== 'peerDependencies' || dep.startsWith('@ogygia/')))
					problems.push(
						`${ogygia.dir}/package.json: "${dep}": "${spec}" in ${field}; ogygia depends only on @ogygia/core and @ogygia/compiler`
					);
		for (const f of ws.files) {
			if (!f.startsWith(`${ogygia.dir}/src/`) || !CODE_RE.test(f)) continue;
			const text = ws.texts?.[f];
			if (text === undefined) continue;
			for (const spec of specifiers(text)) {
				if (!spec.startsWith('@ogygia/')) continue;
				const name = spec.split('/').slice(0, 2).join('/');
				if (!FRONT_DOOR.has(name))
					problems.push(
						`${f}: forwards to "${spec}"; no ogygia/* path forwards to a plugin package`
					);
			}
		}
	}
	return problems;
}

/** The workspace at `root`: git's tracked files, the root package.json, and every tracked
 *  package.json a `packages:` glob in pnpm-workspace.yaml covers. */
export function disk_workspace(root: string = ROOT): Workspace {
	const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
		.split('\0')
		.filter(Boolean);
	const globs = workspace_globs(readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8'));
	const include = globs.filter((g) => !g.startsWith('!')).map((g) => glob_re(g));
	const exclude = globs.filter((g) => g.startsWith('!')).map((g) => glob_re(g.slice(1)));
	const read = (dir: string) => ({
		dir,
		json: JSON.parse(readFileSync(path.join(root, dir, 'package.json'), 'utf8'))
	});
	const members = files
		.filter((f) => f.endsWith('/package.json'))
		.map((f) => f.slice(0, -'/package.json'.length))
		.filter((dir) => include.some((re) => re.test(dir)) && !exclude.some((re) => re.test(dir)))
		.map(read);
	const texts: Record<string, string> = {};
	for (const f of files)
		if (f.startsWith('packages/ogygia/src/') && CODE_RE.test(f))
			texts[f] = readFileSync(path.join(root, f), 'utf8');
	return { files, members: [read('.'), ...members], texts };
}

/** The `packages:` globs of a pnpm-workspace.yaml, however it quotes or orders them. */
export function workspace_globs(yaml: string): string[] {
	const doc = parse_yaml(yaml) as { packages?: unknown } | null;
	const globs = doc?.packages;
	if (!Array.isArray(globs) || !globs.every((g) => typeof g === 'string'))
		throw new Error('pnpm-workspace.yaml: `packages:` is not a list of globs');
	return globs;
}

function glob_re(glob: string): RegExp {
	return new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')}$`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const problems = check_workspace(disk_workspace());
	for (const p of problems) console.error(p);
	if (problems.length > 0) {
		console.error(`\n${problems.length} break(s) of the workspace's shape.`);
		process.exit(1);
	}
	console.log(
		'workspace: one catalog version per shared dependency, no .mjs, code in src/, no cycles, ogygia depends only on core and compiler'
	);
}
