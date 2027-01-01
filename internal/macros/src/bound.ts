/**
 * What a name the build reads is bound to. A name in a macro's argument is the binding in scope
 * where it is written, never the module's const of that name by spelling: a parameter, a local
 * (`const`, `let`, `var`) or a block's own name shadows it. The build reads a binding's value only
 * when it is the module's own and holds one value: a `const` written nowhere after (neither the
 * name nor a member of it), a function the module declares, or a name it imports. A const object
 * or list holds one value only while no code can reach it to change it: it is not exported, and
 * each use reads a primitive out of it or passes it to a call the build reads. Anything else is
 * null: a value only the runtime has.
 *
 * @packageDocumentation
 */
import { isReference, moduleScopes, type N } from 'ogygia-internal-compilerkit';
import { extract_names, type Scope } from 'periscopic';
import { walk } from 'zimmerframe';
import type { Compiler } from './compiler.ts';
import { MAKERS, RUNTIME } from './makers.ts';

/** A module the build reads names in: its tree, where it is (null: no file), and its scopes. */
export interface Module {
	readonly program: N;
	readonly path: string | null;
	readonly root: Scope;
	readonly scopes: WeakMap<N, Scope>;
}

/** What a name is bound to, where the build may read it. */
export type Bound =
	| { readonly kind: 'global' }
	| { readonly kind: 'const'; readonly init: N }
	| { readonly kind: 'function' }
	| { readonly kind: 'import' };

/** The module `c` compiles. */
export function module_of(c: Compiler): Module {
	return {
		program: c.program,
		path: c.options.path ?? null,
		root: c.tracker.root,
		scopes: c.tracker.scopes
	};
}

/** The module `program` at `path`, with its scopes. */
export function module_from(program: N, path: string | null): Module {
	const { map, scope } = moduleScopes(program);
	return { program, path, root: scope, scopes: map };
}

/** What `name`, read in `scope` of `mod`, is bound to; null when its value is not the build's. */
export function bound(mod: Module, scope: Scope, name: string): Bound | null {
	const owner = scope.find_owner(name);
	if (owner === null) return { kind: 'global' };
	if (owner !== mod.root || unread(mod).has(name)) return null;
	const decl: N = owner.declarations.get(name);
	switch (decl?.type) {
		case 'FunctionDeclaration':
			return decl.id?.name === name ? { kind: 'function' } : null;
		case 'ImportSpecifier':
		case 'ImportDefaultSpecifier':
			return { kind: 'import' };
		case 'VariableDeclaration': {
			if (decl.kind !== 'const') return null;
			const d = (decl.declarations as Array<N>).find(
				(x) => x.id.type === 'Identifier' && x.id.name === name
			);
			return d?.init == null ? null : { kind: 'const', init: d.init };
		}
		default:
			return null;
	}
}

/** Whether `name`, read in `scope` of `mod`, is the module's const the build does not read
 *  because code may write it after it is made. */
export function changed(mod: Module, scope: Scope, name: string): boolean {
	if (scope.find_owner(name) !== mod.root) return false;
	const decl: N = mod.root.declarations.get(name);
	return decl?.type === 'VariableDeclaration' && decl.kind === 'const' && unread(mod).has(name);
}

const UNREAD = new WeakMap<Scope, ReadonlySet<string>>();

/** The nodes that hold one expression and give its value: parentheses, an optional chain's end,
 *  and TypeScript's `as`, `satisfies`, `!`, `<T>x` and `f<T>`. */
const WRAPPERS: ReadonlySet<string> = new Set([
	'ParenthesizedExpression',
	'ChainExpression',
	'TSAsExpression',
	'TSSatisfiesExpression',
	'TSNonNullExpression',
	'TSTypeAssertion',
	'TSInstantiationExpression'
]);

/** `node` with its wrappers taken off. */
export function bare(node: N): N {
	let n = node;
	while (WRAPPERS.has(n?.type)) n = n.expression;
	return n;
}

/** Whether `parent` holds `child` as a wrapper `bare` takes off. */
const wraps = (parent: N, child: N): boolean =>
	WRAPPERS.has(parent?.type) && parent.expression === child;

/** A value no code can change through: a primitive. A function is not one: a call through it, or
 *  through a copy of it, may write to the object that holds it. */
const settled = (n: N): boolean =>
	n?.type === 'Literal' ||
	n?.type === 'TemplateLiteral' ||
	n?.type === 'UnaryExpression' ||
	n?.type === 'BinaryExpression';

/** The value at `keys` in the literal `init`, or null when the build cannot follow them. */
function at(init: N, keys: ReadonlyArray<string | number | null>): N {
	let n = bare(init);
	for (const key of keys) {
		if (key === null) return null;
		if (n?.type === 'ArrayExpression') {
			const el: N = typeof key === 'number' ? n.elements[key] : undefined;
			if (el == null || el.type === 'SpreadElement') return null;
			n = bare(el);
		} else if (n?.type === 'ObjectExpression') {
			const p = (n.properties as Array<N>).find(
				(x) =>
					x.type === 'Property' &&
					x.kind === 'init' &&
					!x.computed &&
					(x.key.type === 'Identifier' ? x.key.name : x.key.value) === key
			);
			if (p === undefined) return null;
			n = bare(p.value);
		} else return null;
	}
	return n;
}

/** The module's names whose value the build does not read as declared: a name some code writes,
 *  or writes a member of; and a const object or list that is exported or used other than by a
 *  member read of a primitive in it or as an argument of a call the build reads (a maker's, a
 *  `$machine`'s), since any other use may change it. */
