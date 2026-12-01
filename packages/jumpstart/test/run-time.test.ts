import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { VERSION, rolldown, type OutputOptions, type Plugin } from 'rolldown';
import type { ConfigEnv } from 'vite';
import { dedent } from '@ogygia/core/plugin/utils';
import { Options } from '../src/options.ts';
import { ServerChunks } from '../src/server-chunks.ts';

/** A toy server build: `files` by path under the app root (packages under `node_modules`), the
 *  inputs by name (`index` is the server entry), and the packages bundled even without jumpstart,
 *  as Kit bundles a Svelte library. */
interface Toy {
	files: Record<string, string>;
	inputs: Record<string, string>;
	bundled?: readonly string[];
}

const BARE_RE = /^[^./\0]/;
const VIRTUAL_PREFIX = 'virtual:';
const BUILD: ConfigEnv = { command: 'build', mode: 'production' };

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function write(toy: Toy): string {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jumpstart-run-time-')));
	roots.push(root);
	fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
	for (const [file, code] of Object.entries(toy.files)) {
		fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
		fs.writeFileSync(path.join(root, file), code);
		const pkg = /^node_modules\/([^/]+)\//.exec(file);
		if (pkg && !(`node_modules/${pkg[1]}/package.json` in toy.files))
			fs.writeFileSync(
				path.join(root, 'node_modules', pkg[1]!, 'package.json'),
				JSON.stringify({ name: pkg[1], type: 'module', main: 'index.js' })
			);
	}
	return root;
}

/** Resolves `virtual:<name>` to `\0virtual:<name>`, whose code logs its name. */
const virtual: Plugin = {
	name: 'virtual',
	resolveId: (id) => (id.startsWith(VIRTUAL_PREFIX) ? `\0${id}` : null),
	load: (id) =>
		id.startsWith(`\0${VIRTUAL_PREFIX}`)
			? `(globalThis.ran ??= []).push(${JSON.stringify(id.slice(1))});`
			: null
};

/** What a toy build wrote, and the lines it warned. */
interface Built {
	out: string;
	warned: string[];
}

type Hook = (this: unknown, ...args: unknown[]) => unknown;
/** A plugin hook as a function (a hook object's handler), or one that does nothing for a hook the
 *  plugin does not have. */
const hook = (h: unknown): Hook => {
	if (typeof h === 'function') return h as Hook;
	if (typeof h === 'object' && h !== null) return (h as { handler: Hook }).handler;
	return () => undefined;
};

/** Builds `toy` as Kit would without jumpstart (dependencies imported from `node_modules`, the
 *  bundler's own chunks) or with it, through the plugin's own hooks as Vite calls them: by `vite
 *  build`, whose builder runs the plugin's `buildApp`, or (`app: false`) by Vite's `build()`, which
 *  does not. */
