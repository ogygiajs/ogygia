import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
	existsSync,
	globSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import path from 'node:path';
import { parseSync } from 'rolldown/utils';
import { parse } from 'yaml';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

/**
 * A workflow step that runs code importing a built workspace package comes after a command of its
 * job that builds that package.
 *
 * The rule, by what a command imports:
 *
 * - A **built package** is a workspace package whose `exports` send the imported subpath into its
 *   `dist/`. Importing it by name at run time (not `import type`), or importing a path inside a
 *   member's `dist/`, reads what only a build makes. A package that exports its `src/` (`ogygia`,
 *   `@ogygia/router`, ...) is read on from that source, so what it imports counts too; a `src/`
 *   that imports no built package (as `internal/checks` lint tests do) needs nothing.
 * - `node <file>` and `node --test <globs>` run those files and what they import, and so do the
 *   values of `--import`, `--require`, `-r` and `--loader`, and `-e` code. A file that starts a
 *   shell or a package manager (`sh`, `bash`, `pnpm`, `npx`, or `exec` from `node:child_process`)
 *   runs its project's tasks, so it needs what its project's code imports. Starting `git`, `gh`
 *   or one other file (`process.execPath`) does not count.
 * - A tool that runs a project's code (`vitest`, `playwright test`) needs what any source file
 *   of that project imports. `vite` needs what its `vite.config`, `svelte.config` and `src/`
 *   (not its tests or benches) import: its e2e specs and benches are not in the build. A bin run
 *   from `node_modules` is read as that tool. A project is a directory with a `package.json`.
 * - `pnpm [run] <script>`, `pnpm -C <dir> <script>`, `pnpm --filter <name> <script>`,
 *   `pnpm test`, `pnpm exec`, `npm test`, `npm run` and `npm --prefix <dir>` run the script's
 *   own commands in its project, read the same way, as do `bash -c`, `sh -c`, `env` (with `-u`,
 *   `-C`, `-S`), `nohup` and `timeout`.
 * - `turbo run <task>` builds what it selects (`build`) or what that depends on (a task with
 *   `^build`: `check`, `test`, `e2e`), so it needs nothing itself. Through the root scripts,
 *   `pnpm build:lib`, `pnpm build` and `pnpm run check` build every package; a partial build
 *   (`--filter=x...`) builds only its selection, and `--affected` or `--dry` builds nothing known.
 * - Shell comments are not commands, a build earlier in the same `run` block counts, a `cd`
 *   inside `( )` ends at the `)`, and a step runs in its own, its job's or the workflow's
 *   `defaults.run.working-directory`.
 *
 * Known limits:
 *
 * - A file that starts a runner elsewhere is read as its own project's code:
 *   `.github/scripts/test-report.ts` starts `pnpm exec vitest` in each package (`cwd`), so a
 *   missing build before it (coverage.yml, tests-report.yml) is not found.
 * - The lint job needs the build in ways no import shows: `svelte-kit sync` (through
 *   `kit-sync.ts`) loads a Kit app's vite config, which imports `ogygia/vite`'s `dist/`, and
 *   oxlint loads its JS plugins from its config.
 * - Built packages are known by name, not by checkout: e2e.yml's size job builds the base in
 *   `.size-base`, and that build counts as building this checkout's packages too.
 * - A step's `if:` is not read, so a build that may be skipped counts. A build inside a heredoc
 *   is not seen.
 */

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKFLOWS = path.join(ROOT, '.github/workflows');

type Step = { name?: string; run?: string; 'working-directory'?: string };
type Job = { steps?: Step[]; defaults?: Defaults };
type Defaults = { run?: { 'working-directory'?: string } };
type Workflow = { defaults?: Defaults; jobs?: Record<string, Job> };
type Manifest = {
	name?: string;
	scripts?: Record<string, string>;
	exports?: unknown;
	main?: string;
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
};

/** A project: its directory (relative to the root, `.` for the root) and manifest. */
type Project = { dir: string; manifest: Manifest };

const tracked = (...args: string[]): string[] =>
	execFileSync('git', ['ls-files', '-z', ...args], { cwd: ROOT, encoding: 'utf8' })
		.split('\0')
		.filter((f) => f !== '' && existsSync(path.join(ROOT, f)));

/** Every directory with a `package.json`, deepest first. */
const PROJECTS: Project[] = tracked('package.json', '*/package.json')
	.map((f) => path.dirname(f))
	.map((dir) => ({
		dir,
		manifest: JSON.parse(readFileSync(path.join(ROOT, dir, 'package.json'), 'utf8')) as Manifest
	}))
	.sort((a, b) => b.dir.length - a.dir.length);

