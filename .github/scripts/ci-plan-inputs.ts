// What the CI plan (ci-plan.ts) reads from a push before it asks turbo: kept apart so a test can ask.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';

/** The packages with a browser project (their vitest config calls `browser_runs`), by folder under
 *  packages/: the browser jobs run each of them in every engine, so a new one cannot be left to
 *  Chromium alone. */
export function browser_packages(root = process.cwd()): string[] {
	const dir = join(root, 'packages');
	return readdirSync(dir)
		.filter((p) => {
			const config = join(dir, p, 'vitest.config.ts');
			return existsSync(config) && readFileSync(config, 'utf8').includes('browser_runs');
		})
		.sort();
}

/** The flags of the root `check` script's `turbo run check`, read from the root package.json: the
 *  plan asks turbo about the very tasks the check job runs, never a copy of their filters. */
export function check_args(root = process.cwd()): string[] {
	const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
		scripts?: Record<string, string>;
	};
	const script = pkg.scripts?.check ?? '';
	if (/['"`$&;|<>\\]/.test(script))
		throw new Error(
			`the root check script is not plain words (a quote, $, &&, ;, | or a redirect), so its flags cannot be read by splitting it: ${script}`
		);
	const [turbo, run, task, ...args] = script.trim().split(/\s+/);
	if (turbo !== 'turbo' || run !== 'run' || task !== 'check')
		throw new Error(`the root check script is not \`turbo run check ...\`: ${script}`);
	return args;
}

/** Every file some turbo task hashes, by its path from the repository root: turbo's global inputs
 *  and each task's inputs (every task turbo.json names, in every package that runs it), from turbo's
 *  own dry run, so a `$TURBO_ROOT$` input or a package's README counts without a list kept by hand. */
export function turbo_inputs(root = process.cwd()): Set<string> {
	const tasks = Object.keys(
		(JSON.parse(readFileSync(join(root, 'turbo.json'), 'utf8')) as { tasks: object }).tasks
	);
	const plan = JSON.parse(
		execFileSync('pnpm', ['exec', 'turbo', 'run', ...tasks, '--dry=json'], {
			cwd: root,
			encoding: 'utf8',
			maxBuffer: 1 << 28,
			stdio: ['ignore', 'pipe', 'inherit']
		})
	) as {
		globalCacheInputs?: { files?: Record<string, string> };
		tasks?: { directory: string; command?: string; inputs?: Record<string, string> }[];
	};
	const files = new Set(Object.keys(plan.globalCacheInputs?.files ?? {}));
	for (const task of plan.tasks ?? [])
		if (task.command !== '<NONEXISTENT>')
			for (const f of Object.keys(task.inputs ?? {})) files.add(normalize(join(task.directory, f)));
	return files;
}

/** The top-level entries the check job's own steps read that turbo's check tasks do not hash: every
 *  entry of `git ls-tree HEAD` but the packages and apps (their check tasks' hashes cover them) and
 *  what only the lint job reads (the changesets, the lint and format config, inert files such as the
 *  root Markdown). `internal/` stays: the simulator's and the formal models' steps read it (#1531). */
export function check_root_inputs(ls_tree: string[], inputs: ReadonlySet<string>): string[] {
	return ls_tree.filter((l) => {
		const name = l.slice(l.indexOf('\t') + 1);
		return (
			l !== '' &&
			!/^(packages|apps|\.changeset|\.oxlintrc\.json|\.oxfmtrc\.json)$/.test(name) &&
			!inert(name, inputs)
		);
	});
}

/** What check's remembered pass is keyed by: the runner the check job runs on (a pass on one runner
 *  never skips the job on another), the root entries its own steps read, and its turbo tasks. */
export function check_hash_parts(
	runner: string,
	root_tree: readonly string[],
	checks: readonly { taskId: string; hash: string }[]
): string[] {
	return [`runner ${runner}`, ...root_tree, ...checks.map((t) => `${t.taskId}:${t.hash}`)];
}

/** How much a push runs: `'lint'` (the lint job alone, which runs on every push anyway),
 *  `'affected'` (what turbo says the change reaches, cache hits left out) or `'everything'` (every
 *  job, cache hits included). */
export type PlanScope = 'lint' | 'affected' | 'everything';

/** A file the test graph itself reads that turbo does not hash as a task input: the workflows that
 *  run the tests, the CI scripts, turbo's own config. A change to one changes how every job runs,
 *  so only running every job exercises it (#1926). */
function graph_input(f: string): boolean {
	return (
		f === '.github/workflows/e2e.yml' ||
		f === '.github/workflows/e2e-slice.yml' ||
		f.startsWith('.github/scripts/') ||
		f === 'turbo.json'
	);
}

/** A file whose change needs no test run: no turbo task reads it (`inputs`, turbo_inputs), and it is
 *  a changeset, Markdown outside the docs site, the licence, or a workflow other than the ones that
 *  run the tests. */
function inert(f: string, inputs: ReadonlySet<string>): boolean {
	if (inputs.has(f)) return false;
	return (
		f.startsWith('.changeset/') ||
		(f.endsWith('.md') && !f.startsWith('apps/docs/')) ||
		f === 'LICENSE' ||
		(f.startsWith('.github/') && !graph_input(f))
	);
}

/** What a pull request changing `changed` needs before turbo is asked: `'everything'` when it
 *  touches the test graph itself, `'lint'` (the lint job alone, which reads every file) when every
 *  file is inert, else `'affected'`. */
export function cheap_plan(changed: string[], inputs: ReadonlySet<string>): PlanScope {
	if (changed.some(graph_input)) return 'everything';
	return changed.every((f) => inert(f, inputs)) ? 'lint' : 'affected';
}

/** The tasks of turbo's plan a job runs: on `'everything'` all of them, a cache hit too (its
 *  result was earned on the old graph); otherwise the ones that do not replay. */
export function to_run<T extends { status: string }>(tasks: T[], scope: PlanScope): T[] {
	return scope === 'everything' ? tasks : tasks.filter((t) => t.status !== 'HIT');
}

/** The code the server's rigs (KeptFacts, RenderCache) drive: their walks from where each planted
 *  bug forks, and KeptFacts' at two visitors, run only in `formal-rig`,
 *  so a change to it runs that job (internal/notes/FORMAL.md). */
const SERVER_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/core/src/server/kept-facts.ts',
	'packages/core/src/server/render-cache.ts',
	'packages/core/src/server/read-trace.ts',
	'packages/core/src/server/render-page.ts',
	'packages/core/src/hooks.ts'
]);

