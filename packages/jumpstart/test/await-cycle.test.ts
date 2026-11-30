import { describe, expect, it } from 'vitest';
import { parseAst } from 'rolldown/parseAst';
import { await_cycle, awaits_at_top } from '../src/await-cycle.ts';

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

describe('an await at the top level of a module', () => {
	const top = (code: string) => awaits_at_top(parseAst(code));

	it('is an await, a for await or an await using outside every function', () => {
		expect(top('await x;')).toBe(true);
		expect(top('const a = await import("./a.js");')).toBe(true);
		expect(top('if (a) { const b = [await c]; }')).toBe(true);
		expect(top('for await (const a of b) {}')).toBe(true);
		expect(top('await using a = b;')).toBe(true);
		expect(top('export default await a;')).toBe(true);
	});

	it('is not an await inside a function, a method or a class', () => {
		expect(top('async function f() { await x; }')).toBe(false);
		expect(top('const f = async () => await x;')).toBe(false);
		expect(top('const o = { async m() { await x; } };')).toBe(false);
		expect(top('class A { async m() { for await (const a of b) {} } }')).toBe(false);
		expect(top('const await_me = 1; // await x')).toBe(false);
	});
});
