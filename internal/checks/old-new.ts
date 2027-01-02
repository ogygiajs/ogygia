// THE OLD-AGAINST-NEW CHECK: a change that should not alter what an app gets is proved byte-identical
// against its base (CONTRIBUTING.md "Verifying a change"). The base and then this checkout (its
// files as they are now, uncommitted ones included) are put, one after the other, in one worktree
// (.oldnew/tree), installed and built there the same way, so no path differs between them. For every
// fixture app below it compares:
//   - Kit's whole output (`client`, `server`, `prerendered`), file by file;
//   - every module after every transform of the build (Svelte's, the compiler's, barrels'), recorded by
//     old-new-vite.config.ts: the compiler's output over each app's every file;
//   - every page and endpoint the built app serves (its parameterless routes, then every root path its
//     pages name), status, headers and body, from `vite preview`, each asked twice.
// Both build and serve with the same secret, in UTC, on a frozen wall clock and a seeded Math.random
// (old-new-preload.ts), so a timestamp is the same in both. What is rewritten before comparing, and why: old-new-snapshot.ts.
// A route either side answers two ways is listed as skipped, never compared silently.
//
//   node internal/checks/old-new.ts                       base: the merge-base with origin/main
//   node internal/checks/old-new.ts --base <ref>          another base
//   node internal/checks/old-new.ts --new <ref>           a commit instead of this checkout
//   node internal/checks/old-new.ts --apps palaestra,one-island
//   node internal/checks/old-new.ts --rebase              capture the base again (else reused by sha)
//   node internal/checks/old-new.ts --noise               this checkout against itself, built twice
//
// The base's capture is kept at .oldnew/snapshots/<sha>-<platform and check hash>/, so the next run only
// builds this checkout. Exit 1 on any difference; the report is .oldnew/report.txt.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	cpSync,
	existsSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { createServer } from 'node:net';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
	as_text,
	Blobs,
	build_key_of,
	compare,
	first_difference,
	links_in,
	library_code,
	normalize_headers,
	normalize_text,
	route_detail,
	shared_keys,
	static_routes,
	type AppShot,
	type BuildFacts,
	type RouteShot,
	type Shot
} from './old-new-snapshot.ts';

const REPO = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
const OUT = join(REPO, '.oldnew');
/** Both trees build here, one after the other: at one path, nothing that holds a path differs. */
const TREE = join(OUT, 'tree');
const PRELOAD = join(REPO, 'internal/checks/old-new-preload.ts');
const VITE_CONFIG = join(REPO, 'internal/checks/old-new-vite.config.ts');
const SECRET = 'old-new-check-secret-0123456789abcdef';
/** A guard against a crawl that never ends; the fixture apps stay well under it. */
const MAX_URLS = 20_000;
const REQUEST_TIMEOUT_MS = 20_000;

/** The fixture apps that build today and opt into nothing new. `env`: what the app's own e2e serves
 *  it with. */
const APPS: Array<{ dir: string; env?: Record<string, string>; only_by_name?: string }> = [
	{ dir: 'apps/palaestra', env: { PUBLIC_OG_REGION: 'served-region' } },
	{ dir: 'apps/one-island' },
	{ dir: 'apps/plain-islands' },
	{ dir: 'apps/routerless' },
	{ dir: 'apps/pure-csr' },
	{ dir: 'apps/cms-playground' },
	{
		dir: 'apps/svelte-dev',
		only_by_name:
			'its build takes 2 to 20 minutes, and on Linux it can stop with server_features_late on the base as well'
	},
	{ dir: 'packages/rewrite/e2e/app' }
];
/** Packages the 0.20 work replaces outright: an app that depends on one is not an app that opts into
 *  nothing (apps/docs and apps/sim-gen use flags and postrender, apps/sim-gen-peer federation). */
const REPLACED = ['@ogygia/flags', '@ogygia/postrender', '@ogygia/federation'];

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const option = (name: string) => {
	const i = argv.indexOf(`--${name}`);
	return i >= 0 ? argv[i + 1] : undefined;
};

