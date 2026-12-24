import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import type { Plugin } from 'vite';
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
const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));

function source_of(name: string, subpath: string): string | null {
	const manifest = `${PACKAGES}${name}/package.json`;
	if (!existsSync(manifest)) return null;
	const exports = (
		JSON.parse(readFileSync(manifest, 'utf8')) as { exports?: Record<string, unknown> }
	).exports;
	const entry = exports?.[`.${subpath}`];
	const target =
		typeof entry === 'string' ? entry : (entry as { default?: unknown } | undefined)?.default;
	if (typeof target !== 'string') return null;
	const file = target.replace(/^\.\/dist\/(.+)\.js$/, './src/$1.ts');
	if (!file.startsWith('./src/')) return null;
	const path = `${PACKAGES}${name}/${file.slice(2)}`;
	return existsSync(path) ? path : null;
}

/**
 * For the anumana models only (`OGYGIA_ANUMANA=1`): `@ogygia/<name>` and each of its subpaths load
 * from the package's source, not its build. The build strips every `bug()` (`strip()` from
 * `anumana/build`), so a model that read a package's build could never turn on a bug planted in it.
 * An export `./dist/x.js` loads as `./src/x.ts`. In {@link pluginTests}'s root plugins (the loader
 * reads only the root's), and only when `OGYGIA_ANUMANA=1`.
 */
export function anumana_sources(): Plugin {
	return {
		name: 'ogygia:anumana-sources',
		enforce: 'pre',
		resolveId(id) {
			const m = /^@ogygia\/([a-z-]+)(\/[^?]*)?$/.exec(id);
			return m === null ? null : source_of(m[1]!, m[2] ?? '');
		}
	};
}

export const TEST_TIMEOUTS = { testTimeout: 30_000, hookTimeout: 30_000 } as const;

export function pluginTests(): ViteUserConfig {
	return {
		plugins: [
			...(process.env.OGYGIA_ANUMANA === '1' ? [anumana_sources()] : []),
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
