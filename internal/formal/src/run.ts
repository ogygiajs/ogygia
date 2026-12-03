/**
 * `pnpm formal`: every model at its small sizes, and every planted bug.
 *
 * - Each design is checked with no bug planted, from its `Spec` (with the fairness it states): every
 *   invariant, action property and liveness property must hold, and so must `HELD`: no state is
 *   stuck (a design ends only by its own `Rests` step), it rests only when nothing it owes is left,
 *   and a rest changes nothing.
 * - Each planted bug is checked alone, against the one property it names (or `GoesOnOrRests`
 *   alone, for a bug that leaves the design stuck): the checker must find it broken, or the
 *   property checks nothing. Its counterexample is written, in plain words, to
 *   `traces/<model>.<bug>.txt`.
 * - Every property must have a planted bug, every model a planted bug that leaves it stuck or
 *   breaks a liveness property, and every name in a model's `today` must be one of its planted
 *   bugs.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { read_modules, run_check, type Checked } from './checker.ts';
import { MACHINES_DIR, ROOT } from './machines.ts';
import { DEADLOCK, MODELS, type Model } from './models.ts';
import { steps } from './trace.ts';

const FORMAL = join(ROOT, 'internal', 'formal');
const TRACES = join(FORMAL, 'traces');

/**
 * What every design is held to, beside its own properties, written once here for all of them:
 *
 * - `GoesOnOrRests`: in every state a step that changes something can be taken, or the design
 *   rests. The checker's own deadlock check counts a step that changes nothing as a way on, so a
 *   step that stands still could hide a stuck state; this counts only steps that change something.
 * - `RestsOnlyWhenNothingOwed`: the design rests only when no step it owes (`Owed`: its own steps,
 *   app code it called returning, work it waits on ending) is left. A `Rests` wider than that would
 *   hide a stuck state.
 * - `RestsChangesNothing`: a rest changes nothing.
 */
const STUCK = 'GoesOnOrRests';
const HELD = {
	invariants: [STUCK, 'RestsOnlyWhenNothingOwed'],
	properties: ['RestsChangesNothing']
} as const;

/** The root module of a run: the design (read over its machine, if it has one) and `HELD`. */
function root_of(design: string, machine: string | undefined): { name: string; text: string } {
	const over =
		machine === undefined
			? ''
			: dedent`
					M == INSTANCE ${machine}
					MStates == M!States
					MInitial == M!Initial
					MSteps(s) == M!Steps[s]
				`;
	const name = `Run_${design}`;
	const text = dedent`
		---- MODULE ${name} ----
		EXTENDS ${design}
		${over}
		${STUCK} == ENABLED <<Next>>_vars \\/ ENABLED Rests
		RestsOnlyWhenNothingOwed == ENABLED Rests => ~ENABLED <<Owed>>_vars
		RestsChangesNothing == [][~Rests]_vars
		====
	`;
	return { name, text: `${text}\n` };
}

/** The configuration of a run: its constants, the planted bugs, and what it checks. The checker's
 *  deadlock check is off: `GoesOnOrRests` is the stricter one. */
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
	lines.push('SPECIFICATION Spec');
	for (const i of invariants) lines.push(`INVARIANT ${i}`);
	for (const p of properties) lines.push(`PROPERTY ${p}`);
	lines.push('CHECK_DEADLOCK FALSE');
	return `${lines.join('\n')}\n`;
}

function check_model(
	m: Model,
	modules: Record<string, string>,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[]
): Checked {
	const root = root_of(m.name, m.over);
	const cfg = config(m, bugs, invariants, properties);
	return run_check(root.name, { ...modules, [root.name]: root.text }, cfg);
}

const said = (c: Checked): string =>
	`${c.result.status}${c.result.name === undefined ? '' : ` ${c.result.name}`}${c.result.message === undefined ? '' : `: ${c.result.message}`}`;

