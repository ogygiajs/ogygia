// The server build's answer to "does this region read its page" (core's `region_reads_page_data`),
// made in a real Vite build with datashake's real reads, Kit's `$app` prefix alias, and Kit's page
// modules where the app's install puts them. A wrong "reads nothing" renders a region without its
// page's data, so each case that keeps a reader has a twin that still drops one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { build, type Rollup } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import type { PreprocessorGroup } from 'svelte/compiler';
import { dedent } from '@ogygia/core/contract';
import { ogygia } from '@ogygia/compiler/vite';
import { datashake } from '../src/vite.ts';

const KIT = 'node_modules/@sveltejs/kit';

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

/** An app whose page renders `Region.svelte` deferred, with `files` beside it and Kit's page
 *  modules under `kit`. */
function app(files: Record<string, string>, kit = KIT): void {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-datashake-build-')));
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
				import Region from '$lib/Region.svelte' with { render: 'deferred' };
			</script>
			<Region />
		`
	);
	write(
		`${kit}/src/runtime/app/state/server.js`,
		dedent`
			import { getContext } from 'svelte';
			const request = () => getContext('__request__');
			export const page = { get data() { return request().page.data; } };
			export const navigating = { get to() { return null; } };
		`
	);
	write(
		`${kit}/src/runtime/app/state/index.js`,
		dedent`
			import { page as server_page, navigating as server_navigating } from './server.js';
			export const page = server_page;
			export const navigating = server_navigating;
		`
	);
	write(
		`${kit}/src/runtime/app/stores.js`,
		dedent`
			export const page = globalThis.__page_store;
			export const navigating = globalThis.__navigating_store;
		`
	);
	for (const [rel, text] of Object.entries(files)) write(rel, text);
	const svelte_dir = path.dirname(createRequire(import.meta.url).resolve('svelte/package.json'));
	fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
	fs.symlinkSync(svelte_dir, path.join(root, 'node_modules', 'svelte'), 'dir');
}

/** The server build's answer for the region. `alias` adds spellings of more modules; `preprocess`
 *  is the app's Svelte preprocessor. */
async function answer(
	alias: Record<string, string> = {},
	kit = KIT,
	preprocess?: PreprocessorGroup
): Promise<boolean[]> {
	vi.spyOn(console, 'log').mockImplementation(() => {});
	const out = (await build({
		root,
		logLevel: 'silent',
		configFile: false,
		resolve: {
			alias: [
				...Object.entries(alias).map(([find, to]) => ({
					find,
					replacement: path.join(root, to)
				})),
				{ find: '$lib', replacement: path.join(root, 'src', 'lib') },
				{ find: '$app', replacement: path.join(root, kit, 'src/runtime/app') }
			]
		},
		ssr: { noExternal: ['page-user'] },
		plugins: [...ogygia(), datashake(), svelte({ configFile: false, preprocess })],
		build: { write: false, ssr: path.join(root, 'src', 'server.ts'), minify: false }
	})) as Rollup.RolldownOutput;
	const values: boolean[] = [];
	for (const item of out.output)
		if (item.type === 'chunk')
			for (const m of item.code.matchAll(
				/region_reads_page_data = \(\(\) => \{\s*try \{\s*return JSON\.parse\(("(?:[^"\\]|\\.)*")\)/g
			)) {
				const map = JSON.parse(JSON.parse(m[1]) as string) as Record<string, unknown>;
				for (const v of Object.values(map)) values.push(v !== false);
			}
	return values;
}

describe("a real server build's answer, under another spelling of Kit's page modules", () => {
	it('a region taking the page from `$app/stores.js` reads its page', async () => {
		app({
			'src/lib/Region.svelte': dedent`
				<script>
					import { page } from '$app/stores.js';
				</script>
				<p>{$page.data.user}</p>
			`
		});
		expect(await answer()).toEqual([true]);
	});

	it('a region whose helper takes the page from `$app/state/index.js` reads its page', async () => {
		app({
			'src/lib/Region.svelte': dedent`
				<script>
					import { user } from '$lib/user.ts';
				</script>
				<p>{user()}</p>
			`,
			'src/lib/user.ts': dedent`
				import { page } from '$app/state/index.js';
				export const user = () => page.data.user;
			`
		});
		expect(await answer()).toEqual([true]);
	});

	it('a region taking only `navigating` from `$app/state` but the page under an alias of the same module reads its page', async () => {
		app({
			'src/lib/Region.svelte': dedent`
				<script>
					import { navigating } from '$app/state';
					import { page } from '$kit-state';
				</script>
				<p>{navigating ? page.data.user : ''}</p>
			`
		});
		expect(await answer({ '$kit-state': `${KIT}/src/runtime/app/state/index.js` })).toEqual([true]);
	});

	it("a region taking only `navigating` from Kit's page modules still reads its page: the import alone counts", async () => {
		app({
			'src/lib/Region.svelte': dedent`
				<script>
					import { navigating } from '$app/state';
					import { navigating as also } from '$app/state/index.js';
				</script>
				<p>{navigating === also ? 'same' : 'busy'}</p>
			`
		});
		expect(await answer()).toEqual([true]);
	});

	it("a region taking the page from `$app/state/server.js`, where Kit's page lives, reads its page", async () => {
		app({
			'src/lib/Region.svelte': dedent`
				<script>
					import { page } from '$app/state/server.js';
				</script>
				<p>{page.data.user}</p>
			`
		});
		expect(await answer()).toEqual([true]);
	});

	it('a region whose helper takes the page from `$app/state/server.js` reads its page', async () => {
		app({
			'src/lib/Region.svelte': dedent`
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
		expect(await answer()).toEqual([true]);
	});

	it('a region importing `navigating` whose page read a Svelte preprocessor adds reads its page', async () => {
		app({
			'src/lib/Region.svelte': dedent`
				<script>
					import { navigating } from '$app/state';
				</script>
				<p>{navigating.to}</p><!--INJECT-->
			`
		});
		const preprocess: PreprocessorGroup = {
			markup: ({ content }) => ({
				code: content
					.replace(
						"import { navigating } from '$app/state';",
						"import { navigating, page as injected } from '$app/state';"
					)
					.replace('<!--INJECT-->', '<p>{injected.data.user}</p>')
			})
		};
		expect(await answer({}, KIT, preprocess)).toEqual([true]);
	});

	it("a region importing `navigating` that reads Kit's request context directly reads its page", async () => {
		app({
			'src/lib/Region.svelte': dedent`
				<script>
					import { getContext } from 'svelte';
					import { navigating } from '$app/state';
					const request = getContext('__request__');
				</script>
				<p>{navigating.to}{request.page.data.user}</p>
			`
		});
		expect(await answer()).toEqual([true]);
	});
});

describe("a real server build's answer, with Kit installed outside node_modules/@sveltejs/kit", () => {
	const KIT_LINKED = 'kit/packages/kit';

	it('a region reading its page reads it', async () => {
		app(
			{
				'src/lib/Region.svelte': dedent`
					<script>
						import { page } from '$app/state';
					</script>
					<p>{page.data.user}</p>
				`
			},
			KIT_LINKED
		);
		expect(await answer({}, KIT_LINKED)).toEqual([true]);
	});

	it('a region whose bundled dependency takes the page from Kit reads its page', async () => {
		app(
			{
				'src/lib/Region.svelte': dedent`
					<script>
						import { user } from 'page-user';
					</script>
					<p>{user()}</p>
				`,
				'node_modules/page-user/package.json': JSON.stringify({
					name: 'page-user',
					type: 'module',
					exports: './index.js'
				}),
				'node_modules/page-user/index.js': dedent`
					import { page } from '$app/state';
					export const user = () => page.data.user;
				`
			},
			KIT_LINKED
		);
		expect(await answer({}, KIT_LINKED)).toEqual([true]);
	});
});
