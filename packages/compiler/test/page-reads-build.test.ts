/**
 * The build's answer to "does this server region read its page" (`region_reads_page_data`), made
 * in a real server build: the bundler's own graph and output, with a seed-shaping plugin whose
 * answers each test sets. A region that reads nothing of its page skips its page lookup; a wrong
 * "reads nothing" renders it without its page's data, so every case that drops a reader also has
 * its twin that keeps one.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { build, type Rollup } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { dedent } from '@ogygia/core/contract';
import { ogygia } from '../src/vite/index.ts';
import { definePlugin, type PageReads } from '../src/vite/plugin-api.ts';

let root = '';
afterEach(() => {
	vi.restoreAllMocks();
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = '';
});

function write(rel: string, text: string): void {
	const abs = path.join(root, rel);
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, `${text}\n`);
}

/** An app whose page renders each of `regions` deferred, with `files` beside it. */
function app(regions: string | readonly string[], files: Record<string, string>): void {
	const list = typeof regions === 'string' ? [regions] : regions;
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-page-reads-build-')));
	write('package.json', JSON.stringify({ name: 'app', type: 'module' }));
	write(
		'src/server.ts',
		dedent`
			import { region_reads_page_data, load_server_regions } from 'ogygia:server/server-manifest';
			export { region_reads_page_data, load_server_regions };
		`
	);
	write('src/routes/+layout.ts', 'export const csr = false;');
	write(
		'src/routes/+page.svelte',
		dedent`
			<script>
				${list.map((r, i) => `import R${i} from '$lib/${r}' with { render: 'deferred' };`).join('\n')}
			</script>
			${list.map((_, i) => `<R${i} />`).join('\n')}
		`
	);
	for (const [rel, text] of Object.entries(files)) write(rel, text);
	write(
		'node_modules/test-page-reads/package.json',
		JSON.stringify({ name: 'test-page-reads', type: 'module', exports: './index.js' })
	);
	write('node_modules/test-page-reads/index.js', 'export {};');
	const svelte_dir = path.dirname(createRequire(import.meta.url).resolve('svelte/package.json'));
	fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
	fs.symlinkSync(svelte_dir, path.join(root, 'node_modules', 'svelte'), 'dir');
}

/** A seed-shaping plugin answering `keys` per app-relative file; `settle` makes `pending` known. */
function reads_plugin(
	keys: Record<string, ReadonlySet<string> | 'unknown'>,
	pending: Record<string, ReadonlySet<string>> = {},
	/** it answers the server render's keys too (the same as the client's) */
	server_keys = false
) {
	const settled = { done: false };
	const at = (id: string) => path.relative(root, id);
	const reads: PageReads = {
		module() {},
		async settle() {
			settled.done = true;
		},
		keys(id) {
			const rel = at(id);
			if (rel in pending) return settled.done ? pending[rel] : 'unknown';
			return keys[rel] ?? null;
		},
		server(id) {
			const k = this.keys(id);
			return k === null || k === 'unknown' ? k : k.size > 0;
		},
		...(server_keys ? { server_keys: (id: string) => reads.keys(id) } : {}),
		why: () => null,
		dev: async () => ({ keys: null, why: [] })
	};
	return definePlugin({
		name: 'test-page-reads',
		build(b) {
			b.pageReads(reads);
		}
	});
}

/** Where an app's install puts Kit, as npm does it. */
const KIT = 'node_modules/@sveltejs/kit';

/** The rest of Kit's `$app` modules that ogygia's server runtime imports, by path under Kit. */
const KIT_RUNTIME: Readonly<Record<string, string>> = {
	'src/runtime/app/paths/index.js': dedent`
		export const base = '';
		export const assets = '';
		export const resolve = (x) => x;
		export const asset = (x) => x;
	`,
	'src/runtime/app/env/index.js':
		"export const building = false, dev = false, browser = false, version = '';",
	'src/runtime/app/environment/index.js':
		"export const building = false, dev = false, browser = false, version = '';",
	'src/runtime/app/server/index.js': dedent`
		export const getRequestEvent = () => null;
		export const read = () => null;
		export const query = () => null;
		export const command = () => null;
		export const form = () => null;
		export const prerender = () => null;
	`,
	'src/runtime/app/navigation/index.js': dedent`
		export const goto = () => {};
		export const invalidate = () => {};
		export const invalidateAll = () => {};
		export const afterNavigate = () => {};
		export const beforeNavigate = () => {};
		export const onNavigate = () => {};
		export const pushState = () => {};
		export const replaceState = () => {};
		export const preloadData = () => {};
		export const preloadCode = () => {};
		export const disableScrollHandling = () => {};
		export const refreshAll = () => {};
	`
};

