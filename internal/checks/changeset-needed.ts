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
 * - every file its build reads: its `tsdown.config.*` and each script its `build` script runs, then,
 *   followed through, each file those import (relative, or a workspace package through its
 *   `exports`) or read as `new URL('<file>', import.meta.url)`, wherever it lives (`@ogygia/config`,
 *   `internal/macros`, `macros.config.ts`, …). A file of the package's own `src/` is not followed
 *   further: what it imports is what ships, not what builds. An import the check cannot follow fails;
 * - a pnpm catalog entry (pnpm-workspace.yaml) one of its `dependencies`, `peerDependencies` or
 *   `optionalDependencies` takes with `catalog:`: publishing writes that version into it.
 *
 * Anything else (tests, benches, e2e apps, private packages, apps, `internal/`) ships nothing unless
 * a build reads it. A package whose package.json is gone (deleted or renamed) is not asked for a
 * changeset, since `changeset version` rejects a name no package has; the output says so.
 *
 * One changeset releases more than the package it names: `.changeset/config.json` puts packages in
 * `fixed` groups, and a changeset naming any member releases every member at one version. So a
 * package in a fixed group is covered by a changeset that names any member of its group. A `linked`
 * group covers nothing (changesets releases a linked package only when a changeset names it), and an
 * `ignore`d package never needs one. A config.json the check cannot read fails it.
 *
 * A change to those files that users cannot see (a refactor, a comment) says so in a git trailer
 * (the last paragraph of the commit message), one per package: `No-changeset: <package> -- <reason>`.
 * A waiver covers the commit that carries it: every commit that changes what the package ships needs
 * its own, and an uncommitted change cannot be waived. A changeset covers the whole change.
 *
 * The change is the working tree (committed or not, untracked files too) against its merge base:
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
 * - A directory a build scans (`readdirSync`, `new URL('<dir>/', …)`) is not followed, only files.
 * - A merge commit's own edits (a conflict resolution) are read for what ships but carry no waiver.
 * - CI's base is the pull request's `base.sha`, not the merge commit's first parent; they differ only
 *   when the base moved between the push and the run.
 * - A package name pattern in config.json reads only `*` (any run of characters but `/`); any other
 *   glob syntax fails the check.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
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
/** Generated or installed folders: what a build writes or downloads is not a source it reads. */
const NOT_SOURCE_RE = /(^|\/)(node_modules|dist)\//;
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;
const BUMP_RE = /^\s*['"]?([^'":]+?)['"]?\s*:\s*(major|minor|patch)\s*$/;
const WAIVER_RE = /^(\S+)\s+--\s+(.*\w.*)$/;
const RELEASE_CONFIG = '.changeset/config.json';
/** A package name, or a pattern with `*`: the only glob syntax the check reads. */
const NAME_PATTERN_RE = /^[\w@./*-]+$/;

type Json = Record<string, unknown>;

/** One workspace package: its folder, its name, and its package.json. */
interface Pkg {
	readonly dir: string;
	readonly name: string;
	readonly json: Json;
}

/** One commit of the change: its sha, its `No-changeset` trailer values, and the files it changes. */
export interface Commit {
	readonly sha: string;
	readonly waivers: readonly string[];
	readonly files: readonly string[];
}

/** The repository as the check reads it: the change's files, and each file's text on both sides. */
export interface Change {
	/** Every path the change adds, changes or deletes, relative to the root. */
	readonly files: readonly string[];
	/** A file's text at the base (null: not there). */
	before(file: string): string | null;
	/** A file's text now (null: deleted, or a folder). */
	after(file: string): string | null;
	/** Every `package.json` of a workspace package (under `packages/` or `internal/`), either side. */
	readonly manifests: readonly string[];
	/** The commits since the base, merges left out. */
	readonly commits: readonly Commit[];
	/** The files the working tree changes on top of the last commit, untracked ones included. */
	readonly uncommitted: readonly string[];
}

/** What the check found: what blocks the change, and what it chose not to ask, with why. */
export interface Report {
	readonly problems: string[];
	readonly notes: string[];
}

/** What a published package's build reads, and each import it could not follow. */
export interface BuildInputs {
	readonly files: ReadonlySet<string>;
	readonly unresolved: readonly string[];
}

const git = (root: string, args: string[]): string =>
	execFileSync('git', args, {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 1 << 28
	});

const lines = (text: string): string[] => text.split('\n').filter(Boolean);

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
	const manifest = (f: string) => /^(packages|internal)\/.+\/package\.json$/.test(f);
	const now = lines(git(root, ['ls-files', '--cached', '--others', '--exclude-standard']));
	const log = git(root, [
		'log',
		'--no-merges',
		'--no-renames',
		'--name-only',
		'--format=%x1e%H%x1f%(trailers:key=No-changeset,valueonly,unfold)%x1f',
		`${from}..HEAD`
	]);
	return {
		files: [...files].sort(),
		before: (file) => (tracked_then.has(file) ? git(root, ['show', `${from}:${file}`]) : null),
		after: (file) => {
			const at = path.join(root, file);
			return existsSync(at) && statSync(at).isFile() ? readFileSync(at, 'utf8') : null;
		},
		manifests: [...new Set([...tracked_then, ...now].filter(manifest))].sort(),
		commits: log
			.split('\x1e')
			.filter(Boolean)
			.map((record) => {
				const [sha, trailers, changed] = record.split('\x1f');
				return {
					sha,
					waivers: lines(trailers).map((t) => t.trim()),
					files: lines(changed)
				};
			}),
		uncommitted: [
			...lines(git(root, ['diff', '--name-only', '--no-renames', 'HEAD'])),
			...untracked
		]
	};
}