/** The code the batch stream's rig (BatchStream) drives: the client's batch, the frame store's parts,
 *  the server's stream and what they import that a walk runs. Its walks from where each planted bug
 *  forks and its walks told apart run only in `formal-rig`, so a change to it runs that job too. */
const BATCH_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/core/src/runtime/frame-nav.ts',
	'packages/core/src/runtime/frame-store.ts',
	'packages/core/src/runtime/html-sink.ts',
	'packages/core/src/runtime/region-endpoint-url.ts',
	'packages/core/src/runtime/session.ts',
	'packages/core/src/events/bus.ts',
	'packages/core/src/server/stream-regions.ts',
	'packages/core/src/frame.ts',
	'packages/core/src/batches.ts',
	'packages/core/src/policies.ts',
	'packages/core/src/wire-markup.ts',
	'packages/core/src/ref-watch.ts'
]);

/** The code the hydrate drain's rig (HydrateDrain) drives: the hydrate turn queue. Its walks from
 *  where each planted bug forks and its walks told apart run only in `formal-rig`, so a change to it
 *  runs that job too. */
const HYDRATE_RIG_CODE: ReadonlySet<string> = new Set(['packages/core/src/runtime/schedule.ts']);

/** The code the vary tree's rig (VaryTree) drives: the vary store, its commit and its plan. Its
 *  walks from where each planted bug forks and its walks told apart run only in
 *  `formal-vary-tree-rig`, which runs when `formal-rig` does, so a change to it runs that job too. */
const VARY_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/core/src/server/vary-store.ts',
	'packages/core/src/server/vary-commit.ts',
	'packages/core/src/server/vary-plan.ts',
	'packages/core/src/server/vary-key.ts'
]);

