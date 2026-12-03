/**
 * THE MACHINES, GENERATED. One TLA+ module per machine definition in every package
 * (`machine<S>()({ … })`, `$machine`, the runtime's `runDefinition`), in `machines/`. Each
 * definition is read as data by the simulator's reader (`read_definitions`,
 * internal/sim/src/coverage.ts), made a definition by the runtime itself (`runDef`) and drawn by
 * its own `graph()`, so a module says what the runtime would run. A design that needs a machine's
 * steps INSTANCEs its module, so a changed arrow reaches every model that reads it.
 *
 *   node src/machines.ts          the check (`pnpm lint`): fails when a module no longer matches its
 *                                 definition, a definition has no module, a module has no definition,
 *                                 or a definer call is not plain data
 *   node src/machines.ts --write  writes the modules (`pnpm formal:write`)
 *
 * test/machines.test.ts.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { parseAst } from 'rolldown/parseAst';
import { parse as parse_svelte } from 'svelte/compiler';
import { read_definitions } from 'ogygia-internal-sim/src/coverage.ts';
import type { MachineGraph } from '@ogygia/machine';

/** The repository this checkout is. */
export const ROOT = resolve(import.meta.dirname, '..', '..', '..');

/** Where the generated modules live. */
export const MACHINES_DIR = join(ROOT, 'internal', 'formal', 'machines');

/** A definition found in a package, drawn by the runtime. */
export interface Found {
	/** The package directory's name (`core`). */
	readonly pkg: string;
	/** From the repository root. */
	readonly file: string;
	/** Its TLA+ module's name. */
	readonly module: string;
	readonly graph: MachineGraph;
}

/** A definer call the reader could not take as data. */
export interface Unreadable {
	readonly file: string;
	readonly line: number;
	readonly why: string;
}

type Runtime = Pick<typeof import('@ogygia/machine'), 'runDef' | 'graph'>;

let runtime: Runtime | null = null;

/** The machine runtime in its rules build: `graph()` draws only there. */
async function rules_runtime(): Promise<Runtime> {
	if (runtime !== null) return runtime;
	Reflect.set(globalThis, '__OGYGIA_RULES__', true);
	const { runDef, graph } = await import('@ogygia/machine');
	return (runtime = { runDef, graph });
}

const SOURCE = /\.(ts|svelte)$/;
const DEFINES = /machine<|definition<|Definition</;

function sources(dir: string): string[] {
	const out: string[] = [];
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const at = join(dir, e.name);
		if (e.isDirectory()) out.push(...sources(at));
		else if (SOURCE.test(e.name) && !e.name.endsWith('.d.ts')) out.push(at);
	}
	return out;
}

/** The parsed programs of a source file: a module, or a component's scripts. */
function programs(file: string, text: string): unknown[] {
	if (!file.endsWith('.svelte')) return [parseAst(text, { lang: 'ts' })];
	const ast = parse_svelte(text, { modern: true });
	return [ast.module?.content, ast.instance?.content].filter((p) => p !== undefined);
}

const ident = (text: string): string => text.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');

const line_at = (text: string, at: number): number => text.slice(0, at).split('\n').length;

/** Every machine definition under `root`'s packages, and every definer call that is not data. */
export async function definitions(
	root: string
): Promise<{ found: Found[]; unreadable: Unreadable[] }> {
	const { runDef, graph } = await rules_runtime();
	const found: Found[] = [];
	const unreadable: Unreadable[] = [];
	const packages = join(root, 'packages');
	for (const pkg of readdirSync(packages).sort()) {
		const src = join(packages, pkg, 'src');
		if (!existsSync(src)) continue;
		for (const path of sources(src).sort()) {
			const text = readFileSync(path, 'utf8');
			if (!DEFINES.test(text)) continue;
			const file = relative(root, path);
			const stem = basename(path).replace(SOURCE, '');
			for (const program of programs(path, text)) {
				const { defs, unread } = read_definitions(program);
				for (const u of unread) unreadable.push({ file, line: line_at(text, u.at), why: u.why });
				for (const d of defs) {
					const after = Object.fromEntries(
						Object.entries(d.after).map(([state, t]) => [
							state,
							{ to: t.to, ms: t.ms ?? (() => 0) }
						])
					);
					const def = runDef({ name: d.name, initial: d.initial, steps: d.steps, after } as never);
					found.push({
						pkg,
						file,
						module: `Machine_${ident(pkg)}_${ident(stem)}_${ident(d.name)}`,
						graph: graph(def)
					});
				}
			}
		}
	}
	return { found, unreadable };
}