/** Kit's page state as Kit 2 lays it out: `$app/state` re-exports the page from `state/server.js`,
 *  which reads it from the request's context, and `$app/state/server.js` resolves too. */
const KIT_STATE_SPLIT: Readonly<Record<string, string>> = {
	[`${KIT}/src/runtime/app/state/server.js`]: dedent`
		import { getContext } from 'svelte';
		const request = () => getContext('__request__');
		export const page = { get data() { return request().page.data; } };
		export const navigating = { get to() { return null; } };
	`,
	[`${KIT}/src/runtime/app/state/index.js`]: dedent`
		import { page as server_page, navigating as server_navigating } from './server.js';
		export const page = server_page;
		export const navigating = server_navigating;
	`
};

/** The server build's answers for its regions, reads-nothing first (`plugin` null: no seed-shaping
 *  plugin listed), each line it logged pushed to `logged`. `$app` is Kit's runtime directory under
 *  `kit`, the prefix alias Kit sets; `alias` maps more modules. */
async function answers(
	plugin: ReturnType<typeof reads_plugin> | null,
	logged: string[] = [],
	alias: Record<string, string> = {},
	kit = KIT
): Promise<boolean[]> {
	vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
		logged.push(a.map(String).join(' '));
	});
	const code = await server_build(plugin, alias, kit);
	const table = code.includes('region_reads_page_data = (')
		? patched<Record<string, unknown> | null>(code, 'region_reads_page_data')
		: null;
	const values = Object.values(table ?? {}).map((v) => v !== false);
	return values.sort((a, b) => Number(a) - Number(b));
}

/** Every route's server load module, an entry of the server build as Kit makes it (nothing imports
 *  it). */
function route_entries(): Record<string, string> {
	const routes = path.join(root, 'src', 'routes');
	const out: Record<string, string> = {};
	if (!fs.existsSync(routes)) return out;
	for (const rel of fs.readdirSync(routes, { recursive: true }) as string[])
		if (/(^|[/\\])\+(page|layout)\.server\.[jt]s$/.test(rel))
			out[
				`entries/pages/${rel
					.split(path.sep)
					.join('/')
					.replace(/\.[jt]s$/, '')}`
			] = path.join(routes, rel);
	return out;
}

/** The server build's output, every chunk's code joined. `routes_first`: Kit's route entries go
 *  before the app's own server entry. */
async function server_build(
	plugin: ReturnType<typeof reads_plugin> | null,
	alias: Record<string, string> = {},
	kit = KIT,
	routes_first = false
): Promise<string> {
	if (!fs.existsSync(path.join(root, kit, 'src/runtime/app/state/index.js')))
		write(
			`${kit}/src/runtime/app/state/index.js`,
			dedent`
				export const page = globalThis.__page;
				export const navigating = globalThis.__navigating;
			`
		);
	for (const [rel, text] of Object.entries(KIT_RUNTIME))
		if (!fs.existsSync(path.join(root, kit, rel))) write(path.join(kit, rel), text);
	const out = (await build({
		root,
		logLevel: 'silent',
		configFile: false,
		resolve: {
			alias: [
				...Object.entries(alias).map(([find, replacement]) => ({ find, replacement })),
				{ find: '$lib', replacement: path.join(root, 'src', 'lib') },
				{ find: '$app', replacement: path.join(root, kit, 'src/runtime/app') }
			]
		},
		plugins: [...ogygia(), ...(plugin ? [plugin] : []), svelte({ configFile: false })],
		build: {
			write: false,
			ssr: true,
			minify: false,
			rolldownOptions: {
				input: routes_first
					? { ...route_entries(), server: path.join(root, 'src', 'server.ts') }
					: { server: path.join(root, 'src', 'server.ts'), ...route_entries() }
			}
		}
	})) as Rollup.RolldownOutput;
	return out.output.map((item) => (item.type === 'chunk' ? item.code : '')).join('\n');
}

