import { defaultClientConditions, defaultServerConditions } from 'vite';
import { configDefaults, defineConfig } from 'vitest/config';
import { REGION_GRID_FILES, region_grid_run } from './scripts/region-grid-files.ts';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import {
	browser_runs,
	package_sources_macros,
	playwright_run,
	sim_define,
	stub_aliases,
	TEST_TIMEOUTS
} from '@ogygia/config/vitest';
import { heisenbench_record } from '../../internal/heisenbench/src/record.ts';
import { core_macros } from './macros.config.ts';
import { dedent } from './src/contract/dedent.ts';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { Plugin } from 'vite';
import type { RigAsk } from '../../internal/formal/src/rig-worker.ts';
import type { BrowserCommand, BrowserCommandContext } from 'vitest/node';
import type {} from '@vitest/browser-playwright';
// (the compiler's build plugin, from its source, as core's tests read devtools' own)
import { lazy_files } from '../compiler/src/vite/lazy-files.ts';
import { server_marks_plugin } from '../compiler/src/vite/server-marks.ts';

type Frame = Awaited<ReturnType<BrowserCommandContext['frame']>>;

/**
 * The network, for the browser tests (`commands` from `vitest/browser`), by the path each names:
 *
 * - `drop_downloads(path, times)`: the next `times` requests for a URL whose path ends with `path`
 *   fail at the network, as on a dropped connection (Playwright's `route.abort`); the ones after go
 *   through. A real failed download, so the browser keeps that module failed the way it does for a
 *   visitor.
 * - `hold_downloads(path)`: every request for it waits, unanswered, as on a slow network. A
 *   stylesheet still loading, for real.
 * - `keep_downloads(path)` lifts either, and sends the held requests on.
 * - `held_downloads(path)`: how many requests `hold_downloads(path)` holds now.
 *
 * Test files run one after another in one browser page, each in its own frame, and a run keeps the
 * earlier files' frames, all named `vitest-iframe`. So a route touches only the requests of the
 * calling file's own frame (`test_frame`), and each file lifts only what it named: one file's drop
 * spent on another file's download of the same module let both tests see the wrong network.
 *
 * The page has ONE Playwright route, put on at the first command: a command sets or lifts a rule
 * the route reads. It stays on once the last rule is lifted, except in WebKit.
 */
type Rule = {
	matches: (url: URL) => boolean;
	left: number;
	held: Array<() => Promise<void>> | null;
};

class TestNetwork {
	readonly #rules = new Map<Frame, Map<string, Rule>>();
	readonly #routed = new WeakMap<BrowserCommandContext['page'], (url: URL) => boolean>();

	async set(ctx: BrowserCommandContext, path: string, rule: Omit<Rule, 'matches'>): Promise<void> {
		const frame = await test_frame(ctx);
		let mine = this.#rules.get(frame);
		if (!mine) this.#rules.set(frame, (mine = new Map()));
		const before = mine.get(path);
		mine.set(path, { matches: (url) => url.pathname.endsWith(path), ...rule });
		if (before) await send_on(before);
		await this.#route(ctx);
	}

	async held(ctx: BrowserCommandContext, path: string): Promise<number> {
		return this.#rules.get(await test_frame(ctx))?.get(path)?.held?.length ?? 0;
	}

	async lift(ctx: BrowserCommandContext, path: string): Promise<void> {
		const mine = this.#rules.get(await test_frame(ctx));
		const rule = mine?.get(path);
		if (!rule) return;
		mine!.delete(path);
		// @why Chromium strands a request in flight when Playwright's interception goes off and on, so the route stays (test: test/browser/network-routes.test.ts › module loads in flight while a network rule goes on and comes off again all land (Chromium once stranded one, and an island waiting on its graph never woke))
		// @why WebKit with interception still on styles nothing with a data: sheet turned on later, so there it comes off before the held requests go on: lifting interception turns caching back on and re-processes a stylesheet, so a sheet released first loaded from the network and styled nothing (test: test/browser/nav-sheets-inert.test.ts › a sheet of the next page that loaded first does not style the page on screen)
		if (engine(ctx) === 'webkit' && !this.#rules_on(ctx.page)) await this.#unroute(ctx.page);
		await send_on(rule);
	}

	#rules_on(page: BrowserCommandContext['page']): boolean {
		for (const [frame, mine] of this.#rules)
			if (mine.size && !frame.isDetached() && frame.page() === page) return true;
		return false;
	}

	async #unroute(page: BrowserCommandContext['page']): Promise<void> {
		const matcher = this.#routed.get(page);
		if (!matcher) return;
		this.#routed.delete(page);
		await page.unroute(matcher);
	}

