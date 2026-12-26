import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import {
	FORMAL_MD,
	fill_words,
	WRITE,
	render_table,
	rig_row,
	rig_rows,
	with_table,
	type RigRow
} from '../src/rig-table.ts';

const fixture = (file: string) => new URL(`./fixtures/${file}`, import.meta.url);

const row = (name: string, words: string, n: number): RigRow => ({
	name,
	test: `packages/x/test/formal-${name.toLowerCase()}.test.ts`,
	sizes_in_words: words,
	states: n,
	steps: n * 2,
	pairs: n * 30,
	walks: 1
});

it('the rig table lays out each column as wide as its widest cell, as the formatter does', () => {
	assert.equal(
		render_table([row('Lock', '3 owners', 7), row('Mailbox', '2 handlers, 1 wait each', 12)]),
		dedent`
			| Design  | Rig test                                 | Sizes                   | States | Steps | Pairs | Walks |
			| ------- | ---------------------------------------- | ----------------------- | ------ | ----- | ----- | ----- |
			| Lock    | \`packages/x/test/formal-lock.test.ts\`    | 3 owners                | 7      | 14    | 210   | 1     |
			| Mailbox | \`packages/x/test/formal-mailbox.test.ts\` | 2 handlers, 1 wait each | 12     | 24    | 360   | 1     |
		`
	);
});

it("a rig's row counts its plan's states, steps, pairs of steps and walks", () => {
	// 0 → 1 → 2, and 1 → 0: three steps, three pairs (0→1→2, 0→1→0, 1→0→1).
	const plan = {
		states: [{}, {}, {}],
		edges: [
			[0, 1],
			[1, 2],
			[1, 0]
		],
		walks: [[0, 1, 2]]
	};
	assert.deepEqual(rig_row({ name: 'X', test: 't', sizes_in_words: 'w' }, plan as never), {
		name: 'X',
		test: 't',
		sizes_in_words: 'w',
		states: 3,
		steps: 3,
		pairs: 3,
		walks: 1
	});
});

it('writing the rig table replaces the old one, whatever its widths, and leaves the rest of the file', () => {
	const table = render_table([row('Lock', '3 owners', 7)]);
	const old = dedent`
		Before.

		| Design | Rig test | Sizes | States | Steps | Pairs | Walks |
		| --- | --- | --- | --- | --- | --- | --- |
		| World | \`w\` | 3 keys | 1 | 1 | 1 | 1 |

		After.
	`;
	assert.equal(
		with_table(old, table),
		dedent`
		Before.

		${table}

		After.
	`
	);
});

it('a FORMAL.md with no rig table, or two, fails the write instead of guessing where it goes', () => {
	const table = render_table([row('Lock', '3 owners', 7)]);
	assert.throws(
		() => with_table('No table here.\n', table),
		/has no rig table.*rig-table\.ts --write/
	);
	assert.throws(() => with_table(`${table}\n\n${table}\n`, table), /has 2 rig tables/);
});

it("FORMAL.md's rig table is the one the models give, row for row", async () => {
	const md = readFileSync(FORMAL_MD, 'utf8');
	const table = render_table(await rig_rows());
	assert.ok(
		with_table(md, table) === md,
		`internal/notes/FORMAL.md's rig table is not the one src/models.ts gives (a rig added, gone or changed, or its plan drawn anew): run ${WRITE}, and read the diff.`
	);
});

it('a worker that exits before it answers fails the table by the name of the rig it was drawing', async () => {
	await assert.rejects(
		rig_rows([{ name: 'Whole', test: 't', sizes_in_words: 'w' }], fixture('exits-worker.ts')),
		/rig-table: the worker drawing the plan of Whole ended \(exit code 3\) before it answered/
	);
});

it("a size in a rig's words is filled from its sizes, and a number that is none stays as typed", () => {
	const rig = {
		sizes: { Callers: '{"c1", "c2"}', Attempts: '3', None: '{}' },
		bug_sizes: { a: { Callers: '{1, 2, 3}' }, b: { Callers: '{4, 5, 6}', Attempts: '4' } }
	};
	assert.equal(
		fill_words({
			...rig,
			sizes_in_words:
				'{Callers} callers, {Attempts} tries, {None} left, 2 stand-ins ({bug:Callers} callers: `bug_sizes`)'
		}),
		'2 callers, 3 tries, 0 left, 2 stand-ins (3 callers: `bug_sizes`)'
	);
	assert.equal(
		fill_words({
			...rig,
			sizes: { ...rig.sizes, Attempts: '5' },
			sizes_in_words: '{Attempts} tries'
		}),
		'5 tries',
		'a size that changes changes its cell'
	);
});

it("a size a rig's words ask for and the rig lacks, or that its bugs set differently, fails the table by its name", () => {
	const rig = { sizes: { Callers: '2' }, bug_sizes: { a: { Callers: '3' }, b: { Callers: '4' } } };
	assert.throws(
		() => fill_words({ ...rig, sizes_in_words: '{Keys} keys' }),
		/asks for \{Keys\}, which the rig's sizes lack/
	);
	assert.throws(
		() => fill_words({ ...rig, sizes_in_words: '{bug:Callers} callers' }),
		/\{bug:Callers\}, which the bug_sizes set differently/
	);
	assert.throws(
		() => fill_words({ ...rig, sizes_in_words: '{bug:Keys} keys' }),
		/\{bug:Keys\}, which no bug_sizes sets/
	);
});
