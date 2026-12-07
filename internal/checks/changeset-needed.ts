#!/usr/bin/env node
/**
 * A CHANGE USERS GET NAMES ITS PACKAGE IN A CHANGESET. A change to what a published package ships
 * needs a `.changeset/*.md` that names that package, or users get it with no changelog line and no
 * release. What a package ships, read from how it publishes:
 *
 * - its `src/` (the build turns it into `dist/`), except test and bench files;
 * - each entry of its package.json `files` (`ambient.d.ts`, `virtual/`, `skill/`, …), except the
 *   docs npm shows (`README.md`, `LICENSE`, `CHANGELOG.md`): they change no installed code;
 * - its package.json, except `version` (the release writes it), `devDependencies` and `scripts`;
 * - every file its build reads: its `tsdown.config.*`, each script its `build` script runs and each
 *   `tsconfig*.json` in its folder, then, followed through, each file those import (static,
 *   re-exported, or `import()` of a written-out path; relative, or a workspace package through its
 *   `exports`; `import type` reads nothing), read as `new URL('<file>', import.meta.url)`, extend
 *   (a tsconfig's `extends`) or list (a tsconfig's `files` and `include` entries that name one
 *   file), wherever it lives (`@ogygia/config`, `internal/macros`, `macros.config.ts`, …). A file of
 *   the package's own `src/` is not followed further: what it imports is what ships, not what
 *   builds. A read of another workspace package's `dist/` (through `node_modules`, or an `exports`
 *   entry that points into it) is a read of everything that package ships;
 * - a pnpm catalog entry (pnpm-workspace.yaml) one of its `dependencies`, `peerDependencies` or
 *   `optionalDependencies` takes with `catalog:`: publishing writes that version into it.
 *
 * A build import the check cannot follow fails it, naming the import: a path that is not there, a
 * tsconfig `extends` that is not there, or an `import()` whose path is computed, unless what the
 * code writes out proves the path names an installed package (`import(\`some-lib/${x}\`)`).
 *
 * Anything else (tests, benches, e2e apps, private packages, apps, `internal/`) ships nothing unless
 * a build reads it. A package whose package.json is gone (deleted or renamed) is not asked for a
 * changeset, since `changeset version` rejects a name no package has; the output says so.
 *
 * A package's own files (in its folder, or a catalog entry it installs) need a changeset that names
 * it. A file another package owns, or no package owns, that a build reads (core's `wire-markup.ts`,
 * `@ogygia/config`'s tsdown preset) needs, for each package whose build reads it, a changeset that
 * names that package, the package that owns the file, or a member of the reader's `fixed` group in
 * `.changeset/config.json` (one changeset releases every member). A `linked` group covers nothing
 * (changesets releases a linked package only when a changeset names it), and an `ignore`d package
 * never needs one. A config.json the check cannot read fails it; a change to it is noted.
 *
 * What needs a changeset is the change's tree: the working tree (committed or not, untracked files
 * too) against the merge base. Commits matter only for waivers: a change to those files that users
 * cannot see (a refactor, a comment) says so in a git trailer (the last paragraph of the commit
 * message), `No-changeset: <package> -- <reason>`, or `No-changeset: <file> -- <reason>` for that
 * file in every package that ships it. A waiver covers the files its commit changes: a file is
 * waived when every commit that writes its change waives it, a merge commit's own edits included
 * (a conflict resolution needs the trailer on the merge). A commit whose change to the file is
 * already in the base (a squash-merged parent branch's commit) writes nothing; nor does a commit
 * that changes only fields of a package.json that an install never reads. An uncommitted change
 * cannot be waived. A trailer that names no package and no changed file is noted.
 *
 *   node internal/checks/changeset-needed.ts                against the merge base with origin/main
 *                                                           (no origin/main: local main, said out loud)
 *   node internal/checks/changeset-needed.ts --base <rev>   against that revision (a branch cut from
 *                                                           another line: `--base origin/lts-0.12`)
 *
 * `OGYGIA_CHANGESET_BASE=<rev>` is `--base`. `pnpm lint` runs it; CI runs it in e2e.yml's `plan`
 * job against the pull request's base, as that job has the whole history (a waiver trailer can be in
 * any commit). `check` has two commits, so its `pnpm lint` sets `OGYGIA_CHANGESET_SKIP=<why>`, and
 * the check prints that reason instead of running.
 *
 * Known limits:
 *
 * - A read whose path the build computes (`new URL(variable, …)`, `readFileSync(join(…))`,
 *   `createRequire`) is not followed, nor is a directory a build scans (`readdirSync`,
 *   `new URL('<dir>/', …)`). Core's macros read its tsconfig.json this way: it counts because every
 *   `tsconfig*.json` of a package does. A `new URL('<file>', …)` that names no file is taken as
 *   an output the build writes.
 * - A relative import in a package's own `src/` that leaves `src/` is not followed.
 * - A commit whose change a later commit undid still needs its waiver.
 * - A catalog move is waived by any commit that changes pnpm-workspace.yaml, whatever entry it moves.
 * - CI's base is the pull request's `base.sha`, not the merge commit's first parent; they differ only
 *   when the base moved between the push and the run.
 * - A package name pattern in config.json reads only `*` (any run of characters but `/`); any other
 *   glob syntax, `**` included, fails the check.
 */
import { execFileSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'rolldown/utils';
import { parse as parse_yaml } from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** The one-line rule every failure ends with. */
export const RULE = 'Every user-visible change gets a changeset line, named by package.';
/** package.json fields that do not reach an app that installs the package. */
const UNSHIPPED_FIELDS: ReadonlySet<string> = new Set(['version', 'devDependencies', 'scripts']);
/** `files` entries that are docs npm shows, not code an app runs. */
const DOC_FILES: ReadonlySet<string> = new Set(['README.md', 'LICENSE', 'CHANGELOG.md']);
const CATALOG_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
/** The `exports` conditions a build (node, ESM) resolves, in order. */
const CONDITIONS = ['import', 'node', 'default'] as const;
/** What a relative import names, tried in order: the file, then TypeScript's ESM spellings. */
const EXTENSIONS = ['', '.ts', '.mts', '.js', '.mjs', '/index.ts', '/index.js'] as const;
const TEST_FILE_RE = /(^|\/)(__tests__|__mocks__)\/|\.(test|spec|bench)\.[cm]?[jt]sx?$/;
const BUILD_CONFIGS = [
	'tsdown.config.ts',
	'tsdown.config.mts',
	'tsdown.config.js',
	'tsdown.config.mjs'
];
const SCRIPT_FILE_RE = /^[\w./-]+\.[cm]?[jt]s$/;
const URL_READ_RE = /\bnew URL\(\s*(['"])(\.{1,2}\/[^'"\n]*)\1\s*,\s*$/;
const STRING_RE = /^(['"])([^'"\n]*)\1$/;
/** A template literal with no `${…}`: a path written out. */
const PLAIN_TEMPLATE_RE = /^`([^`$\\]*)`$/;
/** The written-out start of a template literal that computes the rest. */
const TEMPLATE_HEAD_RE = /^`([^`$\\]*)\$\{/;
/** The package an installed module path names, and the path inside it. */
const NODE_MODULES_RE = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)(?:\/(.*))?$/;
/** A bare specifier long enough to name its package: `name/…` or `@scope/name/…`. */
const BARE_PACKAGE_RE = /^((?:@[^/]+\/)?[^@./][^/]*)\//;
const TSCONFIG_RE = /^tsconfig[^/]*\.json$/;
const GLOB_RE = /[*?{}[\]]/;
/** Generated or installed folders: what a build writes or downloads is not a source it reads. */
const NOT_SOURCE_RE = /(^|\/)(node_modules|dist)\//;
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;
const BUMP_RE = /^\s*['"]?([^'":]+?)['"]?\s*:\s*(major|minor|patch)\s*$/;
const WAIVER_RE = /^(\S+)\s+--\s+(.*\w.*)$/;
const RELEASE_CONFIG = '.changeset/config.json';
/** A package name, or a pattern with `*`: the only glob syntax the check reads. */
const NAME_PATTERN_RE = /^(?!.*\*\*)[\w@./*-]+$/;

type Json = Record<string, unknown>;

/** One workspace package: its folder, its name, and its package.json. */
interface Pkg {
	readonly dir: string;
	readonly name: string;
	readonly json: Json;
}

/** One commit of the change: its sha, its `No-changeset` trailer values, the files it changes (a
 *  merge: only its own edits, what differs from every parent), and whether it is a merge. */
export interface Commit {
	readonly sha: string;
	readonly waivers: readonly string[];
	readonly files: readonly string[];
	readonly merge: boolean;
}

/** The repository as the check reads it: the change's files, and each file's text on both sides. */
export interface Change {
	/** Every path the change adds, changes or deletes, relative to the root. */
	readonly files: readonly string[];
	/** A file's text at the base (null: not there). */
	before(file: string): string | null;
	/** A file's text now (null: deleted, or a folder). */
	after(file: string): string | null;
	/** Every path at the base or in the working tree. */
	readonly listing: readonly string[];
	/** The commits since the base, merges included. */
	readonly commits: readonly Commit[];
	/** The files the working tree changes on top of the last commit, untracked ones included. */
	readonly uncommitted: readonly string[];
	/** Whether a commit's change to a file is already in the base (it undoes cleanly there). */
	in_base(sha: string, file: string): boolean;
	/** A file's text at a revision (null: not there). */
	show(rev: string, file: string): string | null;
}

/** What the check found: what blocks the change, and what it chose not to ask, with why. */
export interface Report {
	readonly problems: string[];
	readonly notes: string[];
}

/** What a published package's build reads: files, the packages whose built `dist/` it reads, and
 *  each import it could not follow. */
export interface BuildInputs {
	readonly files: ReadonlySet<string>;
	readonly dists: ReadonlySet<string>;
	readonly unresolved: readonly string[];
}

const git = (root: string, args: string[], input?: string): string =>
	execFileSync('git', args, {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 1 << 28,
		input,
		stdio: ['pipe', 'pipe', 'pipe']
	});

const lines = (text: string): string[] => text.split('\n').filter(Boolean);

/** Whether `git` exits 0. */
const succeeds = (root: string, args: string[], input?: string): boolean => {
	try {
		git(root, args, input);
		return true;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a non-zero exit is the answer: no
	} catch {
		return false;
	}
};

/** The change in the repository at `root` since it left `base`: the working tree, untracked files
 *  included, against the merge base. */
export function git_change(root: string, base: string): Change {
	const from = git(root, ['merge-base', base, 'HEAD']).trim();
	const untracked = lines(git(root, ['ls-files', '--others', '--exclude-standard']));
	const files = new Set([
		...lines(git(root, ['diff', '--name-only', '--no-renames', from])),
		...untracked
	]);
	const tracked_then = new Set(lines(git(root, ['ls-tree', '-r', '--name-only', from])));
	const now = lines(git(root, ['ls-files', '--cached', '--others', '--exclude-standard']));
	const log = git(root, [
		'log',
		'--cc',
		'--no-renames',
		'--name-only',
		'--format=%x1e%H%x1f%P%x1f%(trailers:key=No-changeset,valueonly,unfold)%x1f',
		`${from}..HEAD`
	]);
	const shown = new Map<string, string | null>();
	const show = (rev: string, file: string): string | null => {
		const key = `${rev}:${file}`;
		if (!shown.has(key))
			shown.set(key, succeeds(root, ['cat-file', '-e', key]) ? git(root, ['show', key]) : null);
		return shown.get(key) ?? null;
	};
	return {
		files: [...files].sort(),
		before: (file) => (tracked_then.has(file) ? show(from, file) : null),
		after: (file) => {
			const at = path.join(root, file);
			return existsSync(at) && statSync(at).isFile() ? readFileSync(at, 'utf8') : null;
		},
		listing: [...new Set([...tracked_then, ...now])].sort(),
		commits: log
			.split('\x1e')
			.filter(Boolean)
			.map((record) => {
				const [sha, parents, trailers, changed] = record.split('\x1f');
				return {
					sha,
					waivers: lines(trailers).map((t) => t.trim()),
					files: lines(changed),
					merge: parents.trim().split(' ').length > 1
				};
			}),
		uncommitted: [
			...lines(git(root, ['diff', '--name-only', '--no-renames', 'HEAD'])),
			...untracked
		],
		in_base: (sha, file) => {
			const patch = git(root, ['diff', '--binary', '--no-renames', `${sha}^`, sha, '--', file]);
			if (patch === '') return true;
			const dir = mkdtempSync(path.join(tmpdir(), 'changeset-base-'));
			try {
				const then = tracked_then.has(file)
					? execFileSync('git', ['show', `${from}:${file}`], { cwd: root, maxBuffer: 1 << 28 })
					: null;
				if (then !== null) {
					mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
					writeFileSync(path.join(dir, file), then);
				}
				return succeeds(dir, ['apply', '-R', '--check', '-'], patch);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
		show
	};
}

const parse_json = (text: string | null): Json | null => (text === null ? null : JSON.parse(text));

/** A tsconfig's text as JSON: TypeScript reads comments and trailing commas. */
function parse_jsonc(text: string): Json {
	const out: string[] = [];
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === '"') {
			const end = /^"(?:[^"\\\n]|\\.)*"/.exec(text.slice(i));
			if (!end) throw new SyntaxError(`a string at ${i} does not end`);
			out.push(end[0]);
			i += end[0].length - 1;
		} else if (c === '/' && text[i + 1] === '/') {
			while (i < text.length && text[i] !== '\n') i++;
			out.push('\n');
		} else if (c === '/' && text[i + 1] === '*') {
			const end = text.indexOf('*/', i + 2);
			if (end === -1) throw new SyntaxError(`a comment at ${i} does not end`);
			i = end + 1;
		} else if (
			c === ',' &&
			/^\s*[}\]]/.test(text.slice(i + 1).replace(/^\s*\/\*[\s\S]*?\*\//, ''))
		) {
			continue;
		} else out.push(c);
	}
	return JSON.parse(out.join('')) as Json;
}

/** Every workspace package, by folder, deepest first; and a note for each published package whose
 *  package.json is gone. */
function workspace(change: Change): { pkgs: Pkg[]; notes: string[] } {
	const pkgs: Pkg[] = [];
	const gone: string[] = [];
	for (const manifest of change.listing) {
		if (!/^(packages|internal)\/.+\/package\.json$/.test(manifest)) continue;
		const now = parse_json(change.after(manifest));
		const json = now ?? parse_json(change.before(manifest));
		if (!json || typeof json.name !== 'string') continue;
		if (now === null) {
			if (json.private !== true) gone.push(json.name);
			continue;
		}
		pkgs.push({ dir: path.posix.dirname(manifest), name: json.name, json });
	}
	const live = new Set(pkgs.map((p) => p.name));
	const notes = [...new Set(gone)]
		.filter((name) => !live.has(name))
		.map(
			(name) =>
				`${name}: its package.json is gone (the package is deleted or renamed), so no changeset can name it and none is asked for`
		);
	return { pkgs: pkgs.sort((a, b) => b.dir.length - a.dir.length), notes };
}

const is_published = (pkg: Pkg): boolean =>
	pkg.json.private !== true && pkg.dir.startsWith('packages/');

/** A package.json with only the fields an install reads, as one string to compare. */
const shipped_fields = (json: Json | null): string | null =>
	json && JSON.stringify(Object.entries(json).filter(([k]) => !UNSHIPPED_FIELDS.has(k)));

/** Why `file` (inside `pkg`) changes what the package ships as its own code, or null. */
function ships(pkg: Pkg, file: string, change: Change): string | null {
	const rel = file.slice(pkg.dir.length + 1);
	if (TEST_FILE_RE.test(rel)) return null;
	if (rel === 'package.json') {
		const [was, is] = [parse_json(change.before(file)), parse_json(change.after(file))];
		return shipped_fields(was) === shipped_fields(is) ? null : `${file} (a field an install reads)`;
	}
	if (rel.startsWith('src/')) return file;
	const entries = Array.isArray(pkg.json.files) ? (pkg.json.files as string[]) : [];
	for (const entry of entries) {
		const clean = entry.replace(/^\.\//, '').replace(/\/$/, '');
		if (DOC_FILES.has(clean)) continue;
		if (rel === clean || rel.startsWith(`${clean}/`)) return file;
	}
	return null;
}

/** The file an `exports` value points at, under the conditions a build resolves. */
function export_target(value: unknown): string | null {
	if (typeof value === 'string') return value;
	if (!value || typeof value !== 'object') return null;
	for (const condition of CONDITIONS) {
		const target = export_target((value as Json)[condition]);
		if (target) return target;
	}
	return null;
}

/** The modules a source file imports (static or re-exported, types left out; dynamic with a path
 *  written out), each `import()` whose path it computes, and the files it reads as
 *  `new URL('<path>', import.meta.url)`, from rolldown's parser: comments and strings are never
 *  read as imports. */
function references(
	file: string,
	text: string
): {
	imports: string[];
	computed: Array<{ arg: string; pkg: string | null }>;
	reads: string[];
	error: string | null;
} {
	const { module, errors } = parseSync(file, text);
	const computed: Array<{ arg: string; pkg: string | null }> = [];
	const imports = [
		...module.staticImports
			.filter((i) => i.entries.length === 0 || i.entries.some((e) => !e.isType))
			.map((i) => i.moduleRequest.value),
		...module.staticExports.flatMap((e) =>
			e.entries.flatMap((entry) =>
				entry.moduleRequest && !entry.isType ? [entry.moduleRequest.value] : []
			)
		),
		...module.dynamicImports.flatMap((d) => {
			const arg = text.slice(d.moduleRequest.start, d.moduleRequest.end).trim();
			const written = STRING_RE.exec(arg)?.[2] ?? PLAIN_TEMPLATE_RE.exec(arg)?.[1];
			if (written !== undefined) return [written];
			const head = TEMPLATE_HEAD_RE.exec(arg)?.[1];
			computed.push({ arg, pkg: (head && BARE_PACKAGE_RE.exec(head)?.[1]) ?? null });
			return [];
		})
	];
	const reads = module.importMetas.flatMap((meta) => {
		const m = URL_READ_RE.exec(text.slice(Math.max(0, meta.start - 300), meta.start));
		return m ? [m[2]] : [];
	});
	return { imports: [...new Set(imports)], computed, reads, error: errors[0]?.message ?? null };
}

/** Where a module path leads: a source file, a workspace package's built `dist/`, an installed
 *  package (not this repository's code), or nowhere (null). */
type Place =
	| { readonly kind: 'file'; readonly file: string }
	| { readonly kind: 'dist'; readonly name: string }
	| { readonly kind: 'installed' };
const INSTALLED: Place = { kind: 'installed' };

/** What each published package's build reads: its build config, build scripts and tsconfigs, then
 *  every file they import, read or extend, followed through relative imports and workspace
 *  packages' `exports`. */
export function build_inputs(change: Change): Map<string, BuildInputs> {
	const { pkgs } = workspace(change);
	const changed = new Set(change.files);
	const texts = new Map<string, string[]>();
	const sides = (file: string): string[] => {
		let out = texts.get(file);
		if (!out) {
			const now = change.after(file);
			const then = changed.has(file) ? change.before(file) : null;
			out = [now, then].filter((t): t is string => t !== null);
			texts.set(file, out);
		}
		return out;
	};
	const exists = (file: string) => !NOT_SOURCE_RE.test(file) && sides(file).length > 0;
	const by_name = [...pkgs].sort((a, b) => b.name.length - a.name.length);
	const named = (spec: string) =>
		by_name.find((p) => spec === p.name || spec.startsWith(`${p.name}/`));
	const place = (at: string, extensions: readonly string[] = EXTENSIONS): Place | null => {
		const installed = NODE_MODULES_RE.exec(at);
		if (installed) {
			const pkg = pkgs.find((p) => p.name === installed[1]);
			return pkg ? place(path.posix.join(pkg.dir, installed[2] ?? ''), extensions) : INSTALLED;
		}
		const owner = pkgs.find((p) => at.startsWith(`${p.dir}/`));
		if (owner && /^dist(\/|$)/.test(at.slice(owner.dir.length + 1)))
			return { kind: 'dist', name: owner.name };
		for (const stem of new Set([at, at.replace(/\.[cm]?js$/, '')]))
			for (const ext of extensions)
				if (exists(stem + ext)) return { kind: 'file', file: stem + ext };
		return null;
	};
	const relative = (from: string, spec: string, extensions?: readonly string[]): Place | null =>
		place(path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)), extensions);
	const workspace_file = (spec: string, extensions?: readonly string[]): Place | null => {
		const pkg = named(spec);
		if (!pkg) return INSTALLED;
		const sub = `.${spec.slice(pkg.name.length)}`;
		const exports = pkg.json.exports;
		const target =
			exports === undefined
				? sub === '.'
					? (pkg.json.module ?? pkg.json.main ?? 'index.js')
					: sub
				: typeof exports === 'string'
					? sub === '.'
						? exports
						: null
					: export_target((exports as Json)[sub]);
		if (typeof target !== 'string') return null;
		return place(path.posix.normalize(path.posix.join(pkg.dir, target)), extensions);
	};
	const module_place = (from: string, spec: string): Place | null =>
		spec.startsWith('.')
			? relative(from, spec)
			: spec.startsWith('/') || spec.startsWith('file:')
				? null
				: workspace_file(spec);
	const out = new Map<string, BuildInputs>();
	for (const pkg of pkgs) {
		if (!is_published(pkg)) continue;
		const files = new Set<string>();
		const dists = new Set<string>();
		const unresolved: string[] = [];
		const own_src = `${pkg.dir}/src/`;
		const reach = (found: Place, then: (file: string) => void) => {
			if (found.kind === 'file') then(found.file);
			else if (found.kind === 'dist' && found.name !== pkg.name) dists.add(found.name);
		};
		const tsconfig = (file: string) => {
			if (files.has(file)) return;
			files.add(file);
			for (const text of sides(file)) {
				let json: Json;
				try {
					json = parse_jsonc(text);
				} catch (error) {
					unresolved.push(`${file} does not parse (${(error as Error).message})`);
					continue;
				}
				const extended = Array.isArray(json.extends) ? json.extends : [json.extends];
				for (const spec of extended) {
					if (typeof spec !== 'string') continue;
					const found = spec.startsWith('.')
						? relative(file, spec, ['', '.json'])
						: module_place(file, spec);
					if (found) reach(found, tsconfig);
					else unresolved.push(`${file} extends '${spec}', which the changeset check cannot find`);
				}
				for (const entry of [json.files, json.include].flat())
					if (typeof entry === 'string' && !GLOB_RE.test(entry)) {
						const found = relative(file, entry, ['']);
						if (found) reach(found, (f) => files.add(f));
					}
			}
		};
		const visit = (file: string) => {
			if (files.has(file)) return;
			files.add(file);
			if (file.startsWith(own_src) || !/\.[cm]?[jt]s$/.test(file)) return;
			for (const text of sides(file)) {
				const { imports, computed, reads, error } = references(file, text);
				if (error) unresolved.push(`${file} does not parse (${error})`);
				for (const { arg, pkg } of computed)
					if (pkg === null || named(pkg))
						unresolved.push(
							`${file} imports a path it computes (\`${arg}\`), which the changeset check cannot follow`
						);
				for (const spec of imports) {
					const found = module_place(file, spec);
					if (found) reach(found, visit);
					else unresolved.push(`${file} imports '${spec}', which the changeset check cannot find`);
				}
				for (const spec of reads) {
					const found = spec.endsWith('/') ? null : relative(file, spec);
					if (found) reach(found, (f) => files.add(f));
				}
			}
		};
		for (const config of BUILD_CONFIGS)
			if (exists(`${pkg.dir}/${config}`)) visit(`${pkg.dir}/${config}`);
		const scripts = (pkg.json.scripts ?? {}) as Json;
		const build = typeof scripts.build === 'string' ? scripts.build : '';
		for (const word of build.split(/[\s;&|]+/))
			if (SCRIPT_FILE_RE.test(word) && exists(path.posix.join(pkg.dir, word)))
				visit(path.posix.join(pkg.dir, word));
		for (const file of change.listing)
			if (file.startsWith(`${pkg.dir}/`) && TSCONFIG_RE.test(file.slice(pkg.dir.length + 1)))
				if (exists(file)) tsconfig(file);
		out.set(pkg.name, { files, dists, unresolved: [...new Set(unresolved)] });
	}
	return out;
}

/** Each catalog's entries in a pnpm-workspace.yaml text: `''` is the default catalog. */
function catalogs(text: string | null): Map<string, Json> {
	const out = new Map<string, Json>();
	if (text === null) return out;
	const doc = (parse_yaml(text) ?? {}) as {
		catalog?: Json;
		catalogs?: Record<string, Json>;
	};
	if (doc.catalog) out.set('', doc.catalog);
	for (const [name, entries] of Object.entries(doc.catalogs ?? {})) {
		const key = name === 'default' ? '' : name;
		out.set(key, { ...out.get(key), ...entries });
	}
	return out;
}

/** Each catalog move that reaches a published package's install, as `pkg → why`. */
function catalog_moves(pkgs: readonly Pkg[], change: Change): Array<[string, string]> {
	const file = 'pnpm-workspace.yaml';
	if (!change.files.includes(file)) return [];
	const [was, is] = [catalogs(change.before(file)), catalogs(change.after(file))];
	const out: Array<[string, string]> = [];
	for (const pkg of pkgs)
		for (const field of CATALOG_FIELDS)
			for (const [dep, spec] of Object.entries((pkg.json[field] ?? {}) as Json)) {
				if (typeof spec !== 'string' || !spec.startsWith('catalog:')) continue;
				const name = spec.slice('catalog:'.length).replace(/^default$/, '');
				const [old, now] = [was.get(name)?.[dep], is.get(name)?.[dep]];
				if (old !== now)
					out.push([pkg.name, `${file} (${dep}: ${String(old)} → ${String(now)}, in ${field})`]);
			}
	return out;
}

/** The packages a changeset's frontmatter names. */
function bumps(text: string | null): Set<string> {
	const out = new Set<string>();
	const front = FRONTMATTER_RE.exec(text ?? '')?.[1] ?? '';
	for (const line of front.split('\n')) {
		const m = BUMP_RE.exec(line);
		if (m) out.add(m[1].trim());
	}
	return out;
}

/** The packages the change's changesets newly name: each `.changeset/*.md` it adds, or a name an
 *  edited one gains. A changeset already on the base covers the change it was written for. */
function named(change: Change): Set<string> {
	const out = new Set<string>();
	for (const file of change.files) {
		if (!/^\.changeset\/[^/]+\.md$/.test(file) || file === '.changeset/README.md') continue;
		const had = bumps(change.before(file));
		for (const name of bumps(change.after(file))) if (!had.has(name)) out.add(name);
	}
	return out;
}

const short = (sha: string): string => sha.slice(0, 9);

/** What each commit waives (`No-changeset: <package or file> -- <reason>`), each malformed trailer,
 *  and a note for each that names no package and no changed file. */
function waivers(
	change: Change,
	pkgs: readonly Pkg[]
): { waived: Map<string, Set<string>>; problems: string[]; notes: string[] } {
	const waived = new Map<string, Set<string>>();
	const problems: string[] = [];
	const notes: string[] = [];
	const known = new Set([...pkgs.map((p) => p.name), ...change.files]);
	for (const commit of change.commits)
		for (const value of commit.waivers) {
			const m = WAIVER_RE.exec(value);
			if (!m)
				problems.push(
					`commit trailer \`No-changeset: ${value}\` names no package and reason: write \`No-changeset: <package> -- <reason>\``
				);
			else if (!known.has(m[1]))
				notes.push(
					`commit ${short(commit.sha)}: \`No-changeset: ${value}\` names no package and no file the change touches, so it waives nothing`
				);
			else waived.set(commit.sha, (waived.get(commit.sha) ?? new Set()).add(m[1]));
		}
	return { waived, problems, notes };
}

/** Which packages release together, from `.changeset/config.json`. */
interface Release {
	/** Each `fixed` group: a changeset naming one member releases them all. */
	readonly fixed: ReadonlyArray<readonly RegExp[]>;
	/** Packages changesets never releases. */
	readonly ignore: readonly RegExp[];
	readonly problems: string[];
}

const name_pattern = (pattern: string): RegExp =>
	new RegExp(`^${pattern.replace(/\./g, '\\.').replace(/\*/g, '[^/]*')}$`);

/** The release groups the change leaves in `.changeset/config.json` (none when there is none). */
function release(change: Change): Release {
	const out = { fixed: [] as RegExp[][], ignore: [] as RegExp[], problems: [] as string[] };
	const text = change.after(RELEASE_CONFIG);
	if (text === null) return out;
	const unreadable = (what: string) =>
		`${what}, so the check cannot tell which packages release together: fix it`;
	let config: Json;
	try {
		config = JSON.parse(text);
	} catch {
		out.problems.push(unreadable(`${RELEASE_CONFIG} does not parse`));
		return out;
	}
	const names = (value: unknown, key: string): RegExp[] | null => {
		if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) return null;
		const bad = value.find((v) => !NAME_PATTERN_RE.test(v));
		if (bad === undefined) return value.map(name_pattern);
		out.problems.push(
			unreadable(`${RELEASE_CONFIG}: \`${bad}\` in \`${key}\` is a pattern the check cannot read`)
		);
		return [];
	};
	for (const key of ['fixed', 'linked'] as const) {
		const value = config[key] ?? [];
		const groups = Array.isArray(value) ? value.map((group) => names(group, key)) : [null];
		if (groups.some((g) => g === null))
			out.problems.push(
				unreadable(`${RELEASE_CONFIG}: \`${key}\` is not a list of lists of package names`)
			);
		else if (key === 'fixed') out.fixed = groups as RegExp[][];
	}
	const ignore = names(config.ignore ?? [], 'ignore');
	if (ignore === null)
		out.problems.push(unreadable(`${RELEASE_CONFIG}: \`ignore\` is not a list of package names`));
	else out.ignore = ignore;
	return out;
}

/** One reason a package ships a change: the file, why, whether the file is the package's own (in its
 *  folder, or a catalog entry it installs), and the package that owns a file it does not. */
interface Shipped {
	readonly file: string;
	readonly why: string;
	readonly own: boolean;
	readonly owner: string | null;
}

/** Every package the change ships to users without a changeset that covers it, with the files that
 *  make it ship; every malformed waiver and unfollowed build import; and what was not asked. */
export function changeset_report(change: Change): Report {
	const { pkgs, notes } = workspace(change);
	const published = pkgs.filter(is_published);
	const inputs = build_inputs(change);
	const owner_of = (file: string) => pkgs.find((p) => file.startsWith(`${p.dir}/`)) ?? null;
	const touched = new Map<string, Shipped[]>();
	const add = (name: string, item: Shipped) => {
		const list = touched.get(name) ?? [];
		if (!list.some((i) => i.file === item.file && i.why === item.why)) list.push(item);
		touched.set(name, list);
	};
	for (const file of change.files) {
		const owner = owner_of(file);
		const own = owner && is_published(owner) ? ships(owner, file, change) : null;
		if (owner && own) add(owner.name, { file, why: own, own: true, owner: owner.name });
		for (const [name, { files }] of inputs) {
			if (!files.has(file) || (own && owner?.name === name)) continue;
			const mine = owner?.name === name;
			const why = mine ? file : `${file} (its build reads it)`;
			add(name, { file, why, own: mine, owner: owner?.name ?? null });
		}
	}
	for (const [name, why] of catalog_moves(published, change))
		add(name, { file: 'pnpm-workspace.yaml', why, own: true, owner: null });
	for (let grew = true; grew;) {
		grew = false;
		for (const [name, { dists }] of inputs)
			for (const from of dists)
				for (const item of touched.get(from) ?? [])
					if (!touched.get(name)?.some((i) => i.file === item.file)) {
						const why = `${item.file} (its build reads ${from}'s dist)`;
						add(name, { file: item.file, why, own: false, owner: from });
						grew = true;
					}
	}
	const problems: string[] = [];
	for (const { unresolved } of inputs.values())
		for (const what of unresolved) {
			const line = `${what}: fix it, or teach internal/checks/changeset-needed.ts to follow it`;
			if (!problems.includes(line)) problems.push(line);
		}
	const names = named(change);
	const groups = release(change);
	problems.push(...groups.problems);
	if (change.files.includes(RELEASE_CONFIG))
		notes.push(
			`${RELEASE_CONFIG} changes here, and the check reads its new \`fixed\` and \`ignore\` lists: a reviewer checks them`
		);
	const matches = (patterns: readonly RegExp[], name: string) => patterns.some((p) => p.test(name));
	const covered = (name: string, item: Shipped) => {
		if (names.has(name)) return true;
		if (item.own) return false;
		if (item.owner !== null && names.has(item.owner)) return true;
		const group = groups.fixed.find((g) => matches(g, name));
		return group !== undefined && [...names].some((n) => matches(group, n));
	};
	const trailers = waivers(change, pkgs);
	problems.push(...trailers.problems);
	notes.push(...trailers.notes);
	const package_json = new Set(published.map((p) => `${p.dir}/package.json`));
	const writes = (commit: Commit, file: string) =>
		commit.files.includes(file) &&
		(commit.merge || !change.in_base(commit.sha, file)) &&
		(!package_json.has(file) ||
			shipped_fields(parse_json(change.show(`${commit.sha}^`, file))) !==
				shipped_fields(parse_json(change.show(commit.sha, file))));
	for (const [name, items] of [...touched].sort(([a], [b]) => a.localeCompare(b))) {
		if (matches(groups.ignore, name)) continue;
		const open = items.filter((item) => !covered(name, item));
		if (open.length === 0) continue;
		const files = [...new Set(open.map((i) => i.file))];
		const waives = (sha: string, file: string) =>
			trailers.waived.get(sha)?.has(name) || trailers.waived.get(sha)?.has(file);
		const by = change.commits.filter((c) => files.some((f) => waives(c.sha, f)));
		const unwaived: string[] = [];
		if (by.length > 0) {
			for (const file of files) {
				if (change.uncommitted.includes(file)) {
					unwaived.push('the uncommitted change');
					continue;
				}
				const writers = change.commits.filter((c) => writes(c, file));
				if (writers.length === 0) unwaived.push(`${file} (no commit since the base writes it)`);
				for (const c of writers) if (!waives(c.sha, file)) unwaived.push(short(c.sha));
			}
			if (unwaived.length === 0) continue;
		}
		const whys = open.map((i) => i.why);
		const more = whys.length > 5 ? `, and ${whys.length - 5} more` : '';
		const shown = `${whys.slice(0, 5).join(', ')}${more}`;
		const partial =
			by.length > 0
				? `; the No-changeset trailer in ${by.map((c) => short(c.sha)).join(', ')} covers only its own commit, not ${[...new Set(unwaived)].join(', ')}`
				: '';
		problems.push(`${name} ships a change (${shown}) and no changeset names it${partial}`);
	}
	return { problems, notes };
}

/** The problems of `changeset_report`: empty, the change may land. */
export function changeset_problems(change: Change): string[] {
	return changeset_report(change).problems;
}

/** The revision to compare against, and what to say about how it was found. */
export function find_base(
	root: string,
	argv: readonly string[],
	env: NodeJS.ProcessEnv
): { base: string; note: string | null } | { error: string } {
	const at = argv.indexOf('--base');
	if (at !== -1 && argv[at + 1]) return { base: argv[at + 1], note: null };
	if (env.OGYGIA_CHANGESET_BASE) return { base: env.OGYGIA_CHANGESET_BASE, note: null };
	const has = (ref: string) => {
		try {
			git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
			return true;
		} catch {
			return false;
		}
	};
	if (has('origin/main')) return { base: 'origin/main', note: null };
	if (has('main'))
		return {
			base: 'main',
			note: 'no origin/main here, so the change is read against local main (run `git fetch origin` for the real base)'
		};
	return {
		error:
			'no origin/main and no main to compare against: run `git fetch origin main`, or pass `--base <rev>`'
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.env.OGYGIA_CHANGESET_SKIP)
	console.log(`changeset check skipped here: ${process.env.OGYGIA_CHANGESET_SKIP}`);
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const found = find_base(ROOT, process.argv, process.env);
	if ('error' in found) {
		console.error(`changeset check: ${found.error}`);
		process.exit(1);
	}
	if (found.note) console.warn(`changeset check: ${found.note}`);
	const { problems, notes } = changeset_report(git_change(ROOT, found.base));
	for (const n of notes) console.log(`changeset check: ${n}`);
	for (const p of problems) console.error(p);
	if (problems.length > 0) {
		console.error(
			`\n${RULE} Add one with \`pnpm changeset\` (pick the package, write one plain sentence for users). A change users cannot see says so in a trailer of each commit that makes it: \`No-changeset: <package> -- <reason>\`. A branch cut from another line passes its base: \`--base origin/lts-0.12\`.`
		);
		process.exit(1);
	}
	console.log(`every package this change ships to users has a changeset (against ${found.base})`);
}
