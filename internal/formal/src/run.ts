/**
 * `pnpm formal`: every model at its small sizes, and every planted bug.
 *
 * - Each design is checked with no bug planted, from the `Spec` the run builds (fairness on what it
 *   owes, and nothing else): every invariant, action property and liveness property must hold, and
 *   so must `HELD`: in every state an owed step can be taken or the design rests, it rests only
 *   when nothing it owes is left, and a rest changes nothing.
 * - Each planted bug is checked alone, against the one property it names (or `GoesOnOrRests`
 *   alone, for a bug that leaves the design stuck): the checker must find it broken, or the
 *   property checks nothing. Its counterexample is written, in plain words, to
 *   `traces/<model>.<bug>.txt`.
 * - Every property must have a planted bug, and every name in a model's `today` must be one of its
 *   planted bugs. A model that owes anything needs a planted bug that only a progress check finds:
 *   one that leaves it stuck or breaks a liveness property, and passes every safety check.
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
 * - `GoesOnOrRests`: in every state a step the design owes (`Owed`: its own steps, app code it
 *   called returning, work it waits on ending) can be taken and changes something, or the design
 *   rests. Only an owed step counts: an app's step (a post, a close, a cancel) is the app's choice,
 *   so it never stands in for the design's own progress, and a step that changes nothing never
 *   hides a stuck state.
 * - `RestsOnlyWhenNothingOwed`: the design rests only when no step it owes is left. A `Rests` wider
 *   than that would hide a stuck state.
 * - `RestsChangesNothing`: a rest changes nothing.
 * - `WhatStartedEnds`: each one the design owes is, again and again, owed nothing. Weak fairness on
 *   `OwedBy(o)` is met by owed steps that go round for ever without ending; this is not, so every
 *   one in `Owers` is held to a liveness property even when the design states none of its own.
 */
const STUCK = 'GoesOnOrRests';
const SAFE = { invariants: ['RestsOnlyWhenNothingOwed'], properties: ['RestsChangesNothing'] };
const HELD = {
	invariants: [STUCK, ...SAFE.invariants],
	properties: [...SAFE.properties, 'WhatStartedEnds']
};

/**
 * What a design declares: `Init`, `App` (every step of the app), `Owers` and `OwedBy(o)` (what each
 * one it owes is owed) and `Rests`. The run builds `Owed`, `Next` and `Spec` from them, with weak
 * fairness on each `OwedBy(o)` and on nothing else: fairness is only ever on what the design owes,
 * by construction, never on an app's choice. A design that writes any of the three itself is
 * refused by name, and so is fairness or `ENABLED` in any module a run reads: only the run says
 * what is fair and reads what is enabled, so `Rests` and every property say something of their own.
 */
const BUILT = /^(Owed|Next|Spec)\b[^=\n]*==/m;
const FAIRNESS = /\b[WS]F_/;
const ENABLED = /\bENABLED\b/;

/** The modules a run of `m` reads, of `modules`: its design and machine, and every module they
 *  extend or instance, on down. */
function read_by(m: Model, modules: Record<string, string>): string[] {
	const seen: string[] = [];
	const next = [m.name, ...(m.over === undefined ? [] : [m.over])];
	for (let name = next.shift(); name !== undefined; name = next.shift()) {
		const text = modules[name];
		if (text === undefined || seen.includes(name)) continue;
		seen.push(name);
		for (const e of text.matchAll(/^EXTENDS ([^\n]+)/gm))
			for (const n of e[1]!.split(',')) next.push(n.trim());
		for (const i of text.matchAll(/\bINSTANCE (\w+)/g)) next.push(i[1]!);
	}
	return seen;
}

/** Each top-level definition of a module, by name: the text after its `==`. */
function definitions(text: string): Map<string, string> {
	const out = new Map<string, string>();
	let name: string | null = null;
	for (const line of text.split('\n')) {
		const head = /^(\w+)(?:\([^)]*\))? ==(.*)$/.exec(line);
		if (head !== null) {
			name = head[1]!;
			out.set(name, head[2]!);
		} else if (/^\S/.test(line)) name = null;
		else if (name !== null) out.set(name, `${out.get(name)!}\n${line}`);
	}
	return out;
}

/** The first of `owed` that `from` reads, itself or through the module's other definitions. */
function reads_any(
	defs: Map<string, string>,
	from: string,
	owed: ReadonlySet<string>
): string | null {
	const seen = new Set<string>([from]);
	const next = [from];
	for (let name = next.shift(); name !== undefined; name = next.shift())
		for (const [word] of (defs.get(name) ?? '').matchAll(/\b[A-Za-z_]\w*\b/g)) {
			if (owed.has(word)) return word;
			if (defs.has(word) && !seen.has(word)) {
				seen.add(word);
				next.push(word);
			}
		}
	return null;
}

/** Why a model's run is refused, or null: a module it reads states fairness or reads `ENABLED`;
 *  its design defines what the run builds, writes `Rests` from what it owes, or owes nothing while
 *  its model does not say why. */
