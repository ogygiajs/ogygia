// A server region answered "reads nothing" skips its page lookup. These builds hold the reads the
// answer once missed (#2408): one a Svelte preprocessor adds after the source was read, and one
// inside a dependency the server bundle leaves out. Each has a twin that still reads nothing.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import type { PreprocessorGroup } from 'svelte/compiler';
import { ogygia } from '@ogygia/compiler/vite';
import { __set_build_cache_root, dedent } from '@ogygia/compiler';
import { datashake } from '../src/vite.ts';

let root = '';
afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = '';
});

function write(rel: string, text: string): void {
	const abs = path.join(root, rel);
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, text);
}

/** An app whose page holds the server region `Region`, written from `region`. */
function app(region: string, files: Record<string, string> = {}): void {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-page-reads-unseen-')));
	__set_build_cache_root(path.join(root, 'node_modules', '.ogygia'));
	write('package.json', JSON.stringify({ name: 'app', type: 'module' }));
	write('src/routes/+layout.ts', 'export const csr = false;\n');
	write(
		'src/routes/+page.svelte',
		`${dedent`
			<script>
				import Region from '../lib/Region.svelte' with { render: 'deferred' };
			</script>
			<Region />
		`}\n`
	);
	write(
		'src/entry.ts',
		`${dedent`
			export * as manifest from 'ogygia:server/server-manifest';
			export const page = () => import('./routes/+page.svelte');
		`}\n`
	);
	write('src/lib/Region.svelte', `${region}\n`);
	for (const [rel, text] of Object.entries(files)) write(rel, text);
	const svelte_dir = path.dirname(createRequire(import.meta.url).resolve('svelte/package.json'));
	fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
	fs.symlinkSync(svelte_dir, path.join(root, 'node_modules', 'svelte'), 'dir');
}

type Manifest = {
	region_name: Record<string, string>;
	region_reads_page_data: Record<string, boolean> | null;
};

/** The server leg's answer for `Region`: does its render read its page? */
async function reads(preprocess: PreprocessorGroup[] = [], extra: Plugin[] = []): Promise<boolean> {
	const out_dir = path.join(root, 'out');
	await build({
		root,
		logLevel: 'silent',
		configFile: false,
		plugins: [...extra, ogygia(), datashake(), svelte({ configFile: false, preprocess })],
		build: {
			ssr: path.join(root, 'src', 'entry.ts'),
			outDir: out_dir,
			minify: false,
			rolldownOptions: {
				external: [/^\$app\//],
				output: { entryFileNames: 'entry.js' }
			}
		}
	});
	const { manifest } = (await import(pathToFileURL(path.join(out_dir, 'entry.js')).href)) as {
		manifest: Manifest;
	};
	const ids = Object.keys(manifest.region_name).filter(
		(id) => manifest.region_name[id] === 'Region'
	);
	expect(ids, 'the region is in the manifest').toHaveLength(1);
	expect(manifest.region_reads_page_data, 'datashake answered').not.toBeNull();
	return manifest.region_reads_page_data![ids[0]];
}

const URL_ONLY = dedent`
	<script>
		import { page } from '$app/state';
	</script>
	<p>{page.url.pathname}</p>
`;

/** A preprocessor that appends `markup` to the region's own markup. */
const appends = (markup: string): PreprocessorGroup => ({
	name: 'appends',
	markup: ({ content, filename }) =>
		filename?.endsWith('/Region.svelte') ? { code: `${content}\n${markup}` } : undefined
});

describe('a page read a Svelte preprocessor adds', () => {
	it('a preprocessor that adds page.data.user to a region reading only page.url answers "reads"', async () => {
		app(URL_ONLY);
		expect(await reads([appends('<p>{page.data.user}</p>')])).toBe(true);
	}, 60_000);

	it('a preprocessor that adds markup reading no page data still answers "reads nothing"', async () => {
		app(URL_ONLY);
		expect(await reads([appends('<p>static</p>')])).toBe(false);
	}, 60_000);
});

/** A dependency at `node_modules/<name>` with this package.json and `index.js`. */
function dependency(
	name: string,
	pkg: Record<string, unknown>,
	index: string
): Record<string, string> {
	return {
		[`node_modules/${name}/package.json`]: JSON.stringify({
			name,
			type: 'module',
			main: 'index.js',
			...pkg
		}),
		[`node_modules/${name}/index.js`]: `${index}\n`
	};
}

const USES_DEP = (name: string) => dedent`
	<script>
		import { label } from '${name}';
	</script>
	<p>{label()}</p>
`;

describe('a page read inside a dependency the server bundle leaves out', () => {
	it('an external dependency that depends on Kit answers "reads"', async () => {
		app(USES_DEP('kit-reader'), {
			...dependency(
				'kit-reader',
				{ peerDependencies: { '@sveltejs/kit': '*' } },
				dedent`
					import { page } from '@sveltejs/kit/src/runtime/app/state/index.js';
					export const label = () => page.data.user;
				`
			)
		});
		expect(await reads([], [external('kit-reader')])).toBe(true);
	}, 60_000);

	it('an external dependency that reaches Kit through its own dependency answers "reads"', async () => {
		app(USES_DEP('ui-kit'), {
			...dependency(
				'ui-kit',
				{ dependencies: { 'kit-reader': '*' } },
				`export { label } from 'kit-reader';`
			),
			...dependency(
				'kit-reader',
				{ dependencies: { '@sveltejs/kit': '*' } },
				`export const label = () => 'x';`
			)
		});
		expect(await reads([], [external('ui-kit')])).toBe(true);
	}, 60_000);

	it('an external dependency with no tie to Kit still answers "reads nothing"', async () => {
		app(USES_DEP('plain'), {
			...dependency('plain', { dependencies: {} }, `export const label = () => 'plain';`)
		});
		expect(await reads([], [external('plain')])).toBe(false);
	}, 60_000);
});

/** Leaves `name` out of the server bundle, as Vite does for a dependency it does not inline. */
function external(name: string): Plugin {
	return {
		name: 'external',
		enforce: 'pre',
		resolveId(spec) {
			return spec === name ? { id: name, external: true } : null;
		}
	};
}