	#rule_for(frame: Frame | null, url: URL): Rule | undefined {
		const mine = frame && this.#rules.get(frame);
		if (mine) for (const rule of mine.values()) if (rule.matches(url)) return rule;
	}

	#any(url: URL): boolean {
		for (const mine of this.#rules.values())
			for (const rule of mine.values()) if (rule.matches(url)) return true;
		return false;
	}

	async #route(ctx: BrowserCommandContext): Promise<void> {
		if (this.#routed.has(ctx.page)) return;
		const matcher = (url: URL) => this.#any(url);
		this.#routed.set(ctx.page, matcher);
		await ctx.page.route(matcher, (route) => {
			const rule = this.#rule_for(route.request().frame(), new URL(route.request().url()));
			if (!rule) return route.fallback();
			if (rule.held) return void rule.held.push(() => route.continue());
			if (rule.left > 0) {
				rule.left--;
				return route.abort('failed');
			}
			return route.continue();
		});
	}
}

async function send_on(rule: Rule): Promise<void> {
	// oxlint-disable-next-line ogygia/no-silent-failures -- a held request whose page closed has no one to answer
	for (const send of rule.held?.splice(0) ?? []) await send().catch(() => {});
}

const engine = (ctx: BrowserCommandContext): string | undefined =>
	ctx.page.context().browser()?.browserType().name();

const network = new TestNetwork();
/** How long a command waits for Playwright to report the calling file's frame. */
const FRAME_WAIT_MS = 5000;

/** The calling test file's own frame: the one Vitest opened for it (its `<iframe src>` names it,
 *  `?iframeId=<its path>`, whatever the test then does to its location). Not `ctx.frame()`, which
 *  is the FIRST `vitest-iframe` on the page, an earlier file's when one ran before it there: a
 *  route on that frame let this file's requests through (#1397). None found fails the command,
 *  never routes a guess. */
async function test_frame(ctx: BrowserCommandContext): Promise<Frame> {
	const id = ctx.testPath;
	// (the command comes over Vitest's socket, which can outrun the browser's own report of a new
	// file's frame: Playwright's frame tree is waited for, a bounded while, then the command fails)
	const until = Date.now() + FRAME_WAIT_MS;
	for (;;) {
		for (const f of ctx.page.frames()) {
			if (f === ctx.page.mainFrame() || f.isDetached()) continue;
			const src = await f
				.frameElement()
				.then((el) => el.getAttribute('src'))
				// ok: a frame taken off the page meanwhile is an earlier file's, never the caller's
				.catch(() => null);
			if (src !== null && new URL(src, 'http://x').searchParams.get('iframeId') === id) return f;
		}
		if (Date.now() > until)
			throw new Error(
				`no frame of the test file ${id} on the page: a network route would touch another file's requests (#1397)`
			);
		await new Promise((r) => setTimeout(r, 10));
	}
}

const drop_downloads: BrowserCommand<[path: string, times: number]> = (ctx, path, times) =>
	network.set(ctx, path, { left: times, held: null });
const hold_downloads: BrowserCommand<[path: string]> = (ctx, path) =>
	network.set(ctx, path, { left: 0, held: [] });
const keep_downloads: BrowserCommand<[path: string]> = (ctx, path) => network.lift(ctx, path);
const held_downloads: BrowserCommand<[path: string]> = (ctx, path) => network.held(ctx, path);

