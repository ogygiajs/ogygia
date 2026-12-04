// island_graph_late on a real client build. An island reaches b.ts, a `$app/state` reader, only
// through an `import.meta.glob` the closure walk cannot see. Alone, the bundler's resolve joins b.ts
// to the island graph before its transform. When page code bundles b.ts first, b.ts was already
// transformed as page code, and a rules build fails.
import { afterEach, expect, test } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { dedent } from '@ogygia/core/contract';
import { ogygia } from '../src/vite/index.ts';

let root = '';
let saved_rules: string | undefined;
afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = '';
	if (saved_rules === undefined) delete process.env.OGYGIA_RULES;
	else process.env.OGYGIA_RULES = saved_rules;
});

function write(rel: string, text: string): void {
	const abs = path.join(root, rel);
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, text);
}

/** island → a.ts → glob → b.ts → `$app/state`; `page_first`: the client entry imports b.ts too. */
function glob_app(page_first: boolean, attrs = "wake: 'load'", deep = false): void {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-late-graph-')));
	write('package.json', JSON.stringify({ name: 'app', type: 'module' }));
	write('src/routes/+layout.ts', 'export const csr = false;\n');
	write(
		'src/routes/+page.svelte',
		dedent`
			<script>
				import Island from '$lib/Island.svelte' with { ${attrs} };
			</script>
			<Island />
		`
	);
	write(
		'src/lib/Island.svelte',
		dedent`
			<script>
				import { path_of } from './a.ts';
			</script>
			<p>{path_of()}</p>
		`
	);
	write(
		'src/lib/a.ts',
		dedent`
			const found = import.meta.glob('./b.ts', { eager: true });
			export const path_of = () => Object.keys(found).join();
		`
	);
	write(
		deep ? 'src/lib/c.ts' : 'src/lib/b.ts',
		dedent`
			import { page } from '$app/state';
			export const here = () => page.url.pathname;
		`
	);
	if (deep) write('src/lib/b.ts', "export { here } from './c.ts';\n");
	write(
		'src/client.ts',
		`${page_first ? "export { here } from './lib/b.ts';\n" : ''}export { default } from '${attrs.startsWith('wake') && attrs !== "wake: 'none'" ? './lib/Island.svelte' : './routes/+page.svelte'}';\n`
	);
	const svelte_dir = path.dirname(createRequire(import.meta.url).resolve('svelte/package.json'));
	fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
	fs.symlinkSync(svelte_dir, path.join(root, 'node_modules', 'svelte'), 'dir');
}

/** The client leg under OGYGIA_RULES=1. The island loads late, so page code reaches b.ts first. */
function rules_build() {
	saved_rules = process.env.OGYGIA_RULES;
	process.env.OGYGIA_RULES = '1';
	return build({
		root,
		logLevel: 'silent',
		configFile: false,
		resolve: { alias: { $lib: path.join(root, 'src/lib') } },
		plugins: [
			{
				name: 'island-later',
				enforce: 'pre',
				async load(id) {
					if (id.endsWith('/lib/Island.svelte'))
						await new Promise((resolve) => setTimeout(resolve, 300));
					return null;
				}
			},
			ogygia(),
			svelte({ configFile: false })
		],
		build: {
			outDir: path.join(root, 'client'),
			minify: false,
			rolldownOptions: { input: path.join(root, 'src', 'client.ts'), external: [/^\$app\//] }
		}
	});
}

test('a rules build fails with island_graph_late when page code bundles a $app/state reader first and an island reaches it only through a glob', async () => {
	glob_app(true);
	await expect(rules_build()).rejects.toThrow(/e\/island_graph_late\?modules=src%2Flib%2Fb\.ts$/m);
}, 60_000);

test('a rules build fails with island_graph_late naming the $app/state reader one import below a glob-reached module page code bundled first', async () => {
	glob_app(true, "wake: 'load'", true);
	await expect(rules_build()).rejects.toThrow(/e\/island_graph_late\?modules=src%2Flib%2Fc\.ts$/m);
}, 60_000);

test('a rules build of an app whose only region is a hole passes: a hole ships no client code, so no island module is in the client graph', async () => {
	glob_app(false, "render: 'deferred'");
	await expect(rules_build()).resolves.toBeDefined();
}, 60_000);

test('a rules build of an app whose only region is a lake passes: a lake ships no client code, so no island module is in the client graph', async () => {
	glob_app(false, "wake: 'none'");
	await expect(rules_build()).resolves.toBeDefined();
}, 60_000);

test('a rules build passes when an island alone reaches a $app/state reader through a glob: it joins the island graph before its transform', async () => {
	glob_app(false);
	await expect(rules_build()).resolves.toBeDefined();
}, 60_000);
