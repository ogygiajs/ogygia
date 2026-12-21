import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import { collect_formal, count_decisions, count_models, count_rigs } from './formal-count.ts';

const ROOT = join(import.meta.dirname, '..', '..');

test('models: each counted, its states, planted bugs and the ones main still has summed', () => {
	assert.deepEqual(
		count_models([
			{ name: 'A', states: 10, bugs: [1, 2, 3], today: [] },
			{ name: 'B', states: 5, bugs: [1], today: [1], rig: {} }
		]),
		{ models: 2, states: 15, bugs: 4, today: 1 }
	);
});

test('rigs: each plan counted, its states, steps, pairs and walks summed', () => {
	assert.deepEqual(
		count_rigs([
			{ states: 3, steps: 4, pairs: 5, walks: 2 },
			{ states: 1, steps: 1, pairs: 0, walks: 1 }
		]),
		{ count: 2, states: 4, steps: 5, pairs: 5, walks: 3 }
	);
	assert.deepEqual(count_rigs([]), { count: 0, states: 0, steps: 0, pairs: 0, walks: 0 });
});

const DECISIONS = dedent`
	# Formal models

	| Design | Rows |
	| ------ | ---- |
	| X      | 999  |

	## Decisions

	Every combination listed.

	| Choice | Test     | Rows | Rules |
	| ------ | -------- | ---- | ----- |
	| One    | \`a.ts\` | 180  | 2     |
	| Two    | \`b.ts\` | 10   | 1     |

	The rows are requests.

	## After

	| Thing | Rows |
	| ----- | ---- |
	| Y     | 7    |
`;

test('decision tables: the Decisions section’s table alone, its rows summed', () => {
	assert.deepEqual(count_decisions(DECISIONS), { tables: 2, rows: 190 });
});

test('decision tables: a missing section, Rows column or row count throws, saying which', () => {
	const none = dedent`
		# Formal models

		## Run them
	`;
	assert.throws(() => count_decisions(none), /FORMAL\.md has no "## Decisions" section/);
	assert.throws(
		() => count_decisions(DECISIONS.replace('## Decisions', '## Choices')),
		/no "## Decisions" section/
	);
	assert.throws(
		() =>
			count_decisions(
				DECISIONS.replace('| Choice | Test     | Rows |', '| Choice | Test     | Size |')
			),
		/no table with a "Rows" column/
	);
	assert.throws(
		() => count_decisions(DECISIONS.replace('| 180  |', '| many |')),
		/Decisions row with no row count: \| One/
	);
	assert.throws(
		() => count_decisions(DECISIONS.replace('| 180  |', '| 0    |')),
		/Decisions row with no row count: \| One/
	);
});

test('decision tables: a table with no row throws instead of counting 0 tables', () => {
	const empty = dedent`
		## Decisions

		| Choice | Rows |
		| ------ | ---- |
	`;
	assert.throws(() => count_decisions(empty), /Decisions table with no row/);
});

test('decision tables: FORMAL.md as it is has a Decisions table to count', () => {
	const d = count_decisions(readFileSync(join(ROOT, 'internal/notes/FORMAL.md'), 'utf8'));
	assert.ok(d.tables > 0 && d.rows >= d.tables, JSON.stringify(d));
});

/** A repository root with `files` written in it. */
function repo(files: Record<string, string>): string {
	const dir = mkdtempSync(join(tmpdir(), 'formal-count-'));
	for (const [f, body] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, f)), { recursive: true });
		writeFileSync(join(dir, f), body);
	}
	return dir;
}

test('a commit with no formal models has no formal block', async () => {
	const dir = repo({ 'package.json': '{}\n' });
	try {
		assert.equal(await collect_formal(dir), null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

/** A commit with three models, two of them rigged, and FORMAL.md's decisions as given. */
const FAKE_FORMAL = (formal_md: string | null): Record<string, string> => ({
	'internal/formal/src/models.ts': dedent`
			export const MODELS = [
				{ name: 'A', states: 100, bugs: [{}, {}], today: [{}] },
				{ name: 'B', states: 20, bugs: [{}], today: [], rig: {} },
				{ name: 'C', states: 3, bugs: [], today: [], rig: {} }
			];
		`,
	'internal/formal/src/rigs.ts': dedent`
			export function rig_plan(name) {
				if (name === 'A') throw new Error('A has no rig');
				const n = name === 'B' ? 2 : 1;
				return { states: Array(3 * n).fill({}), edges: [], walks: Array(n).fill([0]) };
			}
		`,
	'internal/formal/src/graph.ts': dedent`
			export function coverage(plan, walks) {
				const n = walks.length;
				return { steps: [0, 4 * n], pairs: [0, 5 * n] };
			}
		`,
	...(formal_md === null ? {} : { 'internal/notes/FORMAL.md': formal_md })
});

test('the formal block counts the commit’s models, draws each rigged one’s plan, and reads its decisions', async () => {
	const dir = repo(FAKE_FORMAL(DECISIONS));
	try {
		assert.deepEqual(await collect_formal(dir), {
			models: 3,
			states: 123,
			bugs: 3,
			today: 1,
			rigs: { count: 2, states: 9, steps: 12, pairs: 15, walks: 3 },
			decisions: { tables: 2, rows: 190 }
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('a commit with formal models but no FORMAL.md fails the count instead of dropping its decisions', async () => {
	const dir = repo(FAKE_FORMAL(null));
	try {
		await assert.rejects(collect_formal(dir), /formal models but no internal\/notes\/FORMAL\.md/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