/** A JSON table a build patched into its output (`region_reads_page_data`, `route_page_nodes`). */
function patched<T>(code: string, name: string): T {
	const m = new RegExp(
		`${name} = \\(\\(\\) => \\{\\s*try \\{\\s*return JSON\\.parse\\("((?:[^"\\\\]|\\\\.)*)"\\)`
	).exec(code);
	if (!m) throw new Error(`no ${name} in the output`);
	return JSON.parse(JSON.parse(`"${m[1]}"`)) as T;
}

/** The server build's answer for its one region. */
async function answer(
	plugin: ReturnType<typeof reads_plugin> | null,
	logged: string[] = []
): Promise<boolean> {
	const values = await answers(plugin, logged);
	expect(values).toHaveLength(1);
	return values[0];
}

describe("a server build's answer", () => {
	it('a region that hands the page to an imported helper reading no key reads nothing, once the server build settles the helper', async () => {
		app('Helped.svelte', {
			'src/lib/Helped.svelte': dedent`
				<script>
					import { page } from '$app/state';
					import { lang } from '$lib/lang';
				</script>
				<p>{lang(page)}</p>
			`,
			'src/lib/lang.ts': 'export function lang(p) { return p.url.pathname; }'
		});
		expect(await answer(reads_plugin({}, { 'src/lib/Helped.svelte': new Set() }))).toBe(false);
	});

	it('a region that hands the page to an imported helper reading a key reads its page', async () => {
		app('Helped.svelte', {
			'src/lib/Helped.svelte': dedent`
				<script>
					import { page } from '$app/state';
					import { lang } from '$lib/lang';
				</script>
				<p>{lang(page)}</p>
			`,
			'src/lib/lang.ts': 'export function lang(p) { return p.data.locale; }'
		});
		expect(await answer(reads_plugin({}, { 'src/lib/Helped.svelte': new Set(['locale']) }))).toBe(
			true
		);
	});
});

