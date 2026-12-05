/**
 * The plugin's own hooks, called the way Vite calls them, on a small app in a temp dir: no Vite
 * server, no bundler. Each test pins what a hook RETURNS or WRITES (the config it hands Vite, the
 * id it resolves, the module it loads, the file it leaves on disk, the message it sends the
 * browser), never the plugin's inner maps, so the per-leg rework of vite/index.ts keeps them.
 */
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { uneval } from 'devalue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	APP_SHIMS,
	CORE_ROOT,
	OGYGIA_INJECTED_FILES,
	OGYGIA_INJECTED_IMPORTS,
	OGYGIA_REGION_MODULES,
	OGYGIA_VERSION,
	OWN_PACKAGE_NAMES,
	QUERY_MAKERS,
	STUB_PATHS,
	STUB_STATE
} from '@ogygia/core/contract';
import { dedent, type BarrelLeftReason } from '@ogygia/core/contract';
import { ogygia } from '../src/vite/index.ts';
import { definePlugin } from '../src/vite/plugin-api.ts';
import { keep_client_dir } from '../src/kit.ts';
import { server_handoff_json, server_handoff_path } from '../src/link/emit-gate.ts';

/** A runtime a server leg could name: every feature (marks not sealed), so any client scan fits it. */
const EVERY_FEATURE = { marks: {}, feature_hash: '00000000' };
import { foucCssVirtualId, foucScopedVirtualId, FOUC_CSS_PREFIX } from '../src/fouc-css.ts';
import { EVERY_BARREL } from '../src/exports/index.ts';
import { remote_hash_of } from '../src/link/island-deps.ts';
import { BuildCache, __set_build_cache_root } from '../src/build-cache.ts';
import { scan_entry_pattern } from '../src/vite/paths.ts';
import { load_kit_config } from '../src/vite/kit-dirs.ts';
import { Compiler } from '../src/driver.ts';
import { DEV_CLIENT_MAPS, DEV_MAPS, DEV_PAGE_KEYS } from '../src/vite/dev-maps.ts';
import type { OgygiaOptions } from '../src/vite/options.ts';

const APP_STATE = APP_SHIMS['$app/state'];
type Command = 'build' | 'serve';
type Leg = 'ssr' | 'client';
// (the hooks and configs are typed as Vite's; a test calls and reads them as plain data)
// oxlint-disable-next-line typescript/no-explicit-any
type Loose = Record<string, any>;
type Hooks = Loose;

let root = '';
let saved_secret: string | undefined;
let saved_rules: string | undefined;
beforeEach(() => {
	root = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-hooks-')));
	saved_secret = process.env.OGYGIA_SECRET;
	saved_rules = process.env.OGYGIA_RULES;
	delete process.env.OGYGIA_SECRET;
	delete process.env.OGYGIA_RULES;
});
afterEach(() => {
	rmSync(root, { recursive: true, force: true });
	__set_build_cache_root(undefined);
	if (saved_secret === undefined) delete process.env.OGYGIA_SECRET;
	else process.env.OGYGIA_SECRET = saved_secret;
	if (saved_rules === undefined) delete process.env.OGYGIA_RULES;
	else process.env.OGYGIA_RULES = saved_rules;
});

/** Where the keep-client route goes in the app's routes dir. */
const keep = (routes = 'src/routes') => keep_client_dir(path.join(root, routes));

const write = (rel: string, text: string) => {
	const abs = path.join(root, rel);
	mkdirSync(path.dirname(abs), { recursive: true });
	writeFileSync(abs, text);
	return abs;
};

/** An app with one island (`Counter`, a `visible` wake) on a page; `csr` is the page's option. */
function app({ csr = false }: { csr?: boolean } = {}): void {
	write('src/lib/Counter.svelte', '<button>+</button>\n');
	write(
		'src/routes/+page.svelte',
		dedent`
			<script>
				import Counter from '$lib/Counter.svelte' with { wake: 'visible' };
			</script>
			<Counter />
		`
	);
	write('src/routes/+layout.ts', `export const csr = ${csr};\n`);
}

/** What a hook's `this` carries: its environment (the leg), and the bundler calls it makes. */
function hook_this(leg: Leg) {
	const emitted: Array<Record<string, unknown>> = [];
	return {
		environment: { name: leg, config: { consumer: leg === 'ssr' ? 'server' : 'client' } },
		emitted,
		emitFile(chunk: Record<string, unknown>) {
			emitted.push(chunk);
			return `ref${emitted.length}`;
		},
		// (the app's own resolver: `$lib` and relative paths)
		resolve: async (spec: string, importer?: string) =>
			spec.startsWith('$lib/')
				? { id: path.join(root, 'src/lib', spec.slice(5)) }
				: spec.startsWith('.') && importer
					? { id: path.resolve(path.dirname(importer), spec) }
					: null,
		getFileName: (ref: string) => `_app/immutable/${ref}.js`,
		getModuleInfo: () => null,
		getModuleIds: () => [][Symbol.iterator](),
		error(e: unknown): never {
			throw e;
		}
	};
}

interface Setup {
	p: Hooks;
	/** what the `config` hook handed Vite */
	given: Loose;
	/** what the late `ogygia:kit` config hook handed Vite, if anything */
	late: Loose | undefined;
	/** the resolved config `configResolved` saw (and may have written into) */
	resolved: Loose;
	/** a plugin's stage host (`ogygia:source`, `ogygia:post`), from the same `ogygia()` */
	stage: (name: 'source' | 'post') => Hooks;
}

/** The plugin, through `config` and `configResolved`, as Vite runs them for `command`. */
async function setup(
	command: Command,
	{
		options = {},
		plugins = [],
		resolved = {}
	}: { options?: OgygiaOptions; plugins?: unknown[]; resolved?: Record<string, unknown> } = {}
): Promise<Setup> {
	const list = ogygia(options);
	const p = list.find((x) => x.name === 'ogygia') as Hooks;
	const mode = command === 'serve' ? 'development' : 'production';
	const t = hook_this('ssr');
	const given = await p.config.handler.call(t, { root, plugins }, { command, mode });
	const config: Loose = {
		root,
		base: '/',
		command,
		mode,
		plugins: [],
		define: {},
		// (Kit's own alias)
		resolve: { alias: [{ find: '$lib', replacement: path.join(root, 'src/lib') }] },
		build: {},
		logger: { warn: () => {} },
		optimizeDeps: {},
		...resolved
	};
	// (Vite runs the late config hooks after Kit's own, which add its `$app` alias)
	const late = list.find((x) => x.name === 'ogygia:kit') as Hooks | undefined;
	const late_given = await late?.config?.handler.call(
		t,
		{ root, plugins, resolve: config.resolve },
		{ command, mode }
	);
	if (late_given?.define) given.define = { ...given.define, ...late_given.define };
	if (late_given?.resolve) given.resolve = { ...given.resolve, ...late_given.resolve };
	p.configResolved.call(t, config);
	const stage = (name: 'source' | 'post') => list.find((x) => x.name === `ogygia:${name}`) as Hooks;
	return { p, given, late: late_given, resolved: config, stage };
}

async function begin(p: Hooks, ...legs: Leg[]): Promise<Hooks> {
	for (const leg of legs) await p.buildStart.call(hook_this(leg));
	return p;
}

async function resolve(p: Hooks, spec: string, leg: Leg, importer?: string): Promise<unknown> {
	return p.resolveId.call(hook_this(leg), spec, importer, { ssr: leg === 'ssr' });
}

/** A virtual module's text, resolved then loaded as the bundler would. */
async function load(p: Hooks, spec: string, leg: Leg): Promise<string | null> {
	const host = path.join(root, 'src/routes/+page.svelte');
	const r = (await resolve(p, spec, leg, host)) as string | { id: string } | null;
	const id = r === null ? null : typeof r === 'string' ? r : r.id;
	if (!id) throw new Error(`${spec} did not resolve`);
	const out = await p.load.call(hook_this(leg), id, { ssr: leg === 'ssr' });
	return out === null ? null : typeof out === 'string' ? out : out.code;
}

it('a svelte config that still calls ogygia.extensions() or ogygia.preprocess() stops with a coded error pointing at @ogygia/content/vite, not a bare TypeError', () => {
	for (const name of ['extensions', 'preprocess'] as const) {
		let thrown: unknown;
		try {
			ogygia[name]();
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toMatchObject({ name: 'OgygiaError', code: 'config_helper_moved' });
		expect((thrown as Error).message).toContain(`ogygia.${name}() is gone`);
		expect((thrown as Error).message).toContain('@ogygia/content/vite');
	}
});

describe('the config hook', () => {
	it('dev pre-declares the deps every island imports; a build declares none', async () => {
		app();
		const dev = (await setup('serve')).given;
		expect(dev.optimizeDeps.include).toEqual([
			'svelte',
			'svelte/internal/client',
			'svelte/server',
			'ogygia > @ogygia/core > devalue'
		]);
		expect((await setup('build')).given.optimizeDeps.include).toEqual([]);
	});

	it("what ogygia hands Vite: one Kit (deduped once Kit's own config names the running copy), itself SSR-inlined and never pre-bundled, its files served, entry exports kept", async () => {
		app();
		const { p, given, late } = await setup('build');
		expect(p.config.order).toBe('pre');
		expect(given.resolve.dedupe).toEqual(['@sveltejs/kit']);
		expect(late).not.toHaveProperty('ssr');
		expect(given.ssr.noExternal).toEqual(['esm-env', ...OWN_PACKAGE_NAMES]);
		expect(given.optimizeDeps.exclude).toEqual([...OWN_PACKAGE_NAMES]);
		expect(given.server.fs.allow).toEqual([CORE_ROOT]);
		expect(given.build.rolldownOptions.preserveEntrySignatures).toBe('exports-only');
	});

	it("an ogygia plugin's package is SSR-inlined and kept out of the optimizer, like ogygia", async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const listed = definePlugin({ name: 'x-tool' });
		const { given } = await setup('serve', { plugins: [listed] });
		expect(given.ssr.noExternal).toContain('x-tool');
		expect(given.optimizeDeps.exclude).toContain('x-tool');
	});

	it("the router options, the version and the dev server's HMR bridge compile in as constants", async () => {
		app();
		const dev = (await setup('serve')).given.define;
		const off = (await setup('build', { options: { router: { forms: false, serverDelta: true } } }))
			.given.define;
		expect(dev.__OGYGIA_VERSION__).toBe(JSON.stringify(OGYGIA_VERSION));
		expect(off.__OGYGIA_VERSION__).toBe(JSON.stringify(OGYGIA_VERSION));
		expect([dev.__OGYGIA_CONTINUITY_FORMS__, dev.__OGYGIA_SERVER_DELTA__]).toEqual([
			'true',
			'false'
		]);
		expect([off.__OGYGIA_CONTINUITY_FORMS__, off.__OGYGIA_SERVER_DELTA__]).toEqual([
			'false',
			'true'
		]);
		expect(JSON.parse(dev.__OGYGIA_DEV_HMR_URL__)).not.toBe('');
		expect(JSON.parse(off.__OGYGIA_DEV_HMR_URL__)).toBe('');
	});

	it("the app's own Kit major compiles in", async () => {
		app();
		write(
			'node_modules/@sveltejs/kit/package.json',
			JSON.stringify({ name: '@sveltejs/kit', version: '3.1.0' })
		);
		expect((await setup('serve')).given.define.__OGYGIA_KIT_MAJOR__).toBe('3');
		write(
			'node_modules/@sveltejs/kit/package.json',
			JSON.stringify({ name: '@sveltejs/kit', version: '2.9.0' })
		);
		expect((await setup('serve')).given.define.__OGYGIA_KIT_MAJOR__).toBe('2');
	});

	it('the rules fold in only under OGYGIA_RULES=1', async () => {
		app();
		expect((await setup('serve')).given.define.__OGYGIA_RULES__).toBe('false');
		process.env.OGYGIA_RULES = '1';
		expect((await setup('serve')).given.define.__OGYGIA_RULES__).toBe('true');
	});

	it('the client plugins are no define: the boot reads them off ogygia:boot/hooks', async () => {
		app();
		const { define } = (await setup('serve')).given;
		expect(define.__OGYGIA_KIT_PAGES__).toBeDefined();
		expect(Object.keys(define).filter((d) => /^__OGYGIA_(CLIENT_PLUGINS|HOOK_)/.test(d))).toEqual(
			[]
		);
	});

	// KIT PAGES (kit.ts `kit_may_hydrate`): the runtime's and island code's mixed-mode paths compile
	// in unless the build PROVES Kit hydrates no document of the app.
	const kit_pages = async (command: Command, plugins: unknown[] = []) =>
		(await setup(command, { plugins })).given.define.__OGYGIA_KIT_PAGES__;

	it('EXCLUDE: a build whose every route is csr = false compiles the mixed-mode code out', async () => {
		app();
		expect(await kit_pages('build')).toBe('false');
	});

	it('INCLUDE: a csr = true page compiles it in', async () => {
		app();
		write('src/routes/admin/+page.ts', 'export const csr = true;\n');
		write('src/routes/admin/+page.svelte', '<h1>admin</h1>\n');
		expect(await kit_pages('build')).toBe('true');
	});

	it('UNPROVABLE: a csr only Kit can read compiles it in', async () => {
		app();
		write('src/routes/admin/+page.ts', 'export const csr = !import.meta.env.SSR;\n');
		write('src/routes/admin/+page.svelte', '<h1>admin</h1>\n');
		expect(await kit_pages('build')).toBe('true');
	});

	it('the dev server and a federated build keep it, whatever the routes say', async () => {
		app();
		expect(await kit_pages('serve')).toBe('true');
		write('node_modules/x-host/package.json', JSON.stringify({ name: 'x-host' }));
		const host = definePlugin({ name: 'x-host', build: (b) => b.foreignHydrate() });
		expect(await kit_pages('build', [host])).toBe('true');
	});

	it('a standalone build runs none of the ogygia plugins listed beside it', async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		let built = 0;
		const listed = definePlugin({ name: 'x-tool', build: () => void built++ });
		await setup('build', { plugins: [listed] });
		expect(built).toBe(1);
		await setup('build', { plugins: [listed], options: { standalone: true } });
		expect(built).toBe(1);
	});

	it("core's events compile in when a plugin asks, lazily when it asks for lazy", async () => {
		app();
		const off = (await setup('serve')).given.define;
		expect([off.__OGYGIA_DEVTOOLS__, off.__OGYGIA_DEVTOOLS_LAZY__]).toEqual(['false', 'false']);
		// (a plugin's name is its package's)
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const eager = definePlugin({ name: 'x-tool', build: (b) => b.events() });
		const on = (await setup('serve', { plugins: [eager] })).given.define;
		expect([on.__OGYGIA_DEVTOOLS__, on.__OGYGIA_DEVTOOLS_LAZY__]).toEqual(['true', 'false']);
		const lazy = definePlugin({ name: 'x-tool', build: (b) => b.events({ lazy: true }) });
		const late = (await setup('serve', { plugins: [lazy] })).given.define;
		expect([late.__OGYGIA_DEVTOOLS__, late.__OGYGIA_DEVTOOLS_LAZY__]).toEqual(['true', 'true']);
	});

	it('a dependency that declares ogygia files is SSR-inlined and kept out of the optimizer, once', async () => {
		app();
		write('package.json', JSON.stringify({ dependencies: { 'x-widget': '1.0.0' } }));
		write(
			'node_modules/x-widget/package.json',
			JSON.stringify({ name: 'x-widget', ogygia: { files: ['./src'] } })
		);
		write('node_modules/x-widget/src/Widget.svelte', '<p>widget</p>\n');
		const { p, given } = await setup('serve');
		expect(given.ssr.noExternal).toContain('x-widget');
		expect(given.optimizeDeps.exclude).toContain('x-widget');
		// (Kit runs the config hook more than once)
		const again = await p.config.handler.call(
			hook_this('ssr'),
			{ root, plugins: [] },
			{ command: 'serve', mode: 'development' }
		);
		expect(again.ssr.noExternal.filter((n: string) => n === 'x-widget')).toHaveLength(1);
	});

	it("a build of an all-csr=false app injects Kit's keep-client route", async () => {
		app();
		await setup('build');
		expect(existsSync(path.join(keep(), '+layout.ts'))).toBe(true);
		// (a layout with no page under it: Kit builds its client, and no URL serves it)
		expect(readdirSync(keep(), { recursive: true })).toEqual(['+layout.ts']);
		expect(readFileSync(path.join(keep(), '+layout.ts'), 'utf8')).toMatch(
			/^export const csr = true;$/m
		);
	});

	it('the keep-client route goes at process exit, armed once however often Vite configures', async () => {
		app();
		const before = new Set(process.listeners('exit'));
		const { p } = await setup('build');
		await p.config.handler.call(
			hook_this('ssr'),
			{ root },
			{ command: 'build', mode: 'production' }
		);
		const armed = process.listeners('exit').filter((l) => !before.has(l));
		expect(armed).toHaveLength(1);
		process.off('exit', armed[0]);
		(armed[0] as () => void)();
		expect(existsSync(keep())).toBe(false);
	});

	it('a keep-client route the exit cannot remove stays on disk, and the exit goes on', async () => {
		app();
		const before = new Set(process.listeners('exit'));
		await setup('build');
		const armed = process.listeners('exit').filter((l) => !before.has(l));
		expect(armed).toHaveLength(1);
		process.off('exit', armed[0]);
		chmodSync(keep(), 0o555);
		try {
			expect(() => (armed[0] as () => void)()).not.toThrow();
		} finally {
			chmodSync(keep(), 0o755);
		}
		expect(existsSync(path.join(keep(), '+layout.ts'))).toBe(true);
	});

	it('a keep-client route left on disk is not one of the routes that decide it', async () => {
		app();
		write(path.relative(root, path.join(keep(), '+layout.ts')), 'export const csr = true;\n');
		await setup('build');
		expect(existsSync(path.join(keep(), '+layout.ts'))).toBe(true);
	});

	it("the keep-client route goes in the routes dir the app's Kit config names", async () => {
		write('svelte.config.js', "export default { kit: { files: { routes: 'src/pages' } } };\n");
		write('src/pages/+page.svelte', '<p>page</p>\n');
		write('src/pages/+layout.ts', 'export const csr = false;\n');
		await setup('build');
		expect(existsSync(path.join(keep('src/pages'), '+layout.ts'))).toBe(true);
		expect(existsSync(keep())).toBe(false);
	});

	it('a build of an app Kit hydrates sweeps a stale keep-client route', async () => {
		app({ csr: true });
		write(path.relative(root, path.join(keep(), '+layout.ts')), '// stale\n');
		await setup('build');
		expect(existsSync(keep())).toBe(false);
	});

	it('the dev server and a standalone build never inject it', async () => {
		app();
		await setup('serve');
		expect(existsSync(keep())).toBe(false);
		await setup('build', { options: { standalone: true } });
		expect(existsSync(keep())).toBe(false);
	});
});

