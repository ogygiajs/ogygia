import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { drift, MACHINES_DIR, ROOT, write } from '../src/machines.ts';

const STAGE = 'packages/machine/src/stage.ts';

/** A repository of one package file, copied from this one, with its machines written. */
async function copy_of(file: string): Promise<{ root: string; dir: string }> {
	const root = mkdtempSync(join(tmpdir(), 'ogygia-formal-'));
	mkdirSync(join(root, dirname(file)), { recursive: true });
	cpSync(join(ROOT, file), join(root, file));
	const dir = join(root, 'machines');
	assert.deepEqual(await write(root, dir), []);
	return { root, dir };
}

const made: string[] = [];
after(() => {
	for (const root of made) rmSync(root, { recursive: true, force: true });
});

describe('the generated machines', () => {
	it('match every machine definition of every package', async () => {
		assert.deepEqual(await drift(ROOT, MACHINES_DIR), []);
	});

	it('go red when a definition changes and its module does not', async () => {
		const { root, dir } = await copy_of(STAGE);
		made.push(root);
		assert.deepEqual(await drift(root, dir), []);
		const at = join(root, STAGE);
		const text = readFileSync(at, 'utf8');
		const edited = text.replace("built: ['committing', 'discarded'],", "built: ['committing'],");
		assert.notEqual(edited, text);
		writeFileSync(at, edited);
		assert.deepEqual(await drift(root, dir), [
			"Machine_machine_stage_stage.tla: no longer matches its machine's definition"
		]);
	});

	it('go red when a definition has no module, and when a module has no definition', async () => {
		const { root, dir } = await copy_of(STAGE);
		made.push(root);
		const extra = join(root, 'packages/demo/src/door.ts');
		mkdirSync(dirname(extra), { recursive: true });
		writeFileSync(
			extra,
			"const door = $machine<{ shut: {}; open: {} }>()({ name: 'door', initial: 'shut', steps: { shut: ['open'], open: ['shut'] } });\n"
		);
		rmSync(join(root, STAGE));
		assert.deepEqual(await drift(root, dir), [
			'Machine_demo_door_door.tla: a machine with no generated module',
			'Machine_machine_stage_stage.tla: a module whose machine is gone'
		]);
	});

	it('find a machine made by a renamed import of its definer, written with no type arguments', async () => {
		const { root, dir } = await copy_of(STAGE);
		made.push(root);
		const door = join(root, 'packages/demo/src/door.ts');
		mkdirSync(dirname(door), { recursive: true });
		writeFileSync(
			door,
			dedent`
				import { runDefinition as make } from '@ogygia/machine/testing';
				export const door = make()({ name: 'door', initial: 'shut', steps: { shut: ['open'], open: ['shut'] } });
			`
		);
		assert.deepEqual(await drift(root, dir), [
			'Machine_demo_door_door.tla: a machine with no generated module'
		]);
	});

	it('find a machine made by a definer kept in a const, and go red on a definer passed on', async () => {
		const { root, dir } = await copy_of(STAGE);
		made.push(root);
		const door = join(root, 'packages/demo/src/door.ts');
		mkdirSync(dirname(door), { recursive: true });
		writeFileSync(
			door,
			dedent`
				import { runDefinition } from '@ogygia/machine/testing';
				const make = runDefinition<{ shut: {}; open: {} }>();
				export const door = make({ name: 'door', initial: 'shut', steps: { shut: ['open'], open: ['shut'] } });
				register(runDefinition);
			`
		);
		const failures = await drift(root, dir);
		assert.equal(failures.length, 2);
		assert.match(
			failures[0]!,
			/^packages\/demo\/src\/door\.ts:4: a machine definition the models cannot read/
		);
		assert.equal(failures[1], 'Machine_demo_door_door.tla: a machine with no generated module');
	});

	it('go red on a definer re-exported under another name, which another file would make machines by', async () => {
		const { root, dir } = await copy_of(STAGE);
		made.push(root);
		const kit = join(root, 'packages/demo/src/kit.ts');
		mkdirSync(dirname(kit), { recursive: true });
		writeFileSync(kit, "export { runDefinition as mk } from '@ogygia/machine/testing';\n");
		writeFileSync(
			join(root, 'packages/demo/src/door.ts'),
			dedent`
				import { mk } from './kit.ts';
				export const door = mk()({ name: 'door', initial: 'shut', steps: { shut: ['open'], open: ['shut'] } });
			`
		);
		const failures = await drift(root, dir);
		assert.equal(failures.length, 1);
		assert.match(
			failures[0]!,
			/^packages\/demo\/src\/kit\.ts:1: a machine definition the models cannot read/
		);
	});

	it('go red, naming the file and the line, on a namespace import of the machine package', async () => {
		const { root, dir } = await copy_of(STAGE);
		made.push(root);
		const ns = join(root, 'packages/demo/src/ns.ts');
		mkdirSync(dirname(ns), { recursive: true });
		writeFileSync(
			ns,
			dedent`
				const keep = 1;
				import * as fsm from '@ogygia/machine';
				export const life = fsm.rootLife();
			`
		);
		const failures = await drift(root, dir);
		assert.equal(failures.length, 1);
		assert.match(failures[0]!, /^packages\/demo\/src\/ns\.ts:2: /);
	});

	it("go red, naming the file and the line, on a namespace import of the machine package's source by a relative path", async () => {
		const { root, dir } = await copy_of(STAGE);
		made.push(root);
		const ns = join(root, 'packages/demo/src/ns.ts');
		mkdirSync(dirname(ns), { recursive: true });
		writeFileSync(
			ns,
			dedent`
				const keep = 1;
				import * as M from '../../machine/src/run.ts';
				const k = 'definition';
				export const door = M[k]()({ name: 'door', initial: 'shut', steps: { shut: [] } });
			`
		);
		const failures = await drift(root, dir);
		assert.deepEqual(
			failures.map((f) => f.slice(0, f.indexOf(': '))),
			['packages/demo/src/ns.ts:2', 'packages/demo/src/ns.ts:4']
		);
	});

	it('go red on a machine definition that is not data', async () => {
		const { root, dir } = await copy_of(STAGE);
		made.push(root);
		const odd = join(root, 'packages/demo/src/odd.ts');
		mkdirSync(dirname(odd), { recursive: true });
		writeFileSync(
			odd,
			"const odd = $machine<{ a: {} }>()({ name: 'odd', initial: 'a', steps: make_steps() });\n"
		);
		const failures = await drift(root, dir);
		assert.equal(failures.length, 1);
		assert.match(
			failures[0]!,
			/^packages\/demo\/src\/odd\.ts:1: a machine definition the models cannot read/
		);
	});
});