function tla_string(text: string): string {
	if (!/^[\x20-\x7e]*$/.test(text) || /["\\]/.test(text))
		throw new Error(`formal: "${text}" cannot be a TLA+ string as it is written`);
	return `"${text}"`;
}

const set_of = (names: readonly string[]): string =>
	names.length === 0 ? '{}' : `{${names.map(tla_string).join(', ')}}`;

/** The module of one definition: its states and steps as data, and one action per step. */
export function module_text(f: Found): string {
	const g = f.graph;
	const names = g.states.map((s) => s.kind);
	const actions: string[] = [];
	const seen = new Set<string>();
	const action = (name: string, body: string): void => {
		if (seen.has(name))
			throw new Error(`formal: ${f.module} has two steps named ${name}: rename a state`);
		seen.add(name);
		actions.push(`${name} == ${body}`);
	};
	for (const s of g.states)
		for (const to of s.steps)
			action(
				`Go_${ident(s.kind)}_${ident(to)}`,
				`~stopped /\\ state = ${tla_string(s.kind)} /\\ state' = ${tla_string(to)} /\\ UNCHANGED stopped`
			);
	for (const s of g.states)
		if (s.after !== null)
			action(
				`After_${ident(s.kind)}_${ident(s.after.to)}`,
				`~stopped /\\ state = ${tla_string(s.kind)} /\\ state' = ${tla_string(s.after.to)} /\\ UNCHANGED stopped`
			);
	action('Stop', "~stopped /\\ stopped' = TRUE /\\ UNCHANGED state");
	const timed = g.states.filter((s) => s.after !== null);
	const steps = g.states
		.map(
			(s, i) =>
				`${i === 0 ? '    CASE' : '      []'} s = ${tla_string(s.kind)} -> ${set_of(s.steps)}`
		)
		.join('\n');
	const after =
		timed.length === 0
			? '[s \\in {} |-> "none"]'
			: `[s \\in ${set_of(timed.map((s) => s.kind))} |->\n    CASE ${timed
					.map((s) => `s = ${tla_string(s.kind)} -> ${tla_string(s.after!.to)}`)
					.join('\n      [] ')}]`;
	return `---- MODULE ${f.module} ----
\\* The machine ${tla_string(g.name)} of ${f.file}, as its definition's graph() draws it.
\\* Generated by \`pnpm formal:write\`: do not edit.
VARIABLES state, stopped
vars == <<state, stopped>>

Name == ${tla_string(g.name)}
States == ${set_of(names)}
Initial == ${tla_string(g.initial)}
Steps == [s \\in States |->
${steps}]
After == ${after}
Final == {s \\in States : Steps[s] = {}}

Init == state = Initial /\\ stopped = FALSE

${actions.join('\n')}

Next ==
${seen.size === 0 ? '' : [...seen].map((a) => `    \\/ ${a}`).join('\n')}

Spec == Init /\\ [][Next]_vars

TypeOK == state \\in States /\\ stopped \\in BOOLEAN
====
`;
}

/** Each module file's name and text, as the definitions under `root` make them. */
export async function expected(
	root: string
): Promise<{ modules: Map<string, string>; failures: string[] }> {
	const { found, unreadable } = await definitions(root);
	const failures = unreadable.map(
		(u) =>
			`${u.file}:${u.line}: a machine definition the models cannot read (${u.why}); write it as data, in place or as a const of its module`
	);
	const modules = new Map<string, string>();
	for (const f of found) {
		const file = `${f.module}.tla`;
		if (modules.has(file)) {
			failures.push(
				`${f.file}: a second machine named "${f.graph.name}" in one file: name each machine apart`
			);
			continue;
		}
		modules.set(file, module_text(f));
	}
	return { modules, failures };
}

/** What differs between `dir` and the modules the definitions under `root` make. */
export async function drift(root: string, dir: string): Promise<string[]> {
	const { modules, failures } = await expected(root);
	const out = [...failures];
	const have = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.tla')) : [];
	for (const [file, text] of modules) {
		const at = join(dir, file);
		if (!existsSync(at)) out.push(`${file}: a machine with no generated module`);
		else if (readFileSync(at, 'utf8') !== text)
			out.push(`${file}: no longer matches its machine's definition`);
	}
	for (const file of have)
		if (!modules.has(file)) out.push(`${file}: a module whose machine is gone`);
	return out;
}

/** Writes the modules into `dir`, removing those whose machine is gone. */
export async function write(root: string, dir: string): Promise<string[]> {
	const { modules, failures } = await expected(root);
	mkdirSync(dir, { recursive: true });
	for (const file of readdirSync(dir))
		if (file.endsWith('.tla') && !modules.has(file)) rmSync(join(dir, file));
	for (const [file, text] of modules) writeFileSync(join(dir, file), text);
	return failures;
}

async function main(): Promise<void> {
	if (process.argv.includes('--write')) {
		const failures = await write(ROOT, MACHINES_DIR);
		for (const f of failures) console.error(`formal: ${f}`);
		console.log(`formal: wrote ${readdirSync(MACHINES_DIR).length} machine modules`);
		if (failures.length > 0) process.exit(1);
		return;
	}
	const failures = await drift(ROOT, MACHINES_DIR);
	if (failures.length === 0) return;
	for (const f of failures) console.error(`formal: ${f}`);
	console.error('formal: run `pnpm formal:write` to make the modules again');
	process.exit(1);
}

if (process.argv[1] === import.meta.filename) await main();