describe("a server build's page.data keys, for a lookup that runs only the loads that return them", () => {
	const locale_reader = {
		'src/lib/Loc.svelte': dedent`
			<script>
				import { page } from '$app/state';
				import { Badge } from '$lib/badge';
			</script>
			<p>{page.data.locale}</p><Badge />
		`,
		'src/lib/badge.ts': dedent`
			import { page } from '$app/state';
			export const Badge = () => page.data.user;
		`
	};

	it('a region answers every key its tree reads, from every module that reads one', async () => {
		app('Loc.svelte', locale_reader);
		const plugin = reads_plugin(
			{ 'src/lib/Loc.svelte': new Set(['locale']), 'src/lib/badge.ts': new Set(['user']) },
			{},
			true
		);
		const reads = patched<Record<string, unknown>>(
			await server_build(plugin),
			'region_reads_page_data'
		);
		expect(Object.values(reads)).toEqual([['locale', 'user']]);
	});

	it('a region with one module whose server reads are not pinned answers that its keys are not known', async () => {
		app('Loc.svelte', locale_reader);
		const plugin = reads_plugin(
			{ 'src/lib/Loc.svelte': new Set(['locale']), 'src/lib/badge.ts': 'unknown' },
			{},
			true
		);
		const reads = patched<Record<string, unknown>>(
			await server_build(plugin),
			'region_reads_page_data'
		);
		expect(Object.values(reads)).toEqual([true]);
	});

	it('a seed-shaping plugin that does not answer server keys leaves every reading region unknown', async () => {
		app('Loc.svelte', locale_reader);
		const plugin = reads_plugin({
			'src/lib/Loc.svelte': new Set(['locale']),
			'src/lib/badge.ts': new Set(['user'])
		});
		const reads = patched<Record<string, unknown>>(
			await server_build(plugin),
			'region_reads_page_data'
		);
		expect(Object.values(reads)).toEqual([true]);
	});

	it("each page route's server nodes answer the keys their loads return, or that they are not known", async () => {
		app('Loc.svelte', {
			...locale_reader,
			'src/routes/+layout.server.ts': "export const load = () => ({ locale: 'en' });",
			'src/routes/shop/+layout.svelte': '<slot />',
			'src/routes/shop/+page.svelte': '<h1>shop</h1>',
			'src/routes/shop/+page.server.ts':
				'export const load = async ({ parent }) => ({ ...(await parent()), heavy: 1 });',
			'src/server.ts': dedent`
				import { region_reads_page_data, route_page_nodes, load_server_regions } from 'ogygia:server/server-manifest';
				export { region_reads_page_data, route_page_nodes, load_server_regions };
			`
		});
		const plugin = reads_plugin({ 'src/lib/Loc.svelte': new Set(['locale']) }, {}, true);
		const nodes = patched<Record<string, unknown>>(await server_build(plugin), 'route_page_nodes');
		expect(nodes).toEqual({
			'/': { nodes: [['locale'], null], universal: false },
			'/shop': { nodes: [['locale'], null, true], universal: false }
		});
	});

	it('each page route says whether a universal load can change its page.data (a +page.ts or +layout.ts that exports load)', async () => {
		app('Loc.svelte', {
			...locale_reader,
			'src/routes/+layout.server.ts': "export const load = () => ({ locale: 'en' });",
			'src/routes/+layout.ts': 'export const csr = false;',
			'src/routes/shop/+page.svelte': '<h1>shop</h1>',
			'src/routes/shop/+page.server.ts': 'export const load = () => ({ heavy: 1 });',
			'src/routes/shop/+page.ts': 'export const load = ({ data }) => ({ ...data, tags: [] });',
			'src/routes/plain/+page.svelte': '<h1>plain</h1>',
			'src/routes/plain/+page.ts': 'export const csr = false;',
			'src/routes/deep/+layout.ts': 'export async function load() { return { x: 1 }; }',
			'src/routes/deep/in/+page.svelte': '<h1>in</h1>',
			'src/routes/star/+page.svelte': '<h1>star</h1>',
			'src/routes/star/+page.ts': "export * from '$lib/options';",
			'src/lib/options.ts': 'export const csr = false;',
			'src/server.ts': dedent`
				import { region_reads_page_data, route_page_nodes, load_server_regions } from 'ogygia:server/server-manifest';
				export { region_reads_page_data, route_page_nodes, load_server_regions };
			`
		});
		const plugin = reads_plugin({ 'src/lib/Loc.svelte': new Set(['locale']) }, {}, true);
		const nodes = patched<Record<string, unknown>>(await server_build(plugin), 'route_page_nodes');
		expect(nodes).toMatchObject({
			'/shop': { nodes: [['locale'], ['heavy']], universal: true },
			'/plain': { nodes: [['locale'], null], universal: false },
			'/deep/in': { nodes: [['locale'], null, null], universal: true },
			'/star': { nodes: [['locale'], null], universal: true }
		});
	});

	it.each([
		['after the module Kit runs', true],
		['before the module Kit runs', false]
	])(
		'a load module the build also imports as a ?raw copy %s answers that its keys are not known',
		async (_, routes_first) => {
			app('Loc.svelte', {
				'src/lib/Loc.svelte': dedent`
					<script>
						import { page } from '$app/state';
					</script>
					<p>{page.data.heavy}</p>
				`,
				'src/routes/+layout.server.ts': "export const load = () => ({ locale: 'en' });",
				'src/routes/shop/+page.svelte': '<h1>shop</h1>',
				'src/routes/shop/+page.server.ts': 'export const load = () => ({ heavy: 1 });',
				'src/server.ts': dedent`
					import { region_reads_page_data, route_page_nodes, load_server_regions } from 'ogygia:server/server-manifest';
					import shop_source from './routes/shop/+page.server.ts?raw';
					export { region_reads_page_data, route_page_nodes, load_server_regions, shop_source };
				`
			});
			const plugin = reads_plugin({ 'src/lib/Loc.svelte': new Set(['heavy']) }, {}, true);
			const nodes = patched<Record<string, unknown>>(
				await server_build(plugin, {}, KIT, routes_first),
				'route_page_nodes'
			);
			expect(nodes).toEqual({
				'/': { nodes: [['locale'], null], universal: false },
				'/shop': { nodes: [['locale'], true], universal: false }
			});
		}
	);

	const patched_shop = (server: string) => ({
		'src/lib/Loc.svelte': dedent`
			<script>
				import { page } from '$app/state';
			</script>
			<p>{page.data.locale}</p>
		`,
		'src/routes/+layout.server.ts': "export const load = () => ({ locale: 'en' });",
		'src/routes/shop/+page.svelte': '<h1>shop</h1>',
		'src/routes/shop/+page.server.ts': 'export const load = () => ({ heavy: 1 });',
		'src/lib/patch.ts': dedent`
			import { load } from '../routes/shop/+page.server.ts';
			Object.assign(load, { call: () => ({ locale: 'patched' }) });
			export const patched = true;
		`,
		'src/server.ts': server
	});
	const manifest =
		"import { region_reads_page_data, route_page_nodes, load_server_regions } from 'ogygia:server/server-manifest';";

	it('a load module nothing else imports answers its keys', async () => {
		app(
			'Loc.svelte',
			patched_shop(
				`${manifest}\nexport { region_reads_page_data, route_page_nodes, load_server_regions };`
			)
		);
		const plugin = reads_plugin({ 'src/lib/Loc.svelte': new Set(['locale']) }, {}, true);
		const nodes = patched<Record<string, unknown>>(await server_build(plugin), 'route_page_nodes');
		expect(nodes).toEqual({
			'/': { nodes: [['locale'], null], universal: false },
			'/shop': { nodes: [['locale'], ['heavy']], universal: false }
		});
	});

	it('a load module another module imports (which can patch the load Kit calls) answers that its keys are not known', async () => {
		app(
			'Loc.svelte',
			patched_shop(dedent`
				${manifest}
				import { patched } from '$lib/patch';
				export { region_reads_page_data, route_page_nodes, load_server_regions, patched };
			`)
		);
		const plugin = reads_plugin({ 'src/lib/Loc.svelte': new Set(['locale']) }, {}, true);
		const nodes = patched<Record<string, unknown>>(await server_build(plugin), 'route_page_nodes');
		expect(nodes).toEqual({
			'/': { nodes: [['locale'], null], universal: false },
			'/shop': { nodes: [['locale'], true], universal: false }
		});
	});
});