async function build(root: string, toy: Toy, jumpstart: boolean, app = true): Promise<Built> {
	const out = path.join(root, jumpstart ? 'on' : 'off');
	const input = Object.fromEntries(
		Object.entries(toy.inputs).map(([name, file]) => [name, path.join(root, file)])
	);
	const output: OutputOptions = {
		dir: out,
		format: 'esm',
		entryFileNames: '[name].js',
		chunkFileNames: 'chunks/[name].js'
	};
	if (!jumpstart) {
		const bundled = new Set(toy.bundled ?? []);
		const external = (id: string) =>
			BARE_RE.test(id) && !id.startsWith(VIRTUAL_PREFIX) && !bundled.has(id);
		const b = await rolldown({
			input,
			external,
			plugins: [virtual],
			logLevel: 'silent'
		});
		await b.write(output);
		await b.close();
		return { out, warned: [] };
	}
	const p = new ServerChunks(new Options()).plugin();
	const warned: string[] = [];
	const meta = { rolldownVersion: VERSION };
	hook(p.configResolved).call(null, {
		root,
		logger: { info: () => {}, warn: (l: string) => warned.push(l) }
	});
	const env = hook(p.configEnvironment).call({ meta }, 'ssr', {}, BUILD) as {
		build: { rolldownOptions: { output: OutputOptions } };
	};
	const ssr = { name: 'ssr', config: { resolve: { external: [] } } };
	const forward: Plugin = {
		name: 'jumpstart',
		outputOptions(options) {
			return hook(p.outputOptions).call(
				{ environment: ssr, meta },
				options
			) as OutputOptions | null;
		},
		buildStart() {
			hook(p.buildStart).call({ environment: ssr });
		},
		buildEnd() {
			const context = {
				environment: ssr,
				getModuleIds: () => this.getModuleIds(),
				getModuleInfo: (id: string) => this.getModuleInfo(id),
				parse: (code: string, options: { sourceType: 'module' }) => this.parse(code, options)
			};
			hook(p.buildEnd).call(context);
		},
		generateBundle(o, bundle) {
			const parse = (code: string, options: { sourceType: 'module' }) => this.parse(code, options);
			const context = { environment: ssr, parse };
			hook(p.generateBundle).call(context, o, bundle);
		}
	};
	const builder = {
		environments: { ssr },
		build: async (_environment: typeof ssr) => {
			const b = await rolldown({ input, plugins: [virtual, forward], logLevel: 'silent' });
			try {
				await b.write({ ...output, ...env.build.rolldownOptions.output });
			} finally {
				await b.close();
			}
		}
	};
	if (app) await hook(p.buildApp).call({}, builder);
	await builder.build(ssr);
	return { out, warned };
}

/** In a fresh process, imports each of `steps` (output files) in turn: after each, the modules that
 *  ran, in order. */
function ran(out: string, steps: readonly string[]): string[] {
	const script = `
		const ran = (globalThis.ran ??= []);
		const log = [];
		for (const step of ${JSON.stringify(steps)}) {
			await import(${JSON.stringify(pathToFileURL(out).href)} + '/' + step);
			log.push(step + ': ' + ran.splice(0).join(', '));
		}
		console.log(JSON.stringify(log));
	`;
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
		encoding: 'utf8',
		env: { ...process.env, NODE_OPTIONS: undefined }
	});
	if (child.status !== 0) throw new Error(child.stderr);
	return JSON.parse(child.stdout.trim()) as string[];
}

/** The toy run without jumpstart and with it, step by step. */
async function twin(toy: Toy, steps: readonly string[]): Promise<[string[], string[]]> {
	const root = write(toy);
	const off = ran((await build(root, toy, false)).out, steps);
	const on = ran((await build(root, toy, true)).out, steps);
	return [off, on];
}

const log = (name: string, extra = '') =>
	`(globalThis.ran ??= []).push(${JSON.stringify(name)}${extra});\n`;

/** A server whose load imports a barrel (`lib/index.js`) that re-exports a module awaiting at its
 *  top level (`db.js`) and one importing the barrel back (`auth.js`). */
const AWAIT_CYCLE: Toy = {
	files: {
		'src/index.js': `import 'kit';\n${log('index')}`,
		'src/load.js': dedent`
			import { user } from './lib/index.js';
			${log('load')}
			export const who = user;
		`,
		'src/lib/index.js': dedent`
			export * from './db.js';
			export * from './auth.js';
		`,
		'src/lib/db.js': dedent`
			await new Promise((r) => setTimeout(r, 5));
			${log('db')}
			export const db = 'db';
		`,
		'src/lib/auth.js': dedent`
			import { db } from './index.js';
			${log('auth')}
			export const user = () => db;
		`,
		'node_modules/kit/index.js': log('kit')
	},
	inputs: { index: 'src/index.js', load: 'src/load.js' }
};

