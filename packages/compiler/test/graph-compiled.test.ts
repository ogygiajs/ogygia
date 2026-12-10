// vite/graph-compiled.ts: a module whose source is the whole bundle's answer (the server's feature
// word) loads only once the bundler has compiled every other module of it (#2165).
import { afterAll, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rolldown, type Plugin } from 'rolldown';
import { dedent } from '@ogygia/core/contract';
import { clock } from '@ogygia/machine';
import { BuildWaits } from '../src/build-waits.ts';
import { graph_compiled, type CompiledGraph } from '../src/vite/graph-compiled.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-graph-compiled-')));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function write(files: Record<string, string>): void {
	for (const [name, source] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		fs.writeFileSync(path.join(dir, name), `${source}\n`);
	}
}

const WAITING: ReadonlySet<string> = new Set(['\0virtual:word', '\0virtual:other']);
const WORD_RE = /"compiled before word: ([^"]*)"/;

/** A plugin whose two waiting modules each answer with the modules compiled before they loaded. */
function answers(): Plugin {
	const compiled = new Set<string>();
	return {
		name: 'answers',
		resolveId(source) {
			return source.startsWith('virtual:') ? `\0${source}` : null;
		},
		async load(id) {
			if (!WAITING.has(id)) return null;
			await graph_compiled(this, (m) => WAITING.has(m));
			const seen = [...compiled].sort().join(',');
			return `export const word = "compiled before ${id.slice(9)}: ${seen}";\n`;
		},
		transform(_code, id) {
			if (id.startsWith(dir)) compiled.add(path.relative(dir, id));
			return null;
		}
	};
}

test('a waiting module loads after every other module has compiled: a dynamic import, its own imports, and an external among them (#2165)', async () => {
	write({
		'main.js': dedent`
			import { word } from 'virtual:word';
			import { a } from './a.js';
			import { sep } from 'node:path';
			console.log(word, a, sep);
			export const late = () => import('./late/one.js');
		`,
		'a.js': dedent`
			import { word } from 'virtual:other';
			export const a = word;
		`,
		'late/one.js': dedent`
			import { two } from './two.js';
			export const one = two;
		`,
		'late/two.js': dedent`
			import { readFileSync } from 'node:fs';
			export const two = readFileSync;
		`
	});
	const bundle = await rolldown({
		input: path.join(dir, 'main.js'),
		external: ['node:path', 'node:fs'],
		plugins: [answers()]
	});
	const { output } = await bundle.generate({ format: 'es' });
	await bundle.close();
	const code = output.map((c) => ('code' in c ? c.code : '')).join('\n');
	expect(WORD_RE.exec(code)?.[1]).toBe(['a.js', 'late/one.js', 'late/two.js', 'main.js'].join(','));
}, 20_000);

test('a waiting module waits for the imports of a module the bundler has parsed but whose imports it has not yet started (#2192: on CI the feature word read only main.js)', async () => {
	write({
		'main.js': dedent`
			import { a } from './a.js';
			console.log(a);
		`,
		'a.js': dedent`
			import { b } from './b.js';
			export const a = b;
		`,
		'b.js': 'export const b = 1;'
	});
	const main = path.join(dir, 'main.js');
	const parsed = Promise.withResolvers<void>();
	const compiled = new Set<string>();
	const bundle = await rolldown({
		input: { main, word: 'virtual:word' },
		plugins: [
			{
				name: 'answers',
				resolveId(source) {
					return source === 'virtual:word' ? '\0virtual:word' : null;
				},
				async load(id) {
					if (id !== '\0virtual:word') return null;
					await parsed.promise;
					await graph_compiled(this, (m) => m === id);
					return `export const word = "compiled before word: ${[...compiled].sort().join(',')}";\n`;
				},
				transform(_code, id) {
					if (id.startsWith(dir)) compiled.add(path.relative(dir, id));
					return null;
				},
				async moduleParsed(info) {
					if (info.id !== main) return;
					parsed.resolve();
					await new Promise((settle) => setTimeout(settle, 100));
				}
			}
		]
	});
	const { output } = await bundle.generate({ format: 'es' });
	await bundle.close();
	const code = output.map((c) => ('code' in c ? c.code : '')).join('\n');
	expect(WORD_RE.exec(code)?.[1]).toBe(['a.js', 'b.js', 'main.js'].join(','));
}, 20_000);

interface Held {
	files: Record<string, string>;
	resolveId?: (source: string, importer: string | undefined) => ResolveIdResult;
	/** ms the waiting module waits after `main.js` is parsed, before it waits for the graph */
	after?: number;
	quiet?: number;
	main_parsed?: () => void;
	/** the waiting plugin's own resolveId, which its `this.resolve` skips */
	resolve_self?: (source: string) => ResolveIdResult;
	/** another plugin's transform of each module */
	transform?: (ctx: { load(o: { id: string }): Promise<unknown> }, id: string) => Promise<void>;
	/** the build's record of its waits, which the waiting plugin's resolveId answers go through */
	build?: BuildWaits;
}
type ResolveIdResult =
	| string
	| { id: string; external?: boolean; moduleSideEffects?: boolean }
	| null;

