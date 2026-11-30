import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { rolldown, type OutputOptions, type Plugin } from 'rolldown';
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
		if (pkg)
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

/** Builds `toy` as Kit would without jumpstart (dependencies imported from `node_modules`, the
 *  bundler's own chunks) or with it, and returns the output directory. */
async function build(root: string, toy: Toy, jumpstart: boolean): Promise<string> {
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
		const b = await rolldown({ input, external, plugins: [virtual], logLevel: 'silent' });
		await b.write(output);
		await b.close();
		return out;
	}
	const chunks = new ServerChunks(new Options());
	chunks.root(root);
	const shape: Plugin = {
		name: 'shape',
		buildEnd() {
			chunks.graph(this.getModuleIds(), (id) => this.getModuleInfo(id), input.index ?? null);
		}
	};
	const env = chunks.environment() as {
		build: { rolldownOptions: { output: Pick<OutputOptions, 'codeSplitting'> } };
	};
	const b = await rolldown({ input, plugins: [virtual, shape], logLevel: 'silent' });
	await b.write({ ...output, ...env.build.rolldownOptions.output });
	await b.close();
	return out;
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
	const off = ran(await build(root, toy, false), steps);
	const on = ran(await build(root, toy, true), steps);
	return [off, on];
}

const log = (name: string, extra = '') =>
	`(globalThis.ran ??= []).push(${JSON.stringify(name)}${extra});\n`;

describe('what the deps chunks need from Rolldown', () => {
	it('groups of one priority are built in name order, each taking the imports no group took before it', async () => {
		const root = write({
			files: {
				'src/r.js': `import 'virtual:a';\nimport 'm';\n${log('r')}`,
				'src/s.js': `import 'n';\n${log('s')}`,
				'node_modules/m/index.js': `import 'n';\nimport 'virtual:m';\n${log('m')}`,
				'node_modules/n/index.js': log('n')
			},
			inputs: {}
		});
		const name = (id: string) =>
			id.includes('/node_modules/n/')
				? 'deps-1'
				: id.includes('/node_modules/m/')
					? 'deps-2'
					: null;
		const b = await rolldown({
			input: { r: path.join(root, 'src/r.js'), s: path.join(root, 'src/s.js') },
			plugins: [virtual],
			logLevel: 'silent'
		});
		const { output } = await b.generate({
			format: 'esm',
			chunkFileNames: '[name].js',
			codeSplitting: { groups: [{ name, priority: 3 }] }
		});
		await b.close();
		const modules = Object.fromEntries(
			output.flatMap((c) =>
				c.type === 'chunk'
					? [[c.fileName, c.moduleIds.map((id) => id.replace(root, '').replace('\0', ''))]]
					: []
			)
		);
		expect(modules['deps-1.js'], 'm imports n, and deps-1 is built first').toEqual([
			'/node_modules/n/index.js'
		]);
		expect(modules['deps-2.js'], 'the virtual module only m imports goes with m').toEqual([
			'virtual:m',
			'/node_modules/m/index.js'
		]);
	});
});

describe('when a module runs, with jumpstart and without', () => {
	it('a dependency one route imports before a dependency several routes share still runs first', async () => {
		const [off, on] = await twin(
			{
				files: {
					'src/index.js': `import 'kit';\n${log('index')}`,
					'src/p.js': `import 'polyfill';\nimport 'lib-y';\n${log('p')}`,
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
				inputs: { index: 'src/index.js', u: 'src/u.js', v: 'src/v.js', w: 'src/w.js' },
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
});
