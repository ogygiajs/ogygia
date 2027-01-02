import { afterEach, describe, expect, it } from 'vitest';
import {
	existsSync,
	globSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type InlineConfig } from 'tsdown';
import { svelte, type SvelteOptions } from '../src/index.ts';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
afterEach(() => {
	for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A small library under the package's node_modules (so svelte and typescript resolve from it). */
function library(files: Record<string, string>): string {
	mkdirSync(join(pkg, 'node_modules'), { recursive: true });
	return written(mkdtempSync(join(pkg, 'node_modules/.plugin-test-')), files);
}

/** The same outside node_modules, where tsdown writes the declarations of the `.ts` modules too. */
function typed_library(files: Record<string, string>): string {
	const root = written(mkdtempSync(join(tmpdir(), 'svelte-plugin-test-')), files);
	symlinkSync(join(pkg, 'node_modules'), join(root, 'node_modules'), 'junction');
	return root;
}

function written(root: string, files: Record<string, string>): string {
	made.push(root);
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	}
	return root;
}

const FILES = {
	'src/index.ts': "export { greet } from './util.ts';\n",
	'src/util.ts': 'export const greet = (name: string): string => `hi ${name}`;\n',
	'src/Button.svelte': `<script lang="ts">
	import { greet } from './util.ts';
	let { name }: { name: string } = $props();
</script>
<button>{greet(name as string)}</button>`,
	'src/style.css': '.a { color: red; }\n',
	'tsconfig.json': JSON.stringify({
		compilerOptions: {
			target: 'esnext',
			module: 'esnext',
			moduleResolution: 'bundler',
			strict: true,
			skipLibCheck: true,
			declaration: true,
			isolatedDeclarations: true,
			allowImportingTsExtensions: true,
			types: []
		},
		include: ['src']
	})
};

async function build_library(
	root: string,
	tsdown: InlineConfig = {},
	options: SvelteOptions = {}
): Promise<string> {
	await build({
		cwd: root,
		config: false,
		entry: ['src/index.ts', 'src/util.ts'],
		format: 'esm',
		unbundle: true,
		dts: true,
		clean: true,
		logLevel: 'silent',
		...tsdown,
		plugins: [svelte({ root, preprocess: [], ...options })]
	});
	return join(root, 'dist');
}

/** The relative modules `text` imports, `.svelte` files aside. */
const relative_imports = (text: string): string[] =>
	[...text.matchAll(/(?:from|import\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)]
		.map((m) => m[1]!)
		.filter((spec) => !spec.endsWith('.svelte'));

/** A component in a folder of its own, importing a value and, in its props, a type. */
const NESTED = {
	...FILES,
	'src/types.ts': 'export interface Greeting { text: string }\n',
	'src/ui/Card.svelte': `<script lang="ts">
	import { greet } from '../util.ts';
	import type { Greeting } from '../types.ts';
	let { greeting }: { greeting: Greeting } = $props();
</script>
<p>{greet(greeting.text)}</p>`
};
const NESTED_ENTRY = { entry: ['src/**/*.ts'] };

describe('svelte() in a tsdown build', () => {
	it('ships each component as plain JS beside its types, and a .css as it is, after clean', async () => {
		const root = library(FILES);
		mkdirSync(join(root, 'dist'));
		writeFileSync(join(root, 'dist/stale.js'), '');
		const dist = await build_library(root, { fixedExtension: false });
		expect(existsSync(join(dist, 'stale.js'))).toBe(false);
		const button = readFileSync(join(dist, 'Button.svelte'), 'utf8');
		expect(button).not.toContain('lang=');
		expect(button).toContain("from './util.js'");
		expect(button).toContain('{greet(name)}');
		expect(readFileSync(join(dist, 'style.css'), 'utf8')).toBe(FILES['src/style.css']);
		expect(readFileSync(join(dist, 'Button.svelte.d.ts'), 'utf8')).toContain('name: string');
	}, 60_000);

	it('emits component types under a library tsconfig that turns isolatedDeclarations on', async () => {
		const dist = await build_library(library(FILES));
		expect(existsSync(join(dist, 'Button.svelte.d.ts'))).toBe(true);
	}, 60_000);

	it('adds only component types to the output: no svelte2tsx declaration of a .ts module, no scratch files left', async () => {
		const root = library(FILES);
		const dist = await build_library(root);
		const types = globSync('**/*.d.*', { cwd: dist }).sort();
		expect(types.filter((t) => !t.endsWith('.svelte.d.ts'))).toEqual(
			types.filter((t) => t.endsWith('.d.mts'))
		);
		expect(globSync('.svelte-dts*', { cwd: root })).toEqual([]);
	}, 60_000);
});

describe('the modules a shipped component imports', () => {
	it('exist beside it when tsdown writes .mjs, its default', async () => {
		const dist = await build_library(typed_library(NESTED), NESTED_ENTRY);
		const card = relative_imports(readFileSync(join(dist, 'ui/Card.svelte'), 'utf8'));
		expect(card).toContain('../util.mjs');
		for (const spec of card) expect(existsSync(join(dist, 'ui', spec)), spec).toBe(true);
		const types = relative_imports(readFileSync(join(dist, 'ui/Card.svelte.d.ts'), 'utf8'));
		expect(types).toEqual(['../types.mjs']);
		expect(existsSync(join(dist, 'types.d.mts'))).toBe(true);
	}, 60_000);

	it('exist beside it when the library names its own extension', async () => {
		const dist = await build_library(typed_library(NESTED), {
			...NESTED_ENTRY,
			outExtensions: () => ({ js: '.es.js', dts: '.es.d.ts' })
		});
		const card = relative_imports(readFileSync(join(dist, 'ui/Card.svelte'), 'utf8'));
		expect(card).toContain('../util.es.js');
		for (const spec of card) expect(existsSync(join(dist, 'ui', spec)), spec).toBe(true);
		const types = relative_imports(readFileSync(join(dist, 'ui/Card.svelte.d.ts'), 'utf8'));
		expect(types).toEqual(['../types.es.js']);
		expect(existsSync(join(dist, 'types.es.d.ts'))).toBe(true);
	}, 60_000);

	it('exist beside it when the library is opened through a symlink', async () => {
		const real = typed_library(NESTED);
		const link = `${real}-link`;
		symlinkSync(real, link, 'junction');
		made.push(link);
		const dist = await build_library(link, NESTED_ENTRY);
		const card = relative_imports(readFileSync(join(dist, 'ui/Card.svelte'), 'utf8'));
		expect(card).toContain('../util.mjs');
		for (const spec of card) expect(existsSync(join(dist, 'ui', spec)), spec).toBe(true);
	}, 60_000);

	it('are the ES modules when a CommonJS build shares the output folder, in either order', async () => {
		for (const format of [
			['esm', 'cjs'],
			['cjs', 'esm']
		] as const) {
			const dist = await build_library(typed_library(NESTED), {
				...NESTED_ENTRY,
				format: [...format]
			});
			expect(existsSync(join(dist, 'util.cjs'))).toBe(true);
			for (const file of ['ui/Card.svelte', 'ui/Card.svelte.d.ts'])
				for (const spec of relative_imports(readFileSync(join(dist, file), 'utf8'))) {
					expect(spec, file).toMatch(/\.mjs$/);
					expect(existsSync(join(dist, 'ui', spec)), spec).toBe(true);
				}
		}
	}, 60_000);

	it('are named in the build result too, when nothing is written to disk', async () => {
		const root = typed_library(NESTED);
		const { bundles } = await build({
			cwd: root,
			config: false,
			...NESTED_ENTRY,
			format: 'esm',
			unbundle: true,
			dts: false,
			write: false,
			logLevel: 'silent',
			plugins: [svelte({ root, preprocess: [], dts: false })]
		});
		const card = bundles[0]!.chunks.find((c) => c.fileName === 'ui/Card.svelte');
		expect(relative_imports(String(card?.type === 'asset' && card.source))).toContain(
			'../util.mjs'
		);
	}, 60_000);
});

describe('the tsconfig the component types are emitted with', () => {
	it('is the nearest one, isolatedDeclarations off, when the named one is missing', async () => {
		const dist = await build_library(library(FILES), {}, { tsconfig: 'tsconfig.types.json' });
		expect(existsSync(join(dist, 'Button.svelte.d.ts'))).toBe(true);
		expect(readFileSync(join(dist, 'Button.svelte.d.ts'), 'utf8')).toContain('name: string');
	}, 60_000);

	it("is a parent folder's, isolatedDeclarations off, for a package with none of its own", async () => {
		const { 'tsconfig.json': config, ...sources } = FILES;
		const repo = library({
			'tsconfig.json': config.replace('"src"', '"packages/*/src"'),
			...Object.fromEntries(
				Object.entries(sources).map(([path, text]) => [`packages/ui/${path}`, text])
			)
		});
		const root = join(repo, 'packages/ui');
		const dist = await build_library(root);
		expect(existsSync(join(dist, 'Button.svelte.d.ts'))).toBe(true);
		expect(readFileSync(join(dist, 'Button.svelte.d.ts'), 'utf8')).toContain('name: string');
		expect(globSync('**/.svelte-dts*', { cwd: repo })).toEqual([]);
	}, 60_000);

	it("is found for components in a folder outside the package, its own or a parent folder's", async () => {
		const { 'tsconfig.json': config, 'src/index.ts': _index, ...shared } = FILES;
		const sources = {
			'packages/ui/src/index.ts': 'export const one = 1;\n',
			...Object.fromEntries(
				Object.entries(shared).map(([path, text]) => [`packages/shared/${path}`, text])
			)
		};
		for (const place of ['tsconfig.json', 'packages/ui/tsconfig.json']) {
			const repo = library({ ...sources, [place]: config });
			const dist = await build_library(
				join(repo, 'packages/ui'),
				{ entry: ['src/index.ts'], dts: false },
				{ src: '../shared/src' }
			);
			const types = join(dist, 'Button.svelte.d.ts');
			expect(existsSync(types), place).toBe(true);
			expect(readFileSync(types, 'utf8'), place).toContain('name: string');
			expect(globSync('**/.svelte-dts*', { cwd: repo }), place).toEqual([]);
		}
	}, 60_000);

	it('is a jsconfig as it is, JavaScript components included, for a library with no tsconfig', async () => {
		const dist = await build_library(
			library({
				'src/index.ts': 'export const one = 1;\n',
				'src/Plain.svelte': `<script>
	/** @type {{ name: string }} */
	let { name } = $props();
</script>
<p>{name}</p>`,
				'jsconfig.json': '{}'
			}),
			{ dts: false, entry: ['src/index.ts'] }
		);
		expect(readFileSync(join(dist, 'Plain.svelte.d.ts'), 'utf8')).toContain('name: string');
	}, 60_000);

	it('missing everywhere fails the build, naming the plugin, the folder and the way out', async () => {
		const root = mkdtempSync(join(tmpdir(), 'svelte-no-tsconfig-'));
		made.push(root);
		mkdirSync(join(root, 'src'));
		writeFileSync(join(root, 'src/index.ts'), 'export const one = 1;\n');
		writeFileSync(join(root, 'src/Plain.svelte'), '<p>hi</p>\n');
		const failed = await build_library(root, { entry: ['src/index.ts'], dts: false }).then(
			() => 'built',
			(e: unknown) => String(e)
		);
		expect(failed).toContain('@ogygia/tsdown-plugin-svelte: no tsconfig.json');
		expect(failed).toContain(root);
		expect(failed).toContain('dts: false');
	}, 60_000);
});