describe("a server build's answer through a barrel", () => {
	const barrel = {
		'src/lib/fmt/index.ts': dedent`
			export { format } from './format.ts';
			export { localeOf } from './reader.ts';
		`,
		'src/lib/fmt/format.ts': 'export const format = (n) => `#${n}`;',
		'src/lib/fmt/reader.ts': dedent`
			import { page } from '$app/state';
			export const localeOf = () => page.data.locale;
		`
	};
	const reader_keys = { 'src/lib/fmt/reader.ts': new Set(['locale']) };

	it('a region importing a name from a barrel that also re-exports a page reader the server output drops reads nothing', async () => {
		app('Fmt.svelte', {
			...barrel,
			'src/lib/Fmt.svelte': dedent`
				<script>
					import { format } from '$lib/fmt';
				</script>
				<p>{format(1)}</p>
			`
		});
		expect(await answer(reads_plugin(reader_keys))).toBe(false);
	});

	it("a region importing the barrel's page reader reads its page: the reader's code is hoisted into the region's chunk", async () => {
		app('Loc.svelte', {
			...barrel,
			'src/lib/Loc.svelte': dedent`
				<script>
					import { localeOf } from '$lib/fmt';
				</script>
				<p>{localeOf()}</p>
			`
		});
		expect(await answer(reads_plugin(reader_keys))).toBe(true);
	});

	it('a region reading the page a barrel re-exports reads its page, though the barrel has no code of its own', async () => {
		app('Reads.svelte', {
			'src/lib/stores.ts': "export { page } from '$app/state';",
			'src/lib/Reads.svelte': dedent`
				<script>
					import { page } from '$lib/stores';
				</script>
				<p>{page.data.user}</p>
			`
		});
		expect(await answer(reads_plugin({ 'src/lib/stores.ts': 'unknown' }))).toBe(true);
	});
});

describe("a server build's answer with no seed-shaping plugin", () => {
	const SAID_RE = /ogygiajs\.dev\/e\/page_reads_unshaken/g;

	it("a region whose tree never imports Kit's page modules still looks its page up, and the build says once why", async () => {
		app('Plain.svelte', {
			'src/lib/Plain.svelte': dedent`
				<script>
					import { format } from '$lib/fmt';
				</script>
				<p>{format(1)}</p>
			`,
			'src/lib/fmt.ts': 'export const format = (n) => `#${n}`;'
		});
		const logged: string[] = [];
		expect(await answers(null, logged)).toEqual([]);
		expect(logged.join('\n').match(SAID_RE)).toHaveLength(1);
	});

	it("a region taking the page from Kit's `$app/state/server.js` looks its page up", async () => {
		app('Deep.svelte', {
			...KIT_STATE_SPLIT,
			'src/lib/Deep.svelte': dedent`
				<script>
					import { page } from '$app/state/server.js';
				</script>
				<p>{page.data.user}</p>
			`
		});
		expect(await answers(null)).toEqual([]);
	});

	it("a region reading Kit's request context directly looks its page up", async () => {
		app('Ctx.svelte', {
			'src/lib/Ctx.svelte': dedent`
				<script>
					import { getContext } from 'svelte';
					const request = getContext('__request__');
				</script>
				<p>{request.page.data.user}</p>
			`
		});
		expect(await answers(null)).toEqual([]);
	});
});

