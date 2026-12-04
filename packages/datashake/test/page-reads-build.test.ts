// What the server bundle's manifest answers, in a real build, for "does this server region's render
// read its page?" (`region_reads_page_data`). A region answered "reads nothing" renders without its
// page's data, so a read the build cannot see must answer "reads" (#2408).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import type { PreprocessorGroup } from 'svelte/compiler';
import { dedent } from '@ogygia/core/contract';
import { ogygia } from '@ogygia/compiler/vite';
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

const KIT_STATE = 'node_modules/@sveltejs/kit/src/runtime/app/state/index.js';

/** An app whose host renders the server region `Hole`, with `hole` as Hole's source. Kit is a stand-in
 *  with only its page state, which `$app/state` names as Kit's own alias does. */
function app(hole: string): void {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-page-reads-build-')));
	write('package.json', JSON.stringify({ name: 'app', type: 'module' }));
	write('src/routes/+layout.ts', 'export const csr = false;\n');
	write('src/routes/+page.svelte', '<h1>page</h1>\n');
	write(
		'src/entry.ts',
		dedent`
			export * as manifest from 'ogygia:server/server-manifest';
			export const card = () => import('./lib/Card.svelte');
		`
	);
	write(
		'src/lib/Card.svelte',
		dedent`
			<script>
				import Hole from './Hole.svelte' with { render: 'deferred' };
			</script>
			<Hole />
		`
	);
	write('src/lib/Hole.svelte', hole);
	write(
		'node_modules/@sveltejs/kit/package.json',
		JSON.stringify({ name: '@sveltejs/kit', version: '2.70.2', type: 'module' })
	);
	write(KIT_STATE, 'export const page = { url: new URL("https://a.test/"), data: {} };\n');
	const svelte_dir = path.dirname(createRequire(import.meta.url).resolve('svelte/package.json'));
	fs.symlinkSync(svelte_dir, path.join(root, 'node_modules', 'svelte'), 'dir');
}

/** A dependency `name` in node_modules, which the server bundle leaves out. */
function dependency(name: string, pkg: Record<string, unknown>, index: string): void {
	write(`node_modules/${name}/package.json`, JSON.stringify({ name, type: 'module', ...pkg }));
	write(`node_modules/${name}/index.js`, index);
}

/** The server leg, built with datashake: each server region's answer, by its component's name. */
async function reads(
	options: { preprocess?: PreprocessorGroup[]; external?: string[] } = {}
): Promise<Record<string, boolean | readonly string[]>> {
	const out_dir = path.join(root, 'out');
	await build({
		root,
		logLevel: 'silent',
		configFile: false,
		resolve: { alias: [{ find: /^\$app\/state$/, replacement: path.join(root, KIT_STATE) }] },
		plugins: [
			...(ogygia() as Plugin[]),
			datashake() as unknown as Plugin,
			svelte({ configFile: false, preprocess: options.preprocess ?? [] })
		],
		build: {
			ssr: path.join(root, 'src', 'entry.ts'),
			outDir: out_dir,
			minify: false,
			rolldownOptions: {
				external: [/^\$app\/(?!state$)/, ...(options.external ?? [])],
				output: { entryFileNames: 'entry.js' }
			}
		}
	});
	const { manifest } = (await import(pathToFileURL(path.join(out_dir, 'entry.js')).href)) as {
		manifest: {
			region_name: Record<string, string>;
			region_reads_page_data: Record<string, boolean | readonly string[]> | null;
		};
	};
	const out: Record<string, boolean | readonly string[]> = {};
	for (const [iid, name] of Object.entries(manifest.region_name))
		out[name] = manifest.region_reads_page_data?.[iid] ?? true;
	return out;
}

const READS_URL = dedent`
	<script>
		import { page } from '$app/state';
	</script>
	<p>{page.url.pathname}</p>
`;

/** A preprocessor that adds a read of `page.data.user` to Hole's markup. */
const adds_user: PreprocessorGroup = {
	name: 'adds-user',
	markup: ({ content, filename }) =>
		filename?.endsWith('Hole.svelte')
			? { code: [content, '<i>{page.data.user}</i>', ''].join('\n') }
			: undefined
};

describe("a page read the region's source does not show (#2408)", () => {
	it('a preprocessor that adds a page.data read to a component that reads only page.url: reads', async () => {
		app(READS_URL);
		expect(await reads({ preprocess: [adds_user] })).toEqual({ Hole: ['user'] });
	}, 60_000);

	it('a preprocessor that adds the page import and a page.data read to a component that never mentioned the page: reads', async () => {
		app('<p>plain</p>\n');
		const adds_import: PreprocessorGroup = {
			name: 'adds-import',
			markup: ({ content, filename }) =>
				filename?.endsWith('Hole.svelte')
					? {
							code: [
								"<script>import { page } from '$app/state';</script>",
								content,
								'<i>{page.data.user}</i>',
								''
							].join('\n')
						}
					: undefined
		};
		expect(await reads({ preprocess: [adds_import] })).toEqual({ Hole: true });
	}, 60_000);

	it('the same component with no preprocessor: reads nothing', async () => {
		app(READS_URL);
		expect(await reads()).toEqual({ Hole: false });
	}, 60_000);

	it("a dependency the server bundle leaves out, which imports Kit's page state: reads", async () => {
		app(
			dedent`
				<script>
					import { user } from 'reads-page';
				</script>
				<p>{user()}</p>
			`
		);
		dependency(
			'reads-page',
			{ peerDependencies: { '@sveltejs/kit': '^2.0.0' } },
			dedent`
				import { page } from '@sveltejs/kit/src/runtime/app/state/index.js';
				export const user = () => page.data.user;
			`
		);
		expect(await reads({ external: ['reads-page'] })).toEqual({ Hole: true });
	}, 60_000);

	it('a region that imports cloudflare:workers, left out: reads nothing', async () => {
		app(
			dedent`
				<script>
					import { env } from 'cloudflare:workers';
				</script>
				<p>{env.NAME}</p>
			`
		);
		expect(await reads({ external: ['cloudflare:workers'] })).toEqual({ Hole: false });
	}, 60_000);

	it('a dependency the server bundle leaves out, which has no Kit to read: reads nothing', async () => {
		app(
			dedent`
				<script>
					import { shout } from 'plain-dep';
				</script>
				<p>{shout('a')}</p>
			`
		);
		dependency('plain-dep', {}, 'export const shout = (s) => s.toUpperCase();\n');
		expect(await reads({ external: ['plain-dep'] })).toEqual({ Hole: false });
	}, 60_000);
});
