/**
 * THE RIG TABLE of internal/notes/FORMAL.md, written from the models, never typed by hand: one row
 * per model with a `rig` (src/models.ts), in the models' order: the design, its rig's test, its
 * sizes in words (`sizes_in_words`), and its plan's states, steps, pairs of steps one right after
 * the other, and walks (src/rigs.ts `rig_plan`, src/graph.ts `coverage`). The words are a template:
 * each `{Size}` is filled from the rig's `sizes` (a set gives its count, a number its value), each
 * `{bug:Size}` from its `bug_sizes`, so a size that changes changes its cell. A design that goes takes
 * its row with it; test/rig-table.test.ts fails while FORMAL.md holds any other table.
 *
 *   node internal/formal/src/rig-table.ts           print the table
 *   node internal/formal/src/rig-table.ts --write   write it into FORMAL.md, over the one there
 *
 * The plans are drawn by src/rig-worker.ts, a worker per core, and kept on disk as the rigs keep
 * them, so a run over a formal area drawn before draws nothing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { coverage, type Graph } from './graph.ts';
import { ROOT } from './machines.ts';
import { MODELS, type Rig } from './models.ts';

export const FORMAL_MD: string = join(ROOT, 'internal', 'notes', 'FORMAL.md');

/** The command that writes the table, as a failure names it. */
export const WRITE = 'node internal/formal/src/rig-table.ts --write';

/** One rig's row. */
export interface RigRow {
	readonly name: string;
	readonly test: string;
	readonly sizes_in_words: string;
	readonly states: number;
	readonly steps: number;
	readonly pairs: number;
	readonly walks: number;
}

/** The value of one size, as the number a cell shows: a set's count, or a number's own. */
function size_number(value: string, what: string): number {
	if (/^\d+$/.test(value)) return Number(value);
	const set = /^\{(.*)\}$/.exec(value);
	if (set !== null) return set[1]!.trim() === '' ? 0 : set[1]!.split(',').length;
	throw new Error(`rig-table: ${what} is ${value}, neither a number nor a set`);
}

/** `rig`'s Sizes words with each `{Size}` filled from its `sizes`, and each `{bug:Size}` from the
 *  `bug_sizes` that set it (they must agree). A size the rig does not have throws, naming it. */
export function fill_words(rig: Pick<Rig, 'sizes' | 'sizes_in_words' | 'bug_sizes'>): string {
	return rig.sizes_in_words.replace(
		/\{(bug:)?(\w+)\}/g,
		(_, bug: string | undefined, key: string) => {
			if (bug === undefined) {
				const value = rig.sizes[key];
				if (value === undefined)
					throw new Error(
						`rig-table: "${rig.sizes_in_words}" asks for {${key}}, which the rig's sizes lack`
					);
				return String(size_number(value, `the size ${key}`));
			}
			const given = Object.values(rig.bug_sizes ?? {}).flatMap((s) => (key in s ? [s[key]!] : []));
			const counts = new Set(given.map((v) => size_number(v, `the bug size ${key}`)));
			if (counts.size !== 1)
				throw new Error(
					`rig-table: "${rig.sizes_in_words}" asks for {bug:${key}}, which ${counts.size === 0 ? 'no bug_sizes sets' : 'the bug_sizes set differently'}`
				);
			return String([...counts][0]);
		}
	);
}

const HEADER = ['Design', 'Rig test', 'Sizes', 'States', 'Steps', 'Pairs', 'Walks'];

/** The row of the rig of `name`, whose test and words are given, from its plan. */
export function rig_row(
	rig: Pick<RigRow, 'name' | 'test' | 'sizes_in_words'>,
	plan: Graph & { readonly walks: readonly (readonly number[])[] }
): RigRow {
	const { steps, pairs } = coverage(plan, plan.walks);
	return {
		...rig,
		states: plan.states.length,
		steps: steps[1],
		pairs: pairs[1],
		walks: plan.walks.length
	};
}