/** A build of `{ main, word }` whose word waits for the graph while `main.js` sits in its
 *  `moduleParsed` hook for 100 ms: the bundler has named `main.js`'s imports but not begun them. */
async function held_build(o: Held): Promise<string> {
	write(o.files);
	const main = path.join(dir, 'main.js');
	const parsed = Promise.withResolvers<void>();
	const bundle = await rolldown({
		input: { main, word: 'virtual:word' },
		logLevel: 'silent',
		plugins: [
			{
				name: 'resolver',
				resolveId: (source, importer) => o.resolveId?.(source, importer) ?? null
			},
			{
				name: 'loader',
				async transform(_code, id) {
					await o.transform?.(this, id);
					return null;
				}
			},
			{
				name: 'held',
				resolveId(source) {
					if (source === 'virtual:word') return '\0virtual:word';
					const answer = o.resolve_self?.(source) ?? null;
					o.build?.answered(answer);
					return answer;
				},
				async load(id) {
					if (id !== '\0virtual:word') return null;
					await parsed.promise;
					if (o.after) await new Promise((settle) => setTimeout(settle, o.after));
					const limits = o.quiet === undefined ? undefined : { quiet: o.quiet, patience: o.quiet };
					await graph_compiled(this, (m) => m === id, limits, o.build);
					return 'export const word = 1;\n';
				},
				async moduleParsed(info) {
					if (info.id !== main) return;
					parsed.resolve();
					o.main_parsed?.();
					await new Promise((settle) => setTimeout(settle, 100));
				}
			}
		]
	});
	try {
		const { output } = await bundle.generate({ format: 'es' });
		return output.map((c) => ('code' in c ? c.code : '')).join('\n');
	} finally {
		await bundle.close();
	}
}

test('a waiting module starts no import\'s load itself: an import resolveId marks side-effect free, and a package whose package.json says "sideEffects": false, stay tree-shaken', async () => {
	const code = await held_build({
		files: {
			'main.js': dedent`
				import { a } from './a.js';
				import 'pkg';
				import { c } from './c.js';
				console.log('MAIN_SIDE');
			`,
			'a.js': "console.log('A_SIDE');\nexport const a = 1;",
			'c.js': "console.log('C_SIDE');\nexport const c = 1;",
			'node_modules/pkg/package.json': JSON.stringify({
				name: 'pkg',
				sideEffects: false,
				main: 'index.js'
			}),
			'node_modules/pkg/index.js': "console.log('PKG_SIDE');\nexport const p = 1;"
		},
		resolveId: (source) =>
			source === './a.js' ? { id: path.join(dir, 'a.js'), moduleSideEffects: false } : null
	});
	expect(['MAIN_SIDE', 'A_SIDE', 'PKG_SIDE', 'C_SIDE'].filter((s) => code.includes(s))).toEqual([
		'MAIN_SIDE',
		'C_SIDE'
	]);
}, 20_000);

const ext_main = {
	'main.js': dedent`
		import { x } from 'ext-thing';
		console.log(x);
	`
};
const ext_only_with_importer = (source: string, importer: string | undefined): ResolveIdResult =>
	source === 'ext-thing' && importer ? { id: 'ext-thing', external: true } : null;

test('a waiting module builds with an external that resolveId marks only for an importer, while the bundler has named it but not listed it', async () => {
	const code = await held_build({ files: ext_main, resolveId: ext_only_with_importer });
	expect(code).toContain('from "ext-thing"');
}, 20_000);

test('a waiting module builds with an external that resolveId marks only for an importer, once the bundler has listed it (#2167 re-resolved it with no importer and waited forever)', async () => {
	const code = await held_build({ files: ext_main, resolveId: ext_only_with_importer, after: 300 });
	expect(code).toContain('from "ext-thing"');
}, 20_000);

test('a waiting module settles when an importer fails in moduleParsed, so the build reports that failure', async () => {
	const build = held_build({
		files: {
			'main.js': dedent`
				import { a } from './a.js';
				console.log(a);
			`,
			'a.js': 'export const a = 1;'
		},
		quiet: 500,
		main_parsed: () => {
			throw new Error('main.js failed in moduleParsed');
		}
	});
	await expect(build).rejects.toThrow('main.js failed in moduleParsed');
}, 20_000);

/** The lines `run` warns with, the console kept quiet. */
async function warned(run: () => Promise<unknown>): Promise<string[]> {
	const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		await run();
		return spy.mock.calls.map((call) => String(call[0]));
	} finally {
		spy.mockRestore();
	}
}

