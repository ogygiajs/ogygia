/**
 * What a name the build reads is bound to. A name in a macro's argument is the binding in scope
 * where it is written, never the module's const of that name by spelling: a parameter, a local
 * (`const`, `let`, `var`) or a block's own name shadows it. The build reads a binding's value only
 * when it is the module's own and holds one value: a `const` written nowhere after (neither the
 * name nor a member of it), a function the module declares, or a name it imports. Anything else is
 * null: a value only the runtime has.
 *
 * @packageDocumentation
 */
import { moduleScopes, type N } from 'ogygia-internal-compilerkit';
import type { Scope } from 'periscopic';
import { walk } from 'zimmerframe';
import type { Compiler } from './compiler.ts';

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
	if (owner !== mod.root || written(mod).has(name)) return null;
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

const WRITTEN = new WeakMap<Scope, ReadonlySet<string>>();

/** The module's own names that some code writes, or writes a member of. */
function written(mod: Module): ReadonlySet<string> {
	const known = WRITTEN.get(mod.root);
	if (known !== undefined) return known;
	const out = new Set<string>();
	const target = (node: N, scope: Scope): void => {
		let n = node;
		while (
			n?.type === 'MemberExpression' ||
			n?.type === 'TSNonNullExpression' ||
			n?.type === 'TSAsExpression' ||
			n?.type === 'TSSatisfiesExpression' ||
			n?.type === 'ParenthesizedExpression'
		)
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
		_(n: N, { state, next }: { state: Scope; next: (s: Scope) => void }) {
			const scope = mod.scopes.get(n) ?? state;
			if (n.type === 'AssignmentExpression') target(n.left, scope);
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
	WRITTEN.set(mod.root, out);
	return out;
}