/** The code the request model's rigs (Vary, Verdict, View) and the cookie carry's (CookieCarry) drive: the owner registry, the read set, the cookie carry,
 *  the answer path, the view and its ingest, and the hole endpoint a hole's view is taken in. Their walks from where each planted bug forks and their walks told apart run
 *  only in `formal-rig`, so a change to it runs that job too. */
const REQUEST_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/core/src/plugin/owners.ts',
	'packages/core/src/plugin/reads.ts',
	'packages/core/src/server/request-model.ts',
	'packages/core/src/server/verdict.ts',
	'packages/core/src/server/view.ts',
	'packages/core/src/server/islands-endpoint.ts',
	'packages/core/src/server/cookie-carry.ts'
]);

/** The code the page retry rig (PageRetry) drives: the retries of a page's holes. Its walks from
 *  where each planted bug forks and its walks told apart run only in `formal-rig`, so a change to it
 *  runs that job too. */
const PAGE_RETRY_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/core/src/runtime/hole-retries.ts'
]);

/** The code the island code load rig (IslandCodeLoad) drives: how the page loads an island's code,
 *  its retries and its recovery after a deploy. Its walks from where each planted bug forks and its
 *  walks told apart run only in `formal-rig`, so a change to it runs that job too. */
const ISLAND_CODE_LOAD_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/core/src/runtime/entry-locations.ts',
	'packages/core/src/runtime/import-again.ts',
	'packages/core/src/runtime/code-origins.ts'
]);

/** The code the page lookup rig (PageLookup) drives past the server rig's: the lookup's data request
 *  and its place. Its walks from where each planted bug forks and its walks told apart run only in
 *  `formal-rig`, so a change to it runs that job too. */
const PAGE_LOOKUP_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/core/src/server/page-facts.ts'
]);

/** The code the router's rigs (Navigation, History, HistoryPlace, SoftRefresh, FormContinuity,
 *  PageSheets) drive: Navigation's walks from where each planted bug forks, and all of the other
 *  five's walks, run only in `formal-rig`, so a change to it runs that job too. PageSheets walks
 *  rewrite's restorer too. */
const ROUTER_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/core/src/runtime/router.ts',
	'packages/core/src/runtime/router-nav.ts',
	'packages/core/src/runtime/soft-refresh.ts',
	'packages/core/src/runtime/form-continuity.ts',
	'packages/core/src/runtime/navigation.ts',
	'packages/core/src/runtime/seeds.ts',
	'packages/core/src/runtime/session.ts',
	'packages/core/src/runtime/boot-link.ts',
	'packages/core/src/runtime/lazy-link.ts',
	'packages/rewrite/src/restore.ts'
]);

/** The code the federation's rigs (PeerMount, ThawNotices, DeployThaw, PeerProbe, PeerEndpoint)
 *  drive: their walks from where each planted bug forks, and the thaw, probe and endpoint rigs'
 *  walks told apart, run only in `formal-rig`, so a change to it runs that job too. */
const FEDERATION_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/federation/src/peer.ts',
	'packages/federation/src/mount.ts',
	'packages/federation/src/serve.ts',
	'packages/federation/src/federate.ts',
	'packages/federation/src/hop.ts',
	'packages/federation/src/peer-probe.ts',
	'packages/federation/src/tools.ts',
	// (DeployThaw drives postrender's deploy check)
	'packages/postrender/src/deploy.ts',
	'packages/postrender/src/postrender.ts'
]);

/** The code the devtools dock's rig (DevtoolsDock) drives: the launcher, the dock, its Page tab and
 *  what the tab reads (the page beacon and the hook record). Its walks run only in `formal-rig`, so
 *  a change to it runs that job too. */
const DEVTOOLS_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/devtools/src/devtools/ui.ts',
	'packages/devtools/src/devtools/ui-app.ts',
	'packages/devtools/src/devtools/Devtools.svelte',
	'packages/devtools/src/devtools/PageTab.svelte',
	'packages/devtools/src/devtools/page.ts',
	'packages/devtools/src/devtools/hook-record.ts',
	'packages/devtools/src/devtools/hook-entries.ts',
	'packages/devtools/src/profiler/amondin.ts',
	'packages/devtools/src/profiler/amondin-standalone.ts',
	'packages/insights/src/page-insights.ts'
]);

