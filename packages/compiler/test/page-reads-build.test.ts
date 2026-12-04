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
	pending: Record<string, ReadonlySet<string>> = {}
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
		route: () => false,
		none: () => false,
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

/** The server build's answers for its regions, reads-nothing first (`plugin` null: no seed-shaping
 *  plugin listed), each line it logged pushed to `logged`. `$app/state` is Kit's own module, as a
 *  Kit build resolves it on the server; `alias` maps more of Kit's modules. */
async function answers(
	plugin: ReturnType<typeof reads_plugin> | null,
	logged: string[] = [],
	alias: Record<string, string> = {}
): Promise<boolean[]> {
	vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
		logged.push(a.map(String).join(' '));
	});
	const kit_state = path.join(root, 'node_modules/@sveltejs/kit/src/runtime/app/state/index.js');
	write(
		'node_modules/@sveltejs/kit/src/runtime/app/state/index.js',
		dedent`
			export const page = globalThis.__page;
			export const navigating = globalThis.__navigating;
		`
	);
	const out = (await build({
		root,
		logLevel: 'silent',
		configFile: false,
		resolve: { alias: { $lib: path.join(root, 'src', 'lib'), '$app/state': kit_state, ...alias } },
		plugins: [...ogygia(), ...(plugin ? [plugin] : []), svelte({ configFile: false })],
		build: {
			write: false,
			ssr: path.join(root, 'src', 'server.ts'),
			minify: false
		}
	})) as Rollup.RolldownOutput;
	const values: boolean[] = [];
	for (const item of out.output)
		if (item.type === 'chunk')
			for (const m of item.code.matchAll(/\\"[0-9a-z]+\\":(true|false)/g))
				values.push(m[1] === 'true');
	return values.sort((a, b) => Number(a) - Number(b));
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
	const SAID_RE = /ogygiajs\.dev\/e\/page_reads_by_import/g;

	it("a region whose tree never imports Kit's page modules reads nothing, and the build says once how it answered", async () => {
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
		expect(await answer(null, logged)).toBe(false);
		expect(logged.join('\n').match(SAID_RE)).toHaveLength(1);
	});

	it("a region whose tree imports Kit's page modules reads its page, whatever it takes", async () => {
		app('Busy.svelte', {
			'src/lib/Busy.svelte': dedent`
				<script>
					import { navigating } from '$app/state';
				</script>
				<p>{navigating ? 'busy' : 'idle'}</p>
			`
		});
		expect(await answer(null)).toBe(true);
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
