/**
 * COVERAGE: what a run reached, for a search to steer by. Two kinds:
 *
 * - **Machine steps.** Every machine of the packages a simulated app runs is plain data
 *   (`$machine<S>()({ name, initial, steps })`): one path per step. So the steps,
 *   `name: from -> to`, are the targets: {@link universe} reads them from the source, and a run's
 *   reached steps come from each document's machine moves (`__ogygia_moves()`, rules builds).
 *   A `flights()` is a machine too: its entries move under the flights' own `name`.
 * - **Buggify points.** Each rare branch a run was asked about, whether the swarm turned it on, and
 *   how often it fired (`World.buggified`).
 *
 * Every realm: each document's moves, and each server instance's (core's server rules keep them
 * under `Symbol.for('ogygia.server.moves')`, in the instance's own registry).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { analyze, type Scope } from 'periscopic';
import { parseAst } from 'rolldown/parseAst';

/** One machine's definition, as its source spells it. */
export interface MachineDef {
	readonly name: string;
	/** The package it is in (`core`, `federation`, ...). */
	readonly pkg: string;
	readonly file: string;
	readonly initial: string;
	readonly steps: Readonly<Record<string, readonly string[]>>;
}

/** The packages whose machines a simulated app can run (in a page or on its server). */
const PACKAGES = ['machine', 'core', 'federation', 'postrender', 'router', 'flags'];

type Node = { type: string; [k: string]: unknown };

const is = (n: unknown, type: string): n is Node =>
	typeof n === 'object' && n !== null && (n as Node).type === type;

/** The node under `as const`, `satisfies` and parentheses. */
function bare(n: unknown): unknown {
	while (
		is(n, 'TSAsExpression') ||
		is(n, 'TSSatisfiesExpression') ||
		is(n, 'ParenthesizedExpression')
	)
		n = (n as Node).expression;
	return n;
}

const literal = (n: unknown): string | null => {
	const b = bare(n);
	return is(b, 'Literal') && typeof b.value === 'string' ? b.value : null;
};

/** An object literal's property `key`. */
function prop(o: Node, key: string): unknown {
	for (const p of o.properties as Node[]) {
		if (!is(p, 'Property')) continue;
		const k = p.key as Node;
		if ((is(k, 'Identifier') && k.name === key) || literal(k) === key) return p.value;
	}
	return undefined;
}

/** A `steps` object (inline, or a const of the file), as data; null when it is not plain. */
function steps_of(n: unknown, consts: Map<string, unknown>): Record<string, string[]> | null {
	let o = bare(n);
	if (is(o, 'Identifier')) o = bare(consts.get(o.name as string));
	if (!is(o, 'ObjectExpression')) return null;
	const out: Record<string, string[]> = {};
	for (const p of o.properties as Node[]) {
		if (!is(p, 'Property')) return null;
		const k = p.key as Node;
		const from = is(k, 'Identifier') ? (k.name as string) : literal(k);
		const v = bare(p.value);
		if (from === null || !is(v, 'ArrayExpression')) return null;
		const to = (v.elements as unknown[]).map(literal);
		if (to.some((t) => t === null)) return null;
		out[from] = to as string[];
	}
	return out;
}

/** What a file's `fresh` asks of a flights can find: none made, only a kept answer, or anything. */
type Fresh = 'never' | 'kept' | 'any';

/** A test that holds only when no flight is out: `!x.flying`, alone or beside others under `&&`. */
function no_flight_out(test: unknown): boolean {
	if (is(test, 'LogicalExpression') && test.operator === '&&')
		return no_flight_out(test.left) || no_flight_out(test.right);
	return (
		is(test, 'UnaryExpression') &&
		test.operator === '!' &&
		is(test.argument, 'MemberExpression') &&
		is((test.argument as Node).property, 'Identifier') &&
		((test.argument as Node).property as Node).name === 'flying'
	);
}

/** A machine definition as its source spells it, and where its call starts. */
export interface ReadDefinition {
	readonly name: string;
	readonly initial: string;
	readonly steps: Readonly<Record<string, readonly string[]>>;
	/** Each state that ends on its own: its step, and its `ms` when written as a number. */
	readonly after: Readonly<Record<string, { readonly to: string; readonly ms: number | null }>>;
	/** The offset of the definition's call in the source. */
	readonly at: number;
}

/** A definer call whose definition is not plain data, and why. */
export interface Unread {
	readonly at: number;
	readonly why: string;
}

