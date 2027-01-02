import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import {
	all_steps,
	Coverage,
	new_moves,
	read_definitions,
	step_key,
	step_of_move,
	universe
} from '../src/coverage.ts';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

describe('coverage', () => {
	it('reads a definition made by a renamed import of its definer, and one with no type arguments', async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const ast = parseAst(
			dedent`
				import { runDefinition as make, $machine as core_make } from 'x';
				make()({ name: 'door', initial: 'shut', steps: { shut: [] } });
				core_make<{ a: {} }>()({ name: 'lamp', initial: 'a', steps: { a: [] } });
			`,
			{ lang: 'ts' }
		);
		expect(read_definitions(ast).defs.map((d) => d.name)).toEqual(['door', 'lamp']);
	});

	it('reads a definition made by a definer kept in a const, and one made by an alias of a definer', async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const ast = parseAst(
			dedent`
				import { runDefinition } from 'x';
				const make = runDefinition<{ shut: {} }>();
				make({ name: 'door', initial: 'shut', steps: { shut: [] } });
				const alias = runDefinition;
				alias<{ a: {} }>()({ name: 'lamp', initial: 'a', steps: { a: [] } });
			`,
			{ lang: 'ts' }
		);
		const { defs, unread } = read_definitions(ast);
		expect(defs.map((d) => d.name)).toEqual(['door', 'lamp']);
		expect(unread).toEqual([]);
	});

	it('says it cannot read a definer used where it cannot follow it, never skips it', async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import { runDefinition } from 'x';
			register(runDefinition);
			const make = runDefinition<{ a: {} }>();
			later(make);
			keep(runDefinition<{ b: {} }>);
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs).toEqual([]);
		expect(unread.map((u) => source.slice(0, u.at).split('\n').length)).toEqual([2, 4, 5]);
	});

	const DOOR = "({ name: 'door', initial: 'shut', steps: { shut: [] } })";
	const ROUNDABOUT: Readonly<Record<string, string>> = {
		'a definer taken out of the namespace under another name': dedent`
			import * as M from '@ogygia/machine';
			const { runDefinition: mk } = M;
			mk()${DOOR};
		`,
		'a definer taken out of a dynamic import': dedent`
			const { runDefinition: mk } = await import('@ogygia/machine');
			mk()${DOOR};
		`,
		'a definer read from the namespace by a computed key': dedent`
			import * as M from '@ogygia/machine';
			M['runDefinition']()${DOOR};
		`,
		'a definer read from the namespace by a key in a variable': dedent`
			import * as M from '@ogygia/machine';
			const k = 'runDefinition';
			(M as any)[k]()${DOOR};
		`,
		'a definer of the namespace kept in a const': dedent`
			import * as M from '@ogygia/machine';
			const mk = M.runDefinition;
			mk()${DOOR};
		`,
		'a definer of the namespace given its types and kept in a const': dedent`
			import * as M from '@ogygia/machine';
			const make = M.runDefinition<{ shut: {} }>();
			make${DOOR};
		`,
		'the namespace passed on': dedent`
			import * as M from '@ogygia/machine';
			pick(M)()${DOOR};
		`,
		'a definer re-exported under another name': dedent`
			export { runDefinition as mk } from '@ogygia/machine';
		`,
		'the namespace re-exported under a name': dedent`
			export * as M from '@ogygia/machine';
		`,
		'a definer kept in a const that is exported': dedent`
			import { runDefinition } from '@ogygia/machine';
			export const mk = runDefinition;
		`,
		'runDef, which makes a definition from a config at run time': dedent`
			import { runDef } from '@ogygia/machine';
			runDef${DOOR};
		`,
		'a definer of the namespace called in place': dedent`
			import * as M from '@ogygia/machine';
			M.runDefinition<{ shut: {} }>()${DOOR};
		`,
		'a namespace import of the package, used for anything': dedent`
			import * as M from '@ogygia/machine';
			M.scope();
		`,
		'a default import of the package': dedent`
			import M from '@ogygia/machine';
			M.scope();
		`,
		'the package re-exported whole': dedent`
			export * from '@ogygia/machine';
		`,
		'a definer re-exported from the package under its own name': dedent`
			export { runDefinition } from '@ogygia/machine';
		`,
		'a definer re-exported from a module of the app': dedent`
			export { runDefinition } from './kit.ts';
		`,
		'an imported definer re-exported under its own name': dedent`
			import { runDefinition } from '@ogygia/machine';
			export { runDefinition };
		`,
		'a definer taken out of require()': dedent`
			const { runDefinition: mk } = require('@ogygia/machine');
			mk()${DOOR};
		`,
		'a definer read off createRequire()': dedent`
			import { createRequire } from 'node:module';
			createRequire(import.meta.url)('@ogygia/machine').runDefinition()${DOOR};
		`,
		'a dynamic import of the package that reads anything': dedent`
			const fsm = await import('@ogygia/machine');
			fsm.scope();
		`,
		'a definer read off a name imported from the package': dedent`
			import { scope } from '@ogygia/machine';
			scope.runDefinition()${DOOR};
		`,
		'a definer read off a name imported from the package by a string key': dedent`
			import { scope } from '@ogygia/machine';
			scope['definition']()${DOOR};
		`,
		'a definer taken out of a name imported from the package': dedent`
			import { scope } from '@ogygia/machine';
			const { runDefinition: mk } = scope;
			mk()${DOOR};
		`
	};

	for (const [what, source] of Object.entries(ROUNDABOUT))
		it(`says it cannot read ${what}, never skips it`, async () => {
			const { parseAst } = await import('rolldown/parseAst');
			const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
			expect(defs).toEqual([]);
			expect(unread.length).toBeGreaterThan(0);
		});

	it('says once that a definer kept in a const and re-exported under its name cannot be read', async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import { runDefinition } from '@ogygia/machine';
			const alias = runDefinition;
			export { alias };
		`;
		const { unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(unread.map((u) => source.slice(0, u.at).split('\n').length)).toEqual([3]);
	});

	it('names the line of each way it cannot read, in a module of many', async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import * as M from '@ogygia/machine';
			import { runDefinition, scope } from '@ogygia/machine';
			runDefinition<{ shut: {} }>()${DOOR};
			const s = scope();
			here.runDefinition.go('off');
			export { runDefinition };
			export * as N from '@ogygia/machine';
			type T = import('@ogygia/machine').Mailbox;
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs.map((d) => d.name)).toEqual(['door']);
		expect(unread.map((u) => source.slice(0, u.at).split('\n').length)).toEqual([1, 6, 7]);
	});

	it('reads a type-only import of the machine package as no way to a definer', async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import type * as T from '@ogygia/machine';
			import type D from '@ogygia/machine';
			export type * from '@ogygia/machine';
			let lamp: T.Machine<D>;
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs).toEqual([]);
		expect(unread).toEqual([]);
	});

	it("reads a parameter or local named like a definer, after a re-export, as the app's own, and still says the definer itself", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import { runDefinition } from '@ogygia/machine';
			export { scope } from '@ogygia/machine';
			function drive(runDefinition: Lamp) { keep(runDefinition); return runDefinition()(config); }
			function pick() { const runDefinition = choose(); later(runDefinition); }
			const run = (definition: Make) => definition()(config);
			function inner() { const make = runDefinition<{ b: {} }>(); make({ name: 'door', initial: 'b', steps: { b: [] } }); }
			function leaks() { keep(runDefinition); }
			runDefinition<{ a: {} }>()({ name: 'lamp', initial: 'a', steps: { a: [] } });
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs.map((d) => d.name)).toEqual(['door', 'lamp']);
		expect(unread.map((u) => source.slice(0, u.at).split('\n').length)).toEqual([7]);
	});

	it("reads a local made by one declarator of a declaration as the app's own when another declarator of it keeps a definer", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import { runDefinition } from '@ogygia/machine';
			const make = runDefinition<{ a: {} }>();
			make({ name: 'lamp', initial: 'a', steps: { a: [] } });
			function f() {
				const make = pick(), other = runDefinition<{ b: {} }>();
				make({ name: 'door', initial: 'b', steps: { b: [] } });
				other({ name: 'gate', initial: 'b', steps: { b: [] } });
			}
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs.map((d) => d.name)).toEqual(['lamp', 'gate']);
		expect(unread).toEqual([]);
	});

	it("reads a constructor's parameter property, a const in a namespace and a const in a static block, named like a definer, as the app's own", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import { runDefinition } from '@ogygia/machine';
			class Lamp { constructor(private runDefinition: Run) { keep(runDefinition); } }
			namespace Lamps { const runDefinition = pick(); keep(runDefinition); }
			class Door { static { const runDefinition = pick(); keep(runDefinition); } }
			runDefinition<{ a: {} }>()({ name: 'lamp', initial: 'a', steps: { a: [] } });
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs.map((d) => d.name)).toEqual(['lamp']);
		expect(unread).toEqual([]);
	});

	it("reads a var in a static block or a namespace, in a block of its own too, named like a definer, as the app's own", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import { runDefinition } from '@ogygia/machine';
			class Door { static { var runDefinition = pick(); keep(runDefinition); } }
			namespace Lamps { var runDefinition = pick(); keep(runDefinition); }
			namespace Gates { { var runDefinition = pick(); } keep(runDefinition); }
			runDefinition<{ a: {} }>()({ name: 'lamp', initial: 'a', steps: { a: [] } });
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs.map((d) => d.name)).toEqual(['lamp']);
		expect(unread).toEqual([]);
	});

	it("reads a field named like a definer on an object of the app as the app's own", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import { scope } from '@ogygia/machine';
			const here = { runDefinition: pick(), definition: 1 };
			here.runDefinition.go('off');
			const n = here['definition'];
			const { runDefinition: run } = here;
			scope();
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs).toEqual([]);
		expect(unread).toEqual([]);
	});

	it("says a namespace or default import of the machine package's source by a relative path, and a computed key read off it", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import * as M from '../../machine/src/run.ts';
			import D from '../../machine/src/testing.ts';
			const k = 'definition';
			M[k]<{ shut: {} }>()${DOOR};
			export * from '../../machine/src/scope.ts';
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }), {
			from: 'packages/core/src/x.ts'
		});
		expect(defs).toEqual([]);
		expect(unread.map((u) => source.slice(0, u.at).split('\n').length)).toEqual([1, 2, 4, 5]);
	});

	it("lets the machine package's own modules import each other whole, and says a definer read off one", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import * as rt from './run.ts';
			export * as timers from './ports/timers.ts';
			rt.create(rt.compiled('stage'));
			rt.definition<{ a: {} }>()({ name: 'lamp', initial: 'a', steps: { a: [] } });
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }), {
			own: true,
			from: 'packages/machine/src/stage.ts'
		});
		expect(defs).toEqual([]);
		expect(unread.map((u) => source.slice(0, u.at).split('\n').length)).toEqual([4]);
	});

	it("reads the machine package's own entry, whose re-exports of the definers are its surface", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			export { runDefinition, graph } from './testing.ts';
			export { definition as runDefinition, define as runDef } from './run.ts';
			import { definition } from './run.ts';
			definition<{ a: {} }>()({ name: 'lamp', initial: 'a', steps: { a: [] } });
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }), { own: true });
		expect(defs.map((d) => d.name)).toEqual(['lamp']);
		expect(unread).toEqual([]);
	});

	it('reads every machine the packages define, a flights by its own name', () => {
		const u = universe(ROOT);
		expect(u.get('hole')?.pkg).toBe('core');
		expect(u.get('import-again')?.steps.fresh).toEqual(['failed', 'loaded']);
		// (a flights' entries: flying, kept, gone, under the flights' name)
		expect(u.get('island file')?.steps.flying).toEqual(['kept', 'gone']);
		expect(all_steps(u).has(step_key('import-again', 'failed', 'stuck'))).toBe(true);
	});

	it("reads a flights the router makes itself (`flights.keyed()`) and the runtime's plain ones", () => {
		const u = universe(ROOT);
		expect(u.get('router pages')?.pkg).toBe('core');
		expect(u.get('router pages')?.steps.flying).toContain('gone');
		// (`plain_flights.keyed<Warm>()({ name: 'island warm', … })`, region-endpoint-url.ts)
		expect(u.get('island warm')?.steps.kept).toContain('gone');
	});

	it("gives a flights only the entry steps its options and its file's calls can take", () => {
		const u = universe(ROOT);
		// (no caller asks it `fresh`: a flight is never replaced, a kept answer never run again)
		expect(u.get('island file')?.steps).toEqual({
			flying: ['kept', 'gone'],
			kept: ['gone'],
			gone: []
		});
		// (`keep: 0`: nothing is kept; its file asks `fresh`: a flight replaced by a forced one)
		expect(u.get('frames')?.steps).toEqual({ flying: ['flying', 'gone'], kept: [], gone: [] });
	});

	it('a move line is a step, and a stop is none', () => {
		expect(step_of_move('island file#3 flying -> kept')).toBe('island file: flying -> kept');
		expect(step_of_move('hole#1 idle -> stopped')).toBeNull();
	});

	it('reads only the moves a log added since the last read, past the lines it let go', () => {
		expect(new_moves('a#1 x -> y\na#1 y -> z', 0)).toEqual({
			lines: ['a#1 x -> y', 'a#1 y -> z'],
			total: 2
		});
		expect(new_moves('a#1 x -> y\na#1 y -> z', 1).lines).toEqual(['a#1 y -> z']);
		// (the log kept its last 2 of 5: 3 were read, so its last 2 are new)
		const log = `(3 earlier moves let go)
a#1 x -> y
a#1 y -> z`;
		expect(new_moves(log, 3)).toEqual({
			lines: ['a#1 x -> y', 'a#1 y -> z'],
			total: 5
		});
		expect(new_moves('', 4)).toEqual({ lines: [], total: 0 });
	});

	it('lists the recovery steps no run reached: a retry, an offline wait, a failure, a give-up, a keep that ran out', () => {
		const c = new Coverage();
		c.add({ steps: { 'hole: fetching -> retrying': 1, 'hole: idle -> armed': 1 }, points: {} });
		const machines = new Map([
			[
				'hole',
				{
					name: 'hole',
					pkg: 'core',
					steps: {
						idle: ['armed'],
						fetching: ['retrying', 'offline', 'idle'],
						retrying: ['fetching'],
						offline: ['armed'],
						failed: ['armed']
					}
				}
			],
			[
				'island file',
				{ name: 'island file', pkg: 'core', steps: { kept: ['gone'], flying: ['kept'] } }
			]
		]) as unknown as Parameters<Coverage['report']>[0];
		expect(c.unreached_recovery(machines)).toEqual([
			'hole: failed -> armed',
			'hole: fetching -> offline',
			'hole: offline -> armed',
			'hole: retrying -> fetching',
			'island file: kept -> gone'
		]);
	});

	it('counts a step or a fired point new only the first time', () => {
		const c = new Coverage();
		expect(
			c.add({ steps: { 'a: x -> y': 2 }, points: { p: { on: true, asked: 3, fired: 0 } } })
		).toEqual(['a: x -> y']);
		expect(
			c.add({ steps: { 'a: x -> y': 1 }, points: { p: { on: true, asked: 1, fired: 1 } } })
		).toEqual(['buggify p']);
		expect(c.steps.get('a: x -> y')).toBe(3);
	});
});
