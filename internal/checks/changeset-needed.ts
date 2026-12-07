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
 * - its build config (`tsdown.config.*`), which decides what `dist/` holds;
 * - a pnpm catalog entry (pnpm-workspace.yaml) one of its `dependencies`, `peerDependencies` or
 *   `optionalDependencies` takes with `catalog:`: publishing writes that version into it.
 *
 * Tests, benches, `scripts/`, `e2e/`, private packages, apps and `internal/` ship nothing.
 *
 * A change to those files that users cannot see (a refactor, a comment) says so in a commit
 * trailer, one per package: `No-changeset: <package> -- <reason>`.
 *
 * The change is the working tree (committed or not, untracked files too) against its merge base:
 *
 *   node internal/checks/changeset-needed.ts                against the merge base with origin/main
 *                                                           (no origin/main: local main, said out loud)
 *   node internal/checks/changeset-needed.ts --base <rev>   against that revision
 *
 * `OGYGIA_CHANGESET_BASE=<rev>` is `--base`. `pnpm lint` runs it; CI runs it in e2e.yml's `plan`
 * job against the pull request's base, as that job has the whole history (a waiver trailer can be in
 * any commit). `check` has two commits, so its `pnpm lint` sets `OGYGIA_CHANGESET_SKIP=<why>`, and
 * the check prints that reason instead of running.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parse_yaml } from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** The one-line rule every failure ends with. */
export const RULE = 'Every user-visible change gets a changeset line, named by package.';
/** package.json fields that do not reach an app that installs the package. */
const UNSHIPPED_FIELDS: ReadonlySet<string> = new Set(['version', 'devDependencies', 'scripts']);
/** `files` entries that are docs npm shows, not code an app runs. */
const DOC_FILES: ReadonlySet<string> = new Set(['README.md', 'LICENSE', 'CHANGELOG.md']);
const CATALOG_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
const TEST_FILE_RE = /(^|\/)(__tests__|__mocks__)\/|\.(test|spec|bench)\.[cm]?[jt]sx?$/;
const BUILD_CONFIG_RE = /^tsdown\.config\.[cm]?[jt]s$/;
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;
const BUMP_RE = /^\s*['"]?([^'":]+?)['"]?\s*:\s*(major|minor|patch)\s*$/;
const TRAILER_RE = /^No-changeset:\s*(.*)$/gim;
const WAIVER_RE = /^(\S+)\s+--\s+(.*\w.*)$/;

type Json = Record<string, unknown>;

/** One published package: its folder, its name, and its package.json. */
interface Pkg {
	readonly dir: string;
	readonly name: string;
	readonly json: Json;
}

/** The repository as the check reads it: the change's files, and each file's text on both sides. */
export interface Change {
	/** Every path the change adds, changes or deletes, relative to the root. */
	readonly files: readonly string[];
	/** A file's text at the base (null: not there). */
	before(file: string): string | null;
	/** A file's text now (null: deleted). */
	after(file: string): string | null;
	/** Every `package.json` under `packages/`, on either side. */
	readonly manifests: readonly string[];
	/** The messages of the commits since the base. */
	readonly messages: readonly string[];
}

const git = (root: string, args: string[]): string =>
	execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

const lines = (text: string): string[] => text.split('\n').filter(Boolean);

/** The change in the repository at `root` since it left `base`: the working tree, untracked files
 *  included, against the merge base. */
export function git_change(root: string, base: string): Change {
	const from = git(root, ['merge-base', base, 'HEAD']).trim();
	const files = new Set([
		...lines(git(root, ['diff', '--name-only', '--no-renames', from])),
		...lines(git(root, ['ls-files', '--others', '--exclude-standard']))
	]);
	const tracked_then = new Set(lines(git(root, ['ls-tree', '-r', '--name-only', from])));
	const manifest = (f: string) => /^packages\/.+\/package\.json$/.test(f);
	const now = lines(git(root, ['ls-files', '--cached', '--others', '--exclude-standard']));
	return {
		files: [...files].sort(),
		before: (file) => (tracked_then.has(file) ? git(root, ['show', `${from}:${file}`]) : null),
		after: (file) => {
			const at = path.join(root, file);
			return existsSync(at) ? readFileSync(at, 'utf8') : null;
		},
		manifests: [...new Set([...tracked_then, ...now].filter(manifest))].sort(),
		messages: git(root, ['log', '--format=%B%x00', `${from}..HEAD`]).split('\0')
	};
}

const parse_json = (text: string | null): Json | null => (text === null ? null : JSON.parse(text));

