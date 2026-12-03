/**
 * `pnpm formal`: every model at its small sizes, and every planted bug.
 *
 * - Each design is checked with no bug planted, from its `Spec` (with the fairness it states): every
 *   invariant, action property and liveness property must hold, and no state may be stuck (a state
 *   with no step is a deadlock; a design ends only by its own `Rests` step, which repeats).
 * - Each planted bug is checked alone, against the one property it names (or for deadlock alone):
 *   the checker must find it broken, or the property checks nothing. Its counterexample is written,
 *   in plain words, to `traces/<model>.<bug>.txt`.
 * - Every property must have a planted bug, and every name in a model's `today` must be one of its
 *   planted bugs.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { read_modules, run_check, type Checked } from './checker.ts';
import { MACHINES_DIR, ROOT } from './machines.ts';
import { DEADLOCK, MODELS, type Model } from './models.ts';
import { steps } from './trace.ts';

const FORMAL = join(ROOT, 'internal', 'formal');
const TRACES = join(FORMAL, 'traces');

/** A design run over a generated machine: its root module, which reads the machine's steps. */
function over_root(design: string, machine: string): { name: string; text: string } {
	const name = `${design}_over_${machine}`;
	return {
		name,
		text: `---- MODULE ${name} ----
EXTENDS ${design}
M == INSTANCE ${machine}
MStates == M!States
MInitial == M!Initial
MSteps(s) == M!Steps[s]
====
`
	};
}

/** The configuration of a run: its constants, the planted bugs, and what it checks. */
function config(
	m: Model,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[],
	deadlock: boolean
): string {
	const lines = ['CONSTANTS'];
	for (const [k, v] of Object.entries(m.constants)) lines.push(`    ${k} = ${v}`);
	lines.push(`    Bugs = {${bugs.map((b) => `"${b}"`).join(', ')}}`);
	if (m.over !== undefined)
		lines.push('    States <- MStates', '    Initial <- MInitial', '    Steps <- MSteps');
	lines.push('SPECIFICATION Spec');
	for (const i of invariants) lines.push(`INVARIANT ${i}`);
	for (const p of properties) lines.push(`PROPERTY ${p}`);
	lines.push(`CHECK_DEADLOCK ${deadlock ? 'TRUE' : 'FALSE'}`);
	return `${lines.join('\n')}\n`;
}

function check_model(
	m: Model,
	modules: Record<string, string>,
	machine: string | undefined,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[],
	deadlock: boolean
): Checked {
	const cfg = config(m, bugs, invariants, properties, deadlock);
	if (machine === undefined) return run_check(m.name, modules, cfg);
	const root = over_root(m.name, machine);
	return run_check(root.name, { ...modules, [root.name]: root.text }, cfg);
}

const said = (c: Checked): string =>
	`${c.result.status}${c.result.name === undefined ? '' : ` ${c.result.name}`}${c.result.message === undefined ? '' : `: ${c.result.message}`}`;

function main(): void {
	const started = performance.now();
	const modules = read_modules([join(FORMAL, 'promises'), join(FORMAL, 'designs'), MACHINES_DIR]);
	const failures: string[] = [];
	const traces = new Set<string>();
	let states = 0;
	let properties = 0;
	let planted = 0;
	let live = 0;
	for (const m of MODELS) {
		const all = [...m.invariants, ...m.properties, ...m.liveness];
		properties += all.length;
		live += m.liveness.length;
		for (const p of all)
			if (!m.bugs.some((b) => b.breaks === p))
				failures.push(`${m.name}: ${p} has no planted bug, so nothing shows it checks anything`);
		for (const t of m.today)
			if (!m.bugs.some((b) => b.name === t.bug))
				failures.push(`${m.name}: today names ${t.bug}, which is not one of its planted bugs`);
		const design = check_model(
			m,
			modules,
			m.over,
			[],
			m.invariants,
			[...m.properties, ...m.liveness],
			true
		);
		states += Math.max(design.result.distinct, 0);
		if (design.result.status !== 'ok') {
			failures.push(`${m.name}: the design does not hold: ${said(design)}`);
			for (const line of steps(design)) failures.push(`    ${line}`);
		}
		console.log(
			`formal: ${m.name}: ${design.result.status}, ${design.result.distinct} states, ${all.length} properties (${Math.round(design.ms)} ms)`
		);
		for (const b of m.bugs) {
			planted++;
			if (b.breaks !== DEADLOCK && !all.includes(b.breaks)) {
				failures.push(
					`${m.name}: planted bug ${b.name} names ${b.breaks}, not one of its properties`
				);
				continue;
			}
			const stuck = b.breaks === DEADLOCK;
			const inv = m.invariants.includes(b.breaks) ? [b.breaks] : [];
			const prop = inv.length === 0 && !stuck ? [b.breaks] : [];
			const run = check_model(m, modules, m.over, [b.name], inv, prop, stuck);
			const caught = stuck
				? run.result.status === 'deadlock'
				: run.result.status === 'liveness'
					? (run.result.name ?? b.breaks) === b.breaks
					: (run.result.status === 'invariant' ||
							run.result.status === 'invariant-init' ||
							run.result.status === 'action-property') &&
						run.result.name === b.breaks;
			if (!caught) {
				failures.push(
					`${m.name}: planted bug ${b.name} is not caught by ${b.breaks} (${said(run)})`
				);
				continue;
			}
			const file = `${m.name}.${b.name}.txt`;
			const today = m.today.find((t) => t.bug === b.name);
			traces.add(file);
			writeFileSync(
				join(TRACES, file),
				[
					`${m.name}, with the planted bug ${b.name}: ${b.what}`,
					`${stuck ? 'It leaves the design stuck.' : `It breaks ${b.breaks}.`}${today === undefined ? '' : ` Main still has this bug: #${today.issue}.`}`,
					'',
					...steps(run),
					''
				].join('\n')
			);
		}
	}
	for (const file of readdirSync(TRACES)) if (!traces.has(file)) rmSync(join(TRACES, file));
	const seconds = ((performance.now() - started) / 1000).toFixed(1);
	console.log(
		`formal: ${MODELS.length} models, ${properties} properties (${live} liveness), ${planted} planted bugs, ${states} states, ${seconds} s`
	);
	if (failures.length === 0) return;
	for (const f of failures) console.error(`formal: ${f}`);
	process.exit(1);
}

mkdirSync(TRACES, { recursive: true });
main();