test('a waiting module that gives up on a module the bundler never begins says so with a code that names it', async () => {
	const lines = await warned(() =>
		held_build({
			files: {
				'main.js': dedent`
					import { a } from './a.js';
					console.log(a);
				`,
				'a.js': 'export const a = 1;'
			},
			quiet: 300,
			main_parsed: () => {
				throw new Error('main.js failed in moduleParsed');
			}
		}).catch(() => {})
	);
	expect(lines.filter((l) => l.includes('server_wait_gave_up'))).toEqual([
		expect.stringContaining('a.js')
	]);
}, 20_000);

test('a waiting module that another plugin loads from its own transform ends the build with a coded warning that names the module, instead of waiting forever (#2366)', async () => {
	let code = '';
	const lines = await warned(async () => {
		code = await held_build({
			files: {
				'main.js': dedent`
					import { a } from './a.js';
					console.log(a);
				`,
				'a.js': 'export const a = 1;'
			},
			quiet: 300,
			transform: async (ctx, id) => {
				if (id.endsWith('a.js')) await ctx.load({ id: '\0virtual:word' });
			}
		});
	});
	expect(code).toContain('const word = 1');
	expect(lines.filter((l) => l.includes('server_wait_gave_up'))).toEqual([
		expect.stringContaining('a.js')
	]);
}, 20_000);

test('a module a wait gives up on is named from the app root, not by its absolute path', async () => {
	const lines = await warned(() =>
		held_build({
			files: {
				'main.js': dedent`
					import { a } from './a.js';
					console.log(a);
				`,
				'a.js': 'export const a = 1;'
			},
			quiet: 300,
			build: new BuildWaits((abs) => path.relative(dir, abs)),
			transform: async (ctx, id) => {
				if (id.endsWith('a.js')) await ctx.load({ id: '\0virtual:word' });
			}
		})
	);
	const gave_up = lines.filter((l) => l.includes('server_wait_gave_up'));
	expect(gave_up).toEqual([expect.stringContaining('a.js')]);
	expect(gave_up[0]).not.toContain(dir);
}, 20_000);

test("an external the waiting plugin's resolveId answers without recording it, which the wait's resolve skips, is bounded by the limit and ends the build with a coded warning", async () => {
	let code = '';
	const lines = await warned(async () => {
		code = await held_build({
			files: ext_main,
			quiet: 300,
			after: 300,
			resolve_self: (source) =>
				source === 'ext-thing' ? { id: 'ext-thing', external: true } : null
		});
	});
	expect(code).toContain('from "ext-thing"');
	expect(lines.filter((l) => l.includes('server_wait_gave_up'))).toEqual([
		expect.stringContaining('ext-thing')
	]);
}, 20_000);

test("an external the waiting plugin's resolveId answers through the build's record stops the build at once with server_wait_own_external", async () => {
	const started = performance.now();
	await expect(
		held_build({
			files: ext_main,
			quiet: 5_000,
			after: 300,
			build: new BuildWaits(),
			resolve_self: (source) =>
				source === 'ext-thing' ? { id: 'ext-thing', external: true } : null
		})
	).rejects.toThrow('server_wait_own_external');
	// oxlint-disable-next-line ogygia/no-wall-clock-budget -- an older cap with a wide margin, to be replaced by counted work (#2765)
	expect(performance.now() - started).toBeLessThan(3_000);
}, 20_000);

test('a module the wait gave up on is walked once the bundler begins it, not left out for good', async () => {
	type Info = NonNullable<ReturnType<CompiledGraph['getModuleInfo']>>;
	const infos = new Map<string, Info>([
		['main', { code: 'main', importedIds: ['a'], dynamicallyImportedIds: [] }]
	]);
	const loaded: string[] = [];
	const graph: CompiledGraph = {
		getModuleIds: () => [...infos.keys()],
		getModuleInfo: (id) => infos.get(id) ?? null,
		resolve: async () => null,
		load: async ({ id }) => {
			loaded.push(id);
			infos.set(id, { code: id, importedIds: [], dynamicallyImportedIds: [] });
		}
	};
	const spy = vi.spyOn(console, 'warn').mockImplementation(() => {
		infos.set('a', { code: null, importedIds: [], dynamicallyImportedIds: [] });
	});
	try {
		await graph_compiled(graph, () => false, { quiet: 100, patience: 100 });
	} finally {
		spy.mockRestore();
	}
	expect(loaded).toEqual(['a']);
}, 20_000);

type FakeInfo = NonNullable<ReturnType<CompiledGraph['getModuleInfo']>>;
const fake_info = (code: string | null, imports: readonly string[] = []): FakeInfo => ({
	code,
	importedIds: imports,
	dynamicallyImportedIds: []
});