/** A state's timeout config as data; null when it is not plain. */
function after_of(
	n: unknown,
	consts: Map<string, unknown>
): Record<string, { to: string; ms: number | null }> | null {
	let o = bare(n);
	if (o === undefined) return {};
	if (is(o, 'Identifier')) o = bare(consts.get(o.name as string));
	if (!is(o, 'ObjectExpression')) return null;
	const out: Record<string, { to: string; ms: number | null }> = {};
	for (const p of o.properties as Node[]) {
		if (!is(p, 'Property')) return null;
		const k = p.key as Node;
		const from = is(k, 'Identifier') ? (k.name as string) : literal(k);
		const v = bare(p.value);
		if (from === null || !is(v, 'ObjectExpression')) return null;
		const to = literal(prop(v, 'to'));
		if (to === null) return null;
		const ms = bare(prop(v, 'ms'));
		out[from] = { to, ms: is(ms, 'Literal') && typeof ms.value === 'number' ? ms.value : null };
	}
	return out;
}

/**
 * The names a module calls a definer by. `definers`: its own names, each import of one under
 * another, and each const that is one (`const alias = runDefinition`). `made`: each const that holds a
 * definer already given its types (`const make = runDefinition<S>()`), so a call of it is a definition.
 * `followed`: the names of both that the module bound itself, each of whose uses the reader must
 * be able to follow.
 */
interface Definers {
	readonly definers: ReadonlyMap<string, string>;
	readonly made: ReadonlyMap<string, string>;
	readonly followed: ReadonlySet<string>;
	/** Each name a use of `id` reads is the module's own definer, not a binding that shadows it. */
	readonly reads_definer: (id: Node) => boolean;
}

/** Node types periscopic opens no scope for, though each is one that keeps its `var`s too, as a
 *  function does. */
const VAR_SCOPES: ReadonlySet<string> = new Set(['TSModuleBlock', 'StaticBlock']);

/**
 * `n`, with a `namespace` body and a class's `static {}` each read as a function's body, and a
 * constructor's parameter property as its parameter, so periscopic scopes and binds them; `n`
 * itself where none is below it. Identifiers are never copied.
 */
function scoped(n: unknown): unknown {
	if (Array.isArray(n)) {
		const out = n.map(scoped);
		return out.some((c, i) => c !== n[i]) ? out : n;
	}
	if (typeof n !== 'object' || n === null) return n;
	if (is(n, 'TSParameterProperty')) return scoped(n.parameter);
	const node = n as Node;
	let out = node;
	for (const [k, v] of Object.entries(node)) {
		if (typeof v !== 'object' || v === null) continue;
		const c = scoped(v);
		if (c === v) continue;
		if (out === node) out = { ...node };
		out[k] = c;
	}
	return VAR_SCOPES.has(node.type)
		? { type: 'ArrowFunctionExpression', params: [], body: { ...out, type: 'BlockStatement' } }
		: out;
}

/**
 * Whether each identifier of a module reads a binding of the module, or of a const that keeps a
 * definer (one whose declarator's name is in `kept`), and not a parameter or other local of the
 * same name: a name bound in a function or a block, by anything but a const the reader follows, is
 * the app's own, whatever its name.
 */
function binding_reader(ast: unknown, kept: ReadonlySet<Node>): (id: Node) => boolean {
	const program = ast as Node;
	// @why periscopic opens a scope for `export { x } from '…'` and never leaves it, so every later declaration lands in it (test: test/coverage.test.ts › reads a parameter or local named like a definer, after a re-export, as the app's own, and still says the definer itself)
	const scoped_program = scoped({
		...program,
		body: (program.body as Node[]).filter(
			(n) => !is(n, 'ExportNamedDeclaration') || n.source == null
		)
	}) as Node;
	const { map, scope: root } = analyze(scoped_program as never);
	const scope_of = new Map<Node, Scope>();
	const visit = (n: unknown, s: Scope): void => {
		if (Array.isArray(n)) {
			for (const c of n) visit(c, s);
			return;
		}
		if (typeof n !== 'object' || n === null) return;
		const here = map.get(n as never) ?? s;
		if (is(n, 'Identifier')) scope_of.set(n as Node, here);
		for (const v of Object.values(n)) if (typeof v === 'object') visit(v, here);
	};
	visit(scoped_program.body, root);
	return (id) => {
		const name = id.name as string;
		const owner = scope_of.get(id)?.find_owner(name) ?? null;
		if (owner === null || owner === root) return true;
		const decl = owner.declarations.get(name) as Node | undefined;
		if (!is(decl, 'VariableDeclaration')) return false;
		const binds = (decl.declarations as Node[]).find(
			(d) => is(d.id, 'Identifier') && d.id.name === name
		);
		return binds !== undefined && kept.has(binds.id as Node);
	};
}

/** The package the definers come from. */
const MACHINE_PACKAGE = '@ogygia/machine';

/** The runtime's maker of a definition from a config it is handed at run time. */
const RUN_DEF = 'runDef';

/** The machine package's source folder, from the packages folder. */
const MACHINE_SRC_DIR = 'machine/src/';

/** The machine package's source, from the repository root. */
const MACHINE_SRC = `packages/${MACHINE_SRC_DIR}`;