/** A formal rig's plan (internal/formal/src/rigs.ts): with no `bug`, its design's graph at the rig's
 *  sizes with `today` planted and walks over every step; with one, the walks to the steps it adds. */
const formal_rig: BrowserCommand<[name: string, bug?: string]> = (_ctx, name, bug) =>
	RIG_PLANS.ask({ name, bug });
/** A formal rig's design walked from each state where one of `bugs` (planted bugs it must tell)
 *  forks, at each bug's sizes: one plan per sizes. */
const formal_rig_clean: BrowserCommand<[name: string, bugs: string[]]> = (_ctx, name, bugs) =>
	RIG_PLANS.ask({ name, clean: bugs });

/** The worker that draws the formal rigs' plans (internal/formal/src/rig-worker.ts), one for the
 *  run: a graph takes seconds, this thread serves every test's modules, and a graph the worker drew
 *  once is kept for every plan after it. */
class RigPlans {
	#worker: Worker | null = null;
	readonly #asked = new Map<number, PromiseWithResolvers<unknown>>();
	#next = 0;

	ask(ask: RigAsk): Promise<unknown> {
		const id = this.#next++;
		const answer = Promise.withResolvers<unknown>();
		this.#asked.set(id, answer);
		this.#started().postMessage({ id, ...ask });
		return answer.promise;
	}

	#started(): Worker {
		if (this.#worker !== null) return this.#worker;
		const worker = new Worker(
			fileURLToPath(new URL('../../internal/formal/src/rig-worker.ts', import.meta.url))
		);
		worker.unref();
		worker.on('message', ({ id, plan, error }: { id: number; plan?: unknown; error?: string }) => {
			const answer = this.#asked.get(id);
			this.#asked.delete(id);
			if (error === undefined) answer?.resolve(plan);
			else answer?.reject(new Error(`formal rig: drawing its plan threw: ${error}`));
		});
		worker.on('error', (error) => this.#gone(error));
		worker.on('exit', (code) =>
			this.#gone(new Error(`formal rig: its plans' worker stopped with ${code}`))
		);
		return (this.#worker = worker);
	}

	/** Lets the worker go, once the run's server closes: an idle worker, unref'd or not, holds the
	 *  run's close until it times out. */
	async close(): Promise<void> {
		await this.#worker?.terminate();
	}

	#gone(error: Error): void {
		this.#worker = null;
		for (const answer of this.#asked.values()) answer.reject(error);
		this.#asked.clear();
	}
}

const RIG_PLANS = new RigPlans();
/** A formal rig's planted bugs: every one of its model's, the ones `today` names, and the ones it
 *  cannot tell, by name. */
const formal_rig_bugs: BrowserCommand<[name: string]> = async (_ctx, name) => {
	const { rig_of } = await import('../../internal/formal/src/rigs.ts');
	const { planted, today, unseen } = rig_of(name);
	return { planted, today, unseen };
};

/** A line a formal rig says on this run's own output, passing or not: how long its walks took. */
const formal_rig_say: BrowserCommand<[line: string]> = (_ctx, line) => {
	process.stdout.write(`${line}\n`);
};

/** The formal rigs' walks that tell the code apart from each planted bug (they check the rig
 *  itself), and their designs walked from where each planted bug forks (too many walks for every
 *  PR's runner): left out of every project unless this run is theirs (e2e.yml `formal-rig`). */
const FORMAL_RIG_FILES = [
	'test/browser/formal-*-apart.test.ts',
	'test/browser/formal-*-forks.test.ts',
	'test/formal-*-apart.test.ts',
	'test/formal-*-forks.test.ts'
];

/**
 * A formal rig's island entries (test/browser/formal-rig.ts): `/@formal-rig/<name>.js` is an entry
 * that marks its arrival (`rig_arrival`: it and every module it imports downloaded), and whose own
 * code runs once its rig opens the gate `<name>` (fixtures/rig-hooks.ts), then hands the rig's probe
 * on. Each name is a module of its own, so each lifetime's load runs its code; it is
 * served as written, past Vite's transforms and its module graph, which a rig's thousands of
 * lifetimes would each grow by one module.
 */
const RIG_ENTRY = /^\/@formal-rig\/([\w-]+)\.js$/;
const RIG_REQUESTED = new Set<string>();
/** Whether the page has asked for the formal rig's entry `name` yet. */
const formal_rig_requested: BrowserCommand<[name: string]> = (_ctx, name) =>
	RIG_REQUESTED.has(name);
/** Forgets the formal rig's entries `names`: each walk's own, once it is done. */
const formal_rig_forget: BrowserCommand<[names: string[]]> = (_ctx, names) => {
	for (const name of names) RIG_REQUESTED.delete(name);
};
function formal_rig_entries(): Plugin {
	return {
		name: 'formal-rig-entries',
		buildEnd: () => RIG_PLANS.close(),
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const name = RIG_ENTRY.exec(new URL(req.url ?? '/', 'http://rig').pathname)?.[1];
				if (name === undefined) return next();
				RIG_REQUESTED.add(name);
				res.setHeader('content-type', 'text/javascript');
				res.end(dedent`
					import { rig_arrival, rig_called, rig_gate } from '/test/browser/fixtures/rig-hooks.ts';
					rig_arrival(${JSON.stringify(name)}).resolve();
					await rig_gate(${JSON.stringify(name)}).promise;
					rig_called('module');
					export { default } from '/test/browser/fixtures/RigProbe.svelte';
				`);
			});
		}
	};
}