describe('when a module runs, with jumpstart and without', () => {
	it('a dependency one route imports before a dependency several routes share still runs first', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/p.js': `import 'polyfill'; import 'lib-y';\n${log('p')}`,
					'src/q.js': `import 'lib-y';\n${log('q')}`,
					'node_modules/kit/index.js': log('kit'),
					'node_modules/polyfill/index.js': `globalThis.POLY = 'yes';\n${log('polyfill')}`,
					'node_modules/lib-y/index.js': log('lib-y', " + ' POLY=' + globalThis.POLY")
				},
				inputs: { index: 'src/index.js', p: 'src/p.js', q: 'src/q.js' }
			},
			['index.js', 'p.js', 'q.js']
		);
		expect(off).toEqual(['index.js: kit, index', 'p.js: polyfill, lib-y POLY=yes, p', 'q.js: q']);
		expect(on).toEqual(off);
	});

	it('a route that imports only a virtual module a dependency also imports never runs that dependency', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/u.js': `import 'x-lib';\n${log('u')}`,
					'src/v.js': `import 'x-lib';\n${log('v')}`,
					'src/w.js': `import 'virtual:env';\n${log('w')}`,
					'node_modules/kit/index.js': log('kit'),
					'node_modules/x-lib/index.js': `import 'virtual:env';\n${log('x-lib')}`
				},
				inputs: {
					index: 'src/index.js',
					u: 'src/u.js',
					v: 'src/v.js',
					w: 'src/w.js'
				},
				bundled: ['x-lib']
			},
			['index.js', 'w.js', 'u.js', 'v.js']
		);
		expect(off).toEqual([
			'index.js: kit, index',
			'w.js: virtual:env, w',
			'u.js: x-lib, u',
			'v.js: v'
		]);
		expect(on).toEqual(off);
	});

	it('a page runs a dependency and its own imports before the next dependency it lists, when other pages share them in other sets', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/p.js': `import 'a-lib'; import 'b-lib';\n${log('p')}`,
					'src/q.js': `import 'b-lib'; import 'c-lib';\n${log('q')}`,
					'node_modules/kit/index.js': log('kit'),
					'node_modules/a-lib/index.js': dedent`
						import 'c-lib';
						globalThis.A = 1;
						${log('a-lib')}
					`,
					'node_modules/b-lib/index.js': log('b-lib', " + ' A=' + globalThis.A"),
					'node_modules/c-lib/index.js': log('c-lib')
				},
				inputs: { index: 'src/index.js', p: 'src/p.js', q: 'src/q.js' }
			},
			['index.js', 'p.js', 'q.js']
		);
		expect(off).toEqual(['index.js: kit, index', 'p.js: c-lib, a-lib, b-lib A=1, p', 'q.js: q']);
		expect(on).toEqual(off);
	});

	it('a dependency runs its own imports in its order: a polyfill it lists first runs before a library other pages share', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/p.js': `import 'pkg';\n${log('p')}`,
					'src/q.js': `import 'lib-y';\n${log('q')}`,
					'node_modules/kit/index.js': log('kit'),
					'node_modules/pkg/index.js': `import 'polyfill'; import 'lib-y';\n${log('pkg')}`,
					'node_modules/polyfill/index.js': `globalThis.POLY = 'yes';\n${log('polyfill')}`,
					'node_modules/lib-y/index.js': log('lib-y', " + ' POLY=' + globalThis.POLY")
				},
				inputs: { index: 'src/index.js', p: 'src/p.js', q: 'src/q.js' }
			},
			['index.js', 'p.js', 'q.js']
		);
		expect(off).toEqual([
			'index.js: kit, index',
			'p.js: polyfill, lib-y POLY=yes, pkg, p',
			'q.js: q'
		]);
		expect(on).toEqual(off);
	});

	it('two dependencies that import each other run in the order of the side a page enters from', async () => {
		const toy = {
			files: {
				'src/index.js': `import 'kit';\n${log('index')}`,
				'src/p.js': `import 'cy-a';\n${log('p')}`,
				'src/q.js': `import 'cy-b';\n${log('q')}`,
				'node_modules/kit/index.js': log('kit'),
				'node_modules/cy-a/index.js': `import 'cy-b';\n${log('cy-a')}`,
				'node_modules/cy-b/index.js': `import 'cy-a';\n${log('cy-b')}`
			},
			inputs: { index: 'src/index.js', p: 'src/p.js', q: 'src/q.js' }
		};
		const [off_p, on_p] = await twin(toy, ['index.js', 'p.js', 'q.js']);
		expect(off_p).toEqual(['index.js: kit, index', 'p.js: cy-b, cy-a, p', 'q.js: q']);
		expect(on_p).toEqual(off_p);
		const [off_q, on_q] = await twin(toy, ['index.js', 'q.js', 'p.js']);
		expect(off_q).toEqual(['index.js: kit, index', 'q.js: cy-a, cy-b, q', 'p.js: p']);
		expect(on_q).toEqual(off_q);
	});

	it('a CommonJS library that a module only re-exports runs when a page needs it, not when another page loads a wrapper that requires it later', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/p.js': `import { v } from 'barrel';\n${log('p', " + ' ' + v")}`,
					'src/r.js': `import f from 'cjs-wrapper';\n${log('r', " + ' ' + typeof f")}`,
					'node_modules/kit/index.js': log('kit'),
					'node_modules/barrel/index.js': `export * from 'cjs-lib';\n`,
					'node_modules/cjs-lib/package.json': '{"name":"cjs-lib","main":"index.js"}',
					'node_modules/cjs-lib/index.js': `${log('cjs-lib')}exports.v = 'V';\n`,
					'node_modules/cjs-wrapper/package.json': '{"name":"cjs-wrapper","main":"index.js"}',
					'node_modules/cjs-wrapper/index.js': `${log('cjs-wrapper')}module.exports = () => require('cjs-lib');\n`
				},
				inputs: { index: 'src/index.js', p: 'src/p.js', r: 'src/r.js' }
			},
			['index.js', 'r.js', 'p.js']
		);
		expect(off).toEqual([
			'index.js: kit, index',
			'r.js: cjs-wrapper, r function',
			'p.js: cjs-lib, p V'
		]);
		expect(on).toEqual(off);
	});

	it('a dependency a dynamically imported module shares with a route runs when the first of them loads, and a dependency of that route alone only with it', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/a.js': `import 'only-a'; import 'x';\n${log('a')}`,
					'src/c.js': `${log('c')}await import('./d.js');\n`,
					'src/d.js': `import 'x';\n${log('d')}`,
					'node_modules/kit/index.js': log('kit'),
					'node_modules/only-a/index.js': log('only-a'),
					'node_modules/x/index.js': log('x')
				},
				inputs: { index: 'src/index.js', a: 'src/a.js', c: 'src/c.js' }
			},
			['index.js', 'c.js', 'a.js']
		);
		expect(off).toEqual(['index.js: kit, index', 'c.js: c, x, d', 'a.js: only-a, a']);
		expect(on).toEqual(off);
	});

	it('a difference: a page runs its own module and a dependency in the order it lists them, in source order, where without jumpstart the dependency, imported from node_modules, runs first', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/p.js': `import './own.js'; import 'dep';\n${log('p')}`,
					'src/own.js': log('own'),
					'node_modules/kit/index.js': log('kit'),
					'node_modules/dep/index.js': log('dep')
				},
				inputs: { index: 'src/index.js', p: 'src/p.js' }
			},
			['index.js', 'p.js']
		);
		expect(off).toEqual(['index.js: kit, index', 'p.js: dep, own, p']);
		expect(on).toEqual(['index.js: kit, index', 'p.js: own, dep, p']);
	});

	it('a difference: a dependency that awaits at its top level holds back the dependencies a page lists after it, which without jumpstart run while it waits', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/p.js': `import 'waits'; import 'after';\n${log('p')}`,
					'node_modules/kit/index.js': log('kit'),
					'node_modules/waits/index.js': `${log('waits: start')}await new Promise((r) => setTimeout(r, 5));\n${log('waits: end')}`,
					'node_modules/after/index.js': log('after')
				},
				inputs: { index: 'src/index.js', p: 'src/p.js' }
			},
			['index.js', 'p.js']
		);
		expect(off).toEqual(['index.js: kit, index', 'p.js: waits: start, after, waits: end, p']);
		expect(on).toEqual(['index.js: kit, index', 'p.js: waits: start, waits: end, after, p']);
	});
});

