import { describe, expect, it } from 'vitest';
import { rolldown } from 'rolldown';
import { parseAst } from 'rolldown/parseAst';
import { await_cycle, rendered_init } from '../src/await-cycle.ts';

/** `edges` as a graph: each module and the modules it imports statically. */
const graph = (edges: Record<string, string[]>) => new Map(Object.entries(edges));
const among = (ids: string[]) => (id: string) => ids.includes(id);

describe('a top-level await under an import cycle', () => {
	it('is found in a barrel that a module it re-exports imports back, when another module it re-exports awaits', () => {
		const found = await_cycle(
			graph({
				'+page.server.js': ['lib/index.js'],
				'lib/index.js': ['lib/db.js', 'lib/auth.js'],
				'lib/db.js': [],
				'lib/auth.js': ['lib/index.js']
			}),
			among(['lib/db.js'])
		);
		expect(found).toEqual({
			module: 'lib/db.js',
			cycle: ['lib/index.js', 'lib/auth.js', 'lib/index.js']
		});
	});

	it('is found when the module that awaits is in the cycle itself, or imports itself', () => {
		expect(await_cycle(graph({ entry: ['a'], a: ['b'], b: ['a'] }), among(['b']))?.cycle).toEqual([
			'b',
			'a',
			'b'
		]);
		expect(await_cycle(graph({ entry: ['s'], s: ['s'] }), among(['s']))).toEqual({
			module: 's',
			cycle: ['s', 's']
		});
	});

	it('is found below a cycle, however deep: a module of the cycle imports one that imports the one that awaits', () => {
		const found = await_cycle(
			graph({ entry: ['a'], a: ['u', 'b'], b: ['a'], u: ['t'], t: [] }),
			among(['t'])
		);
		expect(found).toEqual({ module: 't', cycle: ['a', 'b', 'a'] });
	});

	it('is not found when no cycle sits above it: an await alone, or an await above a cycle', () => {
		expect(await_cycle(graph({ entry: ['t'], t: [] }), among(['t']))).toBeNull();
		expect(
			await_cycle(graph({ entry: ['t'], t: ['a'], a: ['b'], b: ['a'] }), among(['t']))
		).toBeNull();
		expect(await_cycle(graph({ entry: ['a'], a: ['b'], b: ['a'] }), among([]))).toBeNull();
	});

	it('asks whether a module awaits only for the modules at or below a cycle', () => {
		const asked: string[] = [];
		await_cycle(graph({ entry: ['t', 'a'], t: [], a: ['b'], b: ['a', 'c'], c: [] }), (id) => {
			asked.push(id);
			return false;
		});
		expect(asked.sort()).toEqual(['a', 'b', 'c']);
	});

	it('names the same module and cycle whatever order the graph lists them in', () => {
		const edges: Record<string, string[]> = {
			entry: ['x', 'a'],
			x: ['y'],
			y: ['x', 't2'],
			a: ['b'],
			b: ['a', 't1'],
			t1: [],
			t2: []
		};
		const forward = await_cycle(graph(edges), among(['t1', 't2']));
		const backward = await_cycle(new Map(Object.entries(edges).reverse()), among(['t1', 't2']));
		expect(forward).toEqual(backward);
		expect(forward?.module).toBe('t1');
	});

	it('walks a long chain of modules without running out of stack', () => {
		const edges: Record<string, string[]> = {};
		const n = 50_000;
		for (let i = 0; i < n; i++) edges[`m${i}`] = [`m${i + 1}`];
		edges[`m${n}`] = ['m0', 't'];
		edges.t = [];
		expect(await_cycle(graph(edges), among(['t']))?.module).toBe('t');
	});
});

describe('a top-level await a module keeps, as strictExecutionOrder renders it', () => {
	/** Does the module `code`, imported by an entry beside `DEV = false` in `dev.js` and a module
	 *  that awaits at its top level in `t.js`, still await at its top level once Rolldown renders it
	 *  under strictExecutionOrder: something other than another module's init function? */
	async function kept(code: string): Promise<boolean> {
		const files: Record<string, string> = {
			entry: `import './m.js';`,
			'./m.js': code,
			'./dev.js': 'export const DEV = false;',
			'./t.js': 'await 0;'
		};
		const b = await rolldown({
			input: 'entry',
			logLevel: 'silent',
			plugins: [
				{
					name: 'files',
					resolveId: (id) => (id in files ? `\0${id}` : null),
					load: (id) => files[id.slice(1)] ?? null
				}
			]
		});
		const out = await b.generate({ format: 'esm', strictExecutionOrder: true });
		await b.close();
		const rendered = new Map(
			Object.entries(out.output[0].modules).map(([id, m]) => [
				id,
				rendered_init(parseAst(m.code ?? '', { sourceType: 'module' }))
			])
		);
		const inits = new Set([...rendered.values()].map((r) => r.name));
		return rendered.get('\0./m.js')?.awaits.some((a) => a === null || !inits.has(a)) === true;
	}

	it('is an await, a for await or an await using outside every function of the module', async () => {
		expect(await kept('await x;')).toBe(true);
		expect(await kept(`import './t.js';\nawait x;`)).toBe(true);
		expect(await kept(`async function main() {}\nawait main();`)).toBe(true);
		expect(await kept('export const a = await import("./dev.js");')).toBe(true);
		expect(await kept('if (globalThis.a) { globalThis.b = [await c]; }')).toBe(true);
		expect(await kept('for await (const a of b) globalThis.a = a;')).toBe(true);
		expect(await kept('export default await a;')).toBe(true);
	});

	it('is not the await of a module it imports, which awaits at its own top level', async () => {
		expect(await kept(`import './t.js';\nglobalThis.m = 1;`)).toBe(false);
	});

	it('is not an await in a branch the build drops, inside a function or a method', async () => {
		expect(await kept(`import { DEV } from './dev.js';\nif (DEV) { await x; }`)).toBe(false);
		expect(await kept('export async function f() { await x; }')).toBe(false);
		expect(await kept('export const f = async () => await x;')).toBe(false);
		expect(await kept('setTimeout(async () => { await x; });')).toBe(false);
		expect(
			await kept('export async function render() { return run(async () => { await x; }); }')
		).toBe(false);
		expect(await kept('export class A { async m() { for await (const a of b) {} } }')).toBe(false);
		expect(await kept('export const await_me = 1; // await x')).toBe(false);
	});
});
