// A STALE EXEMPTION FAILS THE GATE: an exemption in internal/heisenbench/unmeasured.json whose id
// names no function in the source any more (renamed, moved, deleted) excuses nothing, and left in
// place it piles up. The gate lists them and fails until they are taken out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gone_exemptions, unexempted_new_functions, type GateRule } from '../src/stale.ts';
import { heisenbench_dir } from '../src/heisenbench.ts';

/** Heisenbench's own gate, from the bench checkout the full gate runs. */
const the_gate = async () =>
	(
		(await import(pathToFileURL(join(heisenbench_dir(), 'src', 'coverage', 'gate.ts')).href)) as {
			gate: GateRule;
		}
	).gate;
/** A function as `inventory` lists it, at `line` of its module. */
const at = (id: string, line = 1) => {
	const cut = id.indexOf(' > ');
	return { id, module: id.slice(0, cut), path: id.slice(cut + 3), line, end_line: line };
};
const new_ids = async (
	now: string[],
	base: string[],
	exempt: { id: string; reason: string }[] = []
) =>
	unexempted_new_functions(
		{ functions: now.map((id, i) => at(id, i + 1)) },
		{ functions: base.map((id) => ({ id })) },
		exempt,
		await the_gate()
	).map((f) => f.id);

const fn = (id: string) => ({ id });
const ex = (id: string) => ({ id, reason: 'why' });
// (Heisenbench identity.ts: the id without shape hashes and order suffixes)
const context_path = (id: string) => id.replace(/(?:~[0-9a-f]{6})?(?:#\d+)?(?= > |$)/g, '');

test('an exemption that names no function in the inventory is gone', () => {
	const inventory = { functions: [fn('a.ts > one'), fn('a.ts > two')] };
	const exempt = [ex('a.ts > one'), ex('a.ts > gone'), ex('b.ts > moved')];
	assert.deepEqual(
		gone_exemptions(exempt, inventory, context_path).map((e) => e.id),
		['a.ts > gone', 'b.ts > moved']
	);
});

test('an exemption naming a place (no shape hash) names the functions there', () => {
	const inventory = { functions: [fn('a.ts > flights:0~3fa9c2 > run')] };
	const exempt = [ex('a.ts > flights:0 > run'), ex('a.ts > flights:1 > run')];
	assert.deepEqual(
		gone_exemptions(exempt, inventory, context_path).map((e) => e.id),
		['a.ts > flights:1 > run']
	);
});

test('an exemption naming the call a function sits in names it (an enclosing exemption)', () => {
	const inventory = { functions: [fn('a.ts > flights:0~3fa9c2 > run')] };
	assert.deepEqual(
		gone_exemptions([ex('a.ts > flights:0'), ex('a.ts')], inventory, context_path).map((e) => e.id),
		['a.ts']
	);
});

test('none gone: an empty list', () => {
	assert.deepEqual(
		gone_exemptions([ex('a.ts > one')], { functions: [fn('a.ts > one')] }, context_path),
		[]
	);
});

test('ids-only: a function the base does not have and no exemption names is listed', async () => {
	assert.deepEqual(
		await new_ids(
			['a.ts > one', 'a.ts > two', 'b.ts > three'],
			['a.ts > one'],
			[ex('b.ts > three')]
		),
		['a.ts > two']
	);
});

test('a function whose shape hash changed is not new: its place is in the base', async () => {
	assert.deepEqual(
		await new_ids(['a.ts > flights:0~222222 > run'], ['a.ts > flights:0~111111 > run']),
		[]
	);
});

test('ids-only lists what the full gate fails on: a second function in a place the base had one function in is new', async () => {
	const base = ['a.ts > f > some:0~111111'];
	const now = ['a.ts > f > some:0~111111', 'a.ts > f > some:0~222222#1'];
	assert.deepEqual(await new_ids(now, base), ['a.ts > f > some:0~222222#1']);
});

test('an exemption of the call a new function sits in covers it', async () => {
	assert.deepEqual(await new_ids(['a.ts > table:0~3fa9c2 > run'], [], [ex('a.ts > table:0')]), []);
});