/** The workspace's members, from `pnpm-workspace.yaml`. */
const MEMBERS: Project[] = (() => {
	const globs = (
		parse(readFileSync(path.join(ROOT, 'pnpm-workspace.yaml'), 'utf8')) as { packages: string[] }
	).packages;
	const yes = globs.filter((g) => !g.startsWith('!'));
	const no = globs.filter((g) => g.startsWith('!')).map((g) => g.slice(1));
	return PROJECTS.filter(
		(p) =>
			p.dir !== '.' &&
			yes.some((g) => path.matchesGlob(p.dir, g)) &&
			!no.some((g) => path.matchesGlob(p.dir, g))
	);
})();

const by_name = new Map(MEMBERS.flatMap((p) => (p.manifest.name ? [[p.manifest.name, p]] : [])));

/** The project a path (relative to the root) belongs to. */
const project_of = (rel: string): Project =>
	PROJECTS.find((p) => p.dir === '.' || rel === p.dir || rel.startsWith(`${p.dir}/`))!;

/** A project's workspace dependencies, and theirs, by name. */
function deps_of(project: Project, seen = new Set<string>()): Set<string> {
	const { dependencies, devDependencies, optionalDependencies, peerDependencies } =
		project.manifest;
	for (const name of Object.keys({
		...dependencies,
		...devDependencies,
		...optionalDependencies,
		...peerDependencies
	})) {
		const dep = by_name.get(name);
		if (dep === undefined || seen.has(name)) continue;
		seen.add(name);
		deps_of(dep, seen);
	}
	return seen;
}

/** Each export target of `exports` under `subpath`, every condition but `types`. */
function targets(exports: unknown, subpath: string): string[] {
	const all = (t: unknown): string[] =>
		typeof t === 'string'
			? [t]
			: Array.isArray(t)
				? t.flatMap(all)
				: t !== null && typeof t === 'object'
					? Object.entries(t).flatMap(([k, v]) => (k === 'types' ? [] : all(v)))
					: [];
	if (typeof exports === 'string' || Array.isArray(exports))
		return subpath === '.' ? all(exports) : [];
	if (exports === null || typeof exports !== 'object') return [];
	const map = exports as Record<string, unknown>;
	if (!Object.keys(map).some((k) => k.startsWith('.'))) return subpath === '.' ? all(map) : [];
	if (subpath in map) return all(map[subpath]);
	return Object.entries(map).flatMap(([k, v]) => {
		const star = k.indexOf('*');
		const [head, tail] = [k.slice(0, star), k.slice(star + 1)];
		return star !== -1 && subpath.startsWith(head) && subpath.endsWith(tail)
			? all(v).map((t) => t.replace('*', subpath.slice(head.length, subpath.length - tail.length)))
			: [];
	});
}

/** A file whose imports the check reads. */
const SOURCE = /\.(m?[jt]s|svelte)$/;

/** What importing a specifier reads: built packages by name, and source files to read on. */
type Reach = { built: string[]; files: string[] };

/** The workspace member whose `dist/` an absolute path is in, if any. */
const dist_of = (file: string): string | undefined => {
	const rel = path.relative(ROOT, file);
	return MEMBERS.find((p) => rel.startsWith(`${p.dir}/dist/`))?.manifest.name;
};

/**
 * What importing `specifier` from the file `from` reads. A workspace package that exports its
 * `src/` is read on from there, so what its source imports counts too.
 */
