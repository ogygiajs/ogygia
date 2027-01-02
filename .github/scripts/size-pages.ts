import type { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { parse } from 'yaml';

/** A page of a real app the size gate loads (apps/palaestra/e2e/bundle-size.ts). */
export type SizePage = {
	name: string;
	blurb: string;
	/** The app's directory, from the repo root. */
	app: string;
	path: string;
	/** How many regions the page holds, every one awake once it is measured (at least one). */
	regions: number;
	/** The most its JS may weigh, brotli bytes. */
	budget: number;
	/** Env for its app's build: one app built another way is another page. */
	build_env?: Readonly<Record<string, string>>;
	/** A page whose JS it must load byte for byte: the proof that what its build adds ships nothing. */
	same_as?: string;
};

/**
 * The size gate's pages: every JS a production build's page loads in Chromium until its regions are
 * awake, each response and inline script brotli on its own (Svelte, the app's code and every lazy
 * chunk included). `budget` is kept a little over the measured weight, above the build's run-to-run
 * wobble (#2660): a cut lowers it. The gate, the CI planner and the size job all read this list.
 */
/** The exit code of apps/palaestra/e2e/bundle-size.ts `--compare` when the only failure is growth
 *  over the base branch: the one failure a `Size baseline: <why>` line in the PR body waives. Any
 *  other failure (a budget, a program in the wrong boot, a crash) exits another way. */
export const GREW_OVER_BASE = 3;

export const PAGES: readonly SizePage[] = [
	{
		name: 'One island',
		blurb: "a csr=false page, one wake: 'load' island, router off (apps/one-island)",
		app: 'apps/one-island',
		path: '/',
		regions: 1,
		budget: 47_400
	},
	{
		name: 'Devtools off',
		blurb:
			'One island built with devtools({ dock: false, profiler: false }) listed: it must ship nothing (#2619)',
		app: 'apps/one-island',
		path: '/',
		regions: 1,
		budget: 47_400,
		build_env: { OGYGIA_SIZE_DEVTOOLS: 'off' },
		same_as: 'One island'
	}
];

/** What a measured page loaded: its JS files, their brotli bytes, and a hash of their contents. */
export type PageWeight = { files: number; brotli: number; hash: string };

/** Each page that must weigh what another page weighs (`same_as`) and does not, said. */
export function twin_faults(
	pages: readonly SizePage[],
	measured: ReadonlyMap<string, PageWeight>
): string[] {
	const out: string[] = [];
	for (const p of pages) {
		if (p.same_as === undefined) continue;
		const own = measured.get(p.name);
		const twin = measured.get(p.same_as);
		if (!own || !twin) {
			out.push(`${p.name}: it and ${p.same_as} must both be measured`);
			continue;
		}
		if (own.hash !== twin.hash)
			out.push(
				`${p.name}: loads ${own.files} JS files, ${own.brotli} B brotli; ${p.same_as} loads ${twin.files}, ${twin.brotli} B, and not the same bytes: what its build adds ships code`
			);
	}
	return out;
}

/** The pages whose app is in the checkout at `root`. On the PR's own checkout a missing app stops
 *  the gate; on another (`base`: the PR's base, measured with `--core`) it is left out. */
export function page_apps(root: string, base: boolean): SizePage[] {
	const out: SizePage[] = [];
	for (const p of PAGES) {
		if (existsSync(join(root, p.app, 'package.json'))) out.push(p);
		else if (!base) throw new Error(`size-pages: ${p.app} is not in ${root}`);
	}
	return out;
}

/** What the CI plan builds for the size job: each page app's package in the PR's checkout, and the
 *  apps missing from it. A missing app plans the size job, which fails naming it
 *  ({@link page_apps}), never the whole plan. */
export function page_plan(root: string): { packages: string[]; missing: string[] } {
	const apps = new Set(page_apps(root, true).map((p) => p.app));
	return {
		packages: page_packages(root, true),
		missing: [...new Set(PAGES.map((p) => p.app))].filter((app) => !apps.has(app))
	};
}

/** Resolves once `url` answers OK; fails as soon as `server`, the process serving it, exits, or
 *  after 30 s. `said` is what the server printed, for the failure. */
export async function answering(
	url: string,
	server: ChildProcess,
	said: () => string
): Promise<void> {
	const exited = new Promise<string>((done) => {
		if (server.exitCode !== null || server.signalCode !== null)
			done(`code ${server.exitCode ?? server.signalCode}`);
		server.once('exit', (code, signal) =>
			done(code === null ? `signal ${signal}` : `code ${code}`)
		);
	});
	for (let tries = 0; tries < 150; tries++) {
		try {
			if ((await fetch(url)).ok) return;
			// oxlint-disable-next-line ogygia/no-silent-failures -- the server is still starting: try again
		} catch {}
		const gone = await Promise.race([
			exited,
			new Promise<null>((r) => setTimeout(() => r(null), 200))
		]);
		if (gone !== null)
			throw new Error(
				`bundle-size: ${url}: its server exited (${gone}) before it answered\n${said()}`
			);
	}
	throw new Error(`bundle-size: ${url} never answered\n${said()}`);
}

/** Each page app's package name. */
export function page_packages(root: string, base: boolean): string[] {
	const names = page_apps(root, base).map(
		(p) =>
			(JSON.parse(readFileSync(join(root, p.app, 'package.json'), 'utf8')) as { name: string }).name
	);
	return [...new Set(names)];
}

/** Turbo filters that build what each page app depends on. */
export function size_filters(root: string, base: boolean): string[] {
	return page_packages(root, base).map((name) => `--filter=${name}^...`);
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const TYPE_RE = /(?:^|[\s"'/])type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const SRC_RE = /(?:^|[\s"'/])src\s*=/i;
const JS_TYPE_RE =
	/^(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/javascript1\.[0-5]|text\/(?:jscript|livescript))$/i;

function script_type(attrs: string): string {
	const t = TYPE_RE.exec(attrs);
	return (t?.[1] ?? t?.[2] ?? t?.[3] ?? '').split(';')[0]!.trim();
}

/** The text of each inline script in `html` a browser runs as JS (the HTML spec's JavaScript MIME
 *  types, a module, or no type). */
export function inline_scripts(html: string): string[] {
	const out: string[] = [];
	for (const [, attrs, body] of html.matchAll(SCRIPT_RE)) {
		if (SRC_RE.test(attrs)) continue;
		const type = script_type(attrs);
		if (type === '' || JS_TYPE_RE.test(type)) out.push(body);
	}
	return out;
}

/** `html` without its speculation rules, so a measured load prefetches no other page. */
export function without_speculation_rules(html: string): string {
	return html.replace(SCRIPT_RE, (all, attrs: string) =>
		script_type(attrs).toLowerCase() === 'speculationrules' ? '' : all
	);
}

const CHUNK_HASH_RE = /-[A-Za-z0-9_-]{8}\.js\b/g;
const CHUNK_HASH_MASK = '00000000';

/** `code` with each 8-character chunk hash in a `name-hash.js` file name replaced by a fixed mask,
 *  so brotli measures the code and not one compression of a hash (#2559). The length stays. */
export function mask_chunk_hashes(code: string): string {
	return code.replace(CHUNK_HASH_RE, `-${CHUNK_HASH_MASK}.js`);
}

type Size = { raw: number; brotli: number };
const size = (buf: Buffer): Size => ({ raw: buf.length, brotli: brotliCompressSync(buf).length });

/** A page's JS weight: each response body, and each inline script of its HTML, brotli on its own. */
export function page_total(
	html: string,
	bodies: readonly Buffer[]
): Size & { files: number; hash: string } {
	if (html === '') throw new Error('size-pages: the page answered no HTML (a redirect?)');
	const all = [...bodies, ...inline_scripts(html).map((code) => Buffer.from(code))];
	const sizes = all.map(size);
	const each = all
		.map((b) => createHash('sha256').update(b).digest('hex'))
		.sort((a, b) => (a < b ? -1 : Number(a > b)));
	return {
		raw: sizes.reduce((n, x) => n + x.raw, 0),
		brotli: sizes.reduce((n, x) => n + x.brotli, 0),
		files: sizes.length,
		hash: createHash('sha256').update(each.join('\n')).digest('hex')
	};
}

const GATE = 'apps/palaestra/e2e/bundle-size.ts';
const REFERENCE_RE =
	/\bfrom\s+'(\.\.?\/[^']+)'|\bimport\s+'(\.\.?\/[^']+)'|\bimport\(\s*'(\.\.?\/[^']+)'\s*\)|new URL\('(\.\.?\/[^']+)',\s*import\.meta\.url\)/g;
/** A relative path: any string the gate names that starts with `./` or `../`. */
const RELATIVE_RE = /'(\.\.?\/[^']*)'/g;
/** A package's build, named from core's folder (`join(CORE, '../rewrite/dist/…')`). */
const DIST_RE = /(?:\.\.\/|packages\/)([a-z][a-z0-9-]*)\/dist\//g;
/** A package the gate imports by name. */
const BARE_RE = /\bfrom\s+'((?:@[^/']+\/)?[^./'][^/']*)[^']*'/g;
/** The relative paths the gate names that no rule here needs followed, each with why. */
const NOT_READ: ReadonlyMap<string, string> = new Map([
	[
		'../..',
		"the repository root from core's folder: the gate joins the page apps to it, and their builds are hashed"
	]
]);

/** The file `rel` (from the repo root) names by `to`, from the repo root. */
const named = (root: string, rel: string, to: string): string =>
	relative(root, resolve(dirname(join(root, rel)), to))
		.split(sep)
		.join('/');

/** Every file the size gate reads, from the repo root: the gate and each file it names by a relative
 *  path (an import, one for its effect, one when it runs, a `new URL(…, import.meta.url)`), followed
 *  through the scripts, packages left out (their builds are hashed on their own). */
export function size_tool_files(root: string): string[] {
	const seen = new Set<string>();
	const visit = (rel: string): void => {
		if (seen.has(rel)) return;
		const abs = join(root, rel);
		if (!existsSync(abs) || !statSync(abs).isFile()) return;
		seen.add(rel);
		if (!rel.endsWith('.ts')) return;
		for (const m of readFileSync(abs, 'utf8').matchAll(REFERENCE_RE)) {
			const next = named(
				root,
				rel,
				m.slice(1).find((x) => x !== undefined)!
			);
			if (!next.startsWith('packages/') && !next.startsWith('..')) visit(next);
		}
	};
	visit(GATE);
	return [...seen].sort();
}

/** Each relative path the size gate's files name that is neither a file it follows, nor in a
 *  package (whose build the key hashes), nor in {@link NOT_READ}: a path read some other way
 *  (`readFileSync(join(HERE, …))`), which the key would leave out. */
export function size_tool_reads(root: string): string[] {
	const out: string[] = [];
	for (const rel of size_tool_files(root).filter((f) => f.endsWith('.ts'))) {
		const text = readFileSync(join(root, rel), 'utf8');
		const followed = new Set(
			[...text.matchAll(REFERENCE_RE)].map((m) => m.slice(1).find((x) => x !== undefined)!)
		);
		for (const [, to] of text.matchAll(RELATIVE_RE)) {
			if (followed.has(to!) || NOT_READ.has(to!)) continue;
			if (
				named(root, rel, to!).startsWith('packages/') ||
				/^\.\.\/[a-z][a-z0-9-]*\/dist\//.test(to!)
			)
				continue;
			out.push(`${rel}: '${to}'`);
		}
	}
	return out;
}

/** The package name of each package whose build (`dist`) the size gate reads. */
export function size_dist_packages(root: string): string[] {
	const names = new Set<string>();
	for (const rel of size_tool_files(root).filter((f) => f.endsWith('.ts')))
		for (const [, dir] of readFileSync(join(root, rel), 'utf8').matchAll(DIST_RE)) {
			const pkg = join(root, 'packages', dir!, 'package.json');
			if (existsSync(pkg))
				names.add((JSON.parse(readFileSync(pkg, 'utf8')) as { name: string }).name);
		}
	return [...names].sort();
}

/** The version of each package from outside the workspace the size gate imports, as its file
 *  resolves it (`missing` where none is installed): a lockfile bump moves the tool itself. */
function outside_versions(root: string): string[] {
	const out = new Set<string>();
	for (const rel of size_tool_files(root).filter((f) => f.endsWith('.ts')))
		for (const [, pkg] of readFileSync(join(root, rel), 'utf8').matchAll(BARE_RE)) {
			if (pkg!.startsWith('node:')) continue;
			let found = 'missing';
			for (let dir = dirname(join(root, rel)); ; dir = dirname(dir)) {
				const manifest = join(dir, 'node_modules', pkg!, 'package.json');
				if (existsSync(manifest)) {
					const real = relative(root, realpathSync(manifest)).split(sep).join('/');
					found = real.startsWith('packages/')
						? 'workspace'
						: (JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }).version;
					break;
				}
				if (dir === root || dirname(dir) === dir) break;
			}
			if (found !== 'workspace') out.add(`${pkg}@${found}`);
		}
	return [...out].sort();
}