describe('configResolved', () => {
	it('an app-dir define that is not JSON keeps the `_app` default, and nothing throws', async () => {
		app();
		await expect(
			setup('build', { resolved: { define: { __SVELTEKIT_APP_DIR__: 'not json' } } })
		).resolves.toBeTruthy();
	});

	it('the dev server sweeps a keep-client route a crashed build left', async () => {
		app();
		write(path.relative(root, path.join(keep(), '+layout.ts')), '// stale\n');
		await setup('serve');
		expect(existsSync(keep())).toBe(false);
	});

	it("dev hands Vite's scanner each island file as an entry, after the app's own, once", async () => {
		app();
		const own = '/elsewhere/entry.ts';
		const page = path.join(root, 'src/routes/+page.svelte');
		const { resolved } = await setup('serve', {
			resolved: { optimizeDeps: { entries: own } }
		});
		expect(resolved.optimizeDeps.entries[0]).toBe(own);
		expect(resolved.optimizeDeps.entries).toContain(path.join(root, 'src/lib/Counter.svelte'));
		expect(resolved.optimizeDeps.entries).toContain(page);
		const listed = await setup('serve', { resolved: { optimizeDeps: { entries: [page] } } });
		expect(listed.resolved.optimizeDeps.entries.filter((e: string) => e === page)).toHaveLength(1);
	});

	it('a scan entry is a glob: a route group or a [param] dir in its path is escaped', async () => {
		app();
		write('src/lib/Card.svelte', '<p>card</p>\n');
		write(
			'src/routes/(shop)/[id]/+page.svelte',
			dedent`
				<script>
					import Card from '$lib/Card.svelte' with { wake: 'visible' };
				</script>
				<Card />
			`
		);
		const { resolved } = await setup('serve');
		const host = resolved.optimizeDeps.entries.find((e: string) => e.includes('shop'));
		expect(host).toBe(scan_entry_pattern(path.join(root, 'src/routes/(shop)/[id]/+page.svelte')));
		expect(host).not.toContain('(shop)/[id]');
	});

	it('a hand-built config with no optimizeDeps gets one, holding the islands', async () => {
		app();
		const { resolved } = await setup('serve', { resolved: { optimizeDeps: undefined } });
		expect(resolved.optimizeDeps.entries).toContain(path.join(root, 'src/lib/Counter.svelte'));
	});

	it("dev warns once when the app's own optimizer include names ogygia; a build does not", async () => {
		app();
		const warned = async (command: Command) => {
			const said: string[] = [];
			await setup(command, {
				resolved: {
					optimizeDeps: { include: ['ogygia/runtime', 'svelte', 'ogygia'] },
					logger: { warn: (m: string) => void said.push(m) }
				}
			});
			return said;
		};
		const dev = await warned('serve');
		expect(dev).toHaveLength(1);
		expect(dev[0]).toContain('ogygia/runtime, ogygia');
		expect(await warned('build')).toEqual([]);
	});

	it("a second configResolved (a builder's next environment) keeps the program the first one built", async () => {
		app();
		const { p, resolved } = await setup('serve');
		// (a host outside src: no prescan finds it, only its transform)
		const island = write('elsewhere/Late.svelte', '<p>late</p>\n');
		const host = write(
			'elsewhere/Host.svelte',
			dedent`
				<script>
					import Late from './Late.svelte' with { wake: 'visible' };
				</script>
				<Late />
			`
		);
		const hears = () => {
			const s = { ws: { send() {} }, moduleGraph: { getModuleById: () => null } };
			return p.handleHotUpdate({ file: island, server: s });
		};
		await p.transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true });
		expect(hears()).toEqual([]);
		p.configResolved.call(hook_this('client'), { ...resolved, optimizeDeps: {} });
		expect(hears()).toEqual([]);
	});

	it("the build cache lives under the configured app's node_modules", async () => {
		app();
		await setup('build');
		expect(new BuildCache('x').dir()).toBe(path.join(root, 'node_modules', '.ogygia', 'x'));
	});

	it("a plugin's own pages are compiled, but never handed to the scanner as the app's entries", async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const ui = path.join(root, 'node_modules/x-tool/ui');
		write('node_modules/x-tool/ui/Pane.svelte', '<p>pane</p>\n');
		write(
			'node_modules/x-tool/ui/Page.svelte',
			dedent`
				<script>
					import Pane from './Pane.svelte' with { wake: 'visible' };
				</script>
				<Pane />
			`
		);
		const plugin = definePlugin({
			name: 'x-tool',
			build: (b) => b.files({ root: path.join(root, 'node_modules/x-tool'), dirs: [ui] })
		});
		const { resolved } = await setup('serve', { plugins: [plugin] });
		expect(resolved.optimizeDeps.entries).toContain(path.join(root, 'src/lib/Counter.svelte'));
		expect(resolved.optimizeDeps.entries.filter((e: string) => e.includes('x-tool'))).toEqual([]);
	});

	it('a build leaves the scan entries alone', async () => {
		app();
		const { resolved } = await setup('build', {
			resolved: { optimizeDeps: { entries: ['a.ts'] } }
		});
		expect(resolved.optimizeDeps.entries).toEqual(['a.ts']);
	});

	it("the runtime is named under Kit's appDir; a define that is not a name keeps _app", async () => {
		app();
		const url = async (define: Record<string, unknown>) => {
			const p = await begin((await setup('build', { resolved: { define } })).p, 'ssr');
			const code = (await load(p, 'ogygia:server/runtime-url', 'ssr')) ?? '';
			const out = p.renderChunk.call(
				hook_this('ssr'),
				code,
				{ fileName: 'url.js' },
				{},
				{
					chunks: {}
				}
			);
			return out?.code ?? code;
		};
		expect(await url({ __SVELTEKIT_APP_DIR__: JSON.stringify('custom') })).toMatch(/"\/?custom\//);
		for (const define of [
			{},
			{ __SVELTEKIT_APP_DIR__: 'not json' },
			{ __SVELTEKIT_APP_DIR__: JSON.stringify('') },
			{ __SVELTEKIT_APP_DIR__: JSON.stringify(7) },
			{ __SVELTEKIT_APP_DIR__: 7 }
		])
			expect(await url(define), JSON.stringify(define)).toMatch(/"\/?_app\//);
	});
});

describe('the signing secret', () => {
	const STRONG = 'a-secret-of-thirty-two-bytes-ok!';
	const had_secret = async (p: Hooks) =>
		/build_had_secret\W+true/.test(
			(await load(await begin(p, 'ssr'), 'ogygia:server/secret', 'ssr')) ?? ''
		);

	it('a build refuses a short OGYGIA_SECRET; the dev server takes it', async () => {
		app();
		process.env.OGYGIA_SECRET = 'short';
		await expect(setup('build')).rejects.toMatchObject({ code: 'secret_too_short' });
		await expect(setup('serve')).resolves.toBeDefined();
	});

	it('a strong secret salts the build; none leaves it unsalted', async () => {
		app();
		expect(await had_secret((await setup('build')).p)).toBe(false);
		process.env.OGYGIA_SECRET = STRONG;
		expect(await had_secret((await setup('build')).p)).toBe(true);
	});

	it("is read from the app's .env, in its envDir, unless envDir is off", async () => {
		app();
		write('.env', `OGYGIA_SECRET=${STRONG}\n`);
		expect(await had_secret((await setup('build', { resolved: { envDir: false } })).p)).toBe(false);
		expect(process.env.OGYGIA_SECRET).toBeUndefined();
		expect(await had_secret((await setup('build', { resolved: { envDir: 'nowhere' } })).p)).toBe(
			false
		);
		expect(await had_secret((await setup('build')).p)).toBe(true);
		expect(process.env.OGYGIA_SECRET).toBe(STRONG);
	});

	it('region ids are salted from the secret alone, so every build of one secret mints the same ids', async () => {
		app();
		const host = path.join(root, 'src/routes/+page.svelte');
		const compiled = async () =>
			(
				await (
					await begin((await setup('build')).p, 'ssr')
				).transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true })
			).code as string;
		const unsalted = await compiled();
		process.env.OGYGIA_SECRET = STRONG;
		const salted = await compiled();
		expect(await compiled()).toBe(salted);
		expect(salted).not.toBe(unsalted);
	});

	it('each build bakes a fresh key of its own into the server', async () => {
		app();
		const key = async () =>
			/build_key = "([0-9a-f]{64})"/.exec(
				(await load(await begin((await setup('build')).p, 'ssr'), 'ogygia:server/secret', 'ssr')) ??
					''
			)?.[1];
		const [a, b] = [await key(), await key()];
		expect(a).toBeDefined();
		expect(a).not.toBe(b);
	});

	it('a secret already in the environment wins over the .env file', async () => {
		app();
		write('.env', 'OGYGIA_SECRET=short\n');
		process.env.OGYGIA_SECRET = STRONG;
		await expect(setup('build')).resolves.toBeDefined();
		expect(process.env.OGYGIA_SECRET).toBe(STRONG);
	});
});

describe('resolveId', () => {
	it("the browser's Kit remote runtime is Kit's own remote functions behind ogygia's query makers; the server's is Kit's", async () => {
		app();
		const { p } = await setup('serve');
		expect(await resolve(p, '__sveltekit/remote', 'client')).toBe(QUERY_MAKERS);
		const kits = (await resolve(p, '__sveltekit/remote', 'client', QUERY_MAKERS)) as string;
		expect(kits).toMatch(/remote-functions\/index\.js$/);
		expect(await resolve(p, '__sveltekit/remote', 'ssr')).toBe(null);

		const remote_file = path.join(root, 'src/lib/x.remote.ts');
		const relative = path.relative(path.dirname(remote_file), kits).split(path.sep).join('/');
		expect(await resolve(p, relative, 'client', remote_file)).toBe(QUERY_MAKERS);
		expect(await resolve(p, relative, 'ssr', remote_file)).toBe(null);
	});

	it("a Kit without its client remote functions fails the browser's remote runtime by name", async () => {
		app();
		write('node_modules/@sveltejs/kit/package.json', JSON.stringify({ name: '@sveltejs/kit' }));
		const { p } = await setup('serve');
		await expect(resolve(p, '__sveltekit/remote', 'client')).rejects.toThrow(
			/kit_remote_src_missing/
		);
		expect(await resolve(p, '__sveltekit/remote', 'ssr')).toBe(null);
	});

	it("Kit's remote functions get stub paths and state in the browser, from their own dir only", async () => {
		app();
		const { p } = await setup('serve');
		const kit = '/n/@sveltejs/kit/src/runtime/client/remote-functions/query.js';
		expect(await resolve(p, '#app/paths', 'client', kit)).toBe(STUB_PATHS);
		expect(await resolve(p, '#app/state/client', 'client', kit)).toBe(STUB_STATE);
		expect(await resolve(p, '../state.svelte.js', 'client', kit)).toBe(STUB_STATE);
		expect(await resolve(p, '#app/paths', 'ssr', kit)).not.toBe(STUB_PATHS);
		expect(await resolve(p, '#app/paths', 'client', '/n/app/src/x.ts')).not.toBe(STUB_PATHS);
		expect(await resolve(p, '#app/state/client', 'client', undefined)).not.toBe(STUB_STATE);
	});

	it("ogygia's injected imports resolve to its own files, even on an instance Vite never configured", async () => {
		const p = ogygia().find((x) => x.name === 'ogygia') as Hooks;
		for (const spec of OGYGIA_INJECTED_IMPORTS)
			expect(await p.resolveId.call({}, spec, '\0ogygia:region/x.js', {}), spec).toBe(
				OGYGIA_INJECTED_FILES[spec]
			);
	});

	it("an island's closure follows the app's aliases, in Vite's object form as in its array form", async () => {
		write('src/routes/+layout.ts', 'export const csr = false;\n');
		write(
			'src/routes/+page.svelte',
			dedent`
				<script>
					import Reader from '$lib/Reader.svelte' with { wake: 'load' };
				</script>
				<Reader />
			`
		);
		write(
			'src/lib/Reader.svelte',
			"<script>import { name } from '$boot/read';</script><p>{name()}</p>\n"
		);
		const helper = write(
			'src/lib/boot/read.ts',
			"import { page } from '$app/state'; export const name = () => String(page.data.name);\n"
		);
		const lib = path.join(root, 'src/lib');
		const boot = path.join(root, 'src/lib/boot');
		const shimmed = async (alias: unknown) => {
			const { p } = await setup('serve', { resolved: { resolve: { alias } } });
			return resolve(p, '$app/state', 'client', helper);
		};
		const by_array = await shimmed([
			{ find: '$lib', replacement: lib },
			{ find: '$boot', replacement: boot }
		]);
		expect(by_array).toBeTruthy();
		expect(await shimmed({ $lib: lib, $boot: boot })).toEqual(by_array);
		expect(await shimmed({ $lib: lib })).not.toEqual(by_array);
	});

	it("Region's twin imports are the awaiting ones only when the app compiles in Svelte's async mode", async () => {
		app();
		const region = [...OGYGIA_REGION_MODULES][0];
		const svelte = (async: boolean) => ({
			name: 'vite-plugin-svelte:config',
			api: { options: { compilerOptions: { experimental: { async } } } }
		});
		const twin = async (async: boolean) => {
			const { p } = await setup('serve', { resolved: { plugins: [svelte(async)] } });
			return p.resolveId.call(hook_this('client'), './LateIsland.svelte', region, {});
		};
		expect(await twin(true)).toBe(
			`${region.slice(0, region.lastIndexOf('/') + 1)}LateIslandAwait.svelte`
		);
		expect(JSON.stringify(await twin(false))).not.toContain('Await.svelte');
	});

	it("Kit's client paths module is stubbed in the browser only", async () => {
		app();
		const { p } = await setup('serve');
		expect(await resolve(p, '$app/paths/internal/client', 'client')).toBe(STUB_PATHS);
		expect(await resolve(p, '$app/paths/internal/client', 'ssr')).not.toBe(STUB_PATHS);
	});
});

describe('load', () => {
	it("a page's CSS module carries side effects; one with no path is empty and has none", async () => {
		app();
		write('src/lib/a.css', '.a { color: red; }\n');
		const { p } = await setup('serve');
		const t = hook_this('client');
		const css = await p.load.call(t, foucCssVirtualId('src/lib/a.css'), { ssr: false });
		expect(css.moduleSideEffects).toBe(true);
		const none = await p.load.call(t, `${FOUC_CSS_PREFIX}..%2Fx.js`, { ssr: false });
		expect(none).toEqual({ code: 'export {}', moduleSideEffects: false });
	});

	it("a lake's scoped CSS stays scoped when its template reads its script", async () => {
		app();
		write(
			'src/lib/Lake.svelte',
			dedent`
				<script>
					let label = 'x';
				</script>
				<p class="lake">{label}</p>
				<style>
					.lake { color: red; }
				</style>
			`
		);
		const { p } = await setup('serve');
		const out = await p.load.call(hook_this('client'), foucScopedVirtualId('src/lib/Lake.svelte'), {
			ssr: false
		});
		expect(out.moduleType).toBe('css');
		expect(out.code).toMatch(/\.lake\.svelte-[a-z0-9]+/);
		const gone = await p.load.call(
			hook_this('client'),
			foucScopedVirtualId('src/lib/Gone.svelte'),
			{
				ssr: false
			}
		);
		expect(gone).toEqual({ code: '', moduleType: 'css' });
	});
});