function reach(from: string, specifier: string): Reach {
	if (specifier.startsWith('.') || path.isAbsolute(specifier)) {
		const name = dist_of(path.resolve(path.dirname(from), specifier));
		if (name !== undefined) return { built: [name], files: [] };
		const file = resolve_relative(from, specifier);
		return { built: [], files: file === undefined ? [] : [file] };
	}
	const parts = specifier.split('/');
	const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
	const project = by_name.get(name);
	if (project === undefined) return { built: [], files: [] };
	const { exports, main } = project.manifest;
	const rest = specifier.slice(name.length);
	const found =
		exports === undefined ? (rest === '' && main ? [main] : []) : targets(exports, `.${rest}`);
	if (found.some((t) => /^(\.\/)?dist\//.test(t))) return { built: [name], files: [] };
	const files = found
		.map((t) => path.join(ROOT, project.dir, t))
		.filter((f) => SOURCE.test(f) && existsSync(f) && statSync(f).isFile());
	return { built: [], files };
}

/** Programs that run a project's tasks when a file starts them. */
const TASK_RUNNERS = new Set(['sh', 'bash', 'pnpm', 'npx']);

/** What a source file imports at run time, and whether it starts its project's tasks. */
type Read = { bare: string[]; relative: string[]; starts: boolean };

/** Reads the imports of `source`, the text of the JS, TS or Svelte file `file`. */
function read_source(file: string, source: string): Read {
	const read: Read = { bare: [], relative: [], starts: false };
	const svelte = file.endsWith('.svelte');
	const texts = svelte
		? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1])
		: [source];
	const child_process = new Map<string, string>();
	const add = (specifier: unknown): void => {
		if (typeof specifier !== 'string') return;
		(specifier.startsWith('.') ? read.relative : read.bare).push(specifier);
	};
	const literal = (n: unknown): unknown =>
		(n as { type?: string } | null)?.type === 'Literal'
			? (n as { value: unknown }).value
			: undefined;
	const walk = (n: unknown): void => {
		if (Array.isArray(n)) return n.forEach(walk);
		if (n === null || typeof n !== 'object') return;
		const node = n as Record<string, unknown> & { type?: string };
		if (node.type === 'ImportDeclaration') {
			const specs = (node.specifiers ?? []) as {
				importKind?: string;
				local: { name: string };
				imported?: { name?: string };
			}[];
			const typed =
				node.importKind === 'type' ||
				(specs.length > 0 && specs.every((s) => s.importKind === 'type'));
			const from = literal(node.source);
			if (!typed) add(from);
			if (from === 'node:child_process' || from === 'child_process') {
				for (const s of specs) child_process.set(s.local.name, s.imported?.name ?? '*');
			}
			return;
		}
		if (
			(node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') &&
			node.exportKind !== 'type'
		) {
			add(literal(node.source));
		}
		if (node.type === 'ImportExpression') add(literal(node.source));
		if (node.type === 'CallExpression') {
			const callee = node.callee as {
				type: string;
				name?: string;
				object?: { name?: string };
				property?: { name?: string };
			};
			const [first] = node.arguments as unknown[];
			if (callee.type === 'Identifier' && callee.name === 'require') add(literal(first));
			const fn =
				callee.type === 'Identifier'
					? child_process.get(callee.name!)
					: child_process.get(callee.object?.name ?? '') === '*'
						? callee.property?.name
						: undefined;
			const program = literal(first);
			if (
				fn !== undefined &&
				(fn === 'exec' ||
					fn === 'execSync' ||
					(typeof program === 'string' && TASK_RUNNERS.has(path.basename(program))))
			) {
				read.starts = true;
			}
		}
		for (const v of Object.values(node)) walk(v);
	};
	for (const text of texts) walk(parseSync(svelte ? `${file}.ts` : file, text).program);
	return read;
}

const read_cache = new Map<string, Read>();
/** `read_source` of a file on disk, by absolute path. */
function read_file(file: string): Read {
	let read = read_cache.get(file);
	if (read === undefined) {
		read = read_source(file, readFileSync(file, 'utf8'));
		read_cache.set(file, read);
	}
	return read;
}

/** The file a relative import names, or undefined when none is on disk. */
function resolve_relative(from: string, specifier: string): string | undefined {
	const base = path.resolve(path.dirname(from), specifier);
	return [
		base,
		`${base}.ts`,
		`${base}.js`,
		path.join(base, 'index.ts'),
		path.join(base, 'index.js')
	].find((f) => existsSync(f) && statSync(f).isFile());
}

const project_cache = new Map<string, Set<string>>();
/** The built packages any source file of a project imports. */
function project_needs(project: Project): Set<string> {
	const cached = project_cache.get(project.dir);
	if (cached !== undefined) return cached;
	const needs = new Set<string>();
	project_cache.set(project.dir, needs);
	const inner = PROJECTS.filter(
		(p) => p !== project && (project.dir === '.' || p.dir.startsWith(`${project.dir}/`))
	);
	const files = tracked('--', project.dir)
		.filter(
			(f) => SOURCE.test(f) && !f.endsWith('.d.ts') && !inner.some((p) => f.startsWith(`${p.dir}/`))
		)
		.map((f) => path.join(ROOT, f));
	for (const name of files_need(files)) needs.add(name);
	return needs;
}

/**
 * The built packages a `vite` command in a project loads: its `vite.config` and `svelte.config`
 * and what they import, and its `src/`. Its tests, e2e specs and benches are not loaded.
 */
function vite_needs(project: Project): Set<string> {
	const top = project.dir === '.' ? '' : `${project.dir}/`;
	return files_need(
		tracked('--', project.dir)
			.filter(
				(f) =>
					/^(vite|svelte)\.config\.[mc]?[jt]s$/.test(f.slice(top.length)) ||
					(f.startsWith(`${top}src/`) &&
						SOURCE.test(f) &&
						!f.endsWith('.d.ts') &&
						!/\.(test|spec|bench)\.[mc]?[jt]s$/.test(f))
			)
			.map((f) => path.join(ROOT, f))
	);
}

/** The built packages running these files (absolute paths) reads. */
function files_need(files: string[]): Set<string> {
	const needs = new Set<string>();
	const seen = new Set<string>();
	const queue = [...files];
	for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
		if (seen.has(file)) continue;
		seen.add(file);
		const read = read_file(file);
		for (const s of [...read.bare, ...read.relative]) {
			const { built, files: next } = reach(file, s);
			for (const name of built) needs.add(name);
			queue.push(...next);
		}
		if (read.starts) {
			for (const name of project_needs(project_of(path.relative(ROOT, file)))) needs.add(name);
		}
	}
	return needs;
}