/** The code the flags' rigs (BatchAsk, ExperimentFloor, StoredAssignment, FlagDecide,
 *  FirstVisitRace; core's request model and postrender's edge walk are in their own sets) drive: their
 *  walks from where each planted bug forks and their walks told apart run only in `formal-rig` and
 *  `formal-vary-tree-rig` (ExperimentFloor's, with its walks), so a change to it runs those jobs too. */
const FLAGS_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/flags/src/session.ts',
	'packages/flags/src/instance.ts',
	'packages/flags/src/model.ts',
	'packages/flags/src/pure-core.ts',
	'packages/flags/src/pure.ts',
	'packages/flags/src/stored.ts',
	'packages/flags/src/overrides.ts',
	'packages/flags/src/builtins.ts',
	'packages/flags/src/testing.ts'
]);

/** The code the image build end's rig (ImageBuildEnd) drives: its walks from where each planted bug
 *  forks and its walks told apart run only in `formal-rig`, so a change to it runs that job too. */
const IMAGE_RIG_CODE: ReadonlySet<string> = new Set(['packages/image/src/vite/build-end.ts']);

/** The code the content collection's rig (ContentCollection) drives: its walks from where each
 *  planted bug forks and its walks told apart run only in `formal-rig`, so a change to it runs that
 *  job too. */
const CONTENT_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/content/src/collection-base.ts',
	'packages/content/src/factory.ts'
]);

/** The code postrender's rigs (EdgeWalk, KvsPublish, StoredPage, PageFresh, TagIndex) and core's
 *  View rig drive: the edge walk, the key grammar, the wire formats, origin's side of the edge, the
 *  purges, the KeyValueStore publisher, the Cloudflare half, the page store's lookup, write and
 *  freshness over core's vary store, the log receiver with the record it reads, and the Valkey and
 *  Workers KV backends' tag indexes with the keyspace fake they run on. Their walks
 *  from where each planted bug forks and their walks told apart run only in `formal-rig`, so a
 *  change to it runs that job too. */
const POSTRENDER_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/postrender/src/edge/walk.ts',
	'packages/postrender/src/edge/key.ts',
	'packages/postrender/src/edge/wire.ts',
	'packages/postrender/src/edge/strip.ts',
	'packages/postrender/src/edge/request.ts',
	'packages/postrender/src/origin-edge.ts',
	'packages/postrender/src/purge.ts',
	'packages/postrender/src/tags.ts',
	'packages/postrender/src/kvs.ts',
	'packages/postrender/src/targets/kvs-limits.ts',
	'packages/postrender/src/edge/cloudflare-half.ts',
	'packages/postrender/src/postrender.ts',
	'packages/postrender/src/page-backend.ts',
	'packages/postrender/src/fresh.ts',
	'packages/postrender/src/views.ts',
	'packages/postrender/src/edge/record.ts',
	'packages/postrender/src/backends/redis.ts',
	'packages/postrender/src/backends/cloudflare-kv.ts',
	'packages/postrender/test/redis-fake.ts'
]);

/** The code the late stream's rig (LateStream) drives: the router's streamed page, the router that
 *  composes it (the model's `code`), and the core modules it calls that a walk runs (the late wire,
 *  the markup cuts, the escape, the request's cleanup report, the server's messages, the stream's
 *  note in the answer's facts and the view taken at the request's end). Its walks from where each planted bug forks and its walks told apart run only in
 *  `formal-rig`, so a change to it runs that job too. */
const LATE_STREAM_RIG_CODE: ReadonlySet<string> = new Set([
	'packages/router/src/stream.ts',
	'packages/router/src/router.ts',
	'packages/router/src/respond.ts',
	'packages/core/src/server/late-wire.ts',
	'packages/core/src/messages/server.ts',
	'packages/core/src/markup-walk.ts',
	'packages/core/src/escape.ts',
	'packages/core/src/plugin/request-scope.ts',
	'packages/core/src/plugin/facts.ts',
	'packages/core/src/server/personal-response.ts',
	'packages/core/src/server/view.ts'
]);