/** Whether an import or export source names one of the machine package's source files by a path
 *  relative to `from` (the module's path from the repository root). */
const relative_machine_source = (source: string | null, from: string | undefined): boolean =>
	source !== null &&
	from !== undefined &&
	source.startsWith('.') &&
	posix.join(posix.dirname(from), source).startsWith(MACHINE_SRC);

/** Whether an import or export source is where the definers come from: the package, or one of its
 *  source files by a relative path from `from`. */
const may_hold_definers = (source: string | null, from: string | undefined): boolean =>
	source === MACHINE_PACKAGE ||
	(source?.startsWith(`${MACHINE_PACKAGE}/`) ?? false) ||
	relative_machine_source(source, from);

/** The node under `as const`, `satisfies`, parentheses and type arguments given with no call. */
function bare_value(n: unknown): unknown {
	let b = bare(n);
	while (is(b, 'TSInstantiationExpression')) b = bare(b.expression);
	return b;
}

/** The definer a `definer` expression names, by its own name, or null. A definer is only ever
 *  reached by a name the module binds: one read off an object is refused (`unfollowed`). */
function named_definer(n: unknown, d: Definers): string | null {
	const b = bare_value(n);
	return is(b, 'Identifier') && d.reads_definer(b)
		? (d.definers.get(b.name as string) ?? null)
		: null;
}

function definers_of(ast: unknown): Definers {
	const definers = new Map<string, string>([...DEFINERS].map((d) => [d, d]));
	const made = new Map<string, string>();
	const followed = new Set<string>();
	for (const s of (ast as Node).body as Node[])
		if (is(s, 'ImportDeclaration'))
			for (const spec of s.specifiers as Node[]) {
				const imported = spec.imported as Node | undefined;
				const name = is(imported, 'Identifier') ? (imported.name as string) : literal(imported);
				if (is(spec, 'ImportSpecifier') && name !== null && DEFINERS.has(name)) {
					const local = (spec.local as Node).name as string;
					definers.set(local, name);
					followed.add(local);
				}
			}
	const declared: Array<{ node: Node; id: string; init: unknown }> = [];
	walk(ast, (n) => {
		if (is(n, 'VariableDeclarator') && is(n.id, 'Identifier'))
			declared.push({ node: n.id, id: n.id.name as string, init: n.init });
	});
	const kept = new Set<Node>();
	const reads_definer = binding_reader(ast, kept);
	const definer_named = (n: unknown): string | null =>
		is(n, 'Identifier') && reads_definer(n) ? (definers.get(n.name as string) ?? null) : null;
	for (let grew = true; grew;) {
		grew = false;
		for (const { node, id, init } of declared) {
			if (kept.has(node)) continue;
			const call = bare(init);
			const alias = definer_named(bare_value(init));
			const given = is(call, 'CallExpression') ? definer_named(bare_value(call.callee)) : null;
			if (alias !== null) definers.set(id, alias);
			else if (given !== null) made.set(id, given);
			else continue;
			kept.add(node);
			followed.add(id);
			grew = true;
		}
	}
	return { definers, made, followed, reads_definer };
}

/** The definer of a `definer<S>()({ ... })` or `made({ ... })` call (by its own name), or null. */
function definer_of(n: Node, d: Definers): string | null {
	const callee = bare_value(n.callee);
	if (is(callee, 'Identifier') && d.made.has(callee.name as string))
		return d.reads_definer(callee) ? d.made.get(callee.name as string)! : null;
	return is(callee, 'CallExpression') ? named_definer(callee.callee, d) : null;
}

/** Node types whose non-computed `key` (or `property`) is a name, not a value. */
const NAMED_BY_KEY: ReadonlySet<string> = new Set([
	'Property',
	'PropertyDefinition',
	'MethodDefinition'
]);

/** Whether an identifier under `parent` at `key` names a binding rather than a value (a
 *  property's name, a declaration, an import, a type). */
function not_a_use(parent: Node, key: string): boolean {
	const type = parent.type;
	if (type === 'MemberExpression') return key === 'property' && parent.computed !== true;
	if (NAMED_BY_KEY.has(type)) return key === 'key' && parent.computed !== true;
	if (type === 'VariableDeclarator') return key === 'id';
	if (type === 'ExportSpecifier') return key === 'exported';
	return type.startsWith('Import') || (type.startsWith('TS') && !WRAPPERS.has(type));
}

/** A node, the node it is under, and its key there. */
interface At {
	readonly node: Node;
	readonly key: string;
}

const WRAPPERS: ReadonlySet<string> = new Set([
	'TSAsExpression',
	'TSSatisfiesExpression',
	'TSInstantiationExpression',
	'TSNonNullExpression',
	'ParenthesizedExpression'
]);