describe('transform', () => {
	const KIT_APP = '/x/.svelte-kit/generated/client-optimized/app.js';

	it("Kit's client app entry publishes Kit's page and the version, in the browser only", async () => {
		app();
		const p = await begin((await setup('build')).p, 'ssr', 'client');
		const client = await p.transform.call(hook_this('client'), 'export {};\n', KIT_APP, {
			ssr: false
		});
		expect(client.code).toContain("Symbol.for('ogygia.kit-page')");
		expect(client.code).toContain('__ogygia');
		expect(client.map).toBe(null);
		expect(await p.transform.call(hook_this('ssr'), 'export {};\n', KIT_APP, { ssr: true })).toBe(
			null
		);
	});

	it("the page Kit's entry publishes carries Kit's own navigating and navigation, never $app/stores", async () => {
		app();
		const p = await begin((await setup('build')).p, 'ssr', 'client');
		const { code } = await p.transform.call(hook_this('client'), 'export {};\n', KIT_APP, {
			ssr: false
		});
		const published = code.slice(code.indexOf("Symbol.for('ogygia.kit-page')"));
		expect(code).toMatch(/import \{[^}]*\bnavigating as (\w+)[^}]*\} from '\$app\/state'/);
		expect(code).toMatch(/import \* as \w+ from '\$app\/navigation'/);
		expect(published).toMatch(/navigating: \w+/);
		expect(published).toMatch(/navigation: \w+/);
		expect(code).not.toContain('$app/stores');
	});

	it("Kit's client app entry is found under Kit 2's and Kit 3's generated dirs, dev and build", async () => {
		app();
		const p = await begin((await setup('build')).p, 'ssr', 'client');
		const threaded = async (id: string) =>
			(
				(await p.transform.call(hook_this('client'), 'export {};\n', id, { ssr: false })) as {
					code: string;
				} | null
			)?.code.includes("Symbol.for('ogygia.kit-page')") ?? false;
		for (const dir of ['client', 'client-optimized', 'dev/client', 'build/client'])
			expect(await threaded(`/x/out/generated/${dir}/app.js`), dir).toBe(true);
		for (const id of ['/x/out/generated/server/app.js', '/x/out/generated/client/other.js'])
			expect(await threaded(id), id).toBe(false);
	});

	it("a hook's leg is its environment: a server consumer is the server whatever its name, and ssr is", async () => {
		app();
		const { p } = await setup('serve');
		const in_env = (name: string, consumer?: string) => ({
			...hook_this('client'),
			environment: { name, config: consumer ? { consumer } : {} }
		});
		const threaded = async (t: unknown) =>
			(
				(await p.transform.call(t, 'export {};\n', KIT_APP, { ssr: false })) as {
					code: string;
				} | null
			)?.code.includes("Symbol.for('ogygia.kit-page')") ?? false;
		expect(await threaded(in_env('edge', 'server'))).toBe(false);
		expect(await threaded(in_env('ssr'))).toBe(false);
		expect(await threaded(in_env('client', 'client'))).toBe(true);
	});

	describe("Kit 3's $app/env/public (KIT-PUBLIC-ENV)", () => {
		const KIT_ENV = {
			dev: dedent`
				const { env } = globalThis.__sveltekit_dev;

				export const PUBLIC_GREETING = "hello";
				export const PUBLIC_REGION = env.PUBLIC_REGION;
			`,
			build: dedent`
				import { payload } from "../../../../node_modules/@sveltejs/kit/src/runtime/client/payload.js";
				const env = payload.env;

				export const PUBLIC_GREETING = "hello";
				export const PUBLIC_REGION = env.PUBLIC_REGION;
			`
		};
		const env_module = (mode: 'dev' | 'build') =>
			path.join(root, `.svelte-kit/generated/${mode}/env/public/client.js`);
		const IMPORT_RE = /^import \{ (\w+)(?: as (\w+))? \} from .*$/gm;
		/** The module run as the browser would: Kit's payload (`{}` where Kit never started) and the
		 *  env the server sent (`kit_env`) handed in for its imports. */
		const evaluate = (
			code: string,
			kit: Record<string, unknown> | null,
			sent: unknown,
			global: Record<string, unknown> = kit ? { __sveltekit_dev: kit } : {}
		) => {
			const out: Record<string, unknown> = {};
			const given: Record<string, unknown> = { payload: kit ?? {}, kit_env: () => sent };
			const body = code.replace(
				IMPORT_RE,
				(_, name: string, local?: string) => `const ${local ?? name} = given.${name};`
			);
			// oxlint-disable-next-line typescript/no-implied-eval -- the module text under test, its imports handed in
			new Function('given', 'globalThis', 'out', body.replaceAll('export const ', 'out.'))(
				given,
				global,
				out
			);
			return out;
		};
		const patched = async (mode: 'dev' | 'build', leg: Leg = 'client', code = KIT_ENV[mode]) => {
			app();
			const { p } = await setup(mode === 'dev' ? 'serve' : 'build');
			if (mode === 'build') await begin(p, leg);
			const out = (await p.transform.call(hook_this(leg), code, env_module(mode), {
				ssr: leg === 'ssr'
			})) as { code: string } | null;
			return out?.code ?? code;
		};

		for (const mode of ['dev', 'build'] as const) {
			it(`${mode}: reads on a document Kit never boots (csr=false), with the env the server sent`, async () => {
				expect(evaluate(await patched(mode), null, { PUBLIC_REGION: 'eu' })).toEqual({
					PUBLIC_GREETING: 'hello',
					PUBLIC_REGION: 'eu'
				});
			});

			it(`${mode}: reads Kit's own payload where Kit boots (csr=true)`, async () => {
				expect(
					evaluate(await patched(mode), { env: { PUBLIC_REGION: 'us' } }, { PUBLIC_REGION: 'eu' })
				).toEqual({ PUBLIC_GREETING: 'hello', PUBLIC_REGION: 'us' });
			});

			it(`${mode}: holds no value of its own, so an edited variable reads as the server sends it`, async () => {
				const code = await patched(mode);
				expect(code).not.toContain('"eu"');
				expect(evaluate(code, null, { PUBLIC_REGION: 'edited' }).PUBLIC_REGION).toBe('edited');
			});

			it(`${mode}: is left as Kit wrote it on the server`, async () => {
				expect(await patched(mode, 'ssr')).toBe(KIT_ENV[mode]);
			});
		}

		it('a module with only static variables is left as Kit wrote it (it reads no payload)', async () => {
			const code = dedent`
				const env = payload.env;

				export const PUBLIC_GREETING = "hello";
			`;
			expect(await patched('build', 'client', code)).toBe(code);
		});

		it('dev: a module with only static variables evaluates on a document Kit never boots, and asks the server for nothing', async () => {
			const code = await patched(
				'dev',
				'client',
				dedent`
					const { env } = globalThis.__sveltekit_dev;

					export const PUBLIC_GREETING = "hello";
				`
			);
			expect(code).not.toContain('ogygia:boot/kit-env');
			expect(evaluate(code, null, undefined)).toEqual({ PUBLIC_GREETING: 'hello' });
		});

		it('a module in a shape ogygia does not know is left alone, and says kit_env_unpatched', async () => {
			const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const code = dedent`
					const env = read_it();

					export const PUBLIC_REGION = env.PUBLIC_REGION;
				`;
				expect(await patched('build', 'client', code)).toBe(code);
				expect(warned.mock.calls.flat().join(' ')).toContain('kit_env_unpatched');
			} finally {
				warned.mockRestore();
			}
		});

		for (const read of [
			'export const { PUBLIC_REGION } = env;',
			'export const PUBLIC_REGION = env["PUBLIC_REGION"];',
			'export const PUBLIC_REGION = (0, env).PUBLIC_REGION;'
		])
			for (const mode of ['dev', 'build'] as const)
				it(`${mode}: a module that reads its env in a way ogygia does not know (${read}) is left alone, and says kit_env_unpatched`, async () => {
					const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
					try {
						const anchor =
							mode === 'dev'
								? 'const { env } = globalThis.__sveltekit_dev;'
								: 'const env = payload.env;';
						const code = `${anchor}\n\n${read}\n`;
						expect(await patched(mode, 'client', code)).toBe(code);
						expect(warned.mock.calls.flat().join(' ')).toContain('kit_env_unpatched');
					} finally {
						warned.mockRestore();
					}
				});

		it('a module with only static variables whose values name env says nothing', async () => {
			const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const code = dedent`
					const env = payload.env;

					export const PUBLIC_HOST = "env.example.com";
					export const PUBLIC_CONFIG = {env:"a",b:'env',c:\`env\`};
				`;
				expect(await patched('build', 'client', code)).toBe(code);
				expect(warned).not.toHaveBeenCalled();
			} finally {
				warned.mockRestore();
			}
		});

		for (const mode of ['dev', 'build'] as const) {
			const anchor =
				mode === 'dev' ? 'const { env } = globalThis.__sveltekit_dev;' : 'const env = payload.env;';

			it(`${mode}: a module with only static variables whose value is a regex naming env (as Kit's devalue writes it) evaluates where Kit never boots, and says nothing`, async () => {
				const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
				try {
					const code = dedent`
						${anchor}

						export const PUBLIC_PATTERN = ${uneval(/env/g)};
					`;
					const out = await patched(mode, 'client', code);
					expect(out).not.toContain('ogygia:boot/kit-env');
					if (mode === 'build') expect(out).toBe(code);
					else expect(String(evaluate(out, null, undefined).PUBLIC_PATTERN)).toBe('/env/g');
					expect(warned).not.toHaveBeenCalled();
				} finally {
					warned.mockRestore();
				}
			});

			it(`${mode}: a module with only static variables whose string value holds a dynamic read's text imports no reader, and says nothing`, async () => {
				const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
				try {
					const code = dedent`
						${anchor}

						export const PUBLIC_NOTE = ${uneval('a = env.b')};
					`;
					const out = await patched(mode, 'client', code);
					expect(out).not.toContain('ogygia:boot/kit-env');
					if (mode === 'build') expect(out).toBe(code);
					else expect(evaluate(out, null, undefined)).toEqual({ PUBLIC_NOTE: 'a = env.b' });
					expect(warned).not.toHaveBeenCalled();
				} finally {
					warned.mockRestore();
				}
			});

			it(`${mode}: a module with only static variables and comments naming env imports no reader, and says nothing`, async () => {
				const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
				try {
					const code = dedent`
						${anchor}

						// env
						/* a = env.b */
						export const PUBLIC_URL = "https://example.com"; // env
					`;
					const out = await patched(mode, 'client', code);
					expect(out).not.toContain('ogygia:boot/kit-env');
					if (mode === 'build') expect(out).toBe(code);
					else
						expect(evaluate(out, null, undefined)).toEqual({ PUBLIC_URL: 'https://example.com' });
					expect(warned).not.toHaveBeenCalled();
				} finally {
					warned.mockRestore();
				}
			});

			it(`${mode}: the empty module Kit writes for an app with no src/env.js is left as Kit wrote it, and says nothing`, async () => {
				const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
				try {
					for (const code of ['', '\n']) expect(await patched(mode, 'client', code)).toBe(code);
					expect(warned).not.toHaveBeenCalled();
				} finally {
					warned.mockRestore();
				}
			});
		}

		describe("Kit 2's $env/dynamic/public and explicit $app/env/public (#2211)", () => {
			const GLOBAL = { dev: 'globalThis.__sveltekit_dev', build: 'globalThis.__sveltekit_1x2y3z' };
			const DYNAMIC = '\0virtual:env/dynamic/public';
			const EXPLICIT = '\0virtual:__sveltekit/env/public/client';
			const kit2_module = (id: string, mode: 'dev' | 'build') =>
				id === DYNAMIC
					? `export const env = ${GLOBAL[mode]}.env;`
					: dedent`
							const env = ${GLOBAL[mode]}.env;

							export const PUBLIC_GREETING = "hello";
							export const PUBLIC_REGION = env.PUBLIC_REGION;
						`;
			const run_kit2 = (code: string, mode: 'dev' | 'build', kit: unknown, sent: unknown) => {
				const name = GLOBAL[mode].slice('globalThis.'.length);
				const global = kit === undefined ? {} : { [name]: kit };
				return evaluate(code, null, sent, global);
			};
			const patched2 = async (id: string, mode: 'dev' | 'build', leg: Leg = 'client') => {
				const code = kit2_module(id, mode);
				app();
				const { p } = await setup(mode === 'dev' ? 'serve' : 'build');
				if (mode === 'build') await begin(p, leg);
				const out = (await p.transform.call(hook_this(leg), code, id, {
					ssr: leg === 'ssr'
				})) as { code: string } | null;
				return out?.code ?? code;
			};
			const read_env = (out: Record<string, unknown>, id: string) =>
				id === DYNAMIC ? (out.env as Record<string, unknown>) : out;

			for (const mode of ['dev', 'build'] as const)
				for (const id of [DYNAMIC, EXPLICIT]) {
					const name = id === DYNAMIC ? '$env/dynamic/public' : 'explicit $app/env/public';

					it(`${mode}: ${name} reads on a document Kit never boots (csr=false), with the env the server sent`, async () => {
						const out = run_kit2(await patched2(id, mode), mode, undefined, {
							PUBLIC_REGION: 'eu'
						});
						expect(read_env(out, id).PUBLIC_REGION).toBe('eu');
					});

					it(`${mode}: ${name} reads Kit's own payload where Kit boots (csr=true)`, async () => {
						const out = run_kit2(
							await patched2(id, mode),
							mode,
							{ env: { PUBLIC_REGION: 'us' } },
							{ PUBLIC_REGION: 'eu' }
						);
						expect(read_env(out, id).PUBLIC_REGION).toBe('us');
					});

					it(`${mode}: ${name} is left as Kit wrote it on the server`, async () => {
						expect(await patched2(id, mode, 'ssr')).toBe(kit2_module(id, mode));
					});
				}
		});

		const kit3_app = () => {
			app();
			write(
				'node_modules/@sveltejs/kit/package.json',
				JSON.stringify({ name: '@sveltejs/kit', version: '3.1.0' })
			);
			write('package.json', JSON.stringify({ name: 'my-app', private: true }));
		};
		/** Kit's own setup plugin, holding its resolved options (Kit 3's flat): `version.name` and
		 *  `paths.base` too. */
		const kit_setup = (name: string, base = '') => ({
			name: 'vite-plugin-sveltekit-setup',
			api: { options: { version: { name, pollInterval: 0 }, paths: { base } } }
		});
		/** The plugin set up for `command` as Vite runs it in an app with Kit 3's `sveltekit()`: Kit's
		 *  setup plugin is in the user's list and in the resolved one, and in a build Kit has set Vite's
		 *  base to './' (Kit's default `paths.relative`). */
		const kit3_setup = (command: Command, kit: ReturnType<typeof kit_setup>) =>
			setup(command, {
				plugins: [Promise.resolve([kit])],
				resolved: { plugins: [kit], base: command === 'build' ? './' : '/' }
			});
		const server_id = (code: string | null) =>
			/kit_env_build\(\) \{ return "([0-9a-f]{12})"; \}/.exec(code ?? '')?.[1];

		it("a build's two legs bear one identity, though a plugin writes into src between them", async () => {
			kit3_app();
			const { p, resolved } = await kit3_setup('build', kit_setup('1700000000000'));
			await begin(p, 'ssr');
			const server = (await load(p, 'ogygia:server/kit-env', 'ssr')) ?? '';
			const id = server_id(server);
			expect(id, server).toBeDefined();
			write('src/lib/Generated.svelte', '<p>written mid-build</p>\n');
			p.configResolved.call(hook_this('client'), { ...resolved });
			await begin(p, 'client');
			expect(await load(p, 'ogygia:boot/kit-env', 'client')).toContain(
				`read(${JSON.stringify(id)})`
			);
		});

		it("the identity is made of Kit's version.name as Kit's own plugin resolved it: another name, another identity; one pinned name, one identity", async () => {
			kit3_app();
			const built = async (name: string) => {
				const { p } = await kit3_setup('build', kit_setup(name));
				await begin(p, 'ssr');
				return server_id(await load(p, 'ogygia:server/kit-env', 'ssr'));
			};
			const first = await built('1700000000000');
			expect(first).toBeDefined();
			expect(await built('1700000000001')).not.toBe(first);
			write('src/lib/Counter.svelte', '<button>edited</button>\n');
			expect(await built('1700000000000')).toBe(first);
		});

		it("the identity is made of Kit's paths.base, not Vite's base, which Kit sets to './' in a build: two apps that differ only by paths.base have two identities", async () => {
			kit3_app();
			const built = async (base: string) => {
				const { p } = await kit3_setup('build', kit_setup('4f3c2a1', base));
				await begin(p, 'ssr');
				return server_id(await load(p, 'ogygia:server/kit-env', 'ssr'));
			};
			const root_app = await built('');
			expect(root_app).toBeDefined();
			expect(await built('/shop')).not.toBe(root_app);
			expect(await built('/shop')).toBe(await built('/shop'));
		});

		it("Kit's setup plugin is read off the resolved plugin list, so one another plugin adds is found: its version.name is read, and nothing is said", async () => {
			kit3_app();
			const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const built = async (name: string) => {
					const { p } = await setup('build', {
						plugins: [{ name: 'adds-sveltekit' }],
						resolved: { plugins: [{ name: 'adds-sveltekit' }, kit_setup(name)] }
					});
					await begin(p, 'ssr');
					return server_id(await load(p, 'ogygia:server/kit-env', 'ssr'));
				};
				expect(await built('1700000000000')).not.toBe(await built('1700000000001'));
				expect(warned.mock.calls.flat().join(' ')).not.toContain('kit_env_version_unread');
			} finally {
				warned.mockRestore();
			}
		});

		it('an app on Kit 3 with no Kit setup plugin in its resolved plugins says kit_env_version_unread, naming sveltekit() in vite.config, not svelte.config.js', async () => {
			kit3_app();
			const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { p } = await setup('build');
				await begin(p, 'ssr');
				expect(server_id(await load(p, 'ogygia:server/kit-env', 'ssr'))).toBeDefined();
				const said = warned.mock.calls.flat().join(' ');
				expect(said).toContain('kit_env_version_unread');
				expect(said).toContain('sveltekit()');
				expect(said).toContain('vite.config');
				expect(said).not.toContain('svelte.config.js');
			} finally {
				warned.mockRestore();
			}
		});

		it("an app on Kit 2 bears one identity in its server module and its browser reader, and the server reads Kit 2's public env (#2211)", async () => {
			app();
			write(
				'node_modules/@sveltejs/kit/package.json',
				JSON.stringify({ name: '@sveltejs/kit', version: '2.70.4' })
			);
			const shared = write('node_modules/@sveltejs/kit/src/runtime/shared-server.js', '');
			write('package.json', JSON.stringify({ name: 'my-app', private: true }));
			const { p } = await kit3_setup('build', kit_setup('1700000000000'));
			await begin(p, 'ssr', 'client');
			const server = (await load(p, 'ogygia:server/kit-env', 'ssr')) ?? '';
			const id = server_id(server);
			expect(id, server).toBeDefined();
			expect(server).toContain(JSON.stringify(realpathSync(shared)));
			expect(await load(p, 'ogygia:boot/kit-env', 'client')).toContain(
				`read(${JSON.stringify(id)})`
			);
		});

		it("an app whose root resolves Kit 3 but runs a second copy on Kit 2 compiles for Kit 2 and its server reads that copy's public env, the one Kit's `$app` alias names", async () => {
			app();
			write(
				'node_modules/@sveltejs/kit/package.json',
				JSON.stringify({ name: '@sveltejs/kit', version: '3.1.0' })
			);
			write(
				'vendor/kit/package.json',
				JSON.stringify({ name: '@sveltejs/kit', version: '2.70.4' })
			);
			const shared = write('vendor/kit/src/runtime/shared-server.js', '');
			write('package.json', JSON.stringify({ name: 'my-app', private: true }));
			const kit = kit_setup('1700000000000');
			const { p, given } = await setup('build', {
				plugins: [Promise.resolve([kit])],
				resolved: {
					plugins: [kit],
					base: './',
					resolve: {
						alias: [
							{ find: '$lib', replacement: path.join(root, 'src/lib') },
							{ find: '$app', replacement: path.join(root, 'vendor/kit/src/runtime/app') }
						]
					}
				}
			});
			await begin(p, 'ssr', 'client');
			expect(given.define.__OGYGIA_KIT_MAJOR__).toBe('2');
			expect((await load(p, 'ogygia:server/kit-env', 'ssr')) ?? '').toContain(
				JSON.stringify(shared)
			);
		});

		it("an app on a Kit 2 whose shared-server module is not where ogygia reads it says kit_env_server_missing once, naming Kit's folder, and its server reads no env (#2211)", async () => {
			app();
			const kit = write(
				'node_modules/@sveltejs/kit/package.json',
				JSON.stringify({ name: '@sveltejs/kit', version: '2.70.4' })
			);
			write('package.json', JSON.stringify({ name: 'my-app', private: true }));
			const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { p } = await kit3_setup('build', kit_setup('1700000000000'));
				await begin(p, 'ssr');
				const server = (await load(p, 'ogygia:server/kit-env', 'ssr')) ?? '';
				expect(server).toContain('return null;');
				await load(p, 'ogygia:server/kit-env', 'ssr');
				const said = warned.mock.calls.flat().join(' ');
				expect(said.split('kit_env_server_missing').length - 1).toBe(1);
				expect(said).toContain(path.dirname(realpathSync(kit)));
			} finally {
				warned.mockRestore();
			}
		});

		it('an app with no Kit (a standalone compile) has no identity and no env, and says nothing of a version.name', async () => {
			app();
			write(
				'node_modules/@sveltejs/kit/package.json',
				JSON.stringify({ name: '@sveltejs/kit', version: '2.0.0', exports: { '.': './index.js' } })
			);
			const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { p } = await setup('build');
				await begin(p, 'ssr', 'client');
				const server = await load(p, 'ogygia:server/kit-env', 'ssr');
				expect(server).toContain('kit_env_build() { return ""; }');
				expect(server).toContain('kit_public_env() { return null; }');
				expect(await load(p, 'ogygia:boot/kit-env', 'client')).toContain('read("")');
				expect(warned).not.toHaveBeenCalled();
			} finally {
				warned.mockRestore();
			}
		});

		it('dev: the server module bears the identity its browser reader is bound to from the start, before the app has any dynamic public variable', async () => {
			kit3_app();
			const { p } = await kit3_setup('serve', kit_setup('1700000000000'));
			const server = await load(p, 'ogygia:server/kit-env', 'ssr');
			const id = server_id(server);
			expect(id, server ?? '').toBeDefined();
			expect(server).not.toContain('Symbol.for');
			expect(await load(p, 'ogygia:boot/kit-env', 'client')).toContain(
				`read(${JSON.stringify(id)})`
			);
		});
	});

	it("a module's names from a realm module are imported from the entries that have them", async () => {
		app();
		const { p } = await setup('serve');
		const out = await p.transform.call(
			hook_this('ssr'),
			"import { sign } from 'ogygia:server'; export const s = sign;\n",
			path.join(root, 'src/lib/s.ts'),
			{ ssr: true }
		);
		expect(out.code).toContain("from 'ogygia:server/sign'");
	});

	it('a host is compiled for the leg asked', async () => {
		app();
		const { p } = await setup('serve');
		const host = path.join(root, 'src/routes/+page.svelte');
		const src = readFileSync(host, 'utf8');
		const ssr = await p.transform.call(hook_this('ssr'), src, host, { ssr: true });
		const client = await p.transform.call(hook_this('client'), src, host, { ssr: false });
		expect(ssr.code).not.toBe(client.code);
	});

	it("a build's browser leg emits the entry of an island the prescan missed as it compiles the host; the server leg does not", async () => {
		app();
		const p = await begin((await setup('build')).p, 'ssr', 'client');
		write('src/lib/Late.svelte', '<p>late</p>\n');
		const host = write(
			'src/routes/late/+page.svelte',
			dedent`
				<script>
					import Late from '$lib/Late.svelte' with { wake: 'visible' };
				</script>
				<Late />
			`
		);
		const src = readFileSync(host, 'utf8');
		const ssr = hook_this('ssr');
		await p.transform.call(ssr, src, host, { ssr: true });
		expect(ssr.emitted).toEqual([]);
		const client = hook_this('client');
		await p.transform.call(client, src, host, { ssr: false });
		expect(client.emitted.map((c) => c.type)).toEqual(['chunk']);
	});
});

