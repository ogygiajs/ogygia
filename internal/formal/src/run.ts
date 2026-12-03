/**
 * `pnpm formal`: every model at its small sizes, and every planted bug.
 *
 * - Each design is checked with no bug planted: every invariant and property must hold.
 * - Each planted bug is checked alone, against the one property it names: the checker must find
 *   that property broken, or the property checks nothing. Its counterexample is written, in plain
 *   words, to `traces/<model>.<bug>.txt`.
 * - Every property must have a planted bug, and every name in a model's `today` must be one of its
 *   planted bugs.
 * - The waits design runs over every generated machine: no wait on any machine of any package hangs.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { read_modules, run_check, type Checked } from './checker.ts';
import { MACHINES_DIR, ROOT } from './machines.ts';
import { MODELS, OVER_EVERY_MACHINE, type Model } from './models.ts';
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
MTypeOK == M!TypeOK
====
`
	};
}

/** The configuration of a run: its constants, the planted bugs, and what it checks. */
function config(
	m: Model,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[]
): string {
	const lines = ['CONSTANTS'];
	for (const [k, v] of Object.entries(m.constants)) lines.push(`    ${k} = ${v}`);
	lines.push(`    Bugs = {${bugs.map((b) => `"${b}"`).join(', ')}}`);
	if (m.over !== undefined)
		lines.push('    States <- MStates', '    Initial <- MInitial', '    Steps <- MSteps');
	lines.push('INIT Init', 'NEXT Next');
	for (const i of invariants) lines.push(`INVARIANT ${i}`);
	for (const p of properties) lines.push(`PROPERTY ${p}`);
	lines.push('CHECK_DEADLOCK FALSE');
	return `${lines.join('\n')}\n`;
}

function check_model(
	m: Model,
	modules: Record<string, string>,
	machine: string | undefined,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[]
): Checked {
	const cfg = config(m, bugs, invariants, properties);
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
	for (const m of MODELS) {
		const all = [...m.invariants, ...m.properties];
		properties += all.length;
		for (const p of all)
			if (!m.bugs.some((b) => b.breaks === p))
				failures.push(`${m.name}: ${p} has no planted bug, so nothing shows it checks anything`);
		for (const t of m.today)
			if (!m.bugs.some((b) => b.name === t.bug))
				failures.push(`${m.name}: today names ${t.bug}, which is not one of its planted bugs`);
		const design = check_model(m, modules, m.over, [], m.invariants, m.properties);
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
			if (!all.includes(b.breaks)) {
				failures.push(
					`${m.name}: planted bug ${b.name} names ${b.breaks}, not one of its properties`
				);
				continue;
			}
			const inv = m.invariants.includes(b.breaks) ? [b.breaks] : [];
			const prop = inv.length === 0 ? [b.breaks] : [];
			const run = check_model(m, modules, m.over, [b.name], inv, prop);
			const caught =
				(run.result.status === 'invariant' ||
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
					`It breaks ${b.breaks}.${today === undefined ? '' : ` Main still has this bug: #${today.issue}.`}`,
					'',
					...steps(run),
					''
				].join('\n')
			);
		}
	}
	const machines = Object.keys(modules).filter((n) => n.startsWith('Machine_'));
	for (const m of MODELS.filter((m) => m.name === OVER_EVERY_MACHINE))
		for (const machine of machines) {
			const run = check_model(m, modules, machine, [], ['MTypeOK', ...m.invariants], m.properties);
			states += Math.max(run.result.distinct, 0);
			if (run.result.status !== 'ok') failures.push(`${m.name} over ${machine}: ${said(run)}`);
		}
	for (const file of readdirSync(TRACES)) if (!traces.has(file)) rmSync(join(TRACES, file));
	const seconds = ((performance.now() - started) / 1000).toFixed(1);
	console.log(
		`formal: ${MODELS.length} models, ${machines.length} generated machines, ${properties} properties, ${planted} planted bugs, ${states} states, ${seconds} s`
	);
	if (failures.length === 0) return;
	for (const f of failures) console.error(`formal: ${f}`);
	process.exit(1);
}

mkdirSync(TRACES, { recursive: true });
main();