function run(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv }): string {
	const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, ...opts });
	if (res.status !== 0) {
		const out = `${String(res.stdout ?? '')}${String(res.stderr ?? '')}`;
		throw new Error(
			`${cmd} ${args.join(' ')} failed in ${opts.cwd} (exit ${res.status}):\n${out.slice(-4000)}`
		);
	}
	return String(res.stdout ?? '').trim();
}

const git = (...args: string[]) => run('git', args, { cwd: REPO });

function walk(dir: string, base = dir): string[] {
	if (!existsSync(dir)) return [];
	const out: string[] = [];
	for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
		a.name.localeCompare(b.name)
	)) {
		const full = join(dir, e.name);
		if (e.isDirectory()) out.push(...walk(full, base));
		else if (e.isFile()) out.push(relative(base, full));
	}
	return out;
}

function route_dirs(routes: string): string[] {
	const out: string[] = [];
	const visit = (dir: string) => {
		const entries = readdirSync(dir, { withFileTypes: true });
		if (entries.some((e) => e.isFile() && /^\+(page|server)\b/.test(e.name)))
			out.push(relative(routes, dir));
		for (const e of entries) if (e.isDirectory()) visit(join(dir, e.name));
	};
	if (existsSync(routes)) visit(routes);
	return out;
}

function check_opts_in_nothing(root: string, dir: string): void {
	const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as Record<
		string,
		Record<string, string> | undefined
	>;
	const deps = { ...pkg.dependencies, ...pkg.devDependencies };
	const uses = REPLACED.filter((name) => name in deps);
	if (uses.length)
		throw new Error(
			`${dir} depends on ${uses.join(', ')}: it opts into what 0.20 replaces, so old against new cannot hold for it. Take it out of APPS in internal/checks/old-new.ts and list it with the excluded apps.`
		);
}

/** The env a build and its server run with: the same in both trees, nothing inherited that steers ogygia. */
function app_env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [k, v] of Object.entries(process.env))
		if (!/^(OGYGIA_|VITE_|PUBLIC_|NODE_OPTIONS$|CI$)/.test(k)) env[k] = v;
	return {
		...env,
		TZ: 'UTC',
		NODE_OPTIONS: `--import=${PRELOAD}`,
		OGYGIA_SECRET: SECRET,
		OGYGIA_E2E_OUT_DIR: '.svelte-kit/oldnew',
		...extra
	};
}

function free_port(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = createServer();
		srv.once('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const addr = srv.address();
			srv.close(() =>
				typeof addr === 'object' && addr ? resolve(addr.port) : reject(new Error('no port'))
			);
		});
	});
}

/** A served build: where it answers, what it differs in, Kit's body hash (its etags), its blobs. */
interface Site {
	origin: string;
	build: BuildFacts;
	kit_hash: (body: string | Uint8Array) => string;
	blobs: Blobs;
}

/** One answer. A 429 is the crawl's own pace, not the app's answer (the islands endpoint renders 60
 *  a minute per address by default, and every request here comes from one): wait out its
 *  `retry-after` and ask again. */
async function ask(site: Site, path: string): Promise<Omit<RouteShot, 'stable'>> {
	for (let tries = 1; ; tries++) {
		const answer = await ask_once(site, path);
		const wait = Number(answer.headers['retry-after']);
		if (answer.status !== 429 || !(wait > 0) || tries === 3) return answer;
		await new Promise((r) => setTimeout(r, wait * 1000 + 500));
	}
}

async function ask_once(site: Site, path: string): Promise<Omit<RouteShot, 'stable'>> {
	const { build, blobs } = site;
	const url = `${site.origin}${path}`;
	try {
		const res = await fetch(url, {
			redirect: 'manual',
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			headers: {
				accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
				'user-agent': 'ogygia-old-new'
			}
		});
		const bytes = new Uint8Array(await res.arrayBuffer());
		const text = as_text(bytes);
		const headers = [...res.headers.entries()].filter(([k]) => k !== 'set-cookie');
		for (const c of res.headers.getSetCookie()) headers.push(['set-cookie', c]);
		return {
			status: res.status,
			headers: normalize_headers(headers, build, site.kit_hash(text ?? bytes)),
			body: blobs.put(text === null ? bytes : normalize_text(text, build))
		};
	} catch (e) {
		const why = e instanceof Error ? e.name : 'error';
		return { status: 0, headers: {}, body: blobs.put(''), error: why };
	}
}