describe("a plugin's stage transforms and seams", () => {
	type Ctx = import('../src/vite/plugin-api.ts').TransformContext;
	type Seams = import('../src/vite/plugin-api.ts').BuildContext;

	/** A plugin whose `source` and `post` transforms are `on`'s, and the build it was handed. */
	function tool(on: { source?: (t: Ctx) => void; post?: (t: Ctx) => void }) {
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const seen: { b?: Seams } = {};
		const plugin = definePlugin({
			name: 'x-tool',
			build: (b) => {
				seen.b = b;
				for (const stage of ['source', 'post'] as const) {
					const run = on[stage];
					if (run) b.transform({ stage, transform: run });
				}
			}
		});
		return { plugin, seen };
	}

	it('a region mark pins an import, whatever names it takes; any other attribute does not', async () => {
		app();
		const { plugin, seen } = tool({});
		await setup('build', { plugins: [plugin], options: { importKeys: { wake: 'awake' } } });
		const pinned = seen.b!.pinnedImports('');
		expect(pinned({ attribute_keys: ['awake'], specs: [{ local: 'A' }] })).toBe(true);
		expect(pinned({ attribute_keys: ['type'], specs: [] })).toBe(false);
		expect(pinned({ attribute_keys: ['wake'], specs: [] })).toBe(false);
	});

	it("a stage sees the module with no byte-order mark, and its edits land at the code's offsets", async () => {
		app();
		let seen_code = '';
		const { plugin } = tool({
			source: (t) => {
				seen_code = t.code;
				t.edit.overwrite(0, 3, 'let');
			}
		});
		const { stage } = await setup('serve', { plugins: [plugin] });
		const out = await stage('source').transform.call(
			hook_this('client'),
			'\uFEFFvar x = 1;\n',
			'/r/a.ts'
		);
		expect(seen_code).toBe('var x = 1;\n');
		expect(out.code).toBe('let x = 1;\n');
	});

	it('every transform of a stage edits the code the stage received, and the stage gives one result and one map', async () => {
		app();
		write('node_modules/x-two/package.json', JSON.stringify({ name: 'x-two' }));
		const { plugin } = tool({ source: (t) => void t.edit.overwrite(0, 3, 'let') });
		const second = definePlugin({
			name: 'x-two',
			build: (b) =>
				b.transform({ stage: 'source', transform: (t) => void t.edit.overwrite(4, 5, 'y') })
		});
		const { stage } = await setup('serve', { plugins: [plugin, second] });
		const out = await stage('source').transform.call(
			hook_this('client'),
			'var x = 1;\n',
			'/r/a.ts'
		);
		expect(out.code).toBe('let y = 1;\n');
		expect(out.map.mappings).not.toBe('');
	});

	it("a barrel's export map is the environment's: each resolves its names as its own modules do", async () => {
		app();
		write('src/lib/index.ts', "﻿export { x } from './a';\n");
		write('src/lib/a.client.ts', 'export const x = 1;\n');
		write('src/lib/a.server.ts', 'export const x = 2;\n');
		const barrel = path.join(root, 'src/lib/index.ts');
		const maps: Record<string, unknown> = {};
		const { plugin, seen } = tool({
			source: async (t) => {
				const map = await seen.b!.exports.map(barrel, '$lib', EVERY_BARREL, t);
				maps[t.environment] = map?.entries.get('x');
			}
		});
		const { stage } = await setup('serve', { plugins: [plugin] });
		for (const leg of ['client', 'ssr'] as const)
			await stage('source').transform.call(
				{
					...hook_this(leg),
					addWatchFile: () => {},
					resolve: async (spec: string) =>
						spec === './a'
							? { id: path.join(root, `src/lib/a.${leg === 'ssr' ? 'server' : 'client'}.ts`) }
							: null
				},
				'x;\n',
				'/r/a.ts'
			);
		expect(maps.client).toMatchObject({ id: path.join(root, 'src/lib/a.client.ts'), name: 'x' });
		expect(maps.ssr).toMatchObject({ id: path.join(root, 'src/lib/a.server.ts'), name: 'x' });
	});

	it("a barrel's edit is seen by the next export map once the watcher reports it", async () => {
		app();
		const barrel = write('src/lib/index.ts', "export { x } from './a';\n");
		write('src/lib/a.ts', 'export const x = 1;\n');
		write('src/lib/b.ts', 'export const x = 2;\n');
		let got: unknown;
		const { plugin, seen } = tool({
			source: async (t) => {
				got = (await seen.b!.exports.map(barrel, '$lib', EVERY_BARREL, t))?.entries.get('x');
			}
		});
		const { p, stage } = await setup('serve', { plugins: [plugin] });
		const run = () =>
			stage('source').transform.call(
				{
					...hook_this('client'),
					addWatchFile: () => {},
					resolve: async (spec: string) => ({
						id: path.join(root, 'src/lib', `${spec.slice(2)}.ts`)
					})
				},
				'x;\n',
				'/r/a.ts'
			);
		await run();
		expect(got).toMatchObject({ id: path.join(root, 'src/lib/a.ts') });
		write('src/lib/index.ts', "export { x } from './b';\n");
		p.watchChange(barrel, { event: 'update' });
		await run();
		expect(got).toMatchObject({ id: path.join(root, 'src/lib/b.ts') });
	});

	it('a stage resolves past this plugin, as a forward-slash id; an external or a throw is null', async () => {
		app();
		const got: Array<string | null> = [];
		const { plugin } = tool({
			source: async (t) => {
				for (const spec of ['win', 'ext', 'boom']) got.push(await t.resolve(spec, '/r/a.ts'));
			}
		});
		const { stage } = await setup('serve', { plugins: [plugin] });
		const asked: unknown[] = [];
		const t = {
			...hook_this('client'),
			addWatchFile: () => {},
			resolve: async (spec: string, _importer: string, o?: { skipSelf?: boolean }) => {
				asked.push(o?.skipSelf);
				if (spec === 'boom') throw new Error('unresolvable');
				return spec === 'win' ? { id: 'C:\\r\\win.ts' } : { id: '/r/ext.ts', external: true };
			}
		};
		await stage('source').transform.call(t, 'x;\n', '/r/a.ts');
		expect(got).toEqual(['C:/r/win.ts', null, null]);
		expect(asked).toEqual([true, true, true]);
	});

	it("why a module stayed: every plugin's answer, for the browser's leg, once each in the findings' order", async () => {
		app();
		const { plugin, seen } = tool({});
		const asked: unknown[][] = [];
		const answers = (name: string, said: BarrelLeftReason[]) => {
			write(`node_modules/${name}/package.json`, JSON.stringify({ name }));
			return definePlugin({
				name,
				build: (b) =>
					b.stayed((file, importers, environment) => {
						asked.push([name, file, importers, environment]);
						return file === '/r/b.ts' ? said : [];
					})
			});
		};
		await setup('build', {
			plugins: [
				plugin,
				answers('x-one', ['pinned', 'impure']),
				answers('x-two', ['namespace', 'impure'])
			]
		});
		expect(seen.b!.regions.whyStayed('/r/b.ts', new Set(['/r/a.ts']))).toEqual([
			'impure',
			'pinned',
			'namespace'
		]);
		expect(seen.b!.regions.whyStayed('/r/c.ts', [])).toEqual([]);
		expect(asked).toEqual([
			['x-one', '/r/b.ts', ['/r/a.ts'], 'client'],
			['x-two', '/r/b.ts', ['/r/a.ts'], 'client'],
			['x-one', '/r/c.ts', [], 'client'],
			['x-two', '/r/c.ts', [], 'client']
		]);
	});

	it('a stage transform runs only on the modules its filter takes', async () => {
		app();
		const { plugin, seen } = tool({});
		const { stage } = await setup('serve', { plugins: [plugin] });
		seen.b!.transform({
			stage: 'source',
			filter: (id) => id.endsWith('.ts'),
			transform: (t) => void t.edit.prepend('// x\n')
		});
		const run = (id: string) =>
			stage('source').transform.call(
				{ ...hook_this('client'), addWatchFile: () => {} },
				'x;\n',
				id
			);
		expect((await run('/r/a.ts'))?.code).toBe(
			`${dedent`
			// x
			x;
		`}\n`
		);
		expect(await run('/r/a.js')).toBe(null);
	});
});