function unread(mod: Module): ReadonlySet<string> {
	const known = UNREAD.get(mod.root);
	if (known !== undefined) return known;
	const out = new Set<string>();
	const literals = new Map<string, N>();
	const makers = new Map<string, string>();
	for (const [name, decl] of mod.root.declarations as Map<string, N>) {
		if (decl.type !== 'VariableDeclaration' || decl.kind !== 'const') continue;
		const d = (decl.declarations as Array<N>).find(
			(x) => x.id.type === 'Identifier' && x.id.name === name
		);
		const init = bare(d?.init);
		if (init?.type === 'ObjectExpression' || init?.type === 'ArrayExpression')
			literals.set(name, init);
	}
	for (const statement of mod.program.body as Array<N>) {
		if (
			statement.type === 'ExportNamedDeclaration' &&
			statement.declaration?.type === 'VariableDeclaration'
		)
			for (const d of statement.declaration.declarations as Array<N>)
				for (const name of extract_names(d.id)) if (literals.has(name)) out.add(name);
		if (statement.type === 'ImportDeclaration' && statement.source.value === RUNTIME)
			for (const s of statement.specifiers as Array<N>)
				if (s.type === 'ImportSpecifier' && s.importKind !== 'type')
					makers.set(s.local.name, s.imported.name ?? s.imported.value);
	}
	const maker_of = (callee: N, scope: Scope): string | null => {
		const n = bare(callee);
		if (n?.type === 'Identifier')
			return scope.find_owner(n.name) === mod.root ? (makers.get(n.name) ?? null) : null;
		if (n?.type === 'CallExpression' && n.arguments.length === 0) {
			const k = bare(n.callee);
			if (k?.type !== 'MemberExpression' || k.computed || k.property.name !== 'keyed') return null;
			const of = maker_of(k.object, scope);
			return of === null ? null : `${of}.keyed`;
		}
		return null;
	};
	/** Whether a call is one the build reads its arguments in, and passes them to ogygia alone. */
	const read_call = (call: N, scope: Scope): boolean => {
		const callee = bare(call.callee);
		if (
			callee?.type === 'CallExpression' &&
			bare(callee.callee)?.type === 'Identifier' &&
			bare(callee.callee).name === '$machine' &&
			scope.find_owner('$machine') === null
		)
			return true;
		const name = maker_of(callee, scope);
		return name !== null && MAKERS.has(name);
	};
	/** Whether the read of literal const `id`, under `path`, cannot change it. */
	const still = (id: N, init: N, path: ReadonlyArray<N>, scope: Scope): boolean => {
		let child = id;
		let i = path.length - 1;
		if (path[i]?.type === 'TSTypeQuery' || path[i]?.type === 'TSQualifiedName') return true;
		const keys: Array<string | number | null> = [];
		for (
			let p = path[i];
			wraps(p, child) || (p?.type === 'MemberExpression' && p.object === child);
			p = path[--i]
		) {
			if (p.type === 'MemberExpression')
				keys.push(
					!p.computed
						? (p.property.name as string)
						: p.property.type === 'Literal' &&
							  (typeof p.property.value === 'string' || typeof p.property.value === 'number')
							? (p.property.value as string | number)
							: null
				);
			child = p;
		}
		const parent = path[i];
		if (keys.length > 0)
			return (
				!(parent?.type === 'CallExpression' && parent.callee === child) &&
				!(parent?.type === 'TaggedTemplateExpression' && parent.tag === child) &&
				settled(at(init, keys))
			);
		for (
			let p = path[i];
			wraps(p, child) ||
			(p?.type === 'Property' && p.value === child && !p.computed) ||
			(p?.type === 'ObjectExpression' && (p.properties as Array<N>).includes(child)) ||
			(p?.type === 'ArrayExpression' && (p.elements as Array<N>).includes(child));
			p = path[--i]
		)
			child = p;
		const call = path[i];
		return (
			call?.type === 'CallExpression' &&
			(call.arguments as Array<N>).includes(child) &&
			read_call(call, scope)
		);
	};
	const target = (node: N, scope: Scope): void => {
		let n = node;
		while (n?.type === 'MemberExpression' || bare(n) !== n)
			n = n.type === 'MemberExpression' ? n.object : n.expression;
		switch (n?.type) {
			case 'Identifier':
				if (scope.find_owner(n.name) === mod.root) out.add(n.name);
				return;
			case 'ObjectPattern':
				for (const p of n.properties as Array<N>)
					target(p.type === 'RestElement' ? p.argument : p.value, scope);
				return;
			case 'ArrayPattern':
				for (const el of n.elements as Array<N>) if (el !== null) target(el, scope);
				return;
			case 'AssignmentPattern':
				target(n.left, scope);
				return;
			case 'RestElement':
				target(n.argument, scope);
				return;
			default:
				return;
		}
	};
	walk(mod.program as N, mod.root, {
		_(n: N, { state, next, path }: { state: Scope; next: (s: Scope) => void; path: Array<N> }) {
			const scope = mod.scopes.get(n) ?? state;
			if (n.type === 'Identifier') {
				const init = literals.get(n.name);
				const parent = path.at(-1);
				if (
					init !== undefined &&
					parent !== undefined &&
					isReference(n, parent) &&
					!(parent.type === 'VariableDeclarator' && parent.id === n) &&
					scope.find_owner(n.name) === mod.root &&
					!still(n, init, path, scope)
				)
					out.add(n.name);
			} else if (n.type === 'AssignmentExpression') target(n.left, scope);
			else if (n.type === 'UpdateExpression') target(n.argument, scope);
			else if (n.type === 'UnaryExpression' && n.operator === 'delete') target(n.argument, scope);
			else if (
				(n.type === 'ForInStatement' || n.type === 'ForOfStatement') &&
				n.left.type !== 'VariableDeclaration'
			)
				target(n.left, scope);
			next(scope);
		}
	});
	UNREAD.set(mod.root, out);
	return out;
}
