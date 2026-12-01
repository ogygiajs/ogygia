import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAst, type ParserOptions } from 'rolldown/parseAst';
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

type OutputHook = (
	this: { environment: { name: string } },
	options: { strictExecutionOrder?: boolean }
) => { strictExecutionOrder?: boolean } | null;
/** The output options the environment `name` of a build of `p` writes with, from `configured`. */
const output = (p: Plugin, name: string, configured: { strictExecutionOrder?: boolean } = {}) =>
	(p.outputOptions as unknown as OutputHook).call({ environment: { name } }, configured) ??
	configured;

/** The lines a build of `p` on Rolldown `rolldown` warns, from its hooks as Vite calls them. */
function warned(p: Plugin, rolldown: string): string[] {
	const lines: string[] = [];
	const logger = { info: () => {}, warn: (line: string) => lines.push(line) };
	const hook = <T>(h: unknown) => h as (this: T, ...args: unknown[]) => unknown;
	hook(p.configResolved).call(null, { root: app_root(), logger });
	configure(p, 'ssr', BUILD, rolldown);
	output(p, 'ssr');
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
		expect(output(p, 'ssr').strictExecutionOrder).toBe(true);
		expect(output(p, 'client')).toEqual({});
		expect(
			ssr.build.rolldownOptions.output.codeSplitting.groups.map((g) => [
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
			configure(p, 'ssr', BUILD, rolldown);
			return output(p, 'ssr').strictExecutionOrder === true;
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

	it('on a Vite that gives no Rolldown version, says so and how to update, never "Rolldown undefined"', () => {
		const p = new ServerChunks(new Options()).plugin();
		const lines: string[] = [];
		const logger = { info: () => {}, warn: (line: string) => lines.push(line) };
		(p.configResolved as (c: object) => void)({ root: app_root(), logger });
		(p.configEnvironment as unknown as Hook).call({ meta: {} } as never, 'ssr', {}, BUILD);
		output(p, 'ssr');
		const environment = { name: 'ssr', config: { resolve: { external: [] } } };
		(p.generateBundle as (this: object, o: object, b: object) => void).call(
			{ environment },
			{},
			{}
		);
		expect(lines).toHaveLength(1);
		expect(lines).toEqual([expect.stringContaining('a Rolldown that does not give its version')]);
		expect(lines[0]).toContain('update Rolldown to 1.3.3 or later');
		expect(lines[0]).not.toMatch(/Rolldown (undefined|\s)/);
	});

	it('keeps the strictExecutionOrder the Vite config sets, on or off', () => {
		for (const configured of [true, false]) {
			const p = new ServerChunks(new Options()).plugin();
			configure(p, 'ssr', BUILD, configured ? '1.2.16' : '1.3.4');
			expect(output(p, 'ssr', { strictExecutionOrder: configured })).toEqual({
				strictExecutionOrder: configured
			});
		}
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
		chunks.graph([entry, ...imports], info, parseAst);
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
		chunks.graph(Object.keys(info), (id) => info[id] ?? null, parseAst);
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
		const parsed: string[] = [];
		const parse = (source: string, options?: ParserOptions) => {
			parsed.push(source);
			return parseAst(source, options);
		};
		chunks.graph(
			Object.keys(code),
			(id) => ({ isEntry: id.includes('+page'), importedIds: [], code: code[id] ?? null }),
			parse
		);
		const line = chunks.beside();
		expect(line).toContain('https://ogygiajs.dev/e/jumpstart_file_beside');
		expect(line).toContain('3 bundled packages');
		expect(line).toContain(': @s/cjs, plus, reads');
		expect(parsed, "the app's own code is never read").not.toContain(
			code[`${root}/src/routes/+page.svelte`]
		);
		chunks.graph(
			['/x/node_modules/kit/server.js'],
			() => ({ isEntry: true, importedIds: [], code: code['/x/node_modules/kit/server.js']! }),
			parseAst
		);
		expect(chunks.beside(), 'its own location alone reads nothing').toBeNull();
	});

	it('names a package for each common shape of a read beside its own module, after a regular expression too, and not for a package read by name, a read inside a comment or a name another function binds', () => {
		const root = app_root();
		const chunks = new ServerChunks(new Options());
		chunks.root(root);
		const named = (code: string) => {
			chunks.graph(
				['/x/node_modules/pkg/index.js'],
				() => ({ isEntry: false, importedIds: [], code }),
				parseAst
			);
			return chunks.beside()?.includes(': pkg') ?? false;
		};
		const reads: Record<string, string> = {
			'its folder in a variable, then joined': dedent`
				const here = dirname(fileURLToPath(import.meta.url));
				export const data = readFileSync(join(here, 'data.json'), 'utf8');
			`,
			'its folder in a variable, minified': `const e=n.dirname(t.fileURLToPath(import.meta.url));r.readFileSync(n.resolve(e,"x.bin"));`,
			'a __dirname of its own, then joined': dedent`
				const __dirname = path.dirname(fileURLToPath(import.meta.url));
				fs.readFileSync(path.join(__dirname, 'message.txt'));
			`,
			'its folder from new URL, in a variable': `const dir = fileURLToPath(new URL('.', import.meta.url));\nreaddirSync(dir + '/templates');`,
			'createRequire called at once on a relative path': `const pkg = createRequire(import.meta.url)('./package.json');`,
			'a require from createRequire, on a relative path': dedent`
				const require = createRequire(import.meta.url);
				const pkg = require('../package.json');
			`,
			'import.meta.resolve of a relative path': `const p = import.meta.resolve('./data.json');`,
			'new URL of a name in a variable': `const u = new URL(file, import.meta.url);`,
			'new URL of a template': 'const u = new URL(`./${name}.wasm`, import.meta.url);',
			'join(__dirname, a name in a variable)': `fs.readFileSync(path.join(__dirname, name));`,
			'a template that starts with __dirname': 'const f = `${__dirname}/x.node`;',
			'after a string that holds a comment marker': `const s = "http://a//b /*"; const u = new URL('./x', import.meta.url);`,
			'after a regular expression with two slashes, minified on one line': String.raw`const r=/^https?:\/\//;const u=new URL("./a.wasm",import.meta.url);`,
			'after a regular expression whose class holds a comment marker': `const r=/[/*]/;const u=new URL("./a.wasm",import.meta.url);`,
			'its folder joined where it is found': `readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'x.json'));`,
			'its folder in the second of two declarations': dedent`
				const a = 1, here = dirname(fileURLToPath(import.meta.url));
				readFileSync(join(here, 'x.json'));
			`
		};
		for (const [shape, code] of Object.entries(reads)) expect(named(code), shape).toBe(true);
		const quiet: Record<string, string> = {
			'createRequire for a package by name': dedent`
				const require = createRequire(import.meta.url);
				const x = require('some-pkg');
			`,
			'new URL of an absolute address': `const u = new URL('https://example.com/x', import.meta.url);`,
			'import.meta.resolve of a package by name': `const p = import.meta.resolve('some-pkg');`,
			'its own folder, never joined': 'export const SRC_ROOT = import.meta.dirname;',
			'a line comment': `// see new URL('./worker.js', import.meta.url)\nexport const a = 1;`,
			'a block comment': `/* path.join(__dirname, 'x.json') */\nexport const a = 1;`,
			'a short name for its folder in one function, a parameter of that name joined in another': `function f(){const e=n.dirname(t.fileURLToPath(import.meta.url));return e}function g(e){return n.join(e,"x")}`,
			'a short name for its folder in one function, a parameter of that name in a template in another':
				'function f(){const e=n.dirname(t.fileURLToPath(import.meta.url));return e}function g(e){return `${e}/x`}',
			'a regular expression that looks like a comment, then a package by name': `const r=/[/*]/;const x=import.meta.resolve("some-pkg");`
		};
		for (const [shape, code] of Object.entries(quiet)) expect(named(code), shape).toBe(false);
	});
});