describe('the build legs', () => {
	const handoff = () => server_handoff_path(path.join(root, '.svelte-kit'));

	it("the plugin keeps its app's Kit config however many other apps were configured since (#633)", async () => {
		app();
		write('svelte.config.mjs', "export default { kit: { outDir: 'kit-out' } };\n");
		const custom = server_handoff_path(path.join(root, 'kit-out'));
		write(path.relative(root, custom), '["stale"]');
		const { p } = await setup('build');
		const others = path.join(root, 'others');
		for (let i = 0; i <= 10_000; i++) await load_kit_config(path.join(others, String(i)));
		await p.buildStart.call(hook_this('ssr'));
		expect(existsSync(custom)).toBe(false);
	}, 60_000);

	it("the server leg drops an earlier build's handoff, then writes its own", async () => {
		app();
		write(path.relative(root, handoff()), '["stale"]');
		const { p } = await setup('build');
		const t = hook_this('ssr');
		await p.buildStart.call(t);
		expect(existsSync(handoff())).toBe(false);
		const host = path.join(root, 'src/routes/+page.svelte');
		await p.transform.call(t, readFileSync(host, 'utf8'), host, { ssr: true });
		p.buildEnd.call(t);
		// (what it names, not its shape: the handoff's format is the compiler's own)
		const written = readFileSync(handoff(), 'utf8');
		expect(() => JSON.parse(written)).not.toThrow();
		expect(written).toContain(JSON.stringify(host).slice(1, -1));
		expect(written).not.toContain('stale');
	});

	it("the client environment's own configResolved, after the server leg wrote the handoff, keeps it", async () => {
		app();
		const { p, resolved } = await setup('build');
		const t = hook_this('ssr');
		await p.buildStart.call(t);
		p.buildEnd.call(t);
		p.configResolved.call(hook_this('client'), resolved);
		expect(existsSync(handoff())).toBe(true);
	});

	it('a handoff the server leg cannot write stops the build, said with its code: the client could not ship the runtime the pages name', async () => {
		app();
		const said: unknown[] = [];
		const spy = vi.spyOn(console, 'warn').mockImplementation((...a) => void said.push(a.join(' ')));
		try {
			const { p } = await setup('build');
			const t = hook_this('ssr');
			await p.buildStart.call(t);
			rmSync(path.join(root, '.svelte-kit'), { recursive: true, force: true });
			write('.svelte-kit', 'not a directory\n');
			expect(() => p.buildEnd.call(t)).toThrow();
		} finally {
			spy.mockRestore();
		}
		expect(String(said)).toContain('island_handoff_write_failed');
	});

	it('under OGYGIA_PROFILE the build ends with a digest of what it transformed: same output, same digest', async () => {
		app();
		const host = path.join(root, 'src/routes/+page.svelte');
		const digest = async () => {
			process.env.OGYGIA_PROFILE = '1';
			const said: string[] = [];
			const spy = vi.spyOn(console, 'error').mockImplementation((m) => void said.push(String(m)));
			try {
				const { p } = await setup('build');
				const t = hook_this('ssr');
				await p.buildStart.call(t);
				await p.transform.call(t, readFileSync(host, 'utf8'), host, { ssr: true });
				p.buildEnd.call(t);
			} finally {
				spy.mockRestore();
				delete process.env.OGYGIA_PROFILE;
			}
			const line = said.find((s) => s.includes('[ogygia-prof]'))!;
			return JSON.parse(line.slice(line.indexOf('{'))) as { transformDigest: string };
		};
		const first = await digest();
		expect(first).toMatchObject({ transformDigest: expect.stringMatching(/^[0-9a-f]+$/) });
		expect((await digest()).transformDigest).toBe(first.transformDigest);
		write('src/routes/+page.svelte', `${readFileSync(host, 'utf8')}<p>more</p>\n`);
		expect((await digest()).transformDigest).not.toBe(first.transformDigest);
	});

	it('the client leg neither drops nor writes it', async () => {
		app();
		const kept = server_handoff_json([], 'k', [], EVERY_FEATURE);
		write(path.relative(root, handoff()), kept);
		const { p } = await setup('build');
		const t = hook_this('client');
		await p.buildStart.call(t);
		p.buildEnd.call(t);
		expect(readFileSync(handoff(), 'utf8')).toBe(kept);
	});

	it('a standalone build writes no handoff', async () => {
		app();
		const { p } = await setup('build', { options: { standalone: true } });
		const t = hook_this('ssr');
		await p.buildStart.call(t);
		p.buildEnd.call(t);
		expect(existsSync(handoff())).toBe(false);
	});

	it("the client leg emits the runtime and each island's entry", async () => {
		app();
		const { p } = await setup('build');
		const t = hook_this('client');
		await p.buildStart.call(t);
		expect(t.emitted.map((c) => c.type)).toContain('chunk');
	});

	const chunks = (t: { emitted: Array<Record<string, unknown>> }) =>
		t.emitted.filter((c) => c.type === 'chunk').length;

	it('the client leg emits no runtime and no island for an app Kit hydrates whole, or a standalone build', async () => {
		app();
		const kit = hook_this('client');
		await (await setup('build')).p.buildStart.call(kit);
		expect(chunks(kit)).toBe(2);
		app({ csr: true });
		const hydrated = hook_this('client');
		await (await setup('build')).p.buildStart.call(hydrated);
		expect(chunks(hydrated)).toBe(0);
		app();
		const standalone = hook_this('client');
		await (await setup('build', { options: { standalone: true } })).p.buildStart.call(standalone);
		expect(chunks(standalone)).toBe(1);
	});

	it("a server-only region's whole-tree CSS ships as one asset per component, from the server leg's list when it handed one off", async () => {
		write('src/lib/Hole.svelte', '<p class="h">h</p><style>.h { color: maroon; }</style>\n');
		write('src/lib/Late.svelte', '<p class="l">l</p><style>.l { color: plum; }</style>\n');
		write(
			'src/routes/+page.svelte',
			dedent`
				<script>
					import Hole from '$lib/Hole.svelte' with { render: 'deferred' };
					import Again from '$lib/Hole.svelte' with { render: 'deferred', fetch: 'idle' };
				</script>
				<Hole /><Again />
			`
		);
		write('src/routes/+layout.ts', 'export const csr = false;\n');
		const holes = async () => {
			const t = hook_this('client');
			await (await setup('build')).p.buildStart.call(t);
			return t.emitted.filter((c) => c.name === 'og-hole.css').map((c) => String(c.source));
		};
		const own = await holes();
		expect(own).toHaveLength(1);
		expect(own[0]).toContain('maroon');
		write(
			path.relative(root, handoff()),
			server_handoff_json(
				[],
				'k',
				[{ iid: 'late', abs: path.join(root, 'src/lib/Late.svelte') }],
				EVERY_FEATURE
			)
		);
		const handed = await holes();
		expect(handed).toHaveLength(1);
		expect(handed[0]).toContain('plum');
	});

	it("a page module's whole-tree CSS ships as one asset (a programmatic router's page)", async () => {
		app();
		write('node_modules/x-router/package.json', JSON.stringify({ name: 'x-router' }));
		const page = write(
			'src/lib/pages/About.svelte',
			"<script>import A from '$lib/A.svelte';</script><A />\n"
		);
		write('src/lib/A.svelte', '<p class="a">a</p><style>.a { color: coral; }</style>\n');
		const routes = write(
			'src/lib/routes.ts',
			`${dedent`
				import { route } from 'x-router/page';
				import About from './pages/About.svelte';
				export default route(About);
			`}\n`
		);
		const plugin = definePlugin({
			name: 'x-router',
			build: (b) => b.pageModules({ importers: ['x-router/page'] })
		});
		const { p } = await setup('build', { plugins: [plugin] });
		await begin(p, 'ssr');
		await p.transform.call(hook_this('ssr'), readFileSync(routes, 'utf8'), routes, { ssr: true });
		expect(page).toBeTruthy();
		const t = hook_this('client');
		await p.buildStart.call(t);
		const sheets = t.emitted.filter((c) => c.name === 'og-rcss.css').map((c) => String(c.source));
		expect(sheets).toHaveLength(1);
		expect(sheets[0]).toContain('coral');
	});

	it('an app with no Kit page but a region to hydrate (a programmatic router) still gets the runtime', async () => {
		write('src/lib/Counter.svelte', '<button>+</button>\n');
		write(
			'src/lib/View.svelte',
			dedent`
				<script>
					import Counter from '$lib/Counter.svelte' with { wake: 'visible' };
				</script>
				<Counter />
			`
		);
		const t = hook_this('client');
		await (await setup('build')).p.buildStart.call(t);
		expect(t.emitted.filter((c) => String(c.name).startsWith('og-runtime'))).toHaveLength(1);
	});

	it('an island whose host the server leg never loaded gets no chunk; with no handoff, every island does', async () => {
		app();
		write(path.relative(root, handoff()), server_handoff_json([], 'k', [], EVERY_FEATURE));
		const { p } = await setup('build');
		const gated = hook_this('client');
		await p.buildStart.call(gated);
		expect(chunks(gated)).toBe(1);
	});

	it("a hook with no environment runs in the build's own leg", async () => {
		app();
		write(path.relative(root, handoff()), '["stale"]');
		const { p } = await setup('build', { resolved: { build: { ssr: true } } });
		const { environment: _, ...bare } = hook_this('ssr');
		await p.buildStart.call(bare);
		expect(existsSync(handoff())).toBe(false);
	});

	it("a markup format's scan reads a file that is not there as null", async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const read: (string | null)[] = [];
		const plugin = definePlugin({
			name: 'x-tool',
			build: (b) =>
				void b.markup({
					extensions: ['.svx'],
					scan: ({ readFile }) => void read.push(readFile(path.join(root, 'src/nope.svx')))
				})
		});
		await begin((await setup('build', { plugins: [plugin] })).p, 'ssr');
		expect(read).toEqual([null]);
	});

	it("a markup format's islands are scanned once per build, and in dev before any request", async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		let scans = 0;
		const plugin = definePlugin({
			name: 'x-tool',
			build: (b) => void b.markup({ extensions: ['.svx'], scan: () => void scans++ })
		});
		await begin((await setup('build', { plugins: [plugin] })).p, 'ssr', 'client');
		expect(scans).toBe(1);
		await begin((await setup('serve', { plugins: [plugin] })).p, 'ssr', 'client');
		expect(scans).toBe(2);
	});

	it("the client leg names our entries and keeps the app's own naming for the rest", async () => {
		app();
		const { p } = await setup('build');
		const client = hook_this('client');
		await p.buildStart.call(client);
		const out = p.outputOptions.call(client, {
			chunkFileNames: (i: { name?: string }) => `c/${i.name}`
		});
		expect(out.chunkFileNames({ name: 'mine' })).toBe('c/mine');
		// (the bundler reads its output options before the leg starts)
		const early = (await setup('build')).p.outputOptions.call(hook_this('client'), {});
		expect(early.entryFileNames({ name: 'mine' })).toBe('[name].js');
		expect(out.entryFileNames({ name: 'mine' })).toBe('[name].js');
		expect(p.outputOptions.call(hook_this('ssr'), {})).toBe(null);
		expect((await setup('serve')).p.outputOptions.call(client, {})).toBe(null);
	});

	const region_deps = () => path.join(root, '.svelte-kit/output/server/og-region-deps.json');

	it('the browser leg hands the server its region deps; the server leg does not', async () => {
		app();
		const p = await begin((await setup('build')).p, 'ssr');
		await p.writeBundle.call(hook_this('ssr'), {}, {});
		expect(existsSync(region_deps())).toBe(false);
		const client = hook_this('client');
		await p.buildStart.call(client);
		await p.writeBundle.call(client, {}, {});
		const deps = JSON.parse(readFileSync(region_deps(), 'utf8'));
		expect(deps).toHaveProperty('entries');
		// (what only a profiler reads stays out of the handoff without one)
		expect(deps).not.toHaveProperty('barrels');
		expect(deps.dupes).toEqual([]);
	});

	it('with a profiler, the barrels each chunk still holds: by fanout, the three widest', async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const measuring = definePlugin({ name: 'x-tool', build: (b) => b.measure() });
		const { p } = await setup('build', { plugins: [measuring] });
		const deps = (n: number) => Array.from({ length: n }, (_, i) => `/r/src/lib/d${i}.ts`);
		// module → [what it imports, its own code length]
		const modules: Record<string, [string[], number]> = {
			'/r/src/lib/six.ts': [deps(6), 960],
			'/r/src/lib/seven.ts': [deps(7), 10],
			'/r/src/lib/eight.ts': [deps(8), 10],
			'/r/src/lib/nine.ts': [deps(9), 10],
			'/r/src/lib/five.ts': [deps(5), 10],
			'/r/src/lib/heavy.ts': [deps(6), 961],
			'/r/src/lib/virtual.ts': [[...deps(5), '\0v'], 10],
			'/r/src/lib/Comp.svelte': [deps(9), 10],
			'/r/src/lib/Comp.svelte?x': [deps(9), 10]
		};
		const client = hook_this('client');
		await p.buildStart.call(client);
		const t = {
			...client,
			getModuleInfo: (id: string) =>
				modules[id]
					? { importedIds: modules[id][0], importers: [], code: 'x'.repeat(modules[id][1]) }
					: null
		};
		await p.writeBundle.call(
			t,
			{},
			{
				'a.js': { type: 'chunk', fileName: 'a.js', moduleIds: ['\0x', ...Object.keys(modules)] },
				'b.js': {
					type: 'chunk',
					fileName: '',
					moduleIds: ['/r/src/lib/six.ts', '/r/src/lib/none.ts']
				},
				'c.css': { type: 'asset', fileName: 'c.css', moduleIds: ['/r/src/lib/nine.ts'] }
			}
		);
		const { barrels } = JSON.parse(readFileSync(region_deps(), 'utf8'));
		const fanouts = (k: string) => barrels[k].map((b: { fanout: number }) => b.fanout);
		expect(Object.keys(barrels).sort()).toEqual(['/a.js', '/b.js']);
		expect(fanouts('/a.js')).toEqual([9, 8, 7]);
		expect(fanouts('/b.js')).toEqual([6]);
	});

	/** One client leg of `app()` with a plugin that answers seed shaping (and, `measured`, a
	 *  profiler), over a bundle of the island's entry and the runtime, each with one chunk behind it;
	 *  what it handed the server. */
	async function handed({
		measured = false,
		keys = (id: string): ReadonlySet<string> | 'unknown' | null =>
			id.endsWith('Counter.svelte') ? new Set(['title']) : null
	} = {}) {
		app();
		write(
			'src/lib/Counter.svelte',
			`${dedent`
				<button>+</button>
				<p>{Math.random()}</p>
			`}\n`
		);
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const settled: unknown[] = [];
		const reads = {
			module() {},
			wants: () => false,
			settle: async (resolve: unknown) => void settled.push(resolve),
			keys,
			server: () => null,
			why: (id: string) => (id.endsWith('Counter.svelte') ? { why: 'a spread', line: 2 } : null),
			dev: async () => ({ keys: null, why: [] })
		};
		const tool = definePlugin({
			name: 'x-tool',
			build: (b) => {
				if (measured) b.measure();
				b.pageReads(reads);
			}
		});
		const { p } = await setup('build', { plugins: [tool] });
		const t = hook_this('client');
		await p.buildStart.call(t);
		const file = (name: RegExp) =>
			`_app/immutable/ref${t.emitted.findIndex((c) => c.type === 'chunk' && name.test(String(c.name))) + 1}.js`;
		const island = file(/^(?!og-runtime)/);
		const runtime = file(/^og-runtime/);
		const counter = path.join(root, 'src/lib/Counter.svelte');
		const remote = path.join(root, 'src/lib/data.remote.ts');
		const lib = (n: string) => path.join(root, `node_modules/x-lib/${n}`);
		await p.generateBundle.call(t, {}, {});
		await p.writeBundle.call(
			t,
			{},
			{
				[island]: {
					type: 'chunk',
					fileName: island,
					imports: ['_app/immutable/dep.js'],
					moduleIds: [counter, APP_STATE, remote, lib('dist/a.js')],
					modules: {
						[counter]: { renderedLength: 900 },
						[lib('dist/a.js')]: { renderedLength: 600 }
					}
				},
				'_app/immutable/dep.js': {
					type: 'chunk',
					fileName: '_app/immutable/dep.js',
					moduleIds: [lib('src/a.ts')],
					modules: { [lib('src/a.ts')]: { renderedLength: 600 } }
				},
				[runtime]: {
					type: 'chunk',
					fileName: runtime,
					imports: ['_app/immutable/rt.js'],
					moduleIds: ['\0og-runtime']
				},
				'_app/immutable/rt.js': { type: 'chunk', fileName: '_app/immutable/rt.js', moduleIds: [] }
			}
		);
		const json = JSON.parse(readFileSync(region_deps(), 'utf8'));
		const identity = (f: string) =>
			Object.keys(json.entries).find((k) => json.entries[k] === `/${f}`)!;
		return { json, settled, at: identity(island), rt: identity(runtime), remote };
	}

	it("the browser leg's handoff: each entry's chunks and page reads by its identity, its location beside it", async () => {
		const { json, settled, at, rt, remote } = await handed();
		expect(at).toBeTruthy();
		expect(json.js[at]).toEqual(['/_app/immutable/dep.js']);
		expect(json.js[rt]).toEqual(['/_app/immutable/rt.js']);
		expect(json.page[at]).toBe(true);
		expect(json.page_keys[at]).toEqual(['title']);
		expect(settled).toHaveLength(1);
		expect(typeof settled[0]).toBe('function');
		expect(json.remotes[at]).toEqual([remote_hash_of(remote, process.cwd())]);
		expect(json.interactivity[at]).toBeTruthy();
		expect(json.locations).toMatch(/^\/_app\/immutable\//);
	});

	it("the browser leg's handoff links each sheet it emitted by URL: a router page's, a hole's, a content body's; and inlines those under Kit's threshold", async () => {
		write('src/lib/Hole.svelte', '<p class="h">h</p><style>.h { color: maroon; }</style>\n');
		write('src/lib/pages/About.svelte', '<p class="a">a</p><style>.a { color: coral; }</style>\n');
		write(
			'src/routes/+page.svelte',
			dedent`
				<script>
					import Hole from '$lib/Hole.svelte' with { render: 'deferred' };
				</script>
				<Hole />
			`
		);
		write('src/routes/+layout.ts', 'export const csr = false;\n');
		const routes = write(
			'src/lib/routes.ts',
			`${dedent`
				import { route } from 'x-router/page';
				import About from './pages/About.svelte';
				export default route(About);
			`}\n`
		);
		const doc = write(
			'src/routes/doc.svx',
			'<h1 class="d">t</h1><style>.d { color: tan; }</style>\n'
		);
		for (const name of ['x-router', 'x-tool'])
			write(`node_modules/${name}/package.json`, JSON.stringify({ name }));
		const plugins = [
			definePlugin({
				name: 'x-router',
				build: (b) => b.pageModules({ importers: ['x-router/page'] })
			}),
			definePlugin({
				name: 'x-tool',
				build: (b) =>
					void b.markup({ extensions: ['.svx'], modules: [[doc, readFileSync(doc, 'utf8')]] })
			})
		];
		write('svelte.config.mjs', 'export default { kit: { inlineStyleThreshold: 1000 } };\n');
		const { p } = await setup('build', { plugins });
		await begin(p, 'ssr');
		await p.transform.call(hook_this('ssr'), readFileSync(routes, 'utf8'), routes, { ssr: true });
		const t = hook_this('client');
		await p.buildStart.call(t);
		await p.generateBundle.call(t, {}, {});
		const file = (name: string) =>
			`_app/immutable/ref${t.emitted.findIndex((c) => c.name === name) + 1}.js`;
		const sheets = ['og-rcss.css', 'og-hole.css', 'og-content.css'].map(file);
		const bundle = Object.fromEntries(
			sheets.map((f) => [f, { type: 'asset', fileName: f, source: `/* ${f} */` }])
		);
		await p.writeBundle.call(t, {}, bundle);
		const json = JSON.parse(readFileSync(region_deps(), 'utf8'));
		const [router, hole, content] = sheets.map((f) => `/${f}`);
		const key_of = (url: string) =>
			Object.keys(json.css).find((k) => (json.css[k] as string[]).includes(url));
		expect(key_of(router)).toMatch(/^rcss:/);
		expect(json.css[key_of(router)!]).toEqual([router]);
		expect(key_of(hole)).toMatch(/^\//);
		expect(Object.values(json.content_css)).toEqual([[content]]);
		expect(Object.keys(json.css_inline).sort()).toEqual([router, hole, content].sort());
		expect(json.css_inline[hole]).toBe(`/* ${sheets[1]} */`);
	});

	it('a sheet the bundle dropped is left unlinked, never a failed build', async () => {
		write('src/lib/Hole.svelte', '<p class="h">h</p><style>.h { color: maroon; }</style>\n');
		write(
			'src/routes/+page.svelte',
			dedent`
				<script>
					import Hole from '$lib/Hole.svelte' with { render: 'deferred' };
				</script>
				<Hole />
			`
		);
		write('src/routes/+layout.ts', 'export const csr = false;\n');
		const routes = write(
			'src/lib/routes.ts',
			`${dedent`
				import { route } from 'x-router/page';
				import About from './pages/About.svelte';
				export default route(About);
			`}\n`
		);
		write('src/lib/pages/About.svelte', '<p class="a">a</p><style>.a { color: coral; }</style>\n');
		const doc = write(
			'src/routes/doc.svx',
			'<h1 class="d">t</h1><style>.d { color: tan; }</style>\n'
		);
		for (const name of ['x-router', 'x-tool'])
			write(`node_modules/${name}/package.json`, JSON.stringify({ name }));
		const plugins = [
			definePlugin({
				name: 'x-router',
				build: (b) => b.pageModules({ importers: ['x-router/page'] })
			}),
			definePlugin({
				name: 'x-tool',
				build: (b) =>
					void b.markup({ extensions: ['.svx'], modules: [[doc, readFileSync(doc, 'utf8')]] })
			})
		];
		const { p } = await setup('build', { plugins });
		await begin(p, 'ssr');
		await p.transform.call(hook_this('ssr'), readFileSync(routes, 'utf8'), routes, { ssr: true });
		const t = hook_this('client');
		await p.buildStart.call(t);
		await p.generateBundle.call(t, {}, {});
		const sheets = new Set(
			t.emitted.flatMap((c, i) => (String(c.name).endsWith('.css') ? [`ref${i + 1}`] : []))
		);
		expect(sheets.size).toBe(3);
		const dropped = {
			...t,
			getFileName: (ref: string) => {
				if (sheets.has(ref)) throw new Error(`no file for ${ref}`);
				return t.getFileName(ref);
			}
		};
		await p.writeBundle.call(dropped, {}, {});
		const json = JSON.parse(readFileSync(region_deps(), 'utf8'));
		for (const ref of sheets) expect(JSON.stringify(json)).not.toContain(ref);
		expect(json.content_css).toEqual({});
	});

	it("a plugin's prescan reader hears that the build is written once, when the browser leg writes, after the server's", async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const heard: string[] = [];
		const plugin = definePlugin({
			name: 'x-tool',
			build: (b) =>
				b.prescan({ imports: ['x-tool'], module() {}, written: () => void heard.push('written') })
		});
		const p = await begin((await setup('build', { plugins: [plugin] })).p, 'ssr');
		await p.writeBundle.call(hook_this('ssr'), {}, {});
		expect(heard).toEqual([]);
		const client = hook_this('client');
		await p.buildStart.call(client);
		await p.writeBundle.call(client, {}, {});
		expect(heard).toEqual(['written']);
	});

	it('a leg the bundler closed is no longer the open leg a hook without an environment runs in', async () => {
		app();
		const p = await begin((await setup('build')).p, 'ssr');
		p.closeBundle.call(hook_this('ssr'));
		await p.buildStart.call(hook_this('client'));
		const { environment: _, ...bare } = hook_this('client');
		await expect(p.generateBundle.call(bare, {}, {})).resolves.toBeUndefined();
	});

	it("a content module's own style compiles with an await in its markup; one that does not compile goes unstyled, never a failed build", async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const source = dedent`
			<script>const n = Promise.resolve(1);</script>
			<p class="w">{await n}</p>
			<style>.w { color: wheat; }</style>
		`;
		const doc = write('src/routes/doc.svx', source);
		const broken = dedent`
			<p>{</p>
			<style>.b { color: brown; }</style>
		`;
		const bad = write('src/routes/bad.svx', broken);
		const plugin = definePlugin({
			name: 'x-tool',
			build: (b) =>
				void b.markup({
					extensions: ['.svx'],
					modules: [
						[bad, broken],
						[doc, source]
					]
				})
		});
		const { p } = await setup('build', { plugins: [plugin] });
		const t = hook_this('client');
		await p.buildStart.call(t);
		await p.generateBundle.call(t, {}, {});
		const css = t.emitted.filter((c) => c.name === 'og-content.css').map((c) => String(c.source));
		expect(css).toHaveLength(1);
		expect(css[0]).toContain('wheat');
	});

	it("a content module's own style scopes with the app's Svelte options, as its markup does", async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		const source = dedent`
			<p class="w">w</p>
			<style>.w { color: wheat; }</style>
		`;
		const doc = write('src/routes/doc.svx', source);
		const plugin = definePlugin({
			name: 'x-tool',
			build: (b) => void b.markup({ extensions: ['.svx'], modules: [[doc, source]] })
		});
		const svelte_config = {
			name: 'vite-plugin-svelte:config',
			api: { options: { compilerOptions: { cssHash: () => 'app-doc' } } }
		};
		const { p } = await setup('build', {
			plugins: [plugin],
			resolved: { plugins: [svelte_config] }
		});
		const t = hook_this('client');
		await p.buildStart.call(t);
		await p.generateBundle.call(t, {}, {});
		const css = t.emitted.filter((c) => c.name === 'og-content.css').map((c) => String(c.source));
		expect(css).toHaveLength(1);
		expect(css[0]).toContain('.w.app-doc');
		expect(css[0]).not.toMatch(/svelte-[a-z0-9]+/);
	});

	it("what only a profiler reads leaves the handoff without one: each chunk's contents, its heaviest modules, the island's hazards, the doubled modules, why it ships all of the page", async () => {
		const unknown = () => 'unknown' as const;
		const bare = (await handed({ keys: unknown })).json;
		for (const k of ['contents', 'heavy', 'hazards']) expect(bare[k], k).toEqual({});
		expect(bare.dupes).toEqual([]);
		expect(bare).not.toHaveProperty('page_why');
		const { json, at } = await handed({ measured: true, keys: unknown });
		for (const k of ['contents', 'heavy', 'hazards'])
			expect(Object.keys(json[k]).length, k).toBeGreaterThan(0);
		expect(json.dupes.length).toBeGreaterThan(0);
		expect(json.page_why[at]).toEqual([
			expect.objectContaining({ file: 'src/lib/Counter.svelte', line: 2, why: 'a spread' })
		]);
	});

	it("a content module's asset: its own style from its source, then what no client chunk ships, as the bundler resolves it", async () => {
		app();
		write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
		write(
			'src/lib/A.svelte',
			dedent`
				<script lang="ts">
					import { writable } from 'svelte/store';
					const n = writable<number>(1);
				</script>
				<p class="a">{$n}</p>
				<style lang="scss">$b: blue; .a { color: $b; }</style>
			`
		);
		write('src/lib/Shipped.svelte', '<p class="s">s</p><style>.s { color: teal; }</style>\n');
		write('src/lib/plain.css', '.plain { color: navy; }\n');
		write('src/lib/dialect.scss', '$c: red; .dialect { color: $c; }\n');
		write('src/lib/ext.css', '.ext { color: gray; }\n');
		write('src/lib/pkg.css', '.pkg { color: olive; }\n');
		const source = dedent`
			<script>
				import A from '$lib/A.svelte';
				import Shipped from '$lib/Shipped.svelte';
				import '$lib/plain.css';
				import '$lib/dialect.scss';
				import 'x-ext/ext.css';
				import 'x-pkg/pkg.css';
				import 'x-boom/boom.css';
			</script>
			<h1 class="own">t</h1>
			<style>.own { color: red; }</style>
			<A /><Shipped />
		`;
		const doc = write(
			'src/routes/doc.svx',
			source.replace('.own { color: red; }', '.disk { color: green; }')
		);
		const plugin = definePlugin({
			name: 'x-tool',
			build: (b) => void b.markup({ extensions: ['.svx'], modules: [[doc, source]] })
		});
		const { p } = await setup('build', { plugins: [plugin] });
		const client = hook_this('client');
		await p.buildStart.call(client);
		const asked: unknown[] = [];
		const t = {
			...client,
			getModuleIds: () => [path.join(root, 'src/lib/Shipped.svelte')][Symbol.iterator](),
			resolve: async (spec: string, importer?: string, o?: { skipSelf?: boolean }) => {
				asked.push(o?.skipSelf);
				if (spec === 'x-boom/boom.css') throw new Error('unresolvable');
				if (spec === 'x-ext/ext.css')
					return { id: path.join(root, 'src/lib/ext.css'), external: true };
				// (past this plugin, a package's file; through it, the name this plugin would answer)
				if (spec === 'x-pkg/pkg.css')
					return { id: o?.skipSelf ? path.join(root, 'src/lib/pkg.css') : '\0x-pkg' };
				return client.resolve(spec, importer);
			}
		};
		client.emitted.length = 0;
		await p.generateBundle.call(t, {}, {});
		const assets = client.emitted.filter((c) => c.name === 'og-content.css');
		expect(assets).toHaveLength(1);
		const css = String(assets[0].source);
		const at = (s: string) => css.indexOf(s);
		expect(at('.own')).toBeGreaterThan(-1);
		expect(css.split('.own').length - 1).toBe(1);
		expect(at('.a')).toBeGreaterThan(at('.own'));
		expect(css).toMatch(/\.a\.svelte-\w+ \{\s*color: blue;/);
		expect(at('.plain')).toBeGreaterThan(at('.a'));
		expect(at('.pkg')).toBeGreaterThan(at('.plain'));
		for (const gone of ['green', 'teal', 'dialect', 'gray']) expect(css, gone).not.toContain(gone);
		expect(new Set(asked)).toEqual(new Set([true]));
	});

	it('a server module in the browser bundle fails the build', async () => {
		app();
		const p = await begin((await setup('build')).p, 'ssr', 'client');
		const id = (await resolve(p, 'ogygia:server/secret', 'ssr')) as string | { id: string };
		const bundle = {
			'a.js': { type: 'chunk', fileName: 'a.js', moduleIds: [typeof id === 'string' ? id : id.id] },
			'b.css': { type: 'asset', fileName: 'b.css', moduleIds: [] }
		};
		await expect(p.writeBundle.call(hook_this('client'), {}, bundle)).rejects.toMatchObject({
			code: 'virtual_wrong_realm'
		});
	});
});