/**
 * Splits shell text into commands, each a list of words with quotes taken off. Comments,
 * redirections and their targets are dropped; `&&`, `||`, `;`, `|`, `&`, `(` and `)` end a command.
 */
function commands(text: string): string[][] {
	const src = text.replace(/\$\{\{[\s\S]*?\}\}/g, 'GHA_EXPR');
	const out: string[][] = [];
	let words: string[] = [];
	let word: string | undefined;
	let drop_next = false;
	const end_word = (): void => {
		if (word !== undefined && !drop_next) words.push(word);
		if (word !== undefined) drop_next = false;
		word = undefined;
	};
	const end_command = (): void => {
		end_word();
		if (words.length > 0) out.push(words);
		words = [];
	};
	const close_paren = (open: number): number => {
		let depth = 0;
		for (let j = open; j < src.length; j++) {
			const c = src[j];
			if (c === "'" || c === '"') {
				const end = src.indexOf(c, j + 1);
				if (end === -1) return src.length;
				j = end;
			} else if (c === '(') depth++;
			else if (c === ')' && --depth === 0) return j + 1;
		}
		return src.length;
	};
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (c === '\\') {
			if (src[i + 1] !== '\n') word = (word ?? '') + (src[i + 1] ?? '');
			i++;
		} else if (c === "'") {
			const end = src.indexOf("'", i + 1) === -1 ? src.length : src.indexOf("'", i + 1);
			word = (word ?? '') + src.slice(i + 1, end);
			i = end;
		} else if (c === '"') {
			let s = '';
			let j = i + 1;
			for (; j < src.length && src[j] !== '"'; j++) {
				if (src[j] === '\\') s += src[++j];
				else if (src[j] === '$' && src[j + 1] === '(') {
					const end = close_paren(j + 1);
					s += src.slice(j, end);
					j = end - 1;
				} else s += src[j];
			}
			word = (word ?? '') + s;
			i = j;
		} else if (c === '$' && src[i + 1] === '(') {
			const end = close_paren(i + 1);
			word = (word ?? '') + src.slice(i, end);
			i = end - 1;
		} else if (c === '#' && word === undefined) {
			const end = src.indexOf('\n', i);
			i = (end === -1 ? src.length : end) - 1;
		} else if (c === '>' || c === '<') {
			if (word !== undefined && /^\d+$/.test(word)) word = undefined;
			end_word();
			while (src[i + 1] === '>' || src[i + 1] === '&') i++;
			if (/\d/.test(src[i + 1] ?? '')) while (/\d/.test(src[i + 1] ?? '')) i++;
			else drop_next = true;
		} else if (c === ' ' || c === '\t') end_word();
		else if ('\n;&|'.includes(c)) end_command();
		else if (c === '(' || c === ')') {
			end_command();
			out.push([c]);
		} else word = (word ?? '') + c;
	}
	end_command();
	return out;
}

/** Shell words that start a command without being one. */
const KEYWORDS = new Set([
	'if',
	'then',
	'else',
	'elif',
	'fi',
	'do',
	'done',
	'while',
	'until',
	'!',
	'{',
	'}',
	'time',
	'esac'
]);

const TURBO = (
	JSON.parse(readFileSync(path.join(ROOT, 'turbo.json'), 'utf8')) as {
		tasks: Record<string, { dependsOn?: string[] }>;
	}
).tasks;

/** What a command does: builds packages, needs them built, or moves the shell. */
type Effect = { build?: Set<string>; needs?: Set<string>; cd?: string };

/** The directories (relative to the root) a path in `cwd` names, each `$var` read as `*`. */
function dirs_of(cwd: string, dir: string): string[] {
	const rel = path.relative(ROOT, path.resolve(ROOT, cwd, dir)) || '.';
	return rel.includes('$') ? globSync(rel.replace(/\$\{?\w+\}?/g, '*'), { cwd: ROOT }) : [rel];
}

/** The workspace members a pnpm or turbo `--filter` selects, with what `...` adds. */
function filtered(filter: string, cwd: string): Project[] {
	const deps = filter.endsWith('...');
	const only_deps = filter.endsWith('^...');
	const f = filter.replace(/\^?\.\.\.$/, '');
	const picked = f.startsWith('.')
		? MEMBERS.filter((p) => dirs_of(cwd, f).some((d) => path.matchesGlob(p.dir, d)))
		: MEMBERS.filter((p) => p.manifest.name !== undefined && path.matchesGlob(p.manifest.name, f));
	if (!deps) return picked;
	const names = new Set(picked.flatMap((p) => [...deps_of(p)]));
	const out = MEMBERS.filter((p) => names.has(p.manifest.name!));
	return only_deps ? out : [...new Set([...picked, ...out])];
}