/**
 * Island files whose body breaks mid-download (#3179), each re-exporting the Counter fixture:
 * `/@broken-body/<name>.js`, or a build's pair, the identity `/@broken-body/ogygia/og-region.<name>.js`
 * located by `/@broken-body/ogygia.json` (the current build's map) at
 * `/@broken-body/immutable/og-region.<name>.B0dy.js`. A file's first download sends the head (200,
 * the whole length) and part of the body, then holds the socket until `break_body(name)` destroys
 * it: the network failing mid-body, after the browser heard a response. Every later download (a
 * fresh-URL retry) and every `HEAD` is whole. A real socket, so each engine's module map and
 * resource timing see what a visitor's would.
 */
const BROKEN_BODY = /^\/@broken-body\/(?:immutable\/og-region\.([\w-]+)\.B0dy|([\w-]+))\.js$/;
const BROKEN_BODY_MAP = '/@broken-body/ogygia.json';
const BROKEN_BODY_CODE = dedent`
	export { default } from '/test/browser/fixtures/Counter.svelte';
	/*${'.'.repeat(8192)}*/
`;
/** Each name's first download, held: its response, until the test breaks it. */
const BROKEN_BODY_HELD = new Map<string, import('node:http').ServerResponse | null>();
/** Whether the first download of `name` is out, its head and part of its body sent. */
const broken_body_held: BrowserCommand<[name: string]> = (_ctx, name) =>
	BROKEN_BODY_HELD.get(name) != null;
/** Destroys the held socket of `name`'s first download: its body breaks. */
const break_body: BrowserCommand<[name: string]> = (_ctx, name) => {
	BROKEN_BODY_HELD.get(name)?.socket?.destroy();
	BROKEN_BODY_HELD.set(name, null);
};
function broken_bodies(): Plugin {
	return {
		name: 'broken-bodies',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = new URL(req.url ?? '/', 'http://x').pathname;
				if (path === BROKEN_BODY_MAP) {
					const map: Record<string, string> = {};
					for (const name of BROKEN_BODY_HELD.keys())
						map[`./ogygia/og-region.${name}.js`] = `./immutable/og-region.${name}.B0dy.js`;
					return res.setHeader('content-type', 'application/json').end(JSON.stringify(map));
				}
				const found = BROKEN_BODY.exec(path);
				const name = found?.[1] ?? found?.[2];
				if (name === undefined) return next();
				res.setHeader('cache-control', 'no-store');
				res.setHeader('content-type', 'text/javascript');
				res.setHeader('content-length', String(Buffer.byteLength(BROKEN_BODY_CODE)));
				if (req.method === 'HEAD') return res.end();
				if (BROKEN_BODY_HELD.has(name)) return res.end(BROKEN_BODY_CODE);
				BROKEN_BODY_HELD.set(name, res);
				res.on('close', () => {
					if (BROKEN_BODY_HELD.get(name) === res) BROKEN_BODY_HELD.set(name, null);
				});
				res.writeHead(200);
				res.write(BROKEN_BODY_CODE.slice(0, BROKEN_BODY_CODE.length / 2));
			});
		}
	};
}