/** The published packages, by folder: a package.json under `packages/` with no `private: true`. */
function published(change: Change): Pkg[] {
	const out: Pkg[] = [];
	for (const manifest of change.manifests) {
		const json = parse_json(change.after(manifest)) ?? parse_json(change.before(manifest));
		if (!json || json.private === true || typeof json.name !== 'string') continue;
		out.push({ dir: path.posix.dirname(manifest), name: json.name, json });
	}
	return out.sort((a, b) => b.dir.length - a.dir.length);
}

/** Why `file` (inside `pkg`) changes what the package ships, or null when it does not. */
function ships(pkg: Pkg, file: string, change: Change): string | null {
	const rel = file.slice(pkg.dir.length + 1);
	if (TEST_FILE_RE.test(rel)) return null;
	if (rel === 'package.json') {
		const strip = (json: Json | null) =>
			json && JSON.stringify(Object.entries(json).filter(([k]) => !UNSHIPPED_FIELDS.has(k)));
		const [was, is] = [parse_json(change.before(file)), parse_json(change.after(file))];
		return strip(was) === strip(is) ? null : `${file} (a field an install reads)`;
	}
	if (rel.startsWith('src/') || BUILD_CONFIG_RE.test(rel)) return file;
	const entries = Array.isArray(pkg.json.files) ? (pkg.json.files as string[]) : [];
	for (const entry of entries) {
		const clean = entry.replace(/^\.\//, '').replace(/\/$/, '');
		if (DOC_FILES.has(clean)) continue;
		if (rel === clean || rel.startsWith(`${clean}/`)) return file;
	}
	return null;
}

/** Each catalog's entries in a pnpm-workspace.yaml text: `''` is the default catalog. */
function catalogs(text: string | null): Map<string, Json> {
	const out = new Map<string, Json>();
	if (text === null) return out;
	const doc = (parse_yaml(text) ?? {}) as { catalog?: Json; catalogs?: Record<string, Json> };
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

/** The packages the change's changesets name: each `.changeset/*.md` it adds or edits. */
function named(change: Change): Set<string> {
	const out = new Set<string>();
	for (const file of change.files) {
		if (!/^\.changeset\/[^/]+\.md$/.test(file) || file === '.changeset/README.md') continue;
		const front = FRONTMATTER_RE.exec(change.after(file) ?? '')?.[1] ?? '';
		for (const line of front.split('\n')) {
			const m = BUMP_RE.exec(line);
			if (m) out.add(m[1].trim());
		}
	}
	return out;
}

/** The packages the commits waive (`No-changeset: <package> -- <reason>`), and each malformed
 *  trailer. */
function waivers(change: Change): { waived: Set<string>; problems: string[] } {
	const waived = new Set<string>();
	const problems: string[] = [];
	for (const message of change.messages)
		for (const [, value] of message.matchAll(TRAILER_RE)) {
			const m = WAIVER_RE.exec(value.trim());
			if (m) waived.add(m[1]);
			else
				problems.push(
					`commit trailer \`No-changeset: ${value.trim()}\` names no package and reason: write \`No-changeset: <package> -- <reason>\``
				);
		}
	return { waived, problems };
}

/** Every package the change ships to users without a changeset naming it, with the files that
 *  make it ship, and every malformed waiver. Empty: the change may land. */
export function changeset_problems(change: Change): string[] {
	const pkgs = published(change);
	const touched = new Map<string, string[]>();
	const add = (name: string, why: string) => {
		const list = touched.get(name) ?? [];
		list.push(why);
		touched.set(name, list);
	};
	for (const file of change.files) {
		const pkg = pkgs.find((p) => file.startsWith(`${p.dir}/`));
		const why = pkg && ships(pkg, file, change);
		if (pkg && why) add(pkg.name, why);
	}
	for (const [name, why] of catalog_moves(pkgs, change)) add(name, why);
	const names = named(change);
	const { waived, problems } = waivers(change);
	for (const [name, whys] of [...touched].sort(([a], [b]) => a.localeCompare(b))) {
		if (names.has(name) || waived.has(name)) continue;
		const more = whys.length > 5 ? `, and ${whys.length - 5} more` : '';
		const shown = `${whys.slice(0, 5).join(', ')}${more}`;
		problems.push(`${name} ships a change (${shown}) and no changeset names it`);
	}
	return problems;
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
	const problems = changeset_problems(git_change(ROOT, found.base));
	for (const p of problems) console.error(p);
	if (problems.length > 0) {
		console.error(
			`\n${RULE} Add one with \`pnpm changeset\` (pick the package, write one plain sentence for users). A change users cannot see says so in a commit trailer: \`No-changeset: <package> -- <reason>\`.`
		);
		process.exit(1);
	}
	console.log(`every package this change ships to users has a changeset (against ${found.base})`);
}
