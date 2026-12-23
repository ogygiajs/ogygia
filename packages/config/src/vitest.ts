import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defaultClientConditions, defaultServerConditions, type Plugin } from 'vite';
import type { ViteUserConfig } from 'vitest/config';
import { core_macros } from '../../core/macros.config.ts';
import { package_macros } from '../../../internal/macros/src/plugin.ts';
import { macro_packages } from './macro-packages.ts';
import { heisenbench_record } from '../../../internal/heisenbench/src/record.ts';

/** Core's test stubs: `app-<name>.ts` stands in for `$app/<name>`, `realm-<realm>.ts` for the
 *  realm module `ogygia:<realm>`, `<realm>.<id>.ts` for its entry `ogygia:<realm>/<id>`
 *  (packages/core/test/_stubs). */
const STUBS = fileURLToPath(new URL('../../core/test/_stubs/', import.meta.url));

const ENTRY_STUB = /^(server|boot|region|dev)\.(.+)$/;

const FIREFOX_PLACES: ReadonlyMap<string, readonly string[]> = new Map([
	['darwin', ['/Applications/Firefox.app/Contents/MacOS/firefox']],
	[
		'win32',
		[
			'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
			'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe'
		]
	]
]);

const exact = (id: string): RegExp => new RegExp(`^${id.replace(/[$/.]/g, '\\$&')}$`);

/** The stubs as exact-match aliases (a realm module's id is a prefix of its entries' ids). */
export function stub_aliases(): { find: RegExp; replacement: string }[] {
	const out: { find: RegExp; replacement: string }[] = [];
	for (const file of readdirSync(STUBS)) {
		const name = file.replace(/\.ts$/, '');
		const entry = ENTRY_STUB.exec(name);
		let id: string | null = null;
		if (name.startsWith('app-')) id = `$app/${name.slice(4)}`;
		else if (name.startsWith('realm-')) id = `ogygia:${name.slice(6)}`;
		else if (entry) id = `ogygia:${entry[1]}/${entry[2]}`;
		if (id) out.push({ find: exact(id), replacement: `${STUBS}${file}` });
	}
	return out;
}

/**
 * A browser the browser projects run in: Playwright's three engines (`chromium`, `firefox`, its
 * own Firefox build, `webkit`), or `firefox-stable`: Firefox as released, through WebdriverIO and
 * geckodriver (a Playwright engine build can lag behind the release).
 */
export type TestBrowser = 'chromium' | 'firefox' | 'webkit' | 'firefox-stable';
const ENGINES: readonly TestBrowser[] = ['chromium', 'firefox', 'webkit'];

/**
 * The browsers this run's browser projects use: `OGYGIA_BROWSERS` (a comma list, as CI runs one
 * per job), else Playwright's three engines. `firefox-stable` runs on its own, since a project has
 * one provider.
 */
export function test_browsers(): TestBrowser[] {
	const asked = process.env.OGYGIA_BROWSERS?.split(',')
		.map((b) => b.trim())
		.filter(Boolean);
	if (!asked?.length) return [...ENGINES];
	for (const b of asked)
		if (b !== 'firefox-stable' && !ENGINES.includes(b as TestBrowser))
			throw new Error(`OGYGIA_BROWSERS: "${b}" is not chromium, firefox, webkit or firefox-stable`);
	if (asked.includes('firefox-stable') && asked.length > 1)
		throw new Error('OGYGIA_BROWSERS: firefox-stable runs on its own (its own WebDriver provider)');
	return asked as TestBrowser[];
}

/**
 * A browser project's `provider`, `instances` and `headless` for this run (see
 * {@link test_browsers}): Playwright for its engines, WebdriverIO for the released Firefox.
 */
export async function browser_runs(): Promise<{
	provider: NonNullable<NonNullable<ViteUserConfig['test']>['browser']>['provider'];
	instances: { browser: string }[];
	headless: boolean;
}> {
	const browsers = test_browsers();
	if (browsers[0] === 'firefox-stable') {
		const binary = firefox_binary();
		console.log(
			binary === null
				? '[browsers] Firefox: none installed, webdriverio fetches a managed one'
				: `[browsers] Firefox ${firefox_version(binary)} at ${binary}`
		);
		const { webdriverio } = await import('@vitest/browser-webdriverio');
		return {
			provider: webdriverio(
				binary === null
					? {}
					: { capabilities: { browserName: 'firefox', 'moz:firefoxOptions': { binary } } }
			),
			instances: [{ browser: 'firefox' }],
			headless: true
		};
	}
	const { playwright } = await import('@vitest/browser-playwright');
	return {
		provider: playwright(),
		instances: browsers.map((browser) => ({ browser })),
		headless: true
	};
}

/**
 * The installed Firefox a `firefox-stable` run uses: `OGYGIA_FIREFOX` (a path), else the platform's
 * own install place, else null (webdriverio fetches a managed Firefox and its geckodriver).
 */
export function firefox_binary(): string | null {
	const given = process.env.OGYGIA_FIREFOX;
	if (given) {
		if (!existsSync(given)) throw new Error(`OGYGIA_FIREFOX: no file at ${given}`);
		return given;
	}
	const places = FIREFOX_PLACES.get(process.platform) ?? [on_path('firefox')];
	for (const p of places) if (p && existsSync(p)) return p;
	return null;
}

/** The version a Firefox binary says it is (`Mozilla Firefox 159.0.1`), or `unknown`. */
function firefox_version(binary: string): string {
	try {
		return execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 20_000 }).trim();
		// oxlint-disable-next-line ogygia/no-silent-failures -- only a label in the run's header
	} catch {
		return 'unknown';
	}
}