/** What a check of the models found. */
export interface Outcome {
	/** Every way a model failed; none when they all hold and every planted bug is caught. */
	readonly failures: readonly string[];
	/** Each caught bug's trace, by file name in `traces/`. */
	readonly traces: ReadonlyMap<string, string>;
	/** One line per model. */
	readonly lines: readonly string[];
	readonly states: number;
	readonly properties: number;
	readonly live: number;
	readonly planted: number;
}

/** The formal area's modules: promises, designs and the generated machines. */
export function formal_modules(): Record<string, string> {
	return read_modules([join(FORMAL, 'promises'), join(FORMAL, 'designs'), MACHINES_DIR]);
}

/** Checks `models` over `modules`: each design with no bug, and each planted bug alone. */
export function check_models(models: readonly Model[], modules: Record<string, string>): Outcome {
	const failures: string[] = [];
	const traces = new Map<string, string>();
	const lines: string[] = [];
	let states = 0;
	let properties = 0;
	let planted = 0;
	let live = 0;
	for (const m of models) {
		const all = [...m.invariants, ...m.properties, ...m.liveness];
		properties += all.length;
		live += m.liveness.length;
		for (const p of all)
			if (!m.bugs.some((b) => b.breaks === p))
				failures.push(`${m.name}: ${p} has no planted bug, so nothing shows it checks anything`);
		for (const t of m.today)
			if (!m.bugs.some((b) => b.name === t.bug))
				failures.push(`${m.name}: today names ${t.bug}, which is not one of its planted bugs`);
		if (!m.bugs.some((b) => b.breaks === DEADLOCK || m.liveness.includes(b.breaks)))
			failures.push(
				`${m.name}: no planted bug leaves it stuck or breaks a liveness property, so nothing shows that its Rests is no wider than the truth and that what it owes goes on`
			);
		const design = check_model(
			m,
			modules,
			[],
			[...m.invariants, ...HELD.invariants],
			[...m.properties, ...m.liveness, ...HELD.properties]
		);
		states += Math.max(design.result.distinct, 0);
		if (design.result.status !== 'ok') {
			failures.push(`${m.name}: the design does not hold: ${said(design)}`);
			for (const line of steps(design)) failures.push(`    ${line}`);
		}
		lines.push(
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
			const breaks = stuck ? STUCK : b.breaks;
			const inv = stuck || m.invariants.includes(breaks) ? [breaks] : [];
			const prop = inv.length === 0 ? [breaks] : [];
			const run = check_model(m, modules, [b.name], inv, prop);
			const caught =
				run.result.status === 'liveness'
					? (run.result.name ?? breaks) === breaks
					: (run.result.status === 'invariant' ||
							run.result.status === 'invariant-init' ||
							run.result.status === 'action-property') &&
						run.result.name === breaks;
			if (!caught) {
				failures.push(
					`${m.name}: planted bug ${b.name} is not caught by ${b.breaks} (${said(run)})`
				);
				continue;
			}
			const file = `${m.name}.${b.name}.txt`;
			const today = m.today.find((t) => t.bug === b.name);
			traces.set(
				file,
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
	return { failures, traces, lines, states, properties, live, planted };
}

function main(): void {
	const started = performance.now();
	const out = check_models(MODELS, formal_modules());
	for (const line of out.lines) console.log(line);
	mkdirSync(TRACES, { recursive: true });
	for (const [file, text] of out.traces) writeFileSync(join(TRACES, file), text);
	for (const file of readdirSync(TRACES)) if (!out.traces.has(file)) rmSync(join(TRACES, file));
	const seconds = ((performance.now() - started) / 1000).toFixed(1);
	console.log(
		`formal: ${MODELS.length} models, ${out.properties} properties (${out.live} liveness), ${out.planted} planted bugs, ${out.states} states, ${seconds} s`
	);
	if (out.failures.length === 0) return;
	for (const f of out.failures) console.error(`formal: ${f}`);
	process.exit(1);
}

if (process.argv[1] === import.meta.filename) main();