describe('a top-level await under an import cycle', () => {
	it("Rolldown's strictExecutionOrder still never finishes running it (rolldown/rolldown#9548), so jumpstart cannot turn it on for such a build", async () => {
		const root = write(AWAIT_CYCLE);
		const b = await rolldown({ input: path.join(root, 'src/load.js'), logLevel: 'silent' });
		await b.write({ dir: path.join(root, 'strict'), format: 'esm', strictExecutionOrder: true });
		await b.close();
		expect(() => ran(path.join(root, 'strict'), ['load.js'])).toThrow(
			'Detected unsettled top-level await'
		);
	});

	it('vite build builds the server again without strictExecutionOrder, which then runs as without jumpstart, and says why in one coded line', async () => {
		const root = write(AWAIT_CYCLE);
		const off = ran((await build(root, AWAIT_CYCLE, false)).out, ['index.js', 'load.js']);
		const on = await build(root, AWAIT_CYCLE, true);
		expect(off).toEqual(['index.js: kit, index', 'load.js: db, auth, load']);
		expect(ran(on.out, ['index.js', 'load.js'])).toEqual(off);
		expect(on.warned.filter((l) => l.includes('jumpstart_run_order'))).toEqual([
			expect.stringContaining(
				'src/lib/db.js awaits at its top level under the import cycle src/lib/index.js → src/lib/auth.js → src/lib/index.js'
			)
		]);
	});

	it("keeps strictExecutionOrder when the await sits in a branch the build drops, as SvelteKit's own server runtime has one under its cycles", async () => {
		const toy: Toy = {
			files: {
				...AWAIT_CYCLE.files,
				'src/lib/db.js': dedent`
					import { DEV } from 'esm-env';
					if (DEV) await new Promise((r) => setTimeout(r, 5));
					${log('db')}
					export const db = 'db';
				`,
				'node_modules/esm-env/index.js': 'export const DEV = false;\n',
				'node_modules/lazy/index.js': log('lazy'),
				'src/lazy.js': `import 'lazy';\n${log('lazy page')}`
			},
			inputs: { ...AWAIT_CYCLE.inputs, lazy: 'src/lazy.js' }
		};
		const root = write(toy);
		const off = ran((await build(root, toy, false)).out, ['index.js', 'load.js', 'lazy.js']);
		const on = await build(root, toy, true);
		expect(off).toEqual([
			'index.js: kit, index',
			'load.js: db, auth, load',
			'lazy.js: lazy, lazy page'
		]);
		expect(ran(on.out, ['index.js', 'load.js', 'lazy.js'])).toEqual(off);
		expect(on.warned.filter((l) => l.includes('jumpstart_run_order'))).toEqual([]);
	});

	it("a build Vite's build() starts, which cannot build again, stops with a coded error naming the module and the cycle", async () => {
		const root = write(AWAIT_CYCLE);
		const stopped = await build(root, AWAIT_CYCLE, true, false).then(
			() => '',
			(e: Error) => e.message
		);
		expect(stopped).toContain('https://ogygiajs.dev/e/jumpstart_await_cycle');
		expect(stopped).toContain(
			'src/lib/db.js awaits at its top level under the import cycle src/lib/index.js → src/lib/auth.js → src/lib/index.js'
		);
	});
});