/** The first of `up` (nearest first) that is not a wrapper of the value below it. */
function holder(up: readonly At[], from: number): number {
	let i = from;
	while (i < up.length && WRAPPERS.has(up[i]!.node.type) && up[i]!.key === 'expression') i++;
	return i;
}

/** Whether the value at `up[i]` is kept by a const the reader follows. */
const kept = (up: readonly At[], i: number, d: Definers): boolean =>
	i < up.length &&
	is(up[i]!.node, 'VariableDeclarator') &&
	up[i]!.key === 'init' &&
	is(up[i]!.node.id, 'Identifier') &&
	d.followed.has((up[i]!.node.id as Node).name as string);

const called = (up: readonly At[], i: number): boolean =>
	i < up.length && is(up[i]!.node, 'CallExpression') && up[i]!.key === 'callee';

/** Whether a use of `name` (with `up` above it, nearest first) is one the reader follows. Only the
 *  machine package's own modules (`own`) export a definer: they are where the definers come from. */
function followed_use(name: string, up: readonly At[], d: Definers, own: boolean): boolean {
	const first = up[0]!;
	if (is(first.node, 'ExportSpecifier')) return own && d.definers.has(name);
	const i = holder(up, 0);
	if (d.made.has(name)) return called(up, i);
	if (kept(up, i, d)) return true;
	if (!called(up, i)) return false;
	const j = holder(up, i + 1);
	return called(up, j) || kept(up, j, d);
}

/** The name an import or export specifier takes, gives or binds (`key`). */
function spec_name(spec: Node, key: 'local' | 'exported' | 'imported'): string | null {
	const n = spec[key] as Node;
	return is(n, 'Identifier') ? (n.name as string) : literal(n);
}

const RUN_DEF_WHY = `${RUN_DEF} makes a definition from a config handed to it at run time, which the reader cannot see: write $machine<S>()({ ... }) instead`;

/** A string literal, or a template literal with nothing in it, as its text; null else. */
function text_of(n: unknown): string | null {
	const b = bare(n);
	if (is(b, 'TemplateLiteral') && (b.expressions as unknown[]).length === 0)
		return (((b.quasis as Node[])[0]!.value as { cooked: string }).cooked ?? null) as string;
	return literal(b);
}

/** A key read off a name bound to where the definers come from that is not written out: it may be
 *  any of them. */
const COMPUTED = 'a computed key';

/** Whether `n` is a name the module bound by an import from where the definers come from. */
const bound_to = (n: unknown, bound: ReadonlySet<string>): boolean => {
	const b = bare_value(n);
	return is(b, 'Identifier') && bound.has(b.name as string);
};

/** The definer's name a member read or a destructured key names, off a name the module imported
 *  from where the definers come from (`x.runDefinition`, `x['runDefinition']`, `const { runDefinition } = x`), or
 *  null. A field of that name on anything else is the app's own: a definer reaches it only through
 *  a name the module binds, whose every use is followed. */
function definer_key(n: unknown, up: readonly At[], bound: ReadonlySet<string>): string | null {
	const definer = (name: string | null): string | null =>
		name !== null && (DEFINERS.has(name) || name === RUN_DEF) ? name : null;
	if (is(n, 'MemberExpression') && bound_to(n.object, bound)) {
		const p = n.property as Node;
		if (n.computed !== true) return definer(is(p, 'Identifier') ? (p.name as string) : null);
		return definer(text_of(p)) ?? (text_of(p) === null ? COMPUTED : null);
	}
	if (is(n, 'Property') && n.computed !== true && is(up[0]?.node, 'ObjectPattern')) {
		const from = up[1];
		const source =
			from === undefined
				? undefined
				: is(from.node, 'VariableDeclarator') && from.key === 'id'
					? from.node.init
					: is(from.node, 'AssignmentExpression') && from.key === 'left'
						? from.node.right
						: undefined;
		if (!bound_to(source, bound)) return null;
		const k = n.key as Node;
		return definer(is(k, 'Identifier') ? (k.name as string) : literal(k));
	}
	return null;
}

/** Whether an import or export carries types only (`import type`, `export type`): no value, so
 *  no definer, passes through it. */
const type_only = (n: Node): boolean => n.importKind === 'type' || n.exportKind === 'type';

/** The names a module imports from where the definers come from (`from`: its path). */
function bound_names(ast: unknown, from: string | undefined): Set<string> {
	const out = new Set<string>();
	for (const s of (ast as Node).body as Node[])
		if (is(s, 'ImportDeclaration') && !type_only(s) && may_hold_definers(literal(s.source), from))
			for (const spec of s.specifiers as Node[]) out.add((spec.local as Node).name as string);
	return out;
}