describe("a server build's answer takes every module of Kit's page state as Kit's page module", () => {
	it("a region taking the page from `$app/state/server.js`, where Kit's page lives, reads its page", async () => {
		app('Deep.svelte', {
			...KIT_STATE_SPLIT,
			'src/lib/Deep.svelte': dedent`
				<script>
					import { page } from '$app/state/server.js';
				</script>
				<p>{page.data.user}</p>
			`
		});
		expect(await answers(reads_plugin({}))).toEqual([true]);
	});

	it('a region whose helper takes the page from `$app/state/server.js` reads its page', async () => {
		app('Helped.svelte', {
			...KIT_STATE_SPLIT,
			'src/lib/Helped.svelte': dedent`
				<script>
					import { user } from '$lib/user.ts';
				</script>
				<p>{user()}</p>
			`,
			'src/lib/user.ts': dedent`
				import { page } from '$app/state/server.js';
				export const user = () => page.data.user;
			`
		});
		expect(await answers(reads_plugin({}))).toEqual([true]);
	});

	it('a region whose pinned reader the bundler puts in a chunk of its own reads its page', async () => {
		app('Lazy.svelte', {
			'src/lib/Lazy.svelte': dedent`
				<script>
					const user = import('$lib/reader.ts').then((m) => m.user());
				</script>
				<p>{typeof user}</p>
			`,
			'src/lib/reader.ts': dedent`
				import { page } from '$app/state';
				export const user = () => page.data.user;
			`
		});
		expect(await answers(reads_plugin({ 'src/lib/reader.ts': new Set(['user']) }))).toEqual([true]);
	});
});

describe("a server build's answer with Kit installed outside node_modules/@sveltejs/kit", () => {
	it('a region reading its page in a module the seed-shaping plugin never read reads it', async () => {
		app('Loc.svelte', {
			'src/lib/Loc.svelte': dedent`
				<script>
					import { page } from '$app/state';
				</script>
				<p>{page.data.locale}</p>
			`
		});
		expect(await answers(reads_plugin({}), [], {}, 'kit/packages/kit')).toEqual([true]);
	});

	it("a region importing Kit's runtime reads nothing of what the app's hooks import", async () => {
		app('Paths.svelte', {
			'src/lib/Paths.svelte': dedent`
				<script>
					import { base } from '$app/paths';
				</script>
				<p>{base}</p>
			`,
			'kit/packages/kit/src/runtime/app/paths/index.js': dedent`
				import { hooks } from '../../../../../../../src/hooks.server.ts';
				export const base = hooks.length ? '' : '/';
			`,
			'src/hooks.server.ts': dedent`
				import { localeOf } from '$lib/reader.ts';
				export const hooks = [localeOf];
			`,
			'src/lib/reader.ts': dedent`
				import { page } from '$app/state';
				export const localeOf = () => page.data.locale;
			`
		});
		expect(
			await answers(
				reads_plugin({ 'src/lib/reader.ts': new Set(['locale']) }),
				[],
				{},
				'kit/packages/kit'
			)
		).toEqual([false]);
	});
});

describe("a server build's answer stops where a region's render stops", () => {
	const reader = {
		'src/lib/Loc.svelte': dedent`
			<script>
				import { page } from '$app/state';
			</script>
			<p>{page.data.locale}</p>
		`
	};
	const reader_keys = { 'src/lib/Loc.svelte': new Set(['locale']) };

	it("a region importing Kit's runtime reads nothing of what the app's hooks import, since Kit's runtime runs no region's render", async () => {
		app('Paths.svelte', {
			'src/lib/Paths.svelte': dedent`
				<script>
					import { base } from '$app/paths';
				</script>
				<p>{base}</p>
			`,
			'node_modules/@sveltejs/kit/src/runtime/app/paths/index.js': dedent`
				import { hooks } from '../../../../../../../src/hooks.server.ts';
				export const base = hooks.length ? '' : '/';
			`,
			'src/hooks.server.ts': dedent`
				import { localeOf } from '$lib/reader.ts';
				export const hooks = [localeOf];
			`,
			'src/lib/reader.ts': dedent`
				import { page } from '$app/state';
				export const localeOf = () => page.data.locale;
			`
		});
		const paths = path.join(root, 'node_modules/@sveltejs/kit/src/runtime/app/paths/index.js');
		expect(
			await answers(reads_plugin({ 'src/lib/reader.ts': new Set(['locale']) }), [], {
				'$app/paths': paths
			})
		).toEqual([false]);
	});

	it("a region whose tree reaches the server regions' loader reads nothing of the other regions it loads, since each renders in its own request", async () => {
		app(['Loc.svelte', 'Plain.svelte'], {
			...reader,
			'src/lib/Plain.svelte': dedent`
				<script>
					import { count } from '$lib/dispatch.ts';
				</script>
				<p>{count}</p>
			`,
			'src/lib/dispatch.ts': dedent`
				import { load_server_regions } from 'ogygia:server/server-manifest';
				export const count = typeof load_server_regions;
			`
		});
		expect(await answers(reads_plugin(reader_keys))).toEqual([false, true]);
	});
});