/** Reads one command run in `cwd`. */
function effect(words: string[], cwd: string): Effect[] {
	const w = [...words];
	while (w.length > 0 && (KEYWORDS.has(w[0]) || /^\w+=/.test(w[0]))) w.shift();
	const [cmd, ...args] = w;
	if (cmd === undefined) return [];
	if (cmd === 'cd') return args[0] === undefined ? [] : [{ cd: dirs_of(cwd, args[0])[0] ?? cwd }];
	if (cmd === 'timeout')
		return effect(args.slice(args.findIndex((a) => !a.startsWith('-')) + 1), cwd);
	if (cmd === 'npx')
		return effect(
			args.filter((a) => !a.startsWith('-')),
			cwd
		);
	if (cmd === 'nohup') return effect(args, cwd);
	if (cmd === 'env') return env(args, cwd);
	if (cmd === 'sh' || cmd === 'bash') {
		const at = args.findIndex((a) => /^-\w*c\w*$/.test(a));
		return at === -1 ? [] : read_commands(commands(args[at + 1] ?? ''), cwd);
	}
	if (cmd === 'npm') return npm(args, cwd);
	if (cmd === 'pnpm') return pnpm(args, cwd);
	if (cmd === 'turbo') return turbo(args, cwd);
	if (cmd === 'node') return node(args, cwd);
	if (cmd === 'vite' && ['build', 'dev', 'preview', 'serve', undefined].includes(args[0])) {
		return [{ needs: vite_needs(project_of(cwd)) }];
	}
	const runs_code = cmd === 'vitest' || (cmd === 'playwright' && args[0] === 'test');
	return runs_code ? [{ needs: project_needs(project_of(cwd)) }] : [];
}

/** Reads a `pnpm` command. */
function pnpm(args: string[], cwd: string): Effect[] {
	let targets: Project[] | undefined;
	let i = 0;
	for (; i < args.length && args[i].startsWith('-'); i++) {
		const [flag, inline] = args[i].split(/=(.*)/s);
		const value = (): string => inline ?? args[++i];
		if (flag === '-C' || flag === '--dir') targets = dirs_of(cwd, value()).map(project_of);
		else if (flag === '-r' || flag === '--recursive') targets = MEMBERS;
		else if (flag === '--filter' || flag === '-F') {
			targets = [...(targets ?? []), ...filtered(value(), cwd)];
		}
	}
	let [sub, ...rest] = args.slice(i);
	if (sub === 'run') [sub, ...rest] = rest;
	if (sub === undefined) return [];
	return (targets ?? [project_of(cwd)]).flatMap((project) => {
		if (sub === 'exec') return effect(rest, project.dir);
		const script = project.manifest.scripts?.[sub];
		if (script !== undefined) {
			const list = commands(script);
			list.at(-1)?.push(...rest);
			return read_commands(list, project.dir);
		}
		const bin = [project.dir, '.'].some((d) =>
			existsSync(path.join(ROOT, d, 'node_modules/.bin', sub))
		);
		return bin ? effect([sub, ...rest], project.dir) : [];
	});
}

/** Reads a `turbo` command. */
function turbo(args: string[], cwd: string): Effect[] {
	if (args[0] !== 'run') return [];
	const tasks: string[] = [];
	const filters: string[] = [];
	for (let i = 1; i < args.length; i++) {
		const [flag, inline] = args[i].split(/=(.*)/s);
		if (!flag.startsWith('-')) tasks.push(flag);
		else if (flag === '--filter' || flag === '-F') filters.push(inline ?? args[++i]);
		else if (['--dry', '--dry-run', '--graph', '--affected'].includes(flag)) return [];
	}
	const picked =
		filters.length === 0 ? MEMBERS : [...new Set(filters.flatMap((f) => filtered(f, cwd)))];
	return tasks.flatMap((task): Effect[] => {
		const own = (p: Project): string[] =>
			TURBO[`${p.manifest.name}#${task}`]?.dependsOn ?? TURBO[task]?.dependsOn ?? [];
		if (task !== 'build' && !picked.some((p) => own(p).includes('^build'))) {
			return picked.flatMap((p) =>
				p.manifest.scripts?.[task] === undefined ? [] : pnpm(['run', task], p.dir)
			);
		}
		const build = new Set(
			picked.flatMap((p) => [
				...deps_of(p),
				...(task === 'build' || own(p).includes('build') ? [p.manifest.name!] : [])
			])
		);
		return [{ build }];
	});
}

/** `node` flags whose value is a module node loads before the entry. */
const ENTRY_FLAGS = new Set(['--import', '--require', '-r', '--loader', '--experimental-loader']);