/** The files the `formal-rig` job's walks check apart from the runtime (internal/notes/FORMAL.md):
 *  the formal area, the rigs themselves (their walks, the browser's and the server's, their
 *  fixtures, the setup that renders their server markup, the config that draws their plans), and
 *  the server rig's, the batch stream rig's, the hydrate drain rig's, the page retry rig's, the island code load rig's, the page lookup rig's, the vary tree rig's, the request model's rigs', the router rig's, the devtools dock rig's, the
 *  federation rig's, the flags rig's, the image build end rig's, the content collection rig's,
 *  postrender's rigs' and the late stream rig's code, and the machine primitives the machine rigs walk. A change to the rest of the browser runtime is
 *  walked by the rigs at their own sizes, in `check`, on every pull request; the long walks see it
 *  nightly. */
function formal_rig_input(f: string): boolean {
	return (
		f.startsWith('internal/formal/') ||
		/^packages\/core\/test\/(browser\/)?formal-[^/]+\.ts$/.test(f) ||
		/^packages\/core\/test\/browser\/fixtures\/(rig-[^/]+\.ts|RigProbe\.svelte)$/.test(f) ||
		SERVER_RIG_CODE.has(f) ||
		BATCH_RIG_CODE.has(f) ||
		HYDRATE_RIG_CODE.has(f) ||
		PAGE_RETRY_RIG_CODE.has(f) ||
		ISLAND_CODE_LOAD_RIG_CODE.has(f) ||
		PAGE_LOOKUP_RIG_CODE.has(f) ||
		VARY_RIG_CODE.has(f) ||
		REQUEST_RIG_CODE.has(f) ||
		ROUTER_RIG_CODE.has(f) ||
		DEVTOOLS_RIG_CODE.has(f) ||
		FEDERATION_RIG_CODE.has(f) ||
		/^packages\/federation\/test\/formal-(peer-mount|thaw-notices|deploy-thaw|peer-probe|peer-endpoint)[^/]*\.ts$/.test(
			f
		) ||
		f === 'packages/federation/vitest.config.ts' ||
		FLAGS_RIG_CODE.has(f) ||
		/^packages\/flags\/test\/formal-[^/]+\.ts$/.test(f) ||
		f === 'packages/flags/vitest.config.ts' ||
		IMAGE_RIG_CODE.has(f) ||
		/^packages\/image\/test\/formal-[^/]+\.ts$/.test(f) ||
		f === 'packages/image/vitest.config.ts' ||
		CONTENT_RIG_CODE.has(f) ||
		/^packages\/content\/test\/formal-[^/]+\.ts$/.test(f) ||
		f === 'packages/content/vitest.config.ts' ||
		POSTRENDER_RIG_CODE.has(f) ||
		/^packages\/postrender\/test\/formal-[^/]+\.ts$/.test(f) ||
		f === 'packages/postrender/vitest.config.ts' ||
		LATE_STREAM_RIG_CODE.has(f) ||
		/^packages\/router\/test\/formal-[^/]+\.ts$/.test(f) ||
		f === 'packages/router/vitest.config.ts' ||
		f.startsWith('packages/machine/src/') ||
		/^packages\/machine\/test\/formal-[^/]+\.ts$/.test(f) ||
		f === 'packages/machine/vitest.config.ts' ||
		f === 'packages/core/test/browser/setup.ts' ||
		f === 'packages/core/vitest.config.ts'
	);
}

/** Whether a push runs the `formal-rig` job (in Chromium, the rigs' designs walked from where each
 *  planted bug forks, and the code told apart from each planted bug): every nightly run, every push
 *  that runs everything, and a pull request that changes the formal area or a rig. */
export function formal_rig_job(event: string, scope: PlanScope, changed: string[]): boolean {
	return event === 'schedule' || scope === 'everything' || changed.some(formal_rig_input);
}

/** turbo's flags for a pull request's plan: `--affected`, unless every task is wanted. */
export function turbo_scope(scope: PlanScope): string[] {
	return scope === 'everything' ? [] : ['--affected'];
}

/** One e2e slice: one runner per engine, running the `e2e` task of the packages its turbo `filter`
 *  takes, in Playwright shard `shard` (empty: the whole suite). */
export type Slice = {
	name: string;
	id: string;
	filter: string;
	shard: string;
	adapters: boolean;
};