/**
 * Each way the module reaches the machine package, or a definer, that the reader cannot follow.
 * The reader follows only the plain forms: a named import of a definer (`import { machine }`,
 * `import { machine as make }`), a definition (`definer<S>()({ ... })`, `made({ ... })`) and a
 * const that keeps a definer (`const make = definer<S>()`, `const alias = definer`). Anything else
 * could make a machine the reader never sees, so it is said, with its place: the package imported
 * whole (`import * as`, a default import) or at run time (`import()`, `require`,
 * `createRequire(...)(...)`), re-exported whole (`export *`), a definer re-exported from anywhere
 * (only the machine package's own modules, `own`, export the definers) or kept in an exported
 * const, a definer's name read off any object or taken out of one, and `runDef`.
 */
function unfollowed(ast: unknown, d: Definers, own: boolean, from: string | undefined): Unread[] {
	const out: Unread[] = [];
	const say = (n: Node, why: string): void => void out.push({ at: n.start as number, why });
	const bound = bound_names(ast, from);
	const whole = (source: string | null): boolean =>
		may_hold_definers(source, from) && !(own && relative_machine_source(source, from));
	const visit = (n: unknown, up: At[]): void => {
		if (Array.isArray(n)) {
			for (const c of n) visit(c, up);
			return;
		}
		if (typeof n !== 'object' || n === null) return;
		const node = n as Node;
		if (type_only(node)) return;
		if (is(node, 'ImportDeclaration'))
			for (const spec of node.specifiers as Node[]) {
				if (is(spec, 'ImportSpecifier') && spec_name(spec, 'imported') === RUN_DEF)
					say(spec, RUN_DEF_WHY);
				else if (!is(spec, 'ImportSpecifier') && whole(literal(node.source)))
					say(
						spec,
						`${literal(node.source)!} is imported whole here, so the definers of ${MACHINE_PACKAGE} can be reached where the reader cannot follow them: import each name you use by name, import { machine, scope } from '${MACHINE_PACKAGE}'`
					);
			}
		if (is(node, 'ImportExpression') && whole(literal(node.source)))
			say(
				node,
				`a dynamic import of ${MACHINE_PACKAGE} hands its definers on where the reader cannot follow them: import { machine } from '${MACHINE_PACKAGE}' at the top of the module`
			);
		if (is(node, 'CallExpression') && (node.arguments as unknown[]).some((a) => whole(text_of(a))))
			say(
				node,
				`${MACHINE_PACKAGE} is loaded here at run time (require, createRequire), which hands its definers on where the reader cannot follow them: import { machine } from '${MACHINE_PACKAGE}' at the top of the module`
			);
		if (is(node, 'ExportAllDeclaration') && whole(literal(node.source)))
			say(
				node,
				`${MACHINE_PACKAGE} is re-exported whole here, so a module that imports from here reaches its definers where the reader cannot follow them: import each name you use by name from '${MACHINE_PACKAGE}' where it is used`
			);
		if (is(node, 'ExportNamedDeclaration') && node.source != null) {
			for (const spec of node.specifiers as Node[]) {
				const local = spec_name(spec, 'local') ?? '';
				if (local === RUN_DEF && may_hold_definers(literal(node.source), from))
					say(spec, RUN_DEF_WHY);
				else if (DEFINERS.has(local) && !own)
					say(
						spec,
						`${local} makes machines, and is re-exported here, so a module that imports it from here makes machines the reader cannot follow: import { ${local} } from '${MACHINE_PACKAGE}' where it is used`
					);
			}
			return;
		}
		const key = definer_key(node, up, bound);
		if (key !== null)
			say(
				node,
				key === COMPUTED
					? `${COMPUTED} is read here off a name imported from where the definers of ${MACHINE_PACKAGE} come from, so it may be one the reader cannot follow: read each name you use by name`
					: `${key} is read here off a name imported from where the definers of ${MACHINE_PACKAGE} come from, where the reader cannot follow it: import { ${key} } from '${MACHINE_PACKAGE}' by name`
			);
		if (
			is(node, 'VariableDeclarator') &&
			is(node.id, 'Identifier') &&
			d.followed.has(node.id.name as string) &&
			is(up[1]?.node, 'ExportNamedDeclaration')
		)
			say(
				node,
				`${node.id.name as string} keeps a definer and is exported, so a module that imports it makes machines the reader cannot follow: export the definer under its own name, and keep the const in this module`
			);
		if (is(node, 'Identifier') && up.length > 0 && !not_a_use(up[0]!.node, up[0]!.key)) {
			const name = node.name as string;
			if (d.followed.has(name) && d.reads_definer(node) && !followed_use(name, up, d, own))
				say(
					node,
					`${name} makes machines, and is used here in a way the reader cannot follow: call it in place, or keep it in a const`
				);
		}
		for (const [key, v] of Object.entries(node))
			if (typeof v === 'object' && v !== null) {
				if (typeof node.type !== 'string') visit(v, up);
				else if (Array.isArray(v)) for (const c of v) visit(c, [{ node, key }, ...up]);
				else visit(v, [{ node, key }, ...up]);
			}
	};
	visit(ast, []);
	return out;
}

