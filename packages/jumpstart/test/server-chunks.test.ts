import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigEnv, Plugin } from 'vite';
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

	it('a group named by module carries a debugName, so Rolldown prints no line asking for one', () => {
		const p = new ServerChunks(new Options()).plugin();
		const groups = (configure(p, 'ssr', BUILD) as Shaped).build.rolldownOptions.output.codeSplitting
			.groups as { name: unknown; debugName?: string }[];
		expect(groups.filter((g) => typeof g.name === 'function' && !g.debugName)).toEqual([]);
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
		chunks.graph([entry, ...imports], info);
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
		chunks.graph(Object.keys(info), (id) => info[id] ?? null);
		expect(chunks.shared(`${root}/src/util.js`)).toBe(true);
		expect(chunks.shared(`${root}/src/A.svelte`)).toBe(false);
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
		chunks.graph(Object.keys(code), (id) => ({
			isEntry: id.includes('+page'),
			importedIds: [],
			code: code[id] ?? null
		}));
		const line = chunks.beside();
		expect(line).toContain('https://ogygiajs.dev/e/jumpstart_file_beside');
		expect(line).toContain('3 bundled packages');
		expect(line).toContain(': @s/cjs, plus, reads');
		chunks.graph(['/x/node_modules/kit/server.js'], () => ({
			isEntry: true,
			importedIds: [],
			code: code['/x/node_modules/kit/server.js']!
		}));
		expect(chunks.beside(), 'its own location alone reads nothing').toBeNull();
	});
});