/**
 * An island whose page outlived its build (#3180): the identity `/@moved/ogygia/og-region.<name>.js`,
 * its old file `/@moved/immutable/og-region.<name>.Old.js` still answered with a 200 that cannot
 * run, and `/@moved/ogygia.json` (the current build's map) naming the new file
 * `/@moved/immutable/og-region.<name>.New.js`, which re-exports the Counter fixture. The old file
 * imports `/@moved/gone.js`, which the deploy took (a 404); a name that starts with `html` gets
 * the host's fallback page instead, HTML with a 200.
 */
const MOVED = /^\/@moved\/immutable\/og-region\.([\w-]+)\.(Old|New)\.js$/;
const MOVED_MAP = '/@moved/ogygia.json';
/** The names whose old file the page asked for: each one the current map names. */
const MOVED_ASKED = new Set<string>();
function moved_builds(): Plugin {
	return {
		name: 'moved-builds',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = new URL(req.url ?? '/', 'http://x').pathname;
				if (path === '/@moved/gone.js') return res.writeHead(404).end();
				if (path === MOVED_MAP) {
					const map: Record<string, string> = {};
					for (const name of MOVED_ASKED)
						map[`./ogygia/og-region.${name}.js`] = `./immutable/og-region.${name}.New.js`;
					return res.setHeader('content-type', 'application/json').end(JSON.stringify(map));
				}
				const [, name, build] = MOVED.exec(path) ?? [];
				if (name === undefined) return next();
				res.setHeader('cache-control', 'no-store');
				if (build === 'New') {
					res.setHeader('content-type', 'text/javascript');
					return res.end(`export { default } from '/test/browser/fixtures/Counter.svelte';`);
				}
				MOVED_ASKED.add(name);
				if (name.startsWith('html')) {
					res.setHeader('content-type', 'text/html');
					return res.end('<!doctype html><title>app</title><p>app shell</p>');
				}
				res.setHeader('content-type', 'text/javascript');
				res.end(dedent`
					import '/@moved/gone.js';
					export { default } from '/test/browser/fixtures/Counter.svelte';
				`);
			});
		}
	};
}

/**
 * Kit's `env.js` for the env-need tests (KIT-PUBLIC-ENV): this app's at `/_app/env.js`, a federated
 * peer's beside its files at `/@peer/_app/env.js`, and one whose server answers a 500 at
 * `/@gone/_app/env.js`. Each app's built reader (Kit's patched `$app/env/public` as a chunk of that
 * app: it hands the reader its own URL) is `/<app>/_app/immutable/env-reader.<name>.js`.
 */
const ENV_READER = /^(\/@peer|\/@gone)?\/_app\/immutable\/env-reader\.[\w-]+\.js$/;
function kit_env_files(): Plugin {
	return {
		name: 'kit-env-files',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = new URL(req.url ?? '/', 'http://x').pathname;
				const env = { '/_app/env.js': 'own', '/@peer/_app/env.js': 'peer' }[path];
				if (env !== undefined || path === '/@gone/_app/env.js') {
					if (env === undefined) return res.writeHead(500).end();
					res.setHeader('content-type', 'text/javascript');
					return res.end(`export const env={PUBLIC_REGION:${JSON.stringify(env)}}`);
				}
				if (!ENV_READER.test(path)) return next();
				res.setHeader('content-type', 'text/javascript');
				res.end(dedent`
					import { kit_env } from '/src/runtime/kit-env.ts';
					export const env = kit_env(import.meta.url);
				`);
			});
		}
	};
}