describe('the dev server', () => {
	/** A dev server's surface the hooks touch: its module graph and its socket. */
	function server() {
		const sent: unknown[] = [];
		const invalidated: string[] = [];
		const replayed: string[] = [];
		return {
			sent,
			invalidated,
			replayed,
			watcher: { emit: (_event: string, file: string) => void replayed.push(file) },
			ws: { send: (m: unknown) => void sent.push(m) },
			moduleGraph: {
				getModuleById: (id: string) => ({ id }),
				invalidateModule: (m: { id: string }) => void invalidated.push(m.id)
			}
		};
	}
	/** A dev server with its environments, which Vite passes to watchChange as `this.environment`. */
	function served() {
		const client = { name: 'client', config: { consumer: 'client' } };
		const ssr = { name: 'ssr', config: { consumer: 'server' } };
		return { ...server(), environments: { client, ssr } };
	}
	/** The context Vite calls watchChange with: the server's client environment. */
	const heard_on = (s: ReturnType<typeof served>) => ({ environment: s.environments.client });

	it('an edit to a route, an island or a deleted file reloads the page; a plain module does not', async () => {
		app();
		write('src/lib/util.ts', 'export const n = 1;\n');
		const { p } = await setup('serve');
		// (the page was served: its island is registered)
		const host = path.join(root, 'src/routes/+page.svelte');
		await p.transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true });
		const reloads = (file: string) => {
			const s = server();
			const r = p.handleHotUpdate({ file, server: s });
			return { r, sent: s.sent };
		};
		expect(reloads(path.join(root, 'src/lib/util.ts'))).toEqual({ r: undefined, sent: [] });
		// (the island first: a host edit drops its islands until the host is served again)
		for (const file of ['src/lib/Counter.svelte', 'src/routes/+page.svelte', 'src/lib/gone.ts'])
			expect(reloads(path.join(root, file)), file).toEqual({
				r: [],
				sent: [{ type: 'full-reload', path: '*' }]
			});
	});

	it("a stylesheet no page joined yet goes out as a scoped join; a package's is Vite's", async () => {
		app();
		const css = write('src/lib/a.css', '.a {}\n');
		const dep = write('node_modules/x/a.css', '.x {}\n');
		const { p } = await setup('serve');
		const s = server();
		expect(p.handleHotUpdate({ file: css, server: s })).toEqual([]);
		expect(s.sent).toMatchObject([
			{ type: 'custom', event: 'ogygia:css', data: { path: '/src/lib/a.css' } }
		]);
		const s2 = server();
		p.handleHotUpdate({ file: dep, server: s2 });
		expect(s2.sent.filter((m) => (m as { type?: string }).type === 'custom')).toEqual([]);
	});

	it("a stylesheet a page already joined is Vite's own soft update; one outside src is Vite's too", async () => {
		app();
		const css = write('src/lib/a.css', '.a {}\n');
		const outside = write('styles/b.css', '.b {}\n');
		const { p } = await setup('serve');
		const joined = {
			...server(),
			environments: { client: { moduleGraph: { getModulesByFile: () => new Set([{}]) } } }
		};
		expect(p.handleHotUpdate({ file: css, server: joined })).toBe(undefined);
		expect(joined.sent).toEqual([]);
		const s = server();
		expect(p.handleHotUpdate({ file: outside, server: s })).toBe(undefined);
		expect(s.sent).toEqual([]);
	});

	it('a server module on the browser leg fails with virtual_wrong_realm when module info carries no importers, as on Vite 8', async () => {
		app();
		const { p } = await setup('serve');
		const importer = write('src/lib/a.ts', 'export {};\n');
		const id = (await resolve(p, 'ogygia:server/region-deps', 'ssr', importer)) as string;
		/** A module's info as Vite 8's dev server hands it: a key it does not carry throws. */
		const vite8_info = (of: string) =>
			new Proxy(
				{ id: of, meta: {} },
				{
					get(info, key) {
						if (key in info) return info[key as keyof typeof info];
						if (key === 'then') return undefined;
						throw new Error(`[vite] The "${String(key)}" property of ModuleInfo is not supported.`);
					}
				}
			);
		const client = { ...hook_this('client'), getModuleInfo: vite8_info };
		const refused = {
			code: 'virtual_wrong_realm',
			message: expect.stringContaining('src/lib/a.ts')
		};
		await expect(
			p.resolveId.call(client, 'ogygia:server/region-deps', importer, { ssr: false })
		).rejects.toMatchObject(refused);
		await expect(p.load.call(client, id, { ssr: false })).rejects.toMatchObject({
			code: 'virtual_wrong_realm'
		});
	});

	it("an edit to a style-bearing file drops the router's inlined CSS module; a script edit does not", async () => {
		app();
		const { p } = await setup('serve');
		await load(p, 'ogygia:server/router-css', 'ssr');
		const touched = (file: string) => {
			const s = server();
			p.handleHotUpdate({ file: write(file, '\n'), server: s });
			return s.invalidated.some((id) => id.includes('router-css'));
		};
		expect(touched('src/lib/x.ts')).toBe(false);
		expect(touched('src/lib/X.svelte')).toBe(true);
	});

	it("every stylesheet kind the browser's bridge can join goes out as a scoped join, and only those", async () => {
		const { dev_hmr_client_source } = await import('../src/dev/dev-hmr.ts');
		const glob = /import\.meta\.glob\("\/src\/\*\*\/\*\.\{([^}]+)\}"/.exec(dev_hmr_client_source());
		const kinds = glob![1].split(',');
		app();
		const { p } = await setup('serve');
		for (const ext of [...kinds, 'pcss', 'svelte']) {
			const s = server();
			p.handleHotUpdate({ file: write(`src/lib/k.${ext}`, '\n'), server: s });
			const joins = s.sent.filter((m) => (m as { event?: string }).event === 'ogygia:css');
			expect(joins.length, ext).toBe(kinds.includes(ext) ? 1 : 0);
		}
	});

	it("a host's edit drops its islands' modules; the server it came from then hears of a deleted entry", async () => {
		app();
		const { p } = await setup('serve');
		const host = path.join(root, 'src/routes/+page.svelte');
		await p.transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true });
		const s = served();
		p.configureServer(s);
		p.handleHotUpdate({ file: host, server: s });
		expect(s.invalidated.some((id) => id.includes('ogygia:region/'))).toBe(true);
		await p.transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true });
		s.sent.length = 0;
		p.watchChange.call(heard_on(s), path.join(root, 'src/lib/Counter.svelte'), {
			event: 'delete'
		});
		expect(s.sent).toEqual([{ type: 'full-reload', path: '*' }]);
	});

	it("two ogygia() instances share no program: what one served, the other never heard of (Kit's throwaway config)", async () => {
		app();
		const served = (await setup('serve')).p;
		const throwaway = (await setup('serve')).p;
		const island = write('src/lib/Late.svelte', '<p>late</p>\n');
		const host = write(
			'src/routes/late/+page.svelte',
			dedent`
				<script>
					import Late from '$lib/Late.svelte' with { wake: 'visible' };
				</script>
				<Late />
			`
		);
		await served.transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true });
		const s = server();
		expect(throwaway.handleHotUpdate({ file: island, server: s })).toBe(undefined);
		expect(s.sent).toEqual([]);
		expect(served.handleHotUpdate({ file: island, server: server() })).toEqual([]);
	});

	it('a build never answers a hot update', async () => {
		app();
		const { p } = await setup('build');
		const s = server();
		expect(p.handleHotUpdate({ file: path.join(root, 'src/lib/gone.ts'), server: s })).toBe(
			undefined
		);
		expect(s.sent).toEqual([]);
	});

	it('a module an island added while the server runs pulls into its world is dropped, to load again as island code', async () => {
		app();
		const helper = write(
			'src/lib/boot.ts',
			"import { page } from '$app/state'; export const p = page;\n"
		);
		const { p } = await setup('serve');
		const s = server();
		p.configureServer(s);
		write('src/lib/Late.svelte', "<script>import { p } from './boot';</script><p>{p}</p>\n");
		const host = write(
			'src/routes/late/+page.svelte',
			dedent`
				<script>
					import Late from '$lib/Late.svelte' with { wake: 'visible' };
				</script>
				<Late />
			`
		);
		await p.transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true });
		expect(s.invalidated).toContain(helper);
	});

	it("with a profiler, the dev server answers its source maps, server and browser, and with seed shaping each island's page keys", async () => {
		const slots = [DEV_MAPS, DEV_CLIENT_MAPS, DEV_PAGE_KEYS];
		const g = globalThis as Record<symbol, unknown>;
		const saved = slots.map((s) => g[s]);
		try {
			for (const s of slots) delete g[s];
			app();
			(await setup('serve')).p.configureServer(server());
			expect(slots.map((s) => typeof g[s])).toEqual(['undefined', 'undefined', 'undefined']);
			write('node_modules/x-tool/package.json', JSON.stringify({ name: 'x-tool' }));
			const measuring = definePlugin({ name: 'x-tool', build: (b) => b.measure() });
			(await setup('serve', { plugins: [measuring] })).p.configureServer(server());
			expect(slots.map((s) => typeof g[s])).toEqual(['function', 'function', 'undefined']);
			const reads = {
				module() {},
				wants: () => false,
				settle: async () => {},
				keys: () => null,
				server: () => null,
				why: () => null,
				dev: async () => ({ keys: null, why: [] })
			};
			const shaping = definePlugin({
				name: 'x-tool',
				build: (b) => {
					b.measure();
					b.pageReads(reads);
				}
			});
			(await setup('serve', { plugins: [shaping] })).p.configureServer(server());
			expect(slots.map((s) => typeof g[s])).toEqual(['function', 'function', 'function']);
		} finally {
			slots.forEach((s, i) => (g[s] = saved[i]));
		}
	});

	it('a deleted island entry reloads the page; an edit or a build does not', async () => {
		app();
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		const entry = path.join(root, 'src/lib/Counter.svelte');
		p.watchChange.call(heard_on(s), entry, { event: 'update' });
		expect(s.sent).toEqual([]);
		p.watchChange.call(heard_on(s), entry, { event: 'delete' });
		expect(s.sent).toEqual([{ type: 'full-reload', path: '*' }]);
		const b = await setup('build');
		const s2 = served();
		b.p.configureServer(s2);
		b.p.watchChange.call(heard_on(s2), entry, { event: 'delete' });
		expect(s2.sent).toEqual([]);
	});

	it('a csr flip in dev is seen by the next route-csr load', async () => {
		app();
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		const before = await load(p, 'ogygia:server/route-csr', 'ssr');
		const option = write('src/routes/+layout.ts', 'export const csr = true;\n');
		p.watchChange.call(heard_on(s), option, { event: 'update' });
		expect(await load(p, 'ogygia:server/route-csr', 'ssr')).not.toBe(before);
		// (the server graph's copy too: the SSR leg reads the csr set through it)
		expect(s.invalidated.some((id) => id.includes('route-csr'))).toBe(true);
	});

	it('a save the watcher reports half-written is read again once it is written', async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = true;\n');
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		const csr_true = await load(p, 'ogygia:server/route-csr', 'ssr');
		write('src/routes/+page.ts', 'export const csr = false;\n');
		p.watchChange.call(heard_on(s), options, { event: 'update' });
		const csr_false = await load(p, 'ogygia:server/route-csr', 'ssr');
		expect(csr_false).not.toBe(csr_true);
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(s), options, { event: 'update' });
			expect(await load(p, 'ogygia:server/route-csr', 'ssr'), 'read empty').toBe(csr_false);
			s.invalidated.length = 0;
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect(s.invalidated.some((id) => id.includes('route-csr'))).toBe(true);
			expect(await load(p, 'ogygia:server/route-csr', 'ssr')).toBe(csr_true);
			expect(s.replayed).toEqual([options]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("an add the watcher dropped in a new route folder is listed by the second read of a sibling's create first read before the folder landed, and replayed as a change and an add", async () => {
		app();
		const { p } = await setup('serve');
		const s = served();
		const events: string[] = [];
		const heard = { ...s, watcher: { emit: (event: string) => void events.push(event) } };
		p.configureServer(heard);
		const before = await load(p, 'ogygia:server/route-csr', 'ssr');
		const options = path.join(root, 'src/routes/work/+page.ts');
		vi.useFakeTimers();
		try {
			p.watchChange.call(heard_on(s), options, { event: 'create' });
			write('src/routes/work/+page.svelte', '<h1>Work</h1>\n');
			write('src/routes/work/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
		} finally {
			vi.useRealTimers();
		}
		const after = await load(p, 'ogygia:server/route-csr', 'ssr');
		expect({ before: before?.includes('"/work"'), after: after?.includes('"/work"') }).toEqual({
			before: false,
			after: true
		});
		expect(events).toEqual(['change', 'add']);
	});

	it('a route two new folders deep is listed by its create: every folder above it that was read is read again', async () => {
		app();
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		expect(await load(p, 'ogygia:server/route-csr', 'ssr')).not.toContain('"/a/b"');
		write('src/routes/a/b/+page.svelte', '<h1>B</h1>\n');
		const options = write('src/routes/a/b/+page.ts', 'export const csr = true;\n');
		p.watchChange.call(heard_on(s), options, { event: 'create' });
		expect(await load(p, 'ogygia:server/route-csr', 'ssr')).toContain('"/a/b"');
	});

	it('a file heard changed and then created before its second read is replayed as a change and, for the create, an add', async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const s = served();
		const events: string[] = [];
		const heard = { ...s, watcher: { emit: (event: string) => void events.push(event) } };
		p.configureServer(heard);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			p.watchChange.call(heard_on(s), options, { event: 'update' });
			vi.advanceTimersByTime(20);
			p.watchChange.call(heard_on(s), options, { event: 'create' });
			vi.advanceTimersByTime(40);
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect(events).toEqual(['change', 'add']);
		} finally {
			vi.useRealTimers();
		}
	});

	it("an existing route's +page.ts deleted and added again, read while empty, then filled csr false to true, is replayed as a change: the page reloads", async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const s = served();
		const events: string[] = [];
		const heard = {
			...s,
			watcher: {
				emit: (event: string, file: string) => {
					events.push(event);
					// (Vite runs a plugin's handleHotUpdate on a change, never on an add)
					if (event === 'change') p.handleHotUpdate({ file, server: heard });
				}
			}
		};
		p.configureServer(heard);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(s), options, { event: 'create' });
			s.sent.length = 0;
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect(events).toContain('change');
			expect(s.sent).toContainEqual({ type: 'full-reload', path: '*' });
		} finally {
			vi.useRealTimers();
		}
	});

	it("a half-written save heard while an earlier save's second read is pending is still replayed once written: the earlier read's empty answer never drops the later wait", async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', 'export const csr = true;\n');
			p.watchChange.call(heard_on(s), options, { event: 'update' });
			await load(p, 'ogygia:server/route-csr', 'ssr');
			vi.advanceTimersByTime(60);
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(s), options, { event: 'update' });
			await load(p, 'ogygia:server/route-csr', 'ssr');
			vi.advanceTimersByTime(45);
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect(s.replayed).toEqual([options]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("two half-written saves heard 60 ms apart are replayed once written: the first save's empty second read leaves the second's pending", async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(s), options, { event: 'update' });
			vi.advanceTimersByTime(60);
			p.watchChange.call(heard_on(s), options, { event: 'update' });
			vi.advanceTimersByTime(45);
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect(s.replayed).toEqual([options]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("a server whose second read already found nothing is not replayed when another server's watcher later reports a new edit", async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', 'export const csr = true;\n');
			p.watchChange.call(heard_on(a), options, { event: 'update' });
			vi.advanceTimersByTime(1_000);
			await load(p, 'ogygia:server/route-csr', 'ssr');
			write('src/routes/+page.ts', 'export const csr = false;\n');
			p.watchChange.call(heard_on(b), options, { event: 'update' });
			vi.advanceTimersByTime(1_000);
			expect({ a: a.replayed, b: b.replayed }).toEqual({ a: [], b: [] });
		} finally {
			vi.useRealTimers();
		}
	});

	it('deleting a route file another server has a second read pending on replays no change on that server', async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			p.watchChange.call(heard_on(a), options, { event: 'update' });
			rmSync(options);
			p.watchChange.call(heard_on(b), options, { event: 'delete' });
			expect(a.replayed).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('a half-written save heard before its dev server closes is never read again on the closed server', async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(s), options, { event: 'update' });
			for (const e of Object.values(s.environments)) p.closeBundle.call({ environment: e });
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect(s.replayed).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('a file event heard on one of two dev servers is read again and replayed on that server, never on the other, which once closed hears nothing', async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		const entry = path.join(root, 'src/lib/Counter.svelte');
		p.watchChange.call(heard_on(a), entry, { event: 'delete' });
		expect(a.sent).toEqual([{ type: 'full-reload', path: '*' }]);
		const csr_false = await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(a), options, { event: 'update' });
			for (const e of Object.values(b.environments)) p.closeBundle.call({ environment: e });
			const b_heard = [b.invalidated.length, b.sent.length];
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect(a.replayed).toEqual([options]);
			expect(a.invalidated.some((id) => id.includes('route-csr'))).toBe(true);
			expect(await load(p, 'ogygia:server/route-csr', 'ssr')).not.toBe(csr_false);
			expect([b.replayed, b.invalidated.length, b.sent.length]).toEqual([[], ...b_heard]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("one edit both open dev servers' watchers hear updates the route answers on both servers, not only the first to hear it", async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = true;\n');
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		write('src/routes/+page.ts', 'export const csr = false;\n');
		p.watchChange.call(heard_on(a), options, { event: 'update' });
		p.watchChange.call(heard_on(b), options, { event: 'update' });
		const dropped = (s: ReturnType<typeof served>) =>
			s.invalidated.some((id) => id.includes('route-csr'));
		expect({ a: dropped(a), b: dropped(b) }).toEqual({ a: true, b: true });
		for (const s of [a, b])
			for (const e of Object.values(s.environments)) p.closeBundle.call({ environment: e });
	});

	it('a half-written save both open dev servers hear is replayed on both once it is written, not only on the first whose second read finds the change', async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(a), options, { event: 'update' });
			p.watchChange.call(heard_on(b), options, { event: 'update' });
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect({ a: a.replayed, b: b.replayed }).toEqual({ a: [options], b: [options] });
		} finally {
			vi.useRealTimers();
		}
	});

	it('a save one dev server hears half-written and the other hears written is replayed on the first, whose watcher dropped the write', async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(a), options, { event: 'update' });
			write('src/routes/+page.ts', 'export const csr = true;\n');
			p.watchChange.call(heard_on(b), options, { event: 'update' });
			vi.advanceTimersByTime(1_000);
			expect({ a: a.replayed, b: b.replayed }).toEqual({ a: [options], b: [] });
		} finally {
			vi.useRealTimers();
		}
	});

	it('a half-written save both dev servers hear is replayed once written only on the one still open, never on the one that closed', async () => {
		app();
		const options = write('src/routes/+page.ts', 'export const csr = false;\n');
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		await load(p, 'ogygia:server/route-csr', 'ssr');
		vi.useFakeTimers();
		try {
			write('src/routes/+page.ts', '');
			p.watchChange.call(heard_on(b), options, { event: 'update' });
			p.watchChange.call(heard_on(a), options, { event: 'update' });
			for (const e of Object.values(a.environments)) p.closeBundle.call({ environment: e });
			write('src/routes/+page.ts', 'export const csr = true;\n');
			vi.advanceTimersByTime(1_000);
			expect({ a: a.replayed, b: b.replayed }).toEqual({ a: [], b: [options] });
		} finally {
			vi.useRealTimers();
		}
	});

	it("deleting an island's file heard on one of two dev servers drops the same modules from both servers' graphs", async () => {
		app();
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		const host = path.join(root, 'src/routes/+page.svelte');
		await p.transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true });
		p.watchChange.call(heard_on(a), path.join(root, 'src/lib/Counter.svelte'), { event: 'delete' });
		expect(a.invalidated).not.toEqual([]);
		expect(b.invalidated).toEqual(a.invalidated);
	});

	it("a style edit heard by one of two open dev servers drops the router's inlined CSS module from both servers' graphs", async () => {
		app();
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		await load(p, 'ogygia:server/router-css', 'ssr');
		p.handleHotUpdate({ file: write('src/lib/X.svelte', '\n'), server: a });
		const dropped = (s: ReturnType<typeof served>) =>
			s.invalidated.some((id) => id.includes('router-css'));
		expect({ a: dropped(a), b: dropped(b) }).toEqual({ a: true, b: true });
	});

	it("a transform that moves what a loaded virtual module read drops that module from the dev server's graph", async () => {
		app();
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		await load(p, 'ogygia:boot/runtime-entry', 'client');
		write('src/lib/Idle.svelte', '<p>idle</p>\n');
		const host = write(
			'src/routes/idle/+page.svelte',
			dedent`
				<script>
					import Idle from '$lib/Idle.svelte' with { wake: 'idle' };
				</script>
				<Idle />
			`
		);
		const on_s = { ...hook_this('ssr'), environment: s.environments.ssr };
		await p.transform.call(on_s, readFileSync(host, 'utf8'), host, { ssr: true });
		expect(s.invalidated.some((id) => id.includes('runtime-entry'))).toBe(true);
	});

	it("a transform on the older of two dev servers that moves what a loaded virtual module read drops that module from both servers' graphs", async () => {
		app();
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		await load(p, 'ogygia:boot/runtime-entry', 'client');
		write('src/lib/Idle.svelte', '<p>idle</p>\n');
		const host = write(
			'src/routes/idle/+page.svelte',
			dedent`
				<script>
					import Idle from '$lib/Idle.svelte' with { wake: 'idle' };
				</script>
				<Idle />
			`
		);
		const on_a = { ...hook_this('ssr'), environment: a.environments.ssr };
		await p.transform.call(on_a, readFileSync(host, 'utf8'), host, { ssr: true });
		const dropped = (s: ReturnType<typeof served>) =>
			s.invalidated.some((id) => id.includes('runtime-entry'));
		expect({ a: dropped(a), b: dropped(b) }).toEqual({ a: true, b: true });
	});

	it('closing an older dev server while a newer one is open leaves the newer one serving a hook with no environment', async () => {
		app();
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		for (const e of Object.values(a.environments)) p.closeBundle.call({ environment: e });
		p.watchChange.call({}, path.join(root, 'src/lib/Counter.svelte'), { event: 'delete' });
		expect({ a: a.sent, b: b.sent }).toEqual({ a: [], b: [{ type: 'full-reload', path: '*' }] });
	});

	it('closing the newest dev server leaves the older one serving a hook with no environment', async () => {
		app();
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		for (const e of Object.values(b.environments)) p.closeBundle.call({ environment: e });
		p.watchChange.call({}, path.join(root, 'src/lib/Counter.svelte'), { event: 'delete' });
		expect({ a: a.sent, b: b.sent }).toEqual({ a: [{ type: 'full-reload', path: '*' }], b: [] });
	});

	it('a dev closeBundle with no environment closes no dev server: both keep serving, and a server opened after still joins', async () => {
		app();
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		p.closeBundle.call({});
		const c = served();
		p.configureServer(c);
		p.watchChange.call({}, path.join(root, 'src/lib/Counter.svelte'), { event: 'delete' });
		const reload = [{ type: 'full-reload', path: '*' }];
		expect({ a: a.sent, b: b.sent, c: c.sent }).toEqual({ a: reload, b: reload, c: reload });
	});

	it("a module an island pulls into its world, transformed on one of two dev servers, is dropped from every open server's graph", async () => {
		app();
		const helper = write(
			'src/lib/boot.ts',
			"import { page } from '$app/state'; export const p = page;\n"
		);
		const { p } = await setup('serve');
		const a = served();
		const b = served();
		p.configureServer(a);
		p.configureServer(b);
		write('src/lib/Late.svelte', "<script>import { p } from './boot';</script><p>{p}</p>\n");
		const host = write(
			'src/routes/late/+page.svelte',
			dedent`
				<script>
					import Late from '$lib/Late.svelte' with { wake: 'visible' };
				</script>
				<Late />
			`
		);
		const on_a = { ...hook_this('ssr'), environment: a.environments.ssr };
		await p.transform.call(on_a, readFileSync(host, 'utf8'), host, { ssr: true });
		expect({ a: a.invalidated.includes(helper), b: b.invalidated.includes(helper) }).toEqual({
			a: true,
			b: true
		});
	});

	it('a hook with no environment, heard after the newest dev server closed, reaches no closed server', async () => {
		app();
		const { p } = await setup('serve');
		const s = served();
		p.configureServer(s);
		for (const e of Object.values(s.environments)) p.closeBundle.call({ environment: e });
		p.watchChange.call({}, path.join(root, 'src/lib/Counter.svelte'), { event: 'delete' });
		expect(s.sent).toEqual([]);
	});

	it('a deleted island entry both open dev servers hear reloads the page on both, once each, and never on a server another ogygia() serves', async () => {
		app();
		const { p } = await setup('serve');
		const other = (await setup('serve')).p;
		const a = served();
		const b = served();
		const c = served();
		p.configureServer(a);
		p.configureServer(b);
		other.configureServer(c);
		const entry = path.join(root, 'src/lib/Counter.svelte');
		p.watchChange.call(heard_on(a), entry, { event: 'delete' });
		p.watchChange.call(heard_on(b), entry, { event: 'delete' });
		const reload = { type: 'full-reload', path: '*' };
		expect({ a: a.sent, b: b.sent, c: c.sent }).toEqual({ a: [reload], b: [reload], c: [] });
	});

	describe('two ogygia() on one root, each serving its own dev server (a restart opens the new one before the old closes)', () => {
		async function two() {
			app();
			const options = write('src/routes/+page.ts', 'export const csr = false;\n');
			const p1 = (await setup('serve')).p;
			const p2 = (await setup('serve')).p;
			const a = served();
			const b = served();
			p1.configureServer(a);
			p2.configureServer(b);
			return { options, p1, p2, a, b };
		}

		it("a half-written save one hears with no environment is replayed on its own server, not on the other's newer one", async () => {
			const { options, p1, a, b } = await two();
			vi.useFakeTimers();
			try {
				write('src/routes/+page.ts', '');
				p1.watchChange.call({}, options, { event: 'update' });
				write('src/routes/+page.ts', 'export const csr = true;\n');
				vi.advanceTimersByTime(1_000);
				expect({ a: a.replayed, b: b.replayed }).toEqual({ a: [options], b: [] });
			} finally {
				vi.useRealTimers();
			}
		});

		it("one's plugins closing on the other's environments leave the other's server open", async () => {
			const { p1, p2, b } = await two();
			for (const e of Object.values(b.environments)) p1.closeBundle.call({ environment: e });
			p2.watchChange.call({}, path.join(root, 'src/lib/Counter.svelte'), { event: 'delete' });
			expect(b.sent).toEqual([{ type: 'full-reload', path: '*' }]);
		});

		it("a style edit one hears drops the router's inlined CSS module from its own server's graph, never the other's", async () => {
			const { p1, a, b } = await two();
			await load(p1, 'ogygia:server/router-css', 'ssr');
			p1.handleHotUpdate({ file: write('src/lib/X.svelte', '\n'), server: a });
			const dropped = (s: ReturnType<typeof served>) =>
				s.invalidated.some((id) => id.includes('router-css'));
			expect({ a: dropped(a), b: dropped(b) }).toEqual({ a: true, b: false });
		});
	});
});

