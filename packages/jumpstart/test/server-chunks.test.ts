import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigEnv, Plugin } from 'vite';
import { dedent } from '@ogygia/core/plugin/utils';
import { Options } from '../src/options.ts';
import { ServerChunks, SERVER_CHUNK } from '../src/server-chunks.ts';

const seam = (hosts: Record<string, string[]>) => ({
	hosts: () => new Map(Object.entries(hosts).map(([h, ids]) => [h, new Set(ids)]))
});

type Hook = (
	this: { meta: { rolldownVersion: string } },
	name: string,
	config: object,
	env: ConfigEnv
) => unknown;
/** The plugin's `configEnvironment` for the environment `name`, on Rolldown `rolldown`. */
const configure = (p: Plugin, name: string, env: ConfigEnv, rolldown = '1.3.4') =>
	(p.configEnvironment as unknown as Hook).call(
		{ meta: { rolldownVersion: rolldown } },
		name,
		{},
		env
	);
const BUILD: ConfigEnv = { command: 'build', mode: 'production' };
const SERVE: ConfigEnv = { command: 'serve', mode: 'development' };
type Shaped = {
	resolve: object;
	build: {
		rolldownOptions: {
			output: {
				codeSplitting: { groups: { name: unknown; priority: number }[] };
				strictExecutionOrder?: boolean;
			};
		};
	};
};

/** The lines a build of `p` on Rolldown `rolldown` warns, from its hooks as Vite calls them. */
function warned(p: Plugin, rolldown: string): string[] {
	const lines: string[] = [];
	const logger = { info: () => {}, warn: (line: string) => lines.push(line) };
	const hook = <T>(h: unknown) => h as (this: T, ...args: unknown[]) => unknown;
	hook(p.configResolved).call(null, { root: app_root(), logger });
	configure(p, 'ssr', BUILD, rolldown);
	const environment = { name: 'ssr', config: { resolve: { external: [] } } };
	hook(p.generateBundle).call({ environment }, {}, {});
	return lines;
}

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function app_root(): string {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jumpstart-chunks-')));
	roots.push(dir);
	fs.writeFileSync(path.join(dir, 'package.json'), '{}');
	return dir;
}