/** A bundler graph the test drives: `infos` is what it has begun, `load` what each load does. */
function fake_graph(
	infos: Map<string, FakeInfo>,
	load: (id: string) => Promise<void>
): CompiledGraph & { loaded: string[] } {
	const loaded: string[] = [];
	return {
		loaded,
		getModuleIds: () => [...infos.keys()],
		getModuleInfo: (id) => infos.get(id) ?? null,
		resolve: async () => null,
		load: async ({ id }) => {
			loaded.push(id);
			await load(id);
		}
	};
}

const pause = (ms: number) => new Promise((settle) => setTimeout(settle, ms));

test('a module the bundler is still loading is waited for past the short limit, and its imports walked, with one line saying the wait is still waiting', async () => {
	const infos = new Map([
		['main', fake_info('main', ['a'])],
		['a', fake_info(null)]
	]);
	const graph = fake_graph(infos, async (id) => {
		if (id === 'a') {
			await pause(300);
			infos.set('b', fake_info(null));
			infos.set('a', fake_info('a', ['b']));
		} else infos.set(id, fake_info(id));
	});
	const lines = await warned(() =>
		graph_compiled(graph, () => false, { quiet: 100, patience: 5_000 })
	);
	expect(graph.loaded).toEqual(['a', 'b']);
	expect(lines.filter((l) => l.includes('server_wait_gave_up'))).toEqual([]);
	expect(lines.filter((l) => l.includes('server_wait_slow'))).toEqual([
		expect.stringContaining('a')
	]);
}, 20_000);

test('a load that never settles (each side waiting on the other) still ends, at the long limit, with server_wait_gave_up naming it', async () => {
	const infos = new Map([
		['main', fake_info('main', ['a'])],
		['a', fake_info(null)]
	]);
	const graph = fake_graph(infos, () => new Promise<void>(() => {}));
	const started = performance.now();
	const lines = await warned(() =>
		graph_compiled(graph, () => false, { quiet: 50, patience: 400 })
	);
	expect(performance.now() - started).toBeGreaterThanOrEqual(390);
	expect(lines.filter((l) => l.includes('server_wait_gave_up'))).toEqual([
		expect.stringContaining('a')
	]);
}, 20_000);

test('a module the bundler begins at the moment the wait would give up is walked, not named as given up', async () => {
	const infos = new Map([['main', fake_info('main', ['a'])]]);
	const graph = fake_graph(infos, async (id) => {
		infos.set(id, fake_info(id));
	});
	let now = 0;
	const mono = vi.spyOn(clock, 'mono').mockImplementation(() => now);
	const run = warned(() => graph_compiled(graph, () => false, { quiet: 1_000, patience: 5_000 }));
	await pause(60);
	now = 1_000;
	infos.set('a', fake_info(null));
	const lines = await run.finally(() => mono.mockRestore());
	expect(graph.loaded).toEqual(['a']);
	expect(lines.filter((l) => l.includes('server_wait_gave_up'))).toEqual([]);
}, 20_000);

test('the waits of one build name a module they gave up on once, however many of them meet it', async () => {
	const infos = new Map([['main', fake_info('main', ['a'])]]);
	const graph = fake_graph(infos, async () => {});
	const build = new BuildWaits();
	const limits = { quiet: 50, patience: 50 };
	const lines = await warned(async () => {
		await graph_compiled(graph, () => false, limits, build);
		await graph_compiled(graph, () => false, limits, build);
		await graph_compiled(graph, () => false, limits, build);
	});
	expect(lines.filter((l) => l.includes('server_wait_gave_up'))).toEqual([
		expect.stringContaining('a')
	]);
}, 20_000);

test('a wait shorter than a second says its length in ms, not "0 s"', async () => {
	const infos = new Map([['main', fake_info('main', ['a'])]]);
	const lines = await warned(() =>
		graph_compiled(
			fake_graph(infos, async () => {}),
			() => false,
			{ quiet: 50, patience: 50 }
		)
	);
	expect(lines.filter((l) => l.includes('server_wait_gave_up'))).toEqual([
		expect.stringMatching(/waited \d+ ms/)
	]);
}, 20_000);

test("a module ogygia's own resolveId marked external stops the wait at once with server_wait_own_external", async () => {
	const infos = new Map([
		['main', fake_info('main', ['a'])],
		['a', fake_info(null)]
	]);
	const graph = fake_graph(infos, () => new Promise<void>(() => {}));
	const build = new BuildWaits();
	build.answered({ id: 'a', external: true });
	const started = performance.now();
	await expect(
		graph_compiled(graph, () => false, { quiet: 5_000, patience: 5_000 }, build)
	).rejects.toThrow('server_wait_own_external');
	// oxlint-disable-next-line ogygia/no-wall-clock-budget -- an older cap with a wide margin, to be replaced by counted work (#2765)
	expect(performance.now() - started).toBeLessThan(1_000);
}, 20_000);