describe("a server build's answer walks Kit's runtime and stops only where it leaves it", () => {
	it("a region rendering Kit's default error page reads its page, as that page does", async () => {
		const error_page = `${KIT}/src/runtime/components/svelte-5/error.svelte`;
		app('Err.svelte', {
			[error_page]: dedent`
				<script>
					import { page } from '../../app/state/index.js';
				</script>
				<h1>{page.data.user}</h1>
			`,
			'src/lib/Err.svelte': dedent`
				<script>
					import E from 'kit-error-page';
				</script>
				<E />
			`
		});
		expect(
			await answers(reads_plugin({}), [], { 'kit-error-page': path.join(root, error_page) })
		).toEqual([true]);
	});

	it("a region importing `$app/server` reads nothing of what Kit's server entry imports", async () => {
		app('Server.svelte', {
			'src/lib/Server.svelte': dedent`
				<script>
					import { read } from '$app/server';
				</script>
				<p>{typeof read}</p>
			`,
			[`${KIT}/src/runtime/app/server/index.js`]: dedent`
				import { manifest } from '__sveltekit/server';
				export const read = () => manifest;
				export const getRequestEvent = () => null;
			`,
			'src/sveltekit-server.ts': dedent`
				import { localeOf } from '$lib/reader.ts';
				export const manifest = [localeOf];
			`,
			'src/lib/reader.ts': dedent`
				import { page } from '$app/state';
				export const localeOf = () => page.data.locale;
			`
		});
		expect(
			await answers(reads_plugin({ 'src/lib/reader.ts': new Set(['locale']) }), [], {
				'__sveltekit/server': path.join(root, 'src/sveltekit-server.ts')
			})
		).toEqual([false]);
	});
});

describe("a server build's answer still finds a reader beside or below where the walk stops", () => {
	const reader = {
		'src/lib/Loc.svelte': dedent`
			<script>
				import { page } from '$app/state';
			</script>
			<p>{page.data.locale}</p>
		`
	};
	const reader_keys = { 'src/lib/Loc.svelte': new Set(['locale']) };

	it("a region importing Kit's runtime and a page reader reads its page", async () => {
		app('Both.svelte', {
			...reader,
			'src/lib/Both.svelte': dedent`
				<script>
					import { base } from '$app/paths';
					import Loc from '$lib/Loc.svelte';
				</script>
				<p>{base}</p>
				<Loc />
			`
		});
		expect(await answers(reads_plugin(reader_keys))).toEqual([true]);
	});

	it("a region whose nested island reads its page reads it, beside Kit's runtime", async () => {
		app('Outer.svelte', {
			...reader,
			'src/lib/Outer.svelte': dedent`
				<script>
					import { base } from '$app/paths';
					import Loc from '$lib/Loc.svelte' with { wake: 'load' };
				</script>
				<p>{base}</p>
				<Loc />
			`
		});
		expect(await answers(reads_plugin(reader_keys))).toEqual([true]);
	});

	it('a region whose held region reads its page reads it, as the held region does', async () => {
		app('Holder.svelte', {
			...reader,
			'src/lib/Holder.svelte': dedent`
				<script>
					import Loc from '$lib/Loc.svelte' with { region: 'raw' };
					const held = Loc;
				</script>
				<p>{typeof held}</p>
			`
		});
		expect(await answers(reads_plugin(reader_keys))).toEqual([true, true]);
	});
});