async function crawl(site: Site, seeds: string[]) {
	const { blobs } = site;
	const routes: Record<string, RouteShot> = {};
	const queue = [...seeds];
	const queued = new Set(queue);
	while (queue.length && Object.keys(routes).length < MAX_URLS) {
		const path = queue.shift()!;
		const a = await ask(site, path);
		const b = await ask(site, path);
		const parting = route_detail(a, b, ['first', 'second']);
		routes[path] = {
			...a,
			stable: parting === null,
			...(parting === null
				? {}
				: {
						second: b,
						unstable_at:
							parting === 'body differs'
								? `body ${first_difference(blobs.get(a.body), blobs.get(b.body))}`
								: parting
					})
		};
		// a page's links, not an error page's: a 404 under a made-up path links on from it forever
		const page = a.status >= 200 && a.status < 300 && /html/.test(a.headers['content-type'] ?? '');
		const next = page ? links_in(blobs.get(a.body)) : [];
		const location = a.headers.location;
		if (location?.startsWith('/') && !location.startsWith('//')) next.push(location);
		for (const link of next)
			if (!queued.has(link)) {
				queued.add(link);
				queue.push(link);
			}
	}
	if (queue.length) {
		const by_prefix = new Map<string, number>();
		for (const p of queue) {
			const prefix = p.split(/[?#]/)[0].split('/').slice(0, 3).join('/');
			by_prefix.set(prefix, (by_prefix.get(prefix) ?? 0) + 1);
		}
		const top = [...by_prefix].sort((x, y) => y[1] - x[1]).slice(0, 5);
		console.log(`    crawl capped; left unasked: ${top.map(([p, n]) => `${p} ×${n}`).join(', ')}`);
	}
	return { routes, capped: queue.length > 0 };
}

async function serve(app_dir: string, env: NodeJS.ProcessEnv, port: number) {
	const child = spawn(
		process.execPath,
		[
			'node_modules/vite/bin/vite.js',
			'preview',
			'--config',
			VITE_CONFIG,
			'--configLoader',
			'native',
			'--host',
			'127.0.0.1',
			'--port',
			String(port),
			'--strictPort'
		],
		{ cwd: app_dir, env, stdio: ['ignore', 'pipe', 'pipe'] }
	);
	let log = '';
	child.stdout.on('data', (d: Buffer) => (log += d.toString()));
	child.stderr.on('data', (d: Buffer) => (log += d.toString()));
	const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
	const origin = `http://127.0.0.1:${port}`;
	const deadline = performance.now() + 60_000;
	for (;;) {
		if (child.exitCode !== null)
			throw new Error(`vite preview exited in ${app_dir}:\n${log.slice(-3000)}`);
		if (performance.now() > deadline) {
			child.kill('SIGKILL');
			throw new Error(`vite preview never answered in ${app_dir}:\n${log.slice(-3000)}`);
		}
		const up = await fetch(origin, { signal: AbortSignal.timeout(2000), redirect: 'manual' }).then(
			() => true,
			() => false // not listening yet: ask again
		);
		if (up) break;
		await new Promise((r) => setTimeout(r, 250));
	}
	return {
		origin,
		log: () => log,
		async close() {
			child.kill('SIGTERM');
			const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
			await exited;
			clearTimeout(timer);
		}
	};
}

/** Build one app of the tree at `root` and capture everything it outputs and serves. */
async function capture_app(
	root: string,
	app: (typeof APPS)[number],
	blobs: Blobs,
	scratch: string
): Promise<AppShot> {
	const app_dir = join(root, app.dir);
	check_opts_in_nothing(root, app.dir);
	for (const d of ['.svelte-kit/oldnew', '.svelte-kit/output', 'node_modules/.ogygia'])
		rmSync(join(app_dir, d), { recursive: true, force: true });
	const sync_env = app_env(app.env);
	delete sync_env.OGYGIA_E2E_OUT_DIR; // the app's tsconfig extends .svelte-kit's, wherever it builds
	run(process.execPath, ['node_modules/@sveltejs/kit/svelte-kit.js', 'sync'], {
		cwd: app_dir,
		env: sync_env
	});

	const record = join(scratch, `${app.dir.replaceAll('/', '_')}.modules.jsonl`);
	rmSync(record, { force: true });
	const config = ['vite.config.ts', 'vite.config.js'].map((f) => join(app_dir, f)).find(existsSync);
	if (!config) throw new Error(`${app.dir} has no vite.config.ts or vite.config.js`);
	const env = app_env({ ...app.env, OGYGIA_OLDNEW_APP_CONFIG: config });
	const t0 = performance.now();
	run(
		process.execPath,
		['node_modules/vite/bin/vite.js', 'build', '--config', VITE_CONFIG, '--configLoader', 'native'],
		{
			cwd: app_dir,
			env: { ...env, OGYGIA_OLDNEW_RECORD: record }
		}
	);
	const kit_out = ['.svelte-kit/oldnew', '.svelte-kit']
		.map((d) => join(app_dir, d))
		.find((d) => existsSync(join(d, 'output')));
	if (!kit_out)
		throw new Error(`${app.dir} built, but no Kit output is in .svelte-kit/oldnew or .svelte-kit`);
	const handoff = join(kit_out, 'og-server-handoff.json');
	if (!existsSync(handoff))
		throw new Error(
			`${app.dir}: no og-server-handoff.json beside the output, so its build key cannot be told from its content`
		);
	const build: BuildFacts = { build_key: build_key_of(readFileSync(handoff, 'utf8')) };

	const files: Record<string, string> = {};
	for (const rel of walk(join(kit_out, 'output'))) {
		const bytes = readFileSync(join(kit_out, 'output', rel));
		const text = as_text(bytes);
		files[rel] = blobs.put(text === null ? bytes : normalize_text(text, build));
	}

	const per_module = new Map<string, Set<string>>();
	for (const line of readFileSync(record, 'utf8').split('\n')) {
		if (!line) continue;
		const m = JSON.parse(line) as { env: string; id: string; code: string };
		const key = `${m.env} ${normalize_text(m.id, build)}`;
		const set = per_module.get(key) ?? new Set();
		set.add(blobs.put(normalize_text(m.code, build)));
		per_module.set(key, set);
	}
	rmSync(record, { force: true });
	const modules = Object.fromEntries(
		[...per_module]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([k, s]) => [k, [...s].sort().join(',')])
	);
	const built_s = ((performance.now() - t0) / 1000).toFixed(0);

	// Kit's own body hash, from the app's Kit: a page's etag is it (old-new-snapshot.ts)
	const kit = join(app_dir, 'node_modules/@sveltejs/kit/src/utils/hash.js');
	const { hash: kit_hash } = (await import(pathToFileURL(realpathSync(kit)).href)) as {
		hash: (body: string | Uint8Array) => string;
	};
	const server = await serve(app_dir, env, await free_port());
	let crawled;
	try {
		const site = {
			origin: server.origin,
			build: { ...build, host: server.origin.replace(/^http:\/\//, '') },
			kit_hash,
			blobs
		};
		crawled = await crawl(site, static_routes(route_dirs(join(app_dir, 'src/routes'))));
	} finally {
		await server.close();
	}
	const routes = Object.values(crawled.routes);
	console.log(
		`  ${app.dir}: built in ${built_s}s, ${Object.keys(files).length} files, ${per_module.size} modules, ${routes.length} routes (${routes.filter((r) => !r.stable).length} answered two ways)${crawled.capped ? `, crawl capped at ${MAX_URLS}` : ''}`
	);
	return {
		build_key: createHash('sha256').update(build.build_key).digest('hex'),
		files,
		modules,
		routes: crawled.routes,
		capped: crawled.capped
	};
}

async function capture(label: string, ref: string, apps: typeof APPS, dir: string): Promise<Shot> {
	console.log(`\x1b[1m▸ ${label}\x1b[0m (${ref}) at ${TREE}`);
	run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], {
		cwd: TREE,
		env: { ...process.env, CI: '1' }
	});
	run('pnpm', ['build:lib'], { cwd: TREE, env: { ...process.env, TURBO_UI: 'false' } });
	rmSync(dir, { recursive: true, force: true });
	const blobs = new Blobs(join(dir, 'blobs'));
	const shot: Shot = { tree: { ref, dirty: false }, apps: {} };
	for (const app of apps) shot.apps[app.dir] = await capture_app(TREE, app, blobs, dir);
	writeFileSync(join(dir, 'shot.json'), JSON.stringify(shot));
	return shot;
}

/** Put `sha` in the build folder; with `overlay`, then this checkout's files as they are now
 *  (changed, added and deleted, untracked included, ignored left out). */
function prepare_tree(sha: string, overlay: boolean): void {
	// a worktree whose repository no longer knows it (the checkout was cloned again) is made anew
	const known =
		existsSync(join(TREE, '.git')) &&
		spawnSync('git', ['rev-parse', '--git-dir'], { cwd: TREE, stdio: 'ignore' }).status === 0;
	if (known) {
		run('git', ['checkout', '--detach', '--force', sha], { cwd: TREE });
		run('git', ['clean', '-fdq'], { cwd: TREE });
	} else {
		rmSync(TREE, { recursive: true, force: true });
		git('worktree', 'prune');
		git('worktree', 'add', '--detach', '--force', TREE, sha);
	}
	if (!overlay) return;
	const list = (cwd: string, ...args: string[]) =>
		run('git', ['ls-files', '-z', ...args], { cwd })
			.split('\0')
			.filter(Boolean);
	const here = new Set(list(REPO, '--cached', '--others', '--exclude-standard'));
	for (const rel of list(TREE)) if (!here.has(rel)) rmSync(join(TREE, rel), { force: true });
	for (const rel of here) {
		const from = join(REPO, rel);
		if (!existsSync(from)) rmSync(join(TREE, rel), { force: true }); // deleted here, not yet staged
		else cpSync(from, join(TREE, rel), { force: true, verbatimSymlinks: true });
	}
}

function report(
	base: Shot,
	next: Shot,
	base_blobs: Blobs,
	next_blobs: Blobs,
	seconds: number
): boolean {
	const { differences, skipped, varying, counts } = compare(base, next, {
		base: (sha) => base_blobs.get(sha),
		next: (sha) => next_blobs.get(sha)
	});
	const lines = [
		`old against new: base ${base.tree.ref}, new ${next.tree.ref}${next.tree.dirty ? ' + working tree' : ''}`,
		`compared ${Object.keys(next.apps).length} apps: ${counts.files} output files, ${counts.modules} transformed modules, ${counts.routes} routes (${varying.length} past tokens that vary per request, ${skipped.length} skipped), in ${seconds.toFixed(0)}s`
	];
	for (const v of varying)
		lines.push(`masked ${v.app} ${v.url}: ${v.tokens} tokens that changed between two asks`);
	for (const [app, shot] of Object.entries(next.apps))
		if (shot.capped) lines.push(`note: ${app}'s crawl stopped at ${MAX_URLS} urls`);
	for (const s of skipped) lines.push(`skipped ${s.app} ${s.url}: ${s.why}`);
	// The libraries' own code is not the app's output: a module of a package's dist/ changes when the
	// package gains code, and so does the server chunk that bundles it. What an app ships and serves
	// (client and prerendered files, every response, the transform of its own modules) must not.
	const library = differences.filter(library_code);
	const output = [...shared_keys(base, next), ...differences.filter((d) => !library_code(d))];
	if (library.length)
		lines.push(
			`library code changed (not app output): ${library.length} ${library.map((d) => `${d.app} ${d.kind} ${d.key.replace(/^.*\/packages\//, 'packages/')}`).join('; ')}`
		);
	if (!output.length) lines.push('IDENTICAL');
	else {
		lines.push(`${output.length} DIFFERENCES`);
		for (const d of output) {
			lines.push(`- ${d.app} ${d.kind} ${d.key}: ${d.detail}`);
			if (d.excerpt) lines.push(`  ${d.excerpt.replaceAll('\n', '\n  ')}`);
			else if (d.base && d.next && d.base !== d.next)
				lines.push(
					`  ${first_difference(base_blobs.get(d.base.split(',')[0]), next_blobs.get(d.next.split(',')[0])).replaceAll('\n', '\n  ')}`
				);
		}
	}
	const text = `${lines.join('\n')}\n`;
	writeFileSync(join(OUT, 'report.txt'), text);
	console.log(
		text.length > 20_000 ? `${text.slice(0, 20_000)}\n… (the rest: .oldnew/report.txt)` : text
	);
	return output.length === 0;
}

const t0 = performance.now();
const wanted = option('apps')?.split(',');
const apps = wanted
	? APPS.filter((a) => wanted.some((w) => a.dir === w || a.dir.endsWith(`/${w}`)))
	: APPS.filter((a) => !a.only_by_name);
for (const a of APPS)
	if (a.only_by_name && !apps.includes(a))
		console.log(`▸ ${a.dir} left out (--apps ${a.dir} takes it): ${a.only_by_name}`);
if (wanted && apps.length !== wanted.length)
	throw new Error(`--apps: known apps are ${APPS.map((a) => a.dir).join(', ')}`);
const head = git('rev-parse', 'HEAD');
const dirty = git('status', '--porcelain') !== '';

let base_shot: Shot;
let base_blobs: Blobs;
if (flag('noise')) {
	prepare_tree(head, true);
	base_shot = await capture('this checkout, first build', head, apps, join(OUT, 'snapshots/noise'));
	base_blobs = new Blobs(join(OUT, 'snapshots/noise/blobs'));
} else {
	const sha = git('rev-parse', option('base') ?? git('merge-base', 'HEAD', 'origin/main'));
	// keyed by the platform and the check's own files too: a capture made on another OS, or by another
	// version of the check, is not reused
	const tool = createHash('sha256').update(`${process.platform}-${process.arch}`);
	for (const f of [
		'old-new.ts',
		'old-new-snapshot.ts',
		'old-new-preload.ts',
		'old-new-vite.config.ts'
	])
		tool.update(readFileSync(join(REPO, 'internal/checks', f)));
	const dir = join(OUT, 'snapshots', `${sha}-${tool.digest('hex').slice(0, 12)}`);
	const kept = join(dir, 'shot.json');
	const reuse =
		!flag('rebase') &&
		existsSync(kept) &&
		apps.every((a) => a.dir in (JSON.parse(readFileSync(kept, 'utf8')) as Shot).apps);
	if (reuse) {
		console.log(`▸ base ${sha}: the capture from ${statSync(kept).mtime.toISOString()}`);
		base_shot = JSON.parse(readFileSync(kept, 'utf8')) as Shot;
		base_shot.apps = Object.fromEntries(
			Object.entries(base_shot.apps).filter(([k]) => apps.some((a) => a.dir === k))
		);
	} else {
		prepare_tree(sha, false);
		base_shot = await capture('base', sha, apps, dir);
	}
	base_blobs = new Blobs(join(dir, 'blobs'));
}
const next_dir = join(OUT, 'snapshots/new');
const next_ref = option('new');
const next_sha = next_ref ? git('rev-parse', next_ref) : head;
prepare_tree(next_sha, !next_ref);
const next_shot = await capture(next_ref ? 'new' : 'this checkout', next_sha, apps, next_dir);
next_shot.tree.dirty = !next_ref && dirty;
writeFileSync(join(next_dir, 'shot.json'), JSON.stringify(next_shot));
const same = report(
	base_shot,
	next_shot,
	base_blobs,
	new Blobs(join(next_dir, 'blobs')),
	(performance.now() - t0) / 1000
);
process.exit(same ? 0 : 1);
