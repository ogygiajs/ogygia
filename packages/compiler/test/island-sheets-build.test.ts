import { afterEach, expect, test } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { build, type Rolldown } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { dedent } from '@ogygia/core/contract';
import { add_island_sheets, type SheetChunk } from '../src/link/island-sheets.ts';
import { ogygia } from '../src/vite/index.ts';

let root = '';
afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = '';
});

test('an island file built with source maps keeps its sourceMappingURL comment last, after its sheet list', async () => {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-island-sheets-')));
	fs.mkdirSync(path.join(root, 'src'));
	fs.writeFileSync(path.join(root, 'src/island.css'), '.note { color: red; }\n');
	fs.writeFileSync(
		path.join(root, 'src/island.js'),
		dedent`
			import './island.css';
			export default () => 'island';
		`
	);
	const out = (await build({
		root,
		logLevel: 'silent',
		configFile: false,
		plugins: [
			{
				name: 'island-sheets',
				enforce: 'post',
				generateBundle(_options, bundle) {
					const island = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry);
					add_island_sheets(bundle as Record<string, SheetChunk>, [island!.fileName]);
				}
			}
		],
		build: {
			write: false,
			sourcemap: true,
			minify: false,
			rolldownOptions: {
				input: { island: path.join(root, 'src/island.js') },
				preserveEntrySignatures: 'exports-only'
			}
		}
	})) as Rolldown.RolldownOutput;
	const island = out.output.find(
		(o): o is Rolldown.OutputChunk => o.type === 'chunk' && o.isEntry
	)!;
	const lines = island.code.trimEnd().split('\n');
	expect(lines.at(-1)).toMatch(/^\/\/# sourceMappingURL=/);
	expect(lines.some((l) => l.startsWith('export const __og_css = ['))).toBe(true);
}, 60_000);

test('an ogygia client build ends an island file that imports CSS with its sheet list, just before its sourceMappingURL comment', async () => {
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-island-sheets-')));
	const write = (rel: string, text: string) => {
		fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
		fs.writeFileSync(path.join(root, rel), text);
	};
	write('package.json', JSON.stringify({ name: 'app', type: 'module' }));
	write('src/routes/+layout.ts', 'export const csr = false;\n');
	write(
		'src/routes/+page.svelte',
		dedent`
			<script>
				import Island from '$lib/Island.svelte' with { wake: 'load' };
			</script>
			<Island />
		`
	);
	write(
		'src/lib/Island.svelte',
		dedent`
			<script>
				import './island.css';
			</script>
			<p class="note">island</p>
		`
	);
	write('src/lib/island.css', '.note { color: red; }\n');
	write('src/client.ts', "export { default } from './lib/Island.svelte';\n");
	const svelte_dir = path.dirname(createRequire(import.meta.url).resolve('svelte/package.json'));
	fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
	fs.symlinkSync(svelte_dir, path.join(root, 'node_modules', 'svelte'), 'dir');
	const out = (await build({
		root,
		logLevel: 'silent',
		configFile: false,
		resolve: { alias: { $lib: path.join(root, 'src/lib') } },
		plugins: [ogygia(), svelte({ configFile: false })],
		build: {
			write: false,
			sourcemap: true,
			minify: false,
			rolldownOptions: { input: path.join(root, 'src/client.ts'), external: [/^\$app\//] }
		}
	})) as Rolldown.RolldownOutput;
	const chunks = out.output.filter((o): o is Rolldown.OutputChunk => o.type === 'chunk');
	const islands = chunks.filter((c) => c.fileName.includes('/og-region.'));
	expect(islands.map((c) => c.fileName)).toHaveLength(1);
	expect(islands[0].code.trimEnd()).toMatch(
		/\nexport const __og_css = \["\.\.\/\.\.\/assets\/Island-[\w-]+\.css"\];\n+\/\/# sourceMappingURL=og-region\.[\w.-]+\.js\.map$/
	);
}, 60_000);