/** Whether a source file may define a machine or a flights: it names a definer, `runDef`, a
 *  flights maker or the machine package (its source too) somewhere (a renamed import still names
 *  it, a namespace import reaches every definer, and a call needs no type arguments). */
export function may_define(source: string): boolean {
	for (const name of DEFINERS) if (source.includes(name)) return true;
	if (source.includes(RUN_DEF)) return true;
	if (source.includes(MACHINE_PACKAGE) || source.includes(`/${MACHINE_SRC_DIR}`)) return true;
	return source.includes('flights') || source.includes('Flights');
}

/**
 * Every machine definition in a parsed module (`$machine<S>()({ ... })`, the runtime's `definition`
 * and the tests' `runDefinition`), read as data: its steps written in place or a const of the
 * module, or a call of a definer kept in a const. A definer call whose name, initial, steps or
 * timeouts are not plain data is `unread`, with the reason, and so is each way the module reaches
 * the machine package or a definer that the reader cannot follow. `own`: a module of the machine
 * package itself, which exports the definers. `from`: the module's path from the repository root,
 * so an import of the machine package's source by a relative path is read as one of the package.
 */
export function read_definitions(
	ast: unknown,
	{ own = false, from }: { readonly own?: boolean; readonly from?: string } = {}
): { defs: ReadDefinition[]; unread: Unread[] } {
	const consts = new Map<string, unknown>();
	for (const s of (ast as Node).body as Node[])
		if (is(s, 'VariableDeclaration'))
			for (const d of s.declarations as Node[])
				if (is(d.id, 'Identifier')) consts.set(d.id.name as string, d.init);
	const definers = definers_of(ast);
	const defs: ReadDefinition[] = [];
	const unread: Unread[] = [];
	const not_data = (at: number, what: string): void =>
		void unread.push({
			at,
			why: `${what}: write it as data, in place or as a const of its module`
		});
	walk(ast, (n) => {
		if (!is(n, 'CallExpression') || definer_of(n, definers) === null) return;
		const at = n.start as number;
		const config = bare((n.arguments as unknown[])[0]);
		if (!is(config, 'ObjectExpression')) return not_data(at, 'its config is not an object literal');
		const name = literal(prop(config, 'name'));
		if (name === null) return not_data(at, 'its name is not a string literal');
		const initial = literal(prop(config, 'initial'));
		if (initial === null) return not_data(at, `${name}: its initial is not a string literal`);
		const steps = steps_of(prop(config, 'steps'), consts);
		if (steps === null)
			return not_data(at, `${name}: its steps are not an object literal of string lists`);
		const after = after_of(prop(config, 'after'), consts);
		if (after === null) return not_data(at, `${name}: its after is not an object literal`);
		defs.push({ name, initial, steps, after, at });
	});
	unread.push(...unfollowed(ast, definers, own, from));
	unread.sort((a, b) => a.at - b.at);
	return { defs, unread };
}

function walk(n: unknown, visit: (n: Node) => void): void {
	if (Array.isArray(n)) {
		for (const c of n) walk(c, visit);
		return;
	}
	if (typeof n !== 'object' || n === null) return;
	if (typeof (n as Node).type === 'string') visit(n as Node);
	for (const v of Object.values(n)) if (typeof v === 'object') walk(v, visit);
}

function files(dir: string): string[] {
	const out: string[] = [];
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const at = join(dir, e.name);
		if (e.isDirectory()) out.push(...files(at));
		else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) out.push(at);
	}
	return out;
}

/**
 * Every machine the packages define, by name, read from their source: `$machine<S>()({ ... })`,
 * and `runDefinition<S>()({ ... })` (`definition` inside the machine package) with a literal name,
 * and each `flights({ name })` (its entries' steps, from flights' own `ENTRY_STEPS`).
 */
/** The calls a machine definition is made by. */
const DEFINERS: ReadonlySet<string> = new Set(['$machine', 'definition', 'runDefinition']);
/** What makes a flights: the public maker, and the runtime's plain one (no world or weigh). */
const FLIGHTS_MAKERS: ReadonlySet<string> = new Set(['flights', 'plainFlights']);