/** Region's full grid (packages/core `e2e`, scripts/region-grid.ts) in this many parts. */
const REGION_GRID_PARTS: readonly string[] = ['1/4', '2/4', '3/4', '4/4'];

/** The packages a slice of their own runs: each takes 5 to 11 minutes per engine, so together with
 *  the rest they neared the 30-minute job limit. Every other e2e package runs in "the rest". */
const ALONE: readonly string[] = ['@ogygia/image', 'docs'];

/** The e2e slices (one runner each): core's suite in three Playwright shards (it holds the adapter
 *  suite, so bun and wrangler are its alone), devtools' in two, Region's grid in its parts, the
 *  image and docs suites alone, every other suite in one. */
export const E2E_SLICES: readonly Slice[] = [
	{ name: 'core 1/3', id: 'core-1', filter: '--filter=palaestra', shard: '1/3', adapters: true },
	{ name: 'core 2/3', id: 'core-2', filter: '--filter=palaestra', shard: '2/3', adapters: true },
	{ name: 'core 3/3', id: 'core-3', filter: '--filter=palaestra', shard: '3/3', adapters: true },
	{
		name: 'devtools 1/2',
		id: 'devtools-1',
		filter: '--filter=@ogygia/devtools',
		shard: '1/2',
		adapters: false
	},
	{
		name: 'devtools 2/2',
		id: 'devtools-2',
		filter: '--filter=@ogygia/devtools',
		shard: '2/2',
		adapters: false
	},
	...REGION_GRID_PARTS.map((shard, i) => ({
		name: `region grid ${shard}`,
		id: `region-grid-${i + 1}`,
		filter: '--filter=@ogygia/core',
		shard,
		adapters: false
	})),
	{ name: 'image', id: 'image', filter: '--filter=@ogygia/image', shard: '', adapters: false },
	{ name: 'docs', id: 'docs', filter: '--filter=docs', shard: '', adapters: false },
	{
		name: 'the rest',
		id: 'rest',
		filter: ['palaestra', '@ogygia/devtools', '@ogygia/core', ...ALONE]
			.map((p) => `--filter=!${p}`)
			.join(' '),
		shard: '',
		adapters: false
	}
];

/** Whether a turbo `filter` of plain package names (`--filter=a`, `--filter=!b`) takes package
 *  `name`: one of its names when it names any, else every package it does not exclude. */
export function slice_takes(filter: string, name: string): boolean {
	const names = filter.split(' ').map((f) => f.replace(/^--filter=/, ''));
	const take = names.filter((n) => !n.startsWith('!'));
	if (names.some((n) => n === `!${name}`)) return false;
	return take.length === 0 || take.includes(name);
}

/** The workspace packages with an `e2e` script, by name: every folder pnpm-workspace.yaml lists
 *  (the packages, their e2e fixture apps, the apps and internal projects, less its `!` exclusions). The e2e
 *  slices together run each of them exactly once per engine. */
export function e2e_packages(root = process.cwd()): string[] {
	const globs = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
		.split('\n')
		.map((l) => /^ {2}- '([^']+)'/.exec(l)?.[1])
		.filter((g): g is string => g !== undefined);
	const excluded = new Set(globs.filter((g) => g.startsWith('!')).map((g) => g.slice(1)));
	const dirs = (parts: readonly string[]): string[] =>
		parts.reduce<string[]>(
			(at, part) =>
				at.flatMap((d) =>
					part === '*'
						? existsSync(join(root, d))
							? readdirSync(join(root, d), { withFileTypes: true })
									.filter((e) => e.isDirectory() && e.name !== 'node_modules')
									.map((e) => join(d, e.name))
							: []
						: [join(d, part)]
				),
			['']
		);
	const names = globs
		.filter((g) => !g.startsWith('!'))
		.flatMap((g) => dirs(g.split('/')))
		.filter((d) => !excluded.has(d) && existsSync(join(root, d, 'package.json')))
		.map(
			(d) =>
				JSON.parse(readFileSync(join(root, d, 'package.json'), 'utf8')) as {
					name?: string;
					scripts?: Record<string, string>;
				}
		)
		.filter((p) => p.name !== undefined && p.scripts?.e2e !== undefined)
		.map((p) => p.name as string);
	return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
