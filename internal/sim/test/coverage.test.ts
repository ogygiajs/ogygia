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
				import { machine as make, $machine as core_make } from 'x';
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
				import { machine } from 'x';
				const make = machine<{ shut: {} }>();
				make({ name: 'door', initial: 'shut', steps: { shut: [] } });
				const alias = machine;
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
			import { machine } from 'x';
			register(machine);
			const make = machine<{ a: {} }>();
			later(make);
			keep(machine<{ b: {} }>);
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs).toEqual([]);
		expect(unread.map((u) => source.slice(0, u.at).split('\n').length)).toEqual([2, 4, 5]);
	});

	const DOOR = "({ name: 'door', initial: 'shut', steps: { shut: [] } })";
	const ROUNDABOUT: Readonly<Record<string, string>> = {
		'a definer taken out of the namespace under another name': dedent`
			import * as M from '@ogygia/machine';
			const { machine: mk } = M;
			mk()${DOOR};
		`,
		'a definer taken out of a dynamic import': dedent`
			const { machine: mk } = await import('@ogygia/machine');
			mk()${DOOR};
		`,
		'a definer read from the namespace by a computed key': dedent`
			import * as M from '@ogygia/machine';
			M['machine']()${DOOR};
		`,
		'a definer read from the namespace by a key in a variable': dedent`
			import * as M from '@ogygia/machine';
			const k = 'machine';
			(M as any)[k]()${DOOR};
		`,
		'a definer of the namespace kept in a const': dedent`
			import * as M from '@ogygia/machine';
			const mk = M.machine;
			mk()${DOOR};
		`,
		'a definer of the namespace given its types and kept in a const': dedent`
			import * as M from '@ogygia/machine';
			const make = M.machine<{ shut: {} }>();
			make${DOOR};
		`,
		'the namespace passed on': dedent`
			import * as M from '@ogygia/machine';
			pick(M)()${DOOR};
		`,
		'a definer re-exported under another name': dedent`
			export { machine as mk } from '@ogygia/machine';
		`,
		'the namespace re-exported under a name': dedent`
			export * as M from '@ogygia/machine';
		`,
		'a definer kept in a const that is exported': dedent`
			import { machine } from '@ogygia/machine';
			export const mk = machine;
		`,
		'runDef, which makes a definition from a config at run time': dedent`
			import { runDef } from '@ogygia/machine';
			runDef${DOOR};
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
			import { machine } from '@ogygia/machine';
			const alias = machine;
			export { alias };
		`;
		const { unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(unread.map((u) => source.slice(0, u.at).split('\n').length)).toEqual([3]);
	});

	it("reads a definer of the namespace called in place, and lets the namespace's other names be", async () => {
		const { parseAst } = await import('rolldown/parseAst');
		const source = dedent`
			import * as M from '@ogygia/machine';
			import * as rt from './run.ts';
			M.machine<{ shut: {} }>()${DOOR};
			rt.definition()({ name: 'lamp', initial: 'a', steps: { a: [] } });
			const s = M.scope();
			type T = typeof M;
			let m: M.Mailbox;
			export { machine, definition as runDefinition } from '@ogygia/machine';
		`;
		const { defs, unread } = read_definitions(parseAst(source, { lang: 'ts' }));
		expect(defs.map((d) => d.name)).toEqual(['door', 'lamp']);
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

	it('a fresh ask made only when a peek shows no flight out never replaces a flight', () => {
		const u = universe(ROOT);
		// (peer.ts refreshes a stale document with `fresh` under `!seen.flying`: a kept answer runs
		// again, a flight out is joined)
		expect(u.get('federation peer documents')?.steps).toEqual({
			flying: ['kept', 'gone'],
			kept: ['flying', 'gone'],
			gone: []
		});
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