export function universe(root: string): Map<string, MachineDef> {
	const out = new Map<string, MachineDef>();
	const flights_named: Array<{
		name: string;
		pkg: string;
		file: string;
		/** `keep: 0`: it keeps no answer. */
		keeps_none: boolean;
		/** What its file's `fresh` asks (`.get(input, { fresh })`) can find. */
		fresh: Fresh;
	}> = [];
	let flights_steps: Record<string, string[]> | null = null;
	for (const pkg of PACKAGES)
		for (const file of files(join(root, 'packages', pkg, 'src'))) {
			const source = readFileSync(file, 'utf8');
			if (!may_define(source)) continue;
			const ast = parseAst(source, { lang: 'ts' }) as unknown as Node;
			const definers = definers_of(ast);
			const consts = new Map<string, unknown>();
			for (const s of ast.body as Node[])
				if (is(s, 'VariableDeclaration'))
					for (const d of s.declarations as Node[])
						if (is(d.id, 'Identifier')) consts.set(d.id.name as string, d.init);
			const rel = file.slice(root.length + 1);
			// (flights' own entry steps: a table of data, `ENTRY_STEPS`, every flights' targets)
			if (pkg === 'machine' && rel.endsWith('flights.ts') && consts.has('ENTRY_STEPS'))
				flights_steps = steps_of(consts.get('ENTRY_STEPS'), consts);
			// (a forced run, `get(input, { fresh })`, anywhere in the file: the only way an entry goes
			// flying -> flying or kept -> flying; one asked only under `!seen.flying`, a peek showing no
			// flight out, runs a kept answer again and never replaces a flight)
			const fresh_asks: Node[] = [];
			const idle_only = new Set<Node>();
			walk(ast, (n) => {
				if (
					is(n, 'CallExpression') &&
					is(n.callee, 'MemberExpression') &&
					is((n.callee as Node).property, 'Identifier') &&
					((n.callee as Node).property as Node).name === 'get' &&
					(n.arguments as unknown[]).some(
						(a) => is(a, 'ObjectExpression') && prop(a, 'fresh') !== undefined
					)
				)
					fresh_asks.push(n);
				if (is(n, 'IfStatement') && no_flight_out(n.test))
					walk(n.consequent, (c) => void idle_only.add(c));
			});
			const fresh: Fresh =
				fresh_asks.length === 0
					? 'never'
					: fresh_asks.every((n) => idle_only.has(n))
						? 'kept'
						: 'any';
			const named_here = flights_named.length;
			for (const d of read_definitions(ast).defs)
				out.set(d.name, { name: d.name, pkg, file: rel, initial: d.initial, steps: d.steps });
			walk(ast, (n) => {
				if (!is(n, 'CallExpression')) return;
				const callee = n.callee as Node;
				const config = bare((n.arguments as unknown[])[0]);
				if (!is(config, 'ObjectExpression')) return;
				if (definer_of(n, definers) !== null) return;
				// flights({ name }), flights.keyed<I>()({ name }), link().flights.keyed<I>()({ name }),
				// plainFlights({ name }), plainFlights.keyed<I>()({ name })
				const names_flights = (n: unknown): boolean =>
					(is(n, 'Identifier') && FLIGHTS_MAKERS.has(n.name as string)) ||
					(is(n, 'MemberExpression') &&
						!n.computed &&
						is(n.property, 'Identifier') &&
						FLIGHTS_MAKERS.has(n.property.name as string));
				const is_flights =
					names_flights(callee) ||
					(is(callee, 'CallExpression') &&
						is(callee.callee, 'MemberExpression') &&
						names_flights((callee.callee as Node).object));
				const name = is_flights ? literal(prop(config, 'name')) : null;
				if (name === null) return;
				const keep = bare(prop(config, 'keep'));
				const keeps_none = is(keep, 'Literal') && keep.value === 0;
				flights_named.push({ name, pkg, file: rel, keeps_none, fresh: 'never' });
			});
			for (let i = named_here; i < flights_named.length; i++) flights_named[i].fresh = fresh;
		}
	// (set in the walk's callback, which the compiler does not follow)
	const generic = flights_steps as Record<string, string[]> | null;
	if (generic !== null)
		for (const { keeps_none, fresh, ...f } of flights_named) {
			// (only the steps its options and its file's calls can take: no `fresh` ask, no forced run;
			// one only when no flight is out, no flight replaced; `keep: 0`, no kept answer)
			const forced_from = (from: string): boolean =>
				fresh === 'any' || (fresh === 'kept' && from === 'kept');
			const flights_steps = Object.fromEntries(
				Object.entries(generic!).map(([from, tos]) => [
					from,
					keeps_none && from === 'kept'
						? []
						: tos.filter(
								(to) => !(keeps_none && to === 'kept') && (to !== 'flying' || forced_from(from))
							)
				])
			);
			const same = out.get(f.name);
			// (a flights named as a machine is: one name in the moves, so its steps are both's)
			const steps = same
				? Object.fromEntries(
						[...new Set([...Object.keys(same.steps), ...Object.keys(flights_steps)])].map((k) => [
							k,
							[...new Set([...(same.steps[k] ?? []), ...(flights_steps![k] ?? [])])]
						])
					)
				: flights_steps;
			out.set(f.name, same ? { ...same, steps } : { ...f, initial: 'flying', steps });
		}
	return out;
}

