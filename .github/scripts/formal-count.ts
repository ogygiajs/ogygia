/**
 * THE FORMAL COUNT for the tests report (test-report.ts): the formal models of internal/formal
 * (internal/notes/FORMAL.md), counted from the repository at one commit, never typed by hand:
 *
 *   models, states, bugs, today   internal/formal/src/models.ts: each model's distinct states with
 *                                 no bug planted (the number `pnpm formal` holds the checker to),
 *                                 its planted bugs, and the planted bugs main still has
 *   rigs                          each model's `rig`: its plan drawn as the rig tests draw it
 *                                 (src/rigs.ts `rig_plan`), its states, steps, pairs of steps one
 *                                 right after the other, and walks (src/graph.ts `coverage`)
 *   decisions                     FORMAL.md's "Decisions" table: each table's rows live in a test
 *                                 (`decisions()` with `count()`), so the report reads the table
 *                                 that lists them
 *
 * The counters are pure (formal-count.test.ts runs them on fixtures); `collect_formal` reads a
 * repository and hands them its models and plans. Drawing every rig's plan takes minutes.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Formal } from '../../apps/docs/src/lib/tests/data.ts';

/** What the count reads of a model (internal/formal/src/models.ts `Model`). */
export interface CountedModel {
	readonly name: string;
	readonly states: number;
	readonly bugs: readonly unknown[];
	readonly today: readonly unknown[];
	readonly rig?: unknown;
}

/** One rig's plan, counted: its graph's states and steps, its pairs of steps, and its walks. */
export interface RigCount {
	readonly states: number;
	readonly steps: number;
	readonly pairs: number;
	readonly walks: number;
}

/** The models' own numbers. */
export function count_models(models: readonly CountedModel[]): Omit<Formal, 'rigs' | 'decisions'> {
	return {
		models: models.length,
		states: models.reduce((n, m) => n + m.states, 0),
		bugs: models.reduce((n, m) => n + m.bugs.length, 0),
		today: models.reduce((n, m) => n + m.today.length, 0)
	};
}

/** Every rig's plan, summed. */
export function count_rigs(plans: readonly RigCount[]): Formal['rigs'] {
	const sum = (k: keyof RigCount) => plans.reduce((n, p) => n + p[k], 0);
	return {
		count: plans.length,
		states: sum('states'),
		steps: sum('steps'),
		pairs: sum('pairs'),
		walks: sum('walks')
	};
}

/** FORMAL.md's "Decisions" table: its tables and their rows summed. A file with no such section,
 *  no Rows column, no row, or a row whose Rows cell is no number throws, saying which. */
export function count_decisions(formal_md: string): Formal['decisions'] {
	const fail = (why: string): never => {
		throw new Error(
			`formal-count: internal/notes/FORMAL.md ${why}. The tests report counts the decision tables from it: fix the table, or formal-count.ts with it.`
		);
	};
	const section = /^## Decisions\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(formal_md)?.[1];
	if (section === undefined) return fail('has no "## Decisions" section');
	const lines = section.split('\n').filter((l) => l.startsWith('|'));
	const cells = (l: string) =>
		l
			.slice(1, l.endsWith('|') ? -1 : undefined)
			.split('|')
			.map((c) => c.trim());
	const at = lines.length ? cells(lines[0]!).indexOf('Rows') : -1;
	if (at === -1) return fail('has no table with a "Rows" column under "## Decisions"');
	const rows = lines.slice(2).map((l) => {
		const n = Number(cells(l)[at]);
		return Number.isInteger(n) && n > 0 ? n : fail(`has a Decisions row with no row count: ${l}`);
	});
	if (rows.length === 0) fail('has a Decisions table with no row');
	return { tables: rows.length, rows: rows.reduce((a, b) => a + b, 0) };
}

/** The formal count of the repository at `root`, or null when it has no formal models. */
export async function collect_formal(root: string): Promise<Formal | null> {
	const models_file = join(root, 'internal/formal/src/models.ts');
	if (!existsSync(models_file)) return null;
	const at = (f: string) => pathToFileURL(join(root, f)).href;
	const { MODELS } = (await import(at('internal/formal/src/models.ts'))) as {
		MODELS: readonly CountedModel[];
	};
	const { rig_plan } = (await import(
		at('internal/formal/src/rigs.ts')
	)) as typeof import('../../internal/formal/src/rigs.ts');
	const { coverage } = (await import(
		at('internal/formal/src/graph.ts')
	)) as typeof import('../../internal/formal/src/graph.ts');
	const plans = MODELS.filter((m) => m.rig !== undefined).map((m): RigCount => {
		const plan = rig_plan(m.name);
		const { steps, pairs } = coverage(plan, plan.walks);
		return {
			states: plan.states.length,
			steps: steps[1],
			pairs: pairs[1],
			walks: plan.walks.length
		};
	});
	const formal_md = join(root, 'internal/notes/FORMAL.md');
	if (!existsSync(formal_md))
		throw new Error(
			'formal-count: the commit has formal models but no internal/notes/FORMAL.md, whose Decisions table the tests report counts.'
		);
	return {
		...count_models(MODELS),
		rigs: count_rigs(plans),
		decisions: count_decisions(readFileSync(formal_md, 'utf8'))
	};
}