const parse_json = (text: string | null): Json | null => (text === null ? null : JSON.parse(text));

/** Every workspace package, by folder, deepest first; and a note for each published package whose
 *  package.json is gone. */
function workspace(change: Change): { pkgs: Pkg[]; notes: string[] } {
	const pkgs: Pkg[] = [];
	const gone: string[] = [];
	for (const manifest of change.manifests) {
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

/** Why `file` (inside `pkg`) changes what the package ships as its own code, or null. */
function ships(pkg: Pkg, file: string, change: Change): string | null {
	const rel = file.slice(pkg.dir.length + 1);
	if (TEST_FILE_RE.test(rel)) return null;
	if (rel === 'package.json') {
		const strip = (json: Json | null) =>
			json && JSON.stringify(Object.entries(json).filter(([k]) => !UNSHIPPED_FIELDS.has(k)));
		const [was, is] = [parse_json(change.before(file)), parse_json(change.after(file))];
		return strip(was) === strip(is) ? null : `${file} (a field an install reads)`;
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

/** The modules a source file imports (static, re-exported or dynamic with a literal) and the files
 *  it reads as `new URL('<path>', import.meta.url)`, from rolldown's parser: comments and strings
 *  are never read as imports. */
function references(
	file: string,
	text: string
): { imports: string[]; reads: string[]; error: string | null } {
	const { module, errors } = parseSync(file, text);
	const imports = [
		...module.staticImports.map((i) => i.moduleRequest.value),
		...module.staticExports.flatMap((e) =>
			e.entries.flatMap((entry) => (entry.moduleRequest ? [entry.moduleRequest.value] : []))
		),
		...module.dynamicImports.flatMap((d) => {
			const m = STRING_RE.exec(text.slice(d.moduleRequest.start, d.moduleRequest.end));
			return m ? [m[2]] : [];
		})
	];
	const reads = module.importMetas.flatMap((meta) => {
		const m = URL_READ_RE.exec(text.slice(Math.max(0, meta.start - 300), meta.start));
		return m ? [m[2]] : [];
	});
	return { imports: [...new Set(imports)], reads, error: errors[0]?.message ?? null };
}

/** What each published package's build reads: its build config and build scripts, then every file
 *  they import or read, followed through relative imports and workspace packages' `exports`. */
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
	const relative = (from: string, spec: string): string | null => {
		const at = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
		const stems = [at, at.replace(/\.[cm]?js$/, '')];
		for (const stem of stems)
			for (const ext of EXTENSIONS) if (exists(stem + ext)) return stem + ext;
		return null;
	};
	const by_name = [...pkgs].sort((a, b) => b.name.length - a.name.length);
	const workspace_file = (spec: string): string | null | undefined => {
		const pkg = by_name.find((p) => spec === p.name || spec.startsWith(`${p.name}/`));
		if (!pkg) return undefined;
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
		const file = path.posix.normalize(path.posix.join(pkg.dir, target));
		return exists(file) ? file : null;
	};
	const out = new Map<string, BuildInputs>();
	for (const pkg of pkgs) {
		if (!is_published(pkg)) continue;
		const files = new Set<string>();
		const unresolved: string[] = [];
		const own_src = `${pkg.dir}/src/`;
		const visit = (file: string) => {
			if (files.has(file)) return;
			files.add(file);
			if (file.startsWith(own_src) || !/\.[cm]?[jt]s$/.test(file)) return;
			for (const text of sides(file)) {
				const { imports, reads, error } = references(file, text);
				if (error) unresolved.push(`${file} does not parse (${error})`);
				for (const spec of imports) {
					const found = spec.startsWith('.') ? relative(file, spec) : workspace_file(spec);
					if (found) visit(found);
					else if (found === null)
						unresolved.push(`${file} imports '${spec}', which the changeset check cannot find`);
				}
				for (const spec of reads) {
					const found = spec.endsWith('/') ? null : relative(file, spec);
					if (found) files.add(found);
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
		out.set(pkg.name, { files, unresolved: [...new Set(unresolved)] });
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

/** The commits that waive each package (`No-changeset: <package> -- <reason>`), and each malformed
 *  trailer. */
function waivers(change: Change): {
	waived: Map<string, Set<string>>;
	problems: string[];
} {
	const waived = new Map<string, Set<string>>();
	const problems: string[] = [];
	for (const commit of change.commits)
		for (const value of commit.waivers) {
			const m = WAIVER_RE.exec(value);
			if (m) waived.set(m[1], (waived.get(m[1]) ?? new Set()).add(commit.sha));
			else
				problems.push(
					`commit trailer \`No-changeset: ${value}\` names no package and reason: write \`No-changeset: <package> -- <reason>\``
				);
		}
	return { waived, problems };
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

const short = (sha: string): string => sha.slice(0, 9);

/** Every package the change ships to users without a changeset naming it, with the files that
 *  make it ship; every malformed waiver and unfollowed build import; and what was not asked. */
export function changeset_report(change: Change): Report {
	const { pkgs, notes } = workspace(change);
	const published = pkgs.filter(is_published);
	const inputs = build_inputs(change);
	const touched = new Map<string, { whys: string[]; files: Set<string> }>();
	const add = (name: string, file: string, why: string) => {
		const entry = touched.get(name) ?? { whys: [], files: new Set<string>() };
		entry.whys.push(why);
		entry.files.add(file);
		touched.set(name, entry);
	};
	for (const file of change.files) {
		const owner = pkgs.find((p) => file.startsWith(`${p.dir}/`));
		const own = owner && is_published(owner) ? ships(owner, file, change) : null;
		if (owner && own) add(owner.name, file, own);
		for (const [name, { files }] of inputs) {
			if (!files.has(file) || (own && owner?.name === name)) continue;
			add(
				name,
				file,
				file.startsWith(`${published.find((p) => p.name === name)?.dir}/`)
					? file
					: `${file} (its build reads it)`
			);
		}
	}
	for (const [name, why] of catalog_moves(published, change)) add(name, 'pnpm-workspace.yaml', why);
	const problems: string[] = [];
	for (const { unresolved } of inputs.values())
		for (const what of unresolved) {
			const line = `${what}: fix it, or teach internal/checks/changeset-needed.ts to follow it`;
			if (!problems.includes(line)) problems.push(line);
		}
	const names = named(change);
	const groups = release(change);
	problems.push(...groups.problems);
	const matches = (patterns: readonly RegExp[], name: string) => patterns.some((p) => p.test(name));
	const covered = (name: string) =>
		names.has(name) ||
		groups.fixed.some((group) => matches(group, name) && [...names].some((n) => matches(group, n)));
	const { waived, problems: malformed } = waivers(change);
	problems.push(...malformed);
	for (const [name, { whys, files }] of [...touched].sort(([a], [b]) => a.localeCompare(b))) {
		if (covered(name) || matches(groups.ignore, name)) continue;
		const by = waived.get(name);
		const unwaived = change.commits
			.filter((c) => !by?.has(c.sha) && c.files.some((f) => files.has(f)))
			.map((c) => short(c.sha));
		if (change.uncommitted.some((f) => files.has(f))) unwaived.push('the uncommitted change');
		if (by && unwaived.length === 0) continue;
		const more = whys.length > 5 ? `, and ${whys.length - 5} more` : '';
		const shown = `${whys.slice(0, 5).join(', ')}${more}`;
		const partial = by
			? `; the No-changeset trailer in ${[...by].map(short).join(', ')} covers only its own commit, not ${unwaived.join(', ')}`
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