/** A step as coverage counts it. */
export const step_key = (name: string, from: string, to: string): string =>
	`${name}: ${from} -> ${to}`;

/** Every step of `machines`. */
export function all_steps(machines: Map<string, MachineDef>): Set<string> {
	const out = new Set<string>();
	for (const m of machines.values())
		for (const [from, tos] of Object.entries(m.steps))
			for (const to of tos) out.add(step_key(m.name, from, to));
	return out;
}

/** A move line of `__ogygia_moves()` (`hole#3 idle -> loading`) as a step; null for a stop. */
export function step_of_move(line: string): string | null {
	const m = /^(.+)#\d+ (\S+) -> (\S+)$/.exec(line);
	if (m === null || m[3] === 'stopped') return null;
	return step_key(m[1], m[2], m[3]);
}

/**
 * The lines of a document's move log not read before: the log keeps its last lines and says how
 * many older ones it let go, so the lines past `read` (a count of all lines ever) are the new ones.
 * Returns them and the new count.
 */
export function new_moves(text: string, read: number): { lines: string[]; total: number } {
	const lines = text === '' ? [] : text.split('\n');
	const head = /^\((\d+) earlier moves let go\)$/.exec(lines[0] ?? '');
	const dropped = head ? Number(head[1]) : 0;
	const kept = head ? lines.slice(1) : lines;
	const total = dropped + kept.length;
	return { lines: kept.slice(Math.max(0, kept.length - (total - read))), total };
}

/** What a run reached: steps hit (with counts) and each buggify point's asks. */
export interface RunCoverage {
	readonly steps: Record<string, number>;
	readonly points: Record<string, { on: boolean; asked: number; fired: number }>;
}

/** Coverage over many runs. */
export class Coverage {
	readonly steps = new Map<string, number>();
	readonly points = new Map<string, { asked: number; fired: number }>();

	/** Adds a run; returns what was new: steps and points that fired for the first time. */
	add(run: RunCoverage): string[] {
		const fresh: string[] = [];
		for (const [s, n] of Object.entries(run.steps)) {
			if (!this.steps.has(s)) fresh.push(s);
			this.steps.set(s, (this.steps.get(s) ?? 0) + n);
		}
		for (const [p, c] of Object.entries(run.points)) {
			const had = this.points.get(p);
			if (c.fired > 0 && !(had && had.fired > 0)) fresh.push(`buggify ${p}`);
			this.points.set(p, {
				asked: (had?.asked ?? 0) + c.asked,
				fired: (had?.fired ?? 0) + c.fired
			});
		}
		return fresh;
	}

	/** Steps reached of `machines`' steps, overall and per machine (machines a run touched first). */
	report(machines: Map<string, MachineDef>): {
		reached: number;
		total: number;
		machines_touched: number;
		per_machine: Array<{
			name: string;
			pkg: string;
			reached: number;
			total: number;
			missing: string[];
		}>;
		/** Steps reached that no definition has (a machine named at run time, an illegal move). */
		unknown: string[];
	} {
		const every = all_steps(machines);
		const per_machine = [...machines.values()]
			.map((m) => {
				const steps = Object.entries(m.steps).flatMap(([from, tos]) =>
					tos.map((to) => step_key(m.name, from, to))
				);
				const reached = steps.filter((s) => this.steps.has(s)).length;
				return {
					name: m.name,
					pkg: m.pkg,
					reached,
					total: steps.length,
					missing: steps.filter((s) => !this.steps.has(s))
				};
			})
			.sort((a, b) => b.reached - a.reached || a.name.localeCompare(b.name));
		return {
			reached: [...this.steps.keys()].filter((s) => every.has(s)).length,
			total: every.size,
			machines_touched: per_machine.filter((m) => m.reached > 0).length,
			per_machine,
			unknown: [...this.steps.keys()].filter((s) => !every.has(s)).sort()
		};
	}

	/** The recovery steps of `machines` no run reached: into, out of or between the states a failure
	 *  leads to (a retry, an offline wait, a failure, a stall, a give-up), and a kept answer's keep
	 *  running out (`kept -> gone`). Listed so a new one nothing reaches shows at once. */
	unreached_recovery(machines: Map<string, MachineDef>): string[] {
		const out: string[] = [];
		for (const m of machines.values())
			for (const [from, tos] of Object.entries(m.steps))
				for (const to of tos) {
					const key = step_key(m.name, from, to);
					if (this.steps.has(key)) continue;
					if (RECOVERY.test(from) || RECOVERY.test(to) || (from === 'kept' && to === 'gone'))
						out.push(key);
				}
		return out.sort();
	}
}

/** A state a failure leads to, by its name. */
const RECOVERY = /retry|offline|fail|stall|stuck|timed|timeout|gave|give|lost|refus|expired|again/;