function refused(m: Model, modules: Record<string, string>): string | null {
	for (const name of read_by(m, modules)) {
		const text = modules[name]!;
		const fair = FAIRNESS.exec(text);
		if (fair !== null)
			return `${m.name}: ${name}.tla states fairness itself (${fair[0]}...): the run builds it, weak fairness on each OwedBy(o) and nothing else, so it is only ever on what the design owes`;
		if (ENABLED.test(text))
			return `${m.name}: ${name}.tla reads ENABLED: only the run reads what is enabled, so a Rests or a property written from it says nothing of its own; write it from the state`;
	}
	const text = modules[m.name] ?? '';
	const built = BUILT.exec(text);
	if (built !== null)
		return `${m.name}: ${m.name}.tla defines ${built[1]} itself: the run builds Owed, Next and Spec from App, Owers, OwedBy and Rests`;
	const defs = definitions(text);
	const owed = new Set(['Owed', 'OwedBy']);
	for (const [word] of (defs.get('OwedBy') ?? '').matchAll(/\b[A-Za-z_]\w*\b/g))
		if (defs.has(word)) owed.add(word);
	const read = reads_any(defs, 'Rests', owed);
	if (read !== null)
		return `${m.name}: ${m.name}.tla's Rests reads ${read}, which is what it owes: write Rests from the state (nothing held, nobody waiting), never from what it owes`;
	if (owes_nothing(text) && m.owes_nothing === undefined)
		return `${m.name}: ${m.name}.tla owes nothing (Owers == {}), and its model does not say why (owes_nothing): a design with anything in flight owes that it ends`;
	if (!owes_nothing(text) && m.owes_nothing !== undefined)
		return `${m.name}: its model says it owes nothing (owes_nothing), and ${m.name}.tla's Owers is not {}`;
	return null;
}

/** Whether a design owes nothing (`Owers == {}`): every step is the app's. */
export const owes_nothing = (text: string): boolean => /^Owers == \{\}$/m.test(text);

/** The root module of a run: the design (read over its machine, if it has one), the `Owed`,
 *  `Next` and `Spec` built from it, and `HELD`. */
function root_of(m: Model): { name: string; text: string } {
	const over =
		m.over === undefined
			? ''
			: dedent`
					M == INSTANCE ${m.over}
					MStates == M!States
					MInitial == M!Initial
					MSteps(s) == M!Steps[s]
				`;
	const fair_only = Object.entries(m.fair_only_on ?? {})
		.map(
			([p, set]) => dedent`
				Spec_${p} == Init /\\ [][Next]_vars /\\ \\A o \\in ${set} : WF_vars(OwedBy(o))
				FairOnlyOnWhatIsOwed_${p} == ${set} \\subseteq Owers
			`
		)
		.join('\n');
	const name = `Run_${m.name}`;
	const text = dedent`
		---- MODULE ${name} ----
		EXTENDS ${m.name}
		${over}
		${fair_only}
		Owed == \\E o \\in Owers : OwedBy(o)
		Next == App \\/ Owed \\/ Rests
		Spec == Init /\\ [][Next]_vars /\\ \\A o \\in Owers : WF_vars(OwedBy(o))
		${STUCK} == ENABLED <<Owed>>_vars \\/ ENABLED Rests
		RestsOnlyWhenNothingOwed == ENABLED Rests => ~ENABLED <<Owed>>_vars
		RestsChangesNothing == [][~Rests]_vars
		WhatStartedEnds == \\A o \\in Owers : []<>~ENABLED <<OwedBy(o)>>_vars
		====
	`;
	return { name, text: `${text}\n` };
}

/** The configuration of a run: its constants, the planted bugs, its `spec`, and what it checks.
 *  The checker's deadlock check is off: `GoesOnOrRests` is the stricter one. */
function config(
	m: Model,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[],
	spec: string
): string {
	const lines = ['CONSTANTS'];
	for (const [k, v] of Object.entries(m.constants)) lines.push(`    ${k} = ${v}`);
	lines.push(`    Bugs = {${bugs.map((b) => `"${b}"`).join(', ')}}`);
	if (m.over !== undefined)
		lines.push('    States <- MStates', '    Initial <- MInitial', '    Steps <- MSteps');
	lines.push(`SPECIFICATION ${spec}`);
	for (const i of invariants) lines.push(`INVARIANT ${i}`);
	for (const p of properties) lines.push(`PROPERTY ${p}`);
	lines.push('CHECK_DEADLOCK FALSE');
	return `${lines.join('\n')}\n`;
}

/** The spec a liveness property `p` is checked under: `Spec`, or its own when the model checks it
 *  under fairness on only some of what the design owes. */
const spec_for = (m: Model, p: string): string =>
	m.fair_only_on?.[p] === undefined ? 'Spec' : `Spec_${p}`;

function check_model(
	m: Model,
	modules: Record<string, string>,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[],
	spec = 'Spec'
): Checked {
	const root = root_of(m);
	const cfg = config(m, bugs, invariants, properties, spec);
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
		const text = modules[m.name] ?? '';
		const why = refused(m, modules);
		if (why !== null) {
			failures.push(why);
			continue;
		}
		const owes = !owes_nothing(text);
		let progress_only = 0;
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
		for (const [p, set] of Object.entries(m.fair_only_on ?? {})) {
			if (!m.liveness.includes(p)) {
				failures.push(
					`${m.name}: fair_only_on names ${p}, which is not one of its liveness properties`
				);
				continue;
			}
			const alone = check_model(m, modules, [], [`FairOnlyOnWhatIsOwed_${p}`], [p], spec_for(m, p));
			if (alone.result.status !== 'ok') {
				failures.push(
					`${m.name}: ${p} does not hold under weak fairness on ${set} alone: ${said(alone)}`
				);
				for (const line of steps(alone)) failures.push(`    ${line}`);
			}
		}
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
			const run = check_model(m, modules, [b.name], inv, prop, spec_for(m, breaks));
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
			if (owes && (stuck || m.liveness.includes(b.breaks))) {
				const safe = check_model(
					m,
					modules,
					[b.name],
					[...m.invariants, ...SAFE.invariants],
					[...m.properties, ...SAFE.properties]
				);
				if (safe.result.status === 'ok') progress_only++;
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
		if (owes && progress_only === 0)
			failures.push(
				`${m.name}: no planted bug leaves it stuck or breaks a liveness property while it passes every safety check, so nothing shows that its Rests is no wider than the truth and that what it owes goes on`
			);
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
