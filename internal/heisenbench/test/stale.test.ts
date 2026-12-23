// A STALE EXEMPTION FAILS THE GATE: an exemption in internal/heisenbench/unmeasured.json whose id
// names no function in the source any more (renamed, moved, deleted) excuses nothing, and left in
// place it piles up. The gate lists them and fails until they are taken out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gate_markdown, ids_gate, unmatched_exemptions, type GateReport } from '../src/stale.ts';

/** A function as `inventory` lists it, at `line` of its module. */
const at = (id: string, line = 1) => {
	const cut = id.indexOf(' > ');
	return { id, module: id.slice(0, cut), path: id.slice(cut + 3), line, end_line: line };
};
const inventory_of = (ids: readonly string[]) => ({
	functions: ids.map((id, i) => at(id, i + 1)),
	errors: []
});
const ex = (id: string) => ({ id, reason: 'why' });
const new_ids = (now: string[], base: string[], exempt: { id: string; reason: string }[] = []) =>
	ids_gate(inventory_of(now), { functions: base.map((id) => ({ id })) }, exempt).new_unmeasured.map(
		(f) => f.id
	);
const gone = (now: string[], exempt: { id: string; reason: string }[]) =>
	ids_gate(inventory_of(now), null, exempt).unmatched.map((e) => e.id);

test('an exemption that names no function in the inventory is gone', () => {
	assert.deepEqual(
		gone(['a.ts > one', 'a.ts > two'], [ex('a.ts > one'), ex('a.ts > gone'), ex('b.ts > moved')]),
		['a.ts > gone', 'b.ts > moved']
	);
});

test('an exemption naming a place (no shape hash) names the functions there', () => {
	assert.deepEqual(
		gone(
			['a.ts > flights:0~3fa9c2 > run'],
			[ex('a.ts > flights:0 > run'), ex('a.ts > flights:1 > run')]
		),
		['a.ts > flights:1 > run']
	);
});

test('an exemption naming the call a function sits in names it (an enclosing exemption)', () => {
	assert.deepEqual(gone(['a.ts > flights:0~3fa9c2 > run'], [ex('a.ts > flights:0')]), []);
});

test("an exemption naming only a file names no function, so it exempts none of the file's functions", () => {
	assert.deepEqual(gone(['a.ts > one'], [ex('a.ts')]), ['a.ts']);
	assert.deepEqual(new_ids(['a.ts > one'], [], [ex('a.ts')]), ['a.ts > one']);
});

test('none gone: an empty list', () => {
	assert.deepEqual(gone(['a.ts > one'], [ex('a.ts > one')]), []);
});

test('two exemptions with one id stop the gate, naming the id', () => {
	assert.throws(() => gone(['a.ts > one'], [ex('a.ts > one'), ex('a.ts > one')]), /a\.ts > one/);
});

test('ids-only: a function the base does not have and no exemption names is listed', () => {
	assert.deepEqual(
		new_ids(['a.ts > one', 'a.ts > two', 'b.ts > three'], ['a.ts > one'], [ex('b.ts > three')]),
		['a.ts > two']
	);
});

test('a function whose shape hash changed is not new: its place is in the base', () => {
	assert.deepEqual(
		new_ids(['a.ts > flights:0~222222 > run'], ['a.ts > flights:0~111111 > run']),
		[]
	);
});

test('ids-only lists what the full gate fails on: a second function in a place the base had one function in is new', () => {
	const base = ['a.ts > f > some:0~111111'];
	const now = ['a.ts > f > some:0~111111', 'a.ts > f > some:0~222222#1'];
	assert.deepEqual(new_ids(now, base), ['a.ts > f > some:0~222222#1']);
});

test('an exemption of the call a new function sits in covers it', () => {
	assert.deepEqual(new_ids(['a.ts > table:0~3fa9c2 > run'], [], [ex('a.ts > table:0')]), []);
});

/** A gate report (gate.json) over `ids`, the ones in `measured` measured by a bench, with `exempt`
 *  sorted as Heisenbench 0.6 sorts them. */
function report_of(
	ids: string[],
	measured: string[],
	exempt: { id: string; reason: string }[]
): GateReport {
	const all = ids.map((id, i) => ({
		...at(id, i + 1),
		sources: measured.includes(id) ? (['bench'] as const).slice() : [],
		reason: measured.includes(id) ? null : ('never ran' as const),
		test_calls: 0
	}));
	const unmeasured = all.filter((f) => f.reason !== null);
	const named = new Set(ids);
	const used = exempt.filter((e) =>
		unmeasured.some((f) => f.id === e.id || f.id.startsWith(`${e.id} > `))
	);
	const rest = exempt.filter((e) => !used.includes(e));
	return {
		functions: all.length,
		measured: all.length - unmeasured.length,
		new_unmeasured: [],
		old_unmeasured: unmeasured.filter((f) => !used.some((e) => f.id.startsWith(e.id))),
		exempted: [],
		exemptions: {
			measured: rest.filter((e) => named.has(e.id)),
			unmatched: rest.filter((e) => !named.has(e.id)),
			unknown: []
		},
		unreadable: [],
		unmeasured_contracts: [],
		pass: true,
		all
	};
}

test('an exemption of the call a function sits in, every function under it measured, is measured now: never one that names nothing', () => {
	const g = report_of(
		['a.ts > trustedFlights:0~3fa9c2 > run', 'a.ts > other'],
		['a.ts > trustedFlights:0~3fa9c2 > run'],
		[ex('a.ts > trustedFlights:0'), ex('a.ts > gone')]
	);
	// (what Heisenbench 0.6 itself says: both name nothing)
	assert.deepEqual(
		g.exemptions.unmatched.map((e) => e.id),
		['a.ts > trustedFlights:0', 'a.ts > gone']
	);
	const { unmatched, measured } = unmatched_exemptions(g);
	assert.deepEqual(
		unmatched.map((e) => e.id),
		['a.ts > gone']
	);
	assert.deepEqual(
		measured.map((e) => e.id),
		['a.ts > trustedFlights:0']
	);
});

test('a scoped run lists neither what was unmeasured on the base already nor the exemptions no longer needed; the full run lists both', () => {
	const g = report_of(['a.ts > one', 'a.ts > two'], ['a.ts > one'], [ex('a.ts > one')]);
	const full = gate_markdown(g, false).md;
	assert.match(full, /Exemptions no longer needed/);
	assert.match(full, /unmeasured on the base already/);
	const scoped = gate_markdown(g, true).md;
	assert.doesNotMatch(scoped, /Exemptions no longer needed/);
	assert.doesNotMatch(scoped, /unmeasured on the base already/);
});

test('an exemption that names nothing is listed and fails the gate, in a scoped run too', () => {
	const g = report_of(['a.ts > one'], ['a.ts > one'], [ex('a.ts > gone')]);
	for (const scoped of [false, true]) {
		const view = gate_markdown(g, scoped);
		assert.deepEqual(
			view.unmatched.map((e) => e.id),
			['a.ts > gone']
		);
		assert.match(view.md, /Exemptions that name no function[\s\S]*a\.ts > gone/);
	}
});