describe('the server chunks', () => {
	it('only the server environment of a build is shaped, each module run when it would run without jumpstart: the client build and dev get nothing', () => {
		const p = new ServerChunks(new Options({ external: ['sharp'] })).plugin();
		expect(configure(p, 'client', BUILD)).toBeUndefined();
		expect(configure(p, 'ssr', SERVE)).toBeUndefined();
		const ssr = configure(p, 'ssr', BUILD) as Shaped;
		expect(ssr.resolve).toEqual({ noExternal: true, external: ['sharp'] });
		const output = ssr.build.rolldownOptions.output;
		expect(output.strictExecutionOrder).toBe(true);
		expect(
			output.codeSplitting.groups.map((g) => [
				typeof g.name === 'string' ? g.name : 'by module',
				g.priority
			])
		).toEqual([
			[SERVER_CHUNK, 3],
			['shared', 2],
			['by module', 1]
		]);
	});

	it('keeps when each module runs on Rolldown 1.3.3 or later, and on an older one says, in one coded line, that every bundled dependency runs at server start', () => {
		const strict = (rolldown: string) => {
			const p = new ServerChunks(new Options()).plugin();
			const output = (configure(p, 'ssr', BUILD, rolldown) as Shaped).build.rolldownOptions.output;
			return output.strictExecutionOrder === true;
		};
		for (const newer of ['1.3.3', '1.3.4', '1.10.0', '2.0.0', '2.0.0-beta.1'])
			expect(strict(newer), newer).toBe(true);
		for (const older of ['1.3.2', '1.2.16', '1.0.0', '1.3.3-canary.4', 'unknown'])
			expect(strict(older), older).toBe(false);
		const old = warned(new ServerChunks(new Options()).plugin(), '1.2.16');
		expect(old.filter((l) => l.includes('jumpstart_run_order'))).toEqual([
			expect.stringContaining('Rolldown 1.2.16')
		]);
		const now = warned(new ServerChunks(new Options()).plugin(), '1.3.4');
		expect(now.filter((l) => l.includes('jumpstart_run_order'))).toEqual([]);
	});

	it('a dependency goes in the framework chunk, unless a region is built from it', () => {
		const root = app_root();
		const chunks = new ServerChunks(new Options());
		chunks.root(root);
		chunks.attach(
			seam({
				'/x/node_modules/blocks/registry.js': ['/x/node_modules/blocks/A.svelte']
			})
		);
		const entry = '/x/node_modules/kit/server/index.js';
		const imports = [
			'/x/node_modules/svelte/src/index.js',
			'\0/x/node_modules/svelte/src/index.js?commonjs',
			`${root}/src/lib/util.js`,
			'/x/node_modules/blocks/registry.js',
			'/x/node_modules/blocks/A.svelte'
		];
		const info = (id: string) => ({
			isEntry: id === entry,
			importedIds: id === entry ? imports : []
		});
		chunks.graph([entry, ...imports], info, entry);
		expect(chunks.framework('/x/node_modules/svelte/src/index.js')).toBe(true);
		expect(chunks.framework('\0/x/node_modules/svelte/src/index.js?commonjs')).toBe(true);
		expect(chunks.framework(`${root}/src/lib/util.js`)).toBe(false);
		expect(chunks.framework('/x/node_modules/blocks/A.svelte')).toBe(false);
		expect(chunks.framework('/x/node_modules/blocks/registry.js')).toBe(false);
		expect(chunks.region('/x/node_modules/blocks/A.svelte')).toBe('regions-registry');
	});

	it('the external report skips the build’s own chunks and Node’s modules', () => {
		const chunks = new ServerChunks(new Options({ external: ['sharp'] }));
		const bundle = {
			'chunks/server.js': {
				type: 'chunk' as const,
				imports: ['node:fs', 'sharp', 'chunks/regions-registry.js'],
				dynamicImports: ['pg/native']
			},
			'chunks/regions-registry.js': {
				type: 'chunk' as const,
				imports: ['chunks/server.js']
			},
			'x.css': { type: 'asset' as const }
		};
		expect(Object.fromEntries(chunks.externals(bundle, ['pg']).found)).toEqual({
			sharp: 'jumpstart',
			pg: 'config'
		});
		expect(Object.fromEntries(chunks.externals(bundle, true).found)).toEqual({
			sharp: 'jumpstart',
			pg: 'vite'
		});
	});

	it('the built graph is read into the shared chunk', () => {
		const root = app_root();
		const chunks = new ServerChunks(new Options());
		chunks.root(root);
		chunks.attach(seam({ [`${root}/src/registry.ts`]: [`${root}/src/A.svelte`] }));
		const info: Record<string, { isEntry: boolean; importedIds: string[] }> = {
			[`${root}/src/page.svelte`]: {
				isEntry: true,
				importedIds: [`${root}/src/util.js`, `${root}/src/registry.ts`]
			},
			[`${root}/src/registry.ts`]: {
				isEntry: false,
				importedIds: [`${root}/src/A.svelte`]
			},
			[`${root}/src/A.svelte`]: {
				isEntry: false,
				importedIds: [`${root}/src/util.js`]
			},
			[`${root}/src/util.js`]: { isEntry: false, importedIds: [] }
		};
		chunks.graph(Object.keys(info), (id) => info[id] ?? null, null);
		expect(chunks.shared(`${root}/src/util.js`)).toBe(true);
		expect(chunks.shared(`${root}/src/A.svelte`)).toBe(false);
	});

	it('only a dependency the server entry imports statically goes in the framework chunk: one only a route reaches runs when the route loads', () => {
		const root = app_root();
		const chunks = new ServerChunks(new Options());
		chunks.root(root);
		const entry = '/x/node_modules/kit/server/index.js';
		const info: Record<string, { isEntry: boolean; importedIds: string[] }> = {
			[entry]: {
				isEntry: true,
				importedIds: ['/x/node_modules/kit/respond.js']
			},
			'/x/node_modules/kit/respond.js': { isEntry: false, importedIds: [] },
			[`${root}/src/routes/+page.svelte`]: {
				isEntry: true,
				importedIds: ['/x/node_modules/i18n/index.js', '/x/node_modules/kit/respond.js']
			},
			'/x/node_modules/i18n/index.js': { isEntry: false, importedIds: [] }
		};
		chunks.graph(Object.keys(info), (id) => info[id] ?? null, entry);
		expect(chunks.framework(entry)).toBe(true);
		expect(chunks.framework('/x/node_modules/kit/respond.js')).toBe(true);
		expect(chunks.framework('/x/node_modules/i18n/index.js')).toBe(false);
		chunks.graph(Object.keys(info), (id) => info[id] ?? null, null);
		expect(chunks.framework('/x/node_modules/kit/respond.js'), 'no server entry').toBe(false);
	});

	it('a dependency only routes load goes in one chunk per set of routes that load it, the set with the most routes named first', () => {
		const root = app_root();
		const chunks = new ServerChunks(new Options());
		chunks.root(root);
		const page = (n: string) => `${root}/src/routes/${n}/+page.svelte`;
		const dep = (n: string) => `/x/node_modules/lib/${n}.js`;
		const info: Record<
			string,
			{
				isEntry: boolean;
				importedIds: string[];
				dynamicallyImportedIds?: string[];
			}
		> = {
			[page('a')]: { isEntry: true, importedIds: [dep('m'), dep('only-a')] },
			[page('b')]: { isEntry: true, importedIds: [dep('m')] },
			[page('c')]: {
				isEntry: true,
				importedIds: [dep('n')],
				dynamicallyImportedIds: [`${root}/src/lazy.js`]
			},
			[`${root}/src/lazy.js`]: { isEntry: false, importedIds: [dep('m')] },
			[dep('m')]: { isEntry: false, importedIds: [dep('n')] },
			[dep('n')]: { isEntry: false, importedIds: [] },
			[dep('only-a')]: { isEntry: false, importedIds: [] }
		};
		chunks.graph(Object.keys(info), (id) => info[id] ?? null, null);
		expect(chunks.deps(dep('n')), 'a, b, c and lazy.js load it').toBe('deps-1');
		expect(chunks.deps(dep('m')), 'a, b and lazy.js load it').toBe('deps-2');
		expect(chunks.deps(dep('only-a')), 'one route: a chunk of its own all the same').toBe('deps-3');
		expect(chunks.deps(page('a'))).toBeNull();
	});

	it('a dependency module that only imports and re-exports goes with its imports, so no chunk is empty', () => {
		const root = app_root();
		const chunks = new ServerChunks(new Options());
		chunks.root(root);
		const page = (n: string) => `${root}/src/routes/${n}/+page.svelte`;
		const dep = (n: string) => `/x/node_modules/lib/${n}.js`;
		const info: Record<string, { isEntry: boolean; importedIds: string[]; code: string }> = {
			[page('p')]: { isEntry: true, importedIds: [dep('index')], code: '' },
			[page('q')]: {
				isEntry: true,
				importedIds: [dep('render'), dep('x')],
				code: ''
			},
			[dep('index')]: {
				isEntry: false,
				importedIds: [dep('render'), dep('x'), dep('side')],
				code: dedent`
					// the entry
					export { render } from './render.js';
					export * as x from "./x.js";
					import './side.js';
					/* end */
				`
			},
			[dep('render')]: {
				isEntry: false,
				importedIds: [],
				code: 'export function render() {}\n'
			},
			[dep('x')]: {
				isEntry: false,
				importedIds: [dep('y')],
				code: dedent`
					export const x = 1;
					export { y } from './y.js';
				`
			},
			[dep('y')]: {
				isEntry: false,
				importedIds: [],
				code: 'export const y = 2;\n'
			},
			[dep('side')]: { isEntry: false, importedIds: [], code: '' }
		};
		const ids = Object.keys(info);
		chunks.graph(ids, (id) => info[id] ?? null, null);
		expect(chunks.deps(dep('render')), 'p and q load it').toBe('deps-1');
		expect(chunks.deps(dep('x')), 'code of its own beside a re-export').toBe('deps-1');
		expect(chunks.deps(dep('index')), 'p alone loads it: it goes with its imports').toBe('deps-1');
		expect(chunks.deps(dep('side')), 'no code and no imports: nothing to run').toBeNull();
		expect(chunks.framework(dep('side'))).toBe(true);
		expect(new Set(ids.map((id) => chunks.deps(id)).filter((n) => n !== null))).toEqual(
			new Set(['deps-1'])
		);
	});

	it('the build names, in one coded line, each bundled package that may read a file beside its own module', () => {
		const root = app_root();
		const chunks = new ServerChunks(new Options());
		chunks.root(root);
		const code: Record<string, string> = {
			[`${root}/src/routes/+page.svelte`]: `const a = new URL('./a.txt', import.meta.url);`,
			'/x/node_modules/reads/index.js': `readFileSync(new URL('./m.txt', import.meta.url), 'utf8');`,
			'/x/node_modules/reads/other.js': `readFileSync(new URL("../n.txt", import.meta.url));`,
			'/x/node_modules/.pnpm/@s+cjs@1/node_modules/@s/cjs/lib/index.js': `fs.readFileSync(path.join(__dirname, 'a.wasm'));`,
			'/x/node_modules/plus/index.js': `load(__filename + '.map');`,
			'/x/node_modules/kit/server.js': 'export const SRC_ROOT = import.meta.dirname;',
			'/x/node_modules/finds/index.js': 'let dir = path.dirname(fileURLToPath(import.meta.url));'
		};
		chunks.graph(
			Object.keys(code),
			(id) => ({
				isEntry: id.includes('+page'),
				importedIds: [],
				code: code[id] ?? null
			}),
			null
		);
		const line = chunks.beside();
		expect(line).toContain('https://ogygiajs.dev/e/jumpstart_file_beside');
		expect(line).toContain('3 bundled packages');
		expect(line).toContain(': @s/cjs, plus, reads');
		chunks.graph(
			['/x/node_modules/kit/server.js'],
			() => ({
				isEntry: true,
				importedIds: [],
				code: code['/x/node_modules/kit/server.js']!
			}),
			null
		);
		expect(chunks.beside(), 'its own location alone reads nothing').toBeNull();
	});

	it('dependencies that import each other share the set of every route that reaches either, past 32 routes too', () => {
		const root = app_root();
		const chunks = new ServerChunks(new Options());
		chunks.root(root);
		const page = (n: number) => `${root}/src/routes/r${n}/+page.svelte`;
		const dep = (n: string) => `/x/node_modules/lib/${n}.js`;
		const info: Record<string, { isEntry: boolean; importedIds: string[] }> = {
			[dep('x')]: { isEntry: false, importedIds: [dep('y')] },
			[dep('y')]: { isEntry: false, importedIds: [dep('x'), dep('z')] },
			[dep('z')]: { isEntry: false, importedIds: [] },
			[dep('w')]: { isEntry: false, importedIds: [] },
			[dep('v')]: { isEntry: false, importedIds: [] }
		};
		for (let i = 0; i < 40; i++) info[page(i)] = { isEntry: true, importedIds: [dep('w')] };
		info[page(1)]!.importedIds.push(dep('x'));
		info[page(2)]!.importedIds.push(dep('y'));
		info[page(3)]!.importedIds.push(dep('z'));
		info[page(39)]!.importedIds.push(dep('v'));
		chunks.graph(Object.keys(info), (id) => info[id] ?? null, null);
		expect(chunks.deps(dep('w')), 'all 40 routes').toBe('deps-1');
		expect(chunks.deps(dep('z')), 'r1, r2 and r3').toBe('deps-2');
		expect(chunks.deps(dep('x')), 'r1 and r2, through the cycle').toBe('deps-3');
		expect(chunks.deps(dep('y'))).toBe('deps-3');
		expect(chunks.deps(dep('v')), 'r39 alone: the 40th bit').toBe('deps-4');
	});
});