/** `rows` as a markdown table, laid out as `pnpm format` lays one out: each column as wide as its
 *  widest cell, every cell padded to it. */
export function render_table(rows: readonly RigRow[]): string {
	const cells = [
		HEADER,
		...rows.map((r) => [
			r.name,
			`\`${r.test}\``,
			r.sizes_in_words,
			...[r.states, r.steps, r.pairs, r.walks].map(String)
		])
	];
	const widths = HEADER.map((_, i) => Math.max(...cells.map((c) => c[i]!.length)));
	const line = (c: readonly string[]) => `| ${c.map((x, i) => x.padEnd(widths[i]!)).join(' | ')} |`;
	return [
		line(cells[0]!),
		line(widths.map((w) => '-'.repeat(w))),
		...cells.slice(1).map(line)
	].join('\n');
}

/** `formal_md` with its rig table (the table whose header row is the rig table's) replaced by
 *  `table`. A file with no such table, or two, throws, saying which. */
export function with_table(formal_md: string, table: string): string {
	const lines = formal_md.split('\n');
	const header = table.split('\n', 1)[0]!.replace(/ +/g, ' ');
	const at = lines.flatMap((l, i) => (l.replace(/ +/g, ' ') === header ? [i] : []));
	if (at.length !== 1)
		throw new Error(
			`rig-table: internal/notes/FORMAL.md has ${at.length === 0 ? 'no' : at.length} rig table${at.length === 0 ? '' : 's'} (a table whose header is ${header}): keep exactly one, and run ${WRITE}.`
		);
	let end = at[0]!;
	while (end < lines.length && lines[end]!.startsWith('|')) end++;
	return [...lines.slice(0, at[0]), table, ...lines.slice(end)].join('\n');
}

/** The models with a rig, in the models' order: what a row is made of besides its plan. */
const RIGGED = MODELS.flatMap((m) =>
	m.rig === undefined ? [] : [{ name: m.name, test: m.rig.test, sizes_in_words: fill_words(m.rig) }]
);

/** Every rig's row, in the models' order, its plan drawn by `worker` (src/rig-worker.ts). */
export async function rig_rows(
	rigged: readonly Pick<RigRow, 'name' | 'test' | 'sizes_in_words'>[] = RIGGED,
	worker_url: URL = new URL('./rig-worker.ts', import.meta.url)
): Promise<RigRow[]> {
	const rows: RigRow[] = [];
	let next = 0;
	const draw = async () => {
		const worker = new Worker(worker_url);
		try {
			while (next < rigged.length) {
				const at = next++;
				const rig = rigged[at]!;
				const answer = await new Promise<{ plan?: Parameters<typeof rig_row>[1]; error?: string }>(
					(resolve, reject) => {
						worker.once('message', resolve);
						worker.once('error', reject);
						worker.once('exit', (code) =>
							reject(
								new Error(
									`rig-table: the worker drawing the plan of ${rig.name} ended (exit code ${code}) before it answered`
								)
							)
						);
						worker.postMessage({ id: at, name: rig.name });
					}
				);
				worker.removeAllListeners('error');
				worker.removeAllListeners('exit');
				if (answer.plan === undefined)
					throw new Error(`rig-table: the plan of ${rig.name} could not be drawn: ${answer.error}`);
				rows[at] = rig_row(rig, answer.plan);
			}
		} finally {
			await worker.terminate();
		}
	};
	await Promise.all(Array.from({ length: Math.min(availableParallelism(), rigged.length) }, draw));
	return rows;
}

async function main(): Promise<void> {
	const table = render_table(await rig_rows());
	if (!process.argv.includes('--write')) {
		console.log(table);
		return;
	}
	const before = readFileSync(FORMAL_MD, 'utf8');
	const after = with_table(before, table);
	if (after !== before) writeFileSync(FORMAL_MD, after);
	console.log(
		`rig-table: internal/notes/FORMAL.md ${after === before ? 'already holds' : 'now holds'} the rig table`
	);
}

if (process.argv[1] === import.meta.filename) await main();