describe('the seed-shaping plugin', () => {
	it('that says nothing of what it wants is handed every .svelte module the build compiles', async () => {
		app();
		write('node_modules/x-reads/package.json', JSON.stringify({ name: 'x-reads' }));
		const handed: string[] = [];
		const tool = definePlugin({
			name: 'x-reads',
			build: (b) =>
				b.pageReads({
					module: (id: string) => void handed.push(id),
					settle: async () => {},
					keys: () => null,
					server: () => null,
					why: () => null,
					dev: async () => ({ keys: null, why: [] })
				})
		});
		const { p } = await setup('build', { plugins: [tool] });
		const plain = write('src/lib/Plain.svelte', '<p>plain</p>\n');
		await p.buildStart.call(hook_this('ssr'));
		await p.transform.call(hook_this('ssr'), '<p>plain</p>\n', plain, { ssr: true });
		expect(handed).toEqual([plain.split(path.sep).join('/')]);
	});
});

describe("the dev bridge: what a dev server's generated server modules read off the compiler serving them", () => {
	const g = globalThis as Record<symbol, unknown>;
	/** The globals that name this app's root. */
	const slots = () =>
		Object.getOwnPropertySymbols(globalThis).filter((s) => s.description?.includes(root));
	const dev_server = () => ({
		httpServer: new EventEmitter(),
		watcher: { emit: () => {} },
		ws: { send: () => {} },
		moduleGraph: { getModuleById: () => null, invalidateModule: () => {} }
	});
	const kit3 = () => {
		app();
		write(
			'node_modules/@sveltejs/kit/package.json',
			JSON.stringify({ name: '@sveltejs/kit', version: '3.1.0' })
		);
	};
	afterEach(() => {
		for (const s of slots()) delete g[s];
	});

	/** A resolved config whose Kit setup plugin holds `base` as its `paths.base`. */
	const kit_base = (base: string) => ({
		plugins: [{ name: 'vite-plugin-sveltekit-setup', api: { options: { paths: { base } } } }]
	});
	/** Each compiler's og.$ factories, told apart by the base its context was made with. */
	const fn_manifest_by_base = () =>
		vi.spyOn(Compiler.prototype, 'fn_manifest').mockImplementation(function (this: Compiler) {
			return { base: this.ctx.base };
		});

	it('is one global per dev server, and the generated server module it loads reads through it', async () => {
		kit3();
		const { p } = await setup('serve');
		p.configureServer(dev_server());
		const found = slots();
		expect(found).toHaveLength(1);
		const bridge = g[found[0]!] as { fn_manifest(): Record<string, string> };
		expect(bridge.fn_manifest()).toEqual({});
		const named = JSON.stringify(found[0]!.description);
		const code = (await load(p, 'ogygia:server/region-deps', 'ssr')) ?? '';
		const keys = [...code.matchAll(/Symbol\.for\(("[^"]*")\)/g)].map((m) => m[1]);
		expect(keys).toEqual([named]);
	});

	it('reads the compiler the session holds when it is asked, not the one it was opened with', async () => {
		kit3();
		const spied = fn_manifest_by_base();
		try {
			const { p, resolved } = await setup('serve');
			p.configureServer(dev_server());
			const bridge = g[slots()[0]!] as { fn_manifest(): Record<string, string> };
			expect(bridge.fn_manifest()).toEqual({ base: '' });
			await p.config.handler.call(
				hook_this('ssr'),
				{ root, plugins: [] },
				{ command: 'serve', mode: 'development' }
			);
			p.configResolved.call(hook_this('ssr'), { ...resolved, ...kit_base('/next') });
			expect(bridge.fn_manifest()).toEqual({ base: '/next' });
		} finally {
			spied.mockRestore();
		}
	});

	it('closes with its dev server, while a second dev server of the same root keeps its own, in either order', async () => {
		kit3();
		const spied = fn_manifest_by_base();
		try {
			for (const first of ['a', 'b'] as const) {
				const a = await setup('serve');
				const b = await setup('serve', { resolved: kit_base('/b') });
				const servers = { a: dev_server(), b: dev_server() };
				a.p.configureServer(servers.a);
				const [slot_a] = slots();
				b.p.configureServer(servers.b);
				const slot_b = slots().find((s) => s !== slot_a);
				const read = (slot: symbol | undefined) =>
					(g[slot!] as { fn_manifest(): unknown } | undefined)?.fn_manifest();
				expect({ a: read(slot_a), b: read(slot_b) }).toEqual({
					a: { base: '' },
					b: { base: '/b' }
				});
				servers[first].httpServer.emit('close');
				expect({ a: read(slot_a), b: read(slot_b) }).toEqual(
					first === 'a' ? { a: undefined, b: { base: '/b' } } : { a: { base: '' }, b: undefined }
				);
				servers[first === 'a' ? 'b' : 'a'].httpServer.emit('close');
				expect(slots()).toEqual([]);
			}
		} finally {
			spied.mockRestore();
		}
	});

	it("a hook that runs after the root's last dev server closed leaves no global behind", async () => {
		kit3();
		const { p } = await setup('serve');
		const s = dev_server();
		p.configureServer(s);
		s.httpServer.emit('close');
		expect(slots()).toEqual([]);
		const entry = path.join(root, 'src/lib/Counter.svelte');
		p.watchChange.call(hook_this('ssr'), entry, { event: 'update' });
		p.watchChange.call(hook_this('ssr'), entry, { event: 'delete' });
		const host = path.join(root, 'src/routes/+page.svelte');
		await p.transform.call(hook_this('ssr'), readFileSync(host, 'utf8'), host, { ssr: true });
		expect(slots()).toEqual([]);
	});

	it('with every dev server of the root closed, the generated server module reads nothing', async () => {
		kit3();
		const { p } = await setup('serve');
		const s = dev_server();
		p.configureServer(s);
		const region_deps = (await load(p, 'ogygia:server/region-deps', 'ssr')) ?? '';
		s.httpServer.emit('close');
		const fn = /export function fn_manifest\(\) \{[^]*?\n?\s*\}\n/.exec(region_deps);
		expect(fn).not.toBeNull();
		expect(slots()).toEqual([]);
		// oxlint-disable-next-line typescript/no-implied-eval -- the generated module's function text under test
		expect(new Function(`${fn![0].replace('export ', '')}return fn_manifest();`)()).toBeNull();
	});

	it("two dev servers of one root open at once each read their own compiler's og.$ factories and env identity, not the newest one's", async () => {
		kit3();
		const spied = fn_manifest_by_base();
		try {
			const with_envs = () => ({
				...dev_server(),
				environments: {
					client: { name: 'client', config: { consumer: 'client' } },
					ssr: { name: 'ssr', config: { consumer: 'server' } }
				}
			});
			const a = await setup('serve');
			const b = await setup('serve', { resolved: kit_base('/b') });
			const sa = with_envs();
			const sb = with_envs();
			a.p.configureServer(sa);
			b.p.configureServer(sb);
			const on = async (p: Hooks, s: typeof sa, spec: string, leg: Leg) => {
				const host = path.join(root, 'src/routes/+page.svelte');
				const r = (await p.resolveId.call(hook_this(leg), spec, host, { ssr: leg === 'ssr' })) as
					| string
					| { id: string };
				const id = typeof r === 'string' ? r : r.id;
				const out = await p.load.call({ ...hook_this(leg), environment: s.environments[leg] }, id, {
					ssr: leg === 'ssr'
				});
				return typeof out === 'string' ? out : (out as { code: string }).code;
			};
			const fn_manifest = async (p: Hooks, s: typeof sa) => {
				const code = await on(p, s, 'ogygia:server/region-deps', 'ssr');
				const fn = /export function fn_manifest\(\) \{[^]*?\n?\s*\}\n/.exec(code)![0];
				// oxlint-disable-next-line typescript/no-implied-eval -- the generated module's function text under test
				return new Function(`${fn.replace('export ', '')}return fn_manifest();`)() as unknown;
			};
			const identity = async (p: Hooks, s: typeof sa, spec: string, leg: Leg) =>
				/(?:kit_env_build\(\) \{ return |read\()("[^"]*")/.exec(await on(p, s, spec, leg))?.[1];
			expect({ a: await fn_manifest(a.p, sa), b: await fn_manifest(b.p, sb) }).toEqual({
				a: { base: '' },
				b: { base: '/b' }
			});
			const server_a = await identity(a.p, sa, 'ogygia:server/kit-env', 'ssr');
			const server_b = await identity(b.p, sb, 'ogygia:server/kit-env', 'ssr');
			expect(server_a).not.toBe(server_b);
			expect({
				a: await identity(a.p, sa, 'ogygia:boot/kit-env', 'client'),
				b: await identity(b.p, sb, 'ogygia:boot/kit-env', 'client')
			}).toEqual({ a: server_a, b: server_b });
		} finally {
			spied.mockRestore();
		}
	});

	it('one plugin serving a restarted dev server: the old server closing its plugins leaves the new one open', async () => {
		kit3();
		const { p } = await setup('serve');
		const env = (name: string) => ({
			name,
			config: { consumer: name === 'ssr' ? 'server' : 'client' }
		});
		const restarted = () => ({
			...dev_server(),
			environments: { client: env('client'), ssr: env('ssr') }
		});
		const old_server = restarted();
		const new_server = restarted();
		p.configureServer(old_server);
		const [old_slot] = slots();
		p.configureServer(new_server);
		const new_slot = slots().find((s) => s !== old_slot);
		for (const e of Object.values(old_server.environments)) p.closeBundle.call({ environment: e });
		expect(slots()).toEqual([new_slot]);
		for (const e of Object.values(new_server.environments)) p.closeBundle.call({ environment: e });
		expect(slots()).toEqual([]);
	});

	it("one plugin serving two dev servers writes each server's own bridge key into the server module it loads for that server", async () => {
		kit3();
		const { p } = await setup('serve');
		const env = (name: string) => ({
			name,
			config: { consumer: name === 'ssr' ? 'server' : 'client' }
		});
		const served = () => ({
			...dev_server(),
			environments: { client: env('client'), ssr: env('ssr') }
		});
		const first = served();
		const second = served();
		p.configureServer(first);
		const [first_slot] = slots();
		p.configureServer(second);
		const second_slot = slots().find((s) => s !== first_slot);
		const key_in = async (s: typeof first) => {
			const host = path.join(root, 'src/routes/+page.svelte');
			const r = (await p.resolveId.call(hook_this('ssr'), 'ogygia:server/region-deps', host, {
				ssr: true
			})) as string | { id: string };
			const id = typeof r === 'string' ? r : r.id;
			const out = await p.load.call({ ...hook_this('ssr'), environment: s.environments.ssr }, id, {
				ssr: true
			});
			const code = typeof out === 'string' ? out : (out as { code: string }).code;
			return /Symbol\.for\(("[^"]*")\)/.exec(code)?.[1];
		};
		expect({ first: await key_in(first), second: await key_in(second) }).toEqual({
			first: JSON.stringify(first_slot!.description),
			second: JSON.stringify(second_slot!.description)
		});
	});

	it("a dev server's late load after it closed reads the bridge of the server the same plugin still serves: both bridges read one session's compiler", async () => {
		kit3();
		const { p } = await setup('serve');
		const env = (name: string) => ({
			name,
			config: { consumer: name === 'ssr' ? 'server' : 'client' }
		});
		const served = () => ({
			...dev_server(),
			environments: { client: env('client'), ssr: env('ssr') }
		});
		const first = served();
		const second = served();
		p.configureServer(first);
		const [first_slot] = slots();
		p.configureServer(second);
		const second_slot = slots().find((s) => s !== first_slot);
		const spied = vi.spyOn(Compiler.prototype, 'fn_manifest').mockImplementation(function (
			this: Compiler
		) {
			return { compiler: this } as never;
		});
		const read = (slot: symbol | undefined) =>
			(g[slot!] as { fn_manifest(): { compiler: Compiler } }).fn_manifest().compiler;
		try {
			const session = read(first_slot);
			expect(read(second_slot)).toBe(session);
			first.httpServer.emit('close');
			expect(slots()).toEqual([second_slot]);
			expect(read(second_slot)).toBe(session);
		} finally {
			spied.mockRestore();
		}
		const host = path.join(root, 'src/routes/+page.svelte');
		const r = (await p.resolveId.call(hook_this('ssr'), 'ogygia:server/region-deps', host, {
			ssr: true
		})) as string | { id: string };
		const id = typeof r === 'string' ? r : r.id;
		const out = await p.load.call(
			{ ...hook_this('ssr'), environment: first.environments.ssr },
			id,
			{ ssr: true }
		);
		const code = typeof out === 'string' ? out : (out as { code: string }).code;
		expect(/Symbol\.for\(("[^"]*")\)/.exec(code)?.[1]).toBe(
			JSON.stringify(second_slot!.description)
		);
	});

	it('a dev load of a module that does not read the bridge never looks up its dev server', async () => {
		kit3();
		const { p } = await setup('serve');
		const ssr = { name: 'ssr', config: { consumer: 'server' } };
		p.configureServer({
			...dev_server(),
			environments: { client: { name: 'client', config: { consumer: 'client' } }, ssr }
		});
		const host = path.join(root, 'src/routes/+page.svelte');
		const lookups = async (spec: string) => {
			const r = (await p.resolveId.call(hook_this('ssr'), spec, host, { ssr: true })) as
				| string
				| { id: string };
			const id = typeof r === 'string' ? r : r.id;
			const has = vi.spyOn(Set.prototype, 'has');
			try {
				await p.load.call({ ...hook_this('ssr'), environment: ssr }, id, { ssr: true });
				return has.mock.calls.filter(([arg]) => arg === ssr).length;
			} finally {
				has.mockRestore();
			}
		};
		expect(await lookups('ogygia:server/kit-env')).toBe(0);
		expect(await lookups('ogygia:server/region-deps')).toBeGreaterThan(0);
	});
});