/** `node` flags that take the next word as their value. */
const NODE_VALUE_FLAGS = new Set(['--conditions', '-C', '--env-file', '--input-type']);

/** `npm` flags that take the next word as their value. */
const NPM_VALUE_FLAGS = new Set(['--prefix', '-C', '--workspace', '-w', '--userconfig', '--cache']);

/** `env` flags that take the next word as their value. */
const ENV_VALUE_FLAGS = new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string']);

/** The index of the first word that is not a flag or the value of one of `value_flags`. */
function first_word(args: string[], value_flags: Set<string>): number {
	let i = 0;
	while (i < args.length && args[i].startsWith('-')) i += value_flags.has(args[i]) ? 2 : 1;
	return Math.min(i, args.length);
}

/** Reads an `env` command: `-C` moves the command, `-S` splits its string into words. */
function env(args: string[], cwd: string): Effect[] {
	const at = first_word(args, ENV_VALUE_FLAGS);
	let dir = cwd;
	const split: string[] = [];
	for (let i = 0; i < at; i++) {
		const [flag, inline] = args[i].split(/=(.*)/s);
		const value = ENV_VALUE_FLAGS.has(flag) && inline === undefined ? args[++i] : inline;
		if ((flag === '-C' || flag === '--chdir') && value !== undefined)
			dir = dirs_of(cwd, value)[0] ?? cwd;
		if ((flag === '-S' || flag === '--split-string') && value !== undefined) {
			split.push(...(commands(value)[0] ?? []));
		}
	}
	return effect([...split, ...args.slice(at)], dir);
}

/** Reads an `npm` command: `npm test`, `npm run <script>` and `npm exec` as pnpm's. */
function npm(args: string[], cwd: string): Effect[] {
	const at = first_word(args, NPM_VALUE_FLAGS);
	const prefix = args
		.slice(0, at)
		.flatMap((a, i, all) =>
			a === '--prefix' || a === '-C'
				? ['-C', all[i + 1]]
				: a.startsWith('--prefix=')
					? ['-C', a.slice(9)]
					: []
		);
	const [sub, ...rest] = args.slice(at);
	if (sub === 'test' || sub === 't') return pnpm([...prefix, 'run', 'test', ...rest], cwd);
	if (sub === 'run' || sub === 'run-script' || sub === 'exec')
		return pnpm([...prefix, sub === 'exec' ? 'exec' : 'run', ...rest], cwd);
	return [];
}

/** Reads a `node` command. */
function node(args: string[], cwd: string): Effect[] {
	const from = path.join(ROOT, cwd, '[node].ts');
	const files: string[] = [];
	const specs: string[] = [];
	let test = false;
	for (let i = 0; i < args.length; i++) {
		const [flag, inline] = args[i].split(/=(.*)/s);
		if (flag === '-e' || flag === '--eval' || flag === '-p' || flag === '--print') {
			const read = read_source(from, inline ?? args[++i] ?? '');
			specs.push(...read.bare, ...read.relative);
			break;
		}
		if (flag === '--test') test = true;
		else if (ENTRY_FLAGS.has(flag)) {
			const value = inline ?? args[++i];
			if (value !== undefined) specs.push(value);
		} else if (NODE_VALUE_FLAGS.has(flag) && inline === undefined) i++;
		else if (!flag.startsWith('-')) {
			const tool = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(args[i]);
			if (tool !== null) return effect([tool[1], ...args.slice(i + 1)], cwd);
			files.push(args[i]);
			if (!test) break;
		}
	}
	const seeds = files.flatMap((f) =>
		globSync(f, { cwd: path.join(ROOT, cwd) }).map((g) => path.resolve(ROOT, cwd, g))
	);
	const needs = new Set<string>();
	for (const s of specs) {
		const { built, files: more } = reach(from, s);
		for (const name of built) needs.add(name);
		seeds.push(...more);
	}
	for (const name of files_need(seeds)) needs.add(name);
	return [{ needs }];
}

/** Reads commands in order: a `cd` moves the ones after it. */
function read_commands(list: string[][], start: string): Effect[] {
	const outer: string[] = [];
	let cwd = start;
	return list.flatMap((words) => {
		if (words.length === 1 && words[0] === '(') outer.push(cwd);
		else if (words.length === 1 && words[0] === ')') cwd = outer.pop() ?? cwd;
		else {
			return effect(words, cwd).filter((e) => {
				if (e.cd !== undefined) cwd = e.cd;
				return e.cd === undefined;
			});
		}
		return [];
	});
}