/** Which part of Region's grid runs, `<i>/<n>`; and the fuzz's runs and seed. */
const GRID = {
	region_grid_shard: process.env.OGYGIA_REGION_GRID_SHARD ?? '1/1',
	// (the browser's fuzz reads these here: it has no process.env)
	fuzz_runs: process.env.OGYGIA_FUZZ_RUNS ?? '',
	fuzz_seed: process.env.OGYGIA_FUZZ_SEED ?? '',
	// (the formal rig's part of its long walks, `<i>/<n>`: e2e.yml `formal-rig` runs them in parts)
	formal_rig_shard: process.env.OGYGIA_FORMAL_RIG_SHARD ?? '1/1'
};

/** Region's grid files, left out of every project unless this run is the grid's (core's `e2e`). */
const NOT_GRID = [
	...configDefaults.exclude,
	...(region_grid_run(process.env) ? [] : REGION_GRID_FILES),
	...(process.env.OGYGIA_FORMAL_RIG === '1' ? [] : FORMAL_RIG_FILES)
];

/** The hydration grid's server HTML for one kind at one place (test/_region-grid-ssr.ts), rendered
 *  through the calling project's own Vite server: compiled with the Svelte options of the client
 *  that hydrates it. */
const region_grid_ssr: BrowserCommand<[kind: string, place: unknown, word?: number]> = async (
	ctx,
	kind,
	place,
	word
) => {
	const mod = await ctx.project.vite.ssrLoadModule('/test/_region-grid-ssr.ts');
	return (mod.ssr_cell as (k: string, p: unknown, w?: number) => unknown)(kind, place, word);
};
/** The hydration fuzz's server HTML for each of its inputs, the same way. */
const region_grid_ssr_specs: BrowserCommand<[inputs: unknown[]]> = async (ctx, inputs) => {
	const mod = await ctx.project.vite.ssrLoadModule('/test/_region-grid-ssr.ts');
	return (mod.ssr_specs as (i: unknown[]) => unknown)(inputs);
};