/** A command's path on PATH, or null. */
function on_path(name: string): string | null {
	try {
		return execFileSync('which', [name], { encoding: 'utf8' }).trim() || null;
		// oxlint-disable-next-line ogygia/no-silent-failures -- `which` fails for a name not on PATH: that is the answer
	} catch {
		return null;
	}
}

/** Whether this run drives the browser through Playwright (its network routes). */
export const playwright_run = (): boolean => test_browsers()[0] !== 'firefox-stable';

/**
 * The unit-test setup every ogygia plugin package shares: node environment, the Svelte plugin (core's
 * source reaches `.svelte` files), and core's stubs for Kit's `$app/*` and ogygia's virtual modules,
 * so a plugin's tests run against core's real source without a Kit app or the Vite plugin.
 */
/** The knobs a seeded run is started with (@ogygia/config/sim reads them). */
export const SIM_KNOBS: readonly string[] = [
	'OGYGIA_SIM_RUNS',
	'OGYGIA_SIM_SEED',
	'OGYGIA_SIM_ONLY',
	'OGYGIA_FUZZ_SEED',
	'OGYGIA_FUZZ_RUNS'
];

/** The sim knobs set in `env`, as the `define` that hands them to a browser test (which has no
 *  `process.env`): a browser sim then runs as many runs, on the seed, the run was started with. */
export function sim_define(env: Readonly<Record<string, string | undefined>>): {
	__OGYGIA_SIM_ENV__: string;
} {
	const knobs: Record<string, string> = {};
	for (const k of SIM_KNOBS) {
		const v = env[k];
		if (v !== undefined && v !== '') knobs[k] = v;
	}
	return { __OGYGIA_SIM_ENV__: JSON.stringify(knobs) };
}

/** ogygia's macros over each package whose build runs them (./macro-packages.ts), as build plugins:
 *  a test that reads such a package's source by path reads it as that package's build compiles it. */
export function package_sources_macros(): ReturnType<typeof package_macros>[] {
	return macro_packages().map((dir) => package_macros(dir));
}

/**
 * A package's Vitest config. A test that reads core's source by path reads it as core's build
 * compiles it (`core_macros()`), and that source reads core's own `#` imports from source too (the
 * `ogygia-source` condition); `@ogygia/core` itself resolves to its dist for everyone. The same for
 * every package whose build runs the macros ({@link package_sources_macros}).
 * `heisenbench_record()` adds nothing, unless the measurement-source gate records the tests' inputs.
 */
/**
 * Every package's test and hook time limit. Vitest's own (5 s, 10 s) sit close to what a quick test
 * takes on a runner busy with the rest of the suite, so a correct test timed out there and every
 * later PR paid a rerun (#1157, #1473, #2020, #2027, #2084, #2678). A limit here only catches a
 * hang; speed is counted by Heisenbench, never by a timeout.
 */
export const TEST_TIMEOUTS = { testTimeout: 30_000, hookTimeout: 30_000 } as const;

const VITE_CLIENT_RE = /\/vite\/dist\/client\/client\.mjs$/;
const ANUMANA_ENVIRONMENT = 'anumana';

function load_vite_client(id: string): string | undefined {
	return VITE_CLIENT_RE.test(id) ? 'export const injectQuery = (url) => url;' : undefined;
}

function in_anumana(environment: { name: string }): boolean {
	return environment.name === ANUMANA_ENVIRONMENT;
}

/**
 * What anumana needs from a package's own config, with `OGYGIA_ANUMANA=1` only: anumana loads a
 * model with the config file's own plugins (not a project's), in an environment of its own.
 *
 * - Vite's client: anumana loads a model as Vite serves a browser in dev, so a module with an
 *   `import()` of a computed URL (the runtime's code-origins) would load Vite's client, which
 *   reaches for a WebSocket while modules load. It gets Vite's `injectQuery` alone, which leaves a
 *   URL as it is.
 * - `stand_ins`: a Node module (`node:crypto`) by the file that stands for it, in anumana's
 *   environment only (anumana loads no Node module that no plugin stands for).
 */
export function anumana_plugins(stand_ins: Readonly<Record<string, string>> = {}): Plugin[] {
	if (process.env.OGYGIA_ANUMANA !== '1') return [];
	const stand_in: Plugin = {
		name: 'ogygia:anumana-stand-ins',
		enforce: 'pre',
		applyToEnvironment: in_anumana,
		resolveId: stand_in_of.bind(undefined, stand_ins)
	};
	return [
		{
			name: 'ogygia:anumana-vite-client',
			enforce: 'pre',
			applyToEnvironment: in_anumana,
			load: load_vite_client
		},
		...(Object.keys(stand_ins).length === 0 ? [] : [stand_in])
	];
}

function stand_in_of(stand_ins: Readonly<Record<string, string>>, id: string): string | undefined {
	return stand_ins[id];
}

/** A package's `anumana` project: its models, `test/anumana/*.anumana.ts`, with anumana's Vite
 *  plugin (`anumana`). */
export function anumana_project(anumana: Plugin): {
	extends: true;
	plugins: Plugin[];
	test: { name: string; include: string[]; environment: 'node' };
} {
	return {
		extends: true,
		plugins: [anumana],
		test: { name: 'anumana', include: ['test/anumana/*.anumana.ts'], environment: 'node' }
	};
}

export function pluginTests(): ViteUserConfig {
	return {
		plugins: [
			...anumana_plugins(),
			core_macros(),
			...package_sources_macros(),
			svelte(),
			...heisenbench_record()
		],
		define: sim_define(process.env),
		resolve: { alias: stub_aliases(), conditions: ['ogygia-source', ...defaultClientConditions] },
		ssr: { resolve: { conditions: ['ogygia-source', ...defaultServerConditions] } },
		test: { include: ['test/**/*.test.ts'], environment: 'node', ...TEST_TIMEOUTS }
	};
}