/** Each step of a workflow that runs code needing a package no earlier command of its job built. */
function unbuilt(file: string, doc: Workflow): string[] {
	return Object.entries(doc.jobs ?? {}).flatMap(([name, job]) => {
		const built = new Set<string>();
		return (job.steps ?? []).flatMap((step) => {
			if (step.run === undefined) return [];
			const cwd =
				step['working-directory'] ??
				job.defaults?.run?.['working-directory'] ??
				doc.defaults?.run?.['working-directory'] ??
				'.';
			let missing = false;
			for (const e of read_commands(commands(step.run), cwd)) {
				for (const n of e.build ?? []) built.add(n);
				if ([...(e.needs ?? [])].some((n) => !built.has(n))) missing = true;
			}
			return missing ? [`${file} › ${name} › ${step.name ?? step.run.trim().split('\n')[0]}`] : [];
		});
	});
}

/** What to do about the steps `unbuilt` finds. */
const ADVICE = dedent`
	Each step below runs code that imports a workspace package's built \`dist/\` with no earlier
	\`pnpm build:lib\` in its job: add the build step after the install.
`.replaceAll('\n', ' ');

test('every workflow step that runs code needing the built packages comes after a step of its job that builds them', () => {
	const found = readdirSync(WORKFLOWS)
		.filter((f) => /\.ya?ml$/.test(f))
		.flatMap((f) => unbuilt(f, parse(readFileSync(path.join(WORKFLOWS, f), 'utf8')) as Workflow));
	assert.deepEqual(found, [], `${ADVICE}\n${found.map((f) => `  ${f}`).join('\n')}`);
});

test('a package test step with no build before it is found, and one after build:lib is not', () => {
	const doc = parse(dedent`
		jobs:
		  bare:
		    steps:
		      - run: pnpm install --frozen-lockfile
		      - name: The grid
		        working-directory: packages/core
		        run: node scripts/region-grid.ts
		  built:
		    steps:
		      - run: pnpm install --frozen-lockfile
		      - run: pnpm build:lib
		      - name: The grid
		        working-directory: packages/core
		        run: node scripts/region-grid.ts
		      - run: cd packages/core && pnpm exec vitest run
		  late:
		    steps:
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		      - run: pnpm turbo run build
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › bare › The grid',
		'w.yml › late › pnpm exec vitest run'
	]);
});

test('a test step is found however pnpm runs it: -C, --filter, pnpm test in a cd, internal/sim and apps', () => {
	const doc = parse(dedent`
		jobs:
		  dash-c:
		    steps:
		      - run: pnpm -C packages/core test
		  filter:
		    steps:
		      - run: pnpm --filter @ogygia/core test
		  plain:
		    steps:
		      - run: cd packages/core && pnpm test
		  sim:
		    steps:
		      - name: Differ
		        working-directory: internal/sim
		        run: node --experimental-vm-modules --no-warnings src/differ.ts --runs 1
		  app:
		    steps:
		      - name: Build the palaestra
		        working-directory: apps/palaestra
		        run: node node_modules/vite/bin/vite.js build
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › dash-c › pnpm -C packages/core test',
		'w.yml › filter › pnpm --filter @ogygia/core test',
		'w.yml › plain › cd packages/core && pnpm test',
		'w.yml › sim › Differ',
		'w.yml › app › Build the palaestra'
	]);
});

test('pnpm build and pnpm run check are builds; a commented-out build and a partial build are not', () => {
	const doc = parse(dedent`
		jobs:
		  build:
		    steps:
		      - run: pnpm build
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		  check:
		    steps:
		      - run: pnpm run check --concurrency=2
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		  same-step:
		    steps:
		      - run: |
		          pnpm run build:lib
		          cd packages/core && pnpm exec vitest run
		  commented:
		    steps:
		      - run: |
		          # pnpm build:lib
		          echo skip # pnpm turbo run build
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		  partial:
		    steps:
		      - run: pnpm turbo run build --filter=@ogygia/machine...
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		  dry:
		    steps:
		      - run: pnpm --silent run check --dry=json > plan.json
		      - working-directory: packages/core
		        run: pnpm exec vitest run
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › commented › pnpm exec vitest run',
		'w.yml › partial › pnpm exec vitest run',
		'w.yml › dry › pnpm exec vitest run'
	]);
});

test('a partial build covers a step that needs only what it built', () => {
	const doc = parse(dedent`
		jobs:
		  apps:
		    steps:
		      - run: pnpm turbo run build --filter=mfe-shell^... --filter=mfe-cms^... --filter=mfe-dash^...
		      - run: pnpm --filter @ogygia/federation run e2e:built
		  too-little:
		    steps:
		      - run: pnpm turbo run build --filter=@ogygia/machine...
		      - run: pnpm --filter @ogygia/federation run e2e:built
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › too-little › pnpm --filter @ogygia/federation run e2e:built'
	]);
});