// Two projects, one config:
//
// - `node`   — unit tests for the library internals (the transform, the content pipeline, the pure
//              runtime modules). They import the BUILT `dist/` output, so root `pnpm run check` builds
//              the lib before invoking `vitest run` (via the package `check` script).
// - `browser` — island tests in a REAL browser (Vitest browser mode, Playwright chromium). `setup.ts`
//              server-renders the fixture islands in Node and `provide()`s the HTML; each test drops
//              it into the document, boots the real runtime, and watches the island wake. No jsdom:
//              the runtime is a custom element + `hydrate()`, and only a browser tells the truth.
//
// vitest 4 pairs with vite 8 / Rolldown — its `vite` peer range is `^6 || ^7 || ^8`, verified
// empirically against the workspace vite 8.2.0.
export default defineConfig({
	// Some suites import library SOURCE (the content pipeline), which now transitively reaches `.svelte`
	// files (e.g. `RenderSnippet.svelte` behind the region-snippet capture). The Svelte plugin lets those
	// parse; dist-importing suites are unaffected (they resolve `.js`). The browser project needs it for
	// the island fixtures (client compile) and their SSR twin in `setup.ts` (server compile).
	// heisenbench_record(): nothing, unless the measurement-source gate records the tests' inputs
	// (internal/heisenbench/src/record.ts)
	plugins: [
		core_macros(),
		...package_sources_macros(),
		...heisenbench_record(),
		server_marks_plugin(() => [])
	],
	define: sim_define(process.env),
	// The browser tests' dependencies, bundled before the first test file loads: found during the
	// run, Vite bundles again and changes the URLs a test file still imports.
	optimizeDeps: { include: ['devalue', 'esm-env', 'fast-check'] },
	// Kit's `$app/*` and ogygia's virtual modules (the realm modules and their entries), stubbed so
	// suites load without a Kit app or the Vite plugin (test/_stubs, by file name)
	resolve: { alias: stub_aliases(), conditions: ['ogygia-source', ...defaultClientConditions] },
	// core's own `#region-server` from its source (package.json `imports`, the `ogygia-source`
	// condition): every other reader of the package gets dist
	ssr: { resolve: { conditions: ['ogygia-source', ...defaultServerConditions] } },
	environments: {
		__vitest__: { resolve: { conditions: ['ogygia-source', ...defaultServerConditions] } }
	},
	test: {
		...TEST_TIMEOUTS,
		// @why expect.poll and expect.element wait for an event and end as soon as it comes, so their default time only catches a hang: a dev-mode module load, a first navigation or a history step on a loaded runner running the full suite took more than 1 s, then more than 5 s (test: test/browser/poll-default.test.ts › a wait with no time of its own (expect.poll) gives up only at a hang: it still sees what lands after six seconds (#3263))
		expect: { poll: { timeout: 20_000 } },
		projects: [
			{
				extends: true,
				plugins: [svelte()],
				test: {
					name: 'node',
					include: ['test/**/*.test.ts'],
					exclude: ['test/browser/**', 'test/browser-no-async/**', ...NOT_GRID],
					environment: 'node',
					// the runtime's messages, published as the runtime's boot and the server's handle do
					setupFiles: ['./test/_setup/messages.ts'],
					provide: { svelte_async: true, ...GRID }
				}
			},
			{
				extends: true,
				// the region grid's server leg as an app without Svelte's async compile renders it
				plugins: [
					svelte({
						configFile: false,
						compilerOptions: { experimental: { async: false } }
					})
				],
				test: {
					name: 'node-no-async',
					include: ['test/region-grid*.test.ts'],
					exclude: NOT_GRID,
					environment: 'node',
					setupFiles: ['./test/_setup/messages.ts'],
					provide: { svelte_async: false, ...GRID },
					resolveSnapshotPath: (path, extension) =>
						path.replace(/\/test\/([^/]+)$/, `/test/__snapshots__/no-async/$1${extension}`)
				}
			},
			{
				extends: true,
				// each lazy loader's own file, as an app's build hands it over (the ogygia plugin
				// always carries it): a dropped download is asked for again there
				plugins: [
					svelte(),
					lazy_files(),
					formal_rig_entries(),
					broken_bodies(),
					moved_builds(),
					kit_env_files()
				],
				test: {
					name: 'browser',
					include: ['test/browser/**/*.test.ts'],
					exclude: NOT_GRID,
					globalSetup: ['./test/browser/setup.ts'],
					provide: { svelte_async: true, ...GRID },
					// a failing test prints its machine moves
					setupFiles: ['./test/browser/_history-budget.ts', '@ogygia/tooling/vitest/trace-setup'],
					browser: {
						enabled: true,
						headless: true,
						...(await browser_runs()),
						// (network routes are Playwright's: real Firefox runs without them, and the tests
						// that need them say so, test/browser/_browsers.ts)
						commands: {
							region_grid_ssr,
							region_grid_ssr_specs,
							formal_rig,
							formal_rig_bugs,
							formal_rig_clean,
							formal_rig_say,
							formal_rig_requested,
							formal_rig_forget,
							broken_body_held,
							break_body,
							...(playwright_run()
								? { drop_downloads, hold_downloads, keep_downloads, held_downloads }
								: {})
						}
					}
				}
			},
			{
				extends: true,
				plugins: [
					svelte({
						configFile: false,
						compilerOptions: { experimental: { async: false } }
					})
				],
				test: {
					name: 'browser-no-async',
					// (and the region grids, as an app without Svelte's async compile hydrates them)
					include: ['test/browser-no-async/**/*.test.ts', 'test/browser/region-grid*.test.ts'],
					exclude: NOT_GRID,
					provide: { svelte_async: false, ...GRID },
					setupFiles: ['./test/browser/_history-budget.ts'],
					resolveSnapshotPath: (path, extension) =>
						path.replace(
							/\/test\/browser\/([^/]+)$/,
							`/test/browser/__snapshots__/no-async/$1${extension}`
						),
					browser: {
						enabled: true,
						headless: true,
						...(await browser_runs()),
						commands: { region_grid_ssr, region_grid_ssr_specs }
					}
				}
			}
		]
	}
});