/** A hash of what the size job runs: every file the size gate reads, the version of each package
 *  from outside the workspace it imports, and the size job's own steps (e2e.yml `jobs.size`). */
export function size_tool_key(root: string): string {
	const hash = createHash('sha256');
	for (const f of size_tool_files(root))
		hash
			.update(`${f}\0`)
			.update(readFileSync(join(root, f)))
			.update('\0');
	for (const v of outside_versions(root)) hash.update(`${v}\0`);
	const job = (
		parse(readFileSync(join(root, '.github/workflows/e2e.yml'), 'utf8')) as {
			jobs: Record<string, unknown>;
		}
	).jobs.size;
	hash.update(JSON.stringify(job));
	return hash.digest('hex').slice(0, 16);
}

/** Each package under `packages` whose `dist` is missing or older than its source or build config;
 *  a package directory with no manifest is skipped (a base checkout from before it existed). */
export function stale_builds(root: string, packages: readonly string[]): string[] {
	const out: string[] = [];
	for (const pkg of packages) {
		const dir = join(root, pkg);
		if (!existsSync(join(dir, 'package.json'))) continue;
		const outputs = files_under(join(dir, 'dist'));
		if (outputs.length === 0) {
			out.push(`${pkg}: its dist is missing`);
			continue;
		}
		const inputs = [
			...files_under(join(dir, 'src')),
			...BUILD_INPUT_FILES.map((name) => join(dir, name)).filter((file) => existsSync(file))
		];
		const newest = inputs.reduce<string | null>(
			(best, file) =>
				best === null || statSync(file).mtimeMs > statSync(best).mtimeMs ? file : best,
			null
		);
		if (newest === null) continue;
		const oldest = outputs.reduce((best, file) =>
			statSync(file).mtimeMs < statSync(best).mtimeMs ? file : best
		);
		if (statSync(newest).mtimeMs > statSync(oldest).mtimeMs) {
			const show = (file: string) => relative(root, file).split(sep).join('/');
			out.push(`${pkg}: its dist is stale: ${show(newest)} is newer than ${show(oldest)}`);
		}
	}
	return out;
}

const BUILD_INPUT_FILES = [
	'package.json',
	'tsdown.config.ts',
	'macros.config.ts',
	'svelte.config.js'
];

function files_under(dir: string): string[] {
	const out: string[] = [];
	if (!existsSync(dir)) return out;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...files_under(path));
		else if (entry.isFile()) out.push(path);
	}
	return out;
}

/** What says a measured load was not a working page: none when it was. */
export function page_faults(load: {
	expected: number;
	regions: number;
	hydrated: number;
	failures: readonly string[];
}): string[] {
	if (load.expected < 1) throw new Error('size-pages: a page holds at least one region');
	const out = [...load.failures];
	if (load.regions !== load.expected)
		out.push(`${load.regions} regions on the page, ${load.expected} expected`);
	if (load.hydrated !== load.regions)
		out.push(`${load.regions - load.hydrated} of ${load.regions} regions never woke`);
	return out;
}

if (import.meta.main)
	console.log(size_filters(process.cwd(), process.argv.includes('--base')).join(' '));