test('a step whose code reads only source is not found: lint and check tests, git scripts', () => {
	const doc = parse(dedent`
		jobs:
		  lint:
		    steps:
		      - run: pnpm install --frozen-lockfile
		      - run: node --test internal/checks/lint-job.test.ts
		      - run: pnpm run lint:test
		      - run: pnpm run ci:test
		      - run: node internal/sim/src/steps.ts
		      - run: node internal/sim/src/failures.ts --base HEAD^1
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), []);
});

/** A scratch directory under the root (in `node_modules/.cache`, which git ignores), by its relative path. */
function scratch(files: Record<string, string>): string {
	const cache = path.join(ROOT, 'node_modules/.cache');
	mkdirSync(cache, { recursive: true });
	const dir = mkdtempSync(path.join(cache, 'workflow-builds-'));
	after(() => rmSync(dir, { recursive: true, force: true }));
	for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
	return path.relative(ROOT, dir);
}

test('an import is followed into a package that exports its src, through --import, and into a dist path', () => {
	const dir = scratch({
		'router.ts': "import '@ogygia/router';\n",
		'plain.ts': 'console.log(1);\n',
		'dist.ts': "import '../../../packages/core/dist/index.js';\n"
	});
	const doc = parse(dedent`
		jobs:
		  src-export:
		    steps:
		      - working-directory: ${dir}
		        run: node router.ts
		  import-flag:
		    steps:
		      - working-directory: ${dir}
		        run: node --import @ogygia/core/plugin/utils plain.ts
		  relative-dist:
		    steps:
		      - working-directory: ${dir}
		        run: node dist.ts
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › src-export › node router.ts',
		'w.yml › import-flag › node --import @ogygia/core/plugin/utils plain.ts',
		'w.yml › relative-dist › node dist.ts'
	]);
});

test('a subshell keeps its cd; bash -c, env, nohup and npm test are read; workflow defaults set the directory', () => {
	const doc = parse(dedent`
		defaults:
		  run:
		    working-directory: packages/core
		jobs:
		  subshell:
		    defaults:
		      run:
		        working-directory: .
		    steps:
		      - run: |
		          (cd packages/core && echo here)
		          pnpm exec vitest run
		  bash-c:
		    defaults:
		      run:
		        working-directory: .
		    steps:
		      - run: bash -c "pnpm build:lib"
		      - run: pnpm -C packages/core test
		  env:
		    defaults:
		      run:
		        working-directory: .
		    steps:
		      - run: env CI=1 pnpm -C packages/core test
		  nohup:
		    defaults:
		      run:
		        working-directory: .
		    steps:
		      - run: nohup pnpm -C packages/core test
		  npm:
		    defaults:
		      run:
		        working-directory: .
		    steps:
		      - run: cd packages/core && npm test
		  workflow-default:
		    steps:
		      - run: pnpm exec vitest run
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › env › env CI=1 pnpm -C packages/core test',
		'w.yml › nohup › nohup pnpm -C packages/core test',
		'w.yml › npm › cd packages/core && npm test',
		'w.yml › workflow-default › pnpm exec vitest run'
	]);
});

test('a vite build needs only what its config and src load, not e2e or bench files', () => {
	const doc = parse(dedent`
		jobs:
		  app:
		    steps:
		      - run: pnpm turbo run build --filter=palaestra^...
		      - working-directory: apps/palaestra
		        run: node node_modules/vite/bin/vite.js build
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), []);
});

test('node -r, --loader and --import=x are traced, and npm --prefix, npm run, sh -c and env -u are read', () => {
	const dir = scratch({ 'plain.ts': 'console.log(1);\n' });
	const doc = parse(dedent`
		jobs:
		  require:
		    steps:
		      - working-directory: ${dir}
		        run: node -r @ogygia/core/plugin/utils plain.ts
		  loader:
		    steps:
		      - working-directory: ${dir}
		        run: node --loader @ogygia/core/plugin/utils plain.ts
		  import-inline:
		    steps:
		      - working-directory: ${dir}
		        run: node --import=@ogygia/core/plugin/utils plain.ts
		  npm-prefix:
		    steps:
		      - run: npm --prefix packages/core test
		  npm-run:
		    steps:
		      - run: cd packages/core && npm run test
		  sh-c:
		    steps:
		      - run: sh -c "pnpm -C packages/core test"
		  env-u:
		    steps:
		      - run: env -u CI pnpm -C packages/core test
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › require › node -r @ogygia/core/plugin/utils plain.ts',
		'w.yml › loader › node --loader @ogygia/core/plugin/utils plain.ts',
		'w.yml › import-inline › node --import=@ogygia/core/plugin/utils plain.ts',
		'w.yml › npm-prefix › npm --prefix packages/core test',
		'w.yml › npm-run › cd packages/core && npm run test',
		'w.yml › sh-c › sh -c "pnpm -C packages/core test"',
		'w.yml › env-u › env -u CI pnpm -C packages/core test'
	]);
});
