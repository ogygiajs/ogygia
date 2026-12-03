import { collect_pattern_names } from '../free-vars.ts';
import type { SvelteNode } from './ir.ts';

/** What each name in reach of a template node holds: `true` for a function the build can see,
 *  `false` for a name a block binds (it shadows any function of that name). */
export type FunctionScope = ReadonlyMap<string, boolean>;

/** The host scripts' scope: the names they bind to a function at the top level (a function
 *  declaration, or a variable that starts as an inline function). */
export function script_functions(scripts: SvelteNode[][]): FunctionScope {
	const out = new Map<string, boolean>();
	for (const body of scripts)
		for (const top of body) {
			const stmt = top.type === 'ExportNamedDeclaration' ? top.declaration : top;
			if (stmt?.type === 'FunctionDeclaration' && stmt.id) out.set(stmt.id.name, true);
			else if (stmt?.type === 'VariableDeclaration')
				for (const d of stmt.declarations ?? [])
					if (d.id?.type === 'Identifier' && is_inline_function(d.init)) out.set(d.id.name, true);
		}
	return out;
}

/** The attribute of an island's tag that hands it a function the build can see (inline, or a
 *  name `scope` holds a function under), or `null`. */
export function function_prop(node: SvelteNode, scope: FunctionScope): SvelteNode | null {
	for (const attr of node.attributes ?? []) {
		if (attr.type !== 'Attribute') continue;
		const value = Array.isArray(attr.value) ? null : attr.value;
		const expr = value?.type === 'ExpressionTag' ? value.expression : null;
		if (!expr) continue;
		if (is_inline_function(expr)) return attr;
		if (expr.type === 'Identifier' && scope.get(expr.name) === true) return attr;
	}
	return null;
}

/** The scope a template node's children see: the names it binds for them shadow. */
export function scope_inside(node: SvelteNode, scope: FunctionScope): FunctionScope {
	const bound = new Set<string>();
	for (const p of bound_by(node)) collect_pattern_names(p, bound);
	if (bound.size === 0) return scope;
	const out = new Map(scope);
	for (const name of bound) out.set(name, false);
	return out;
}

/** The scope a `{@const}` leaves its later siblings: a declarator that starts as an inline
 *  function names a function, any other shadows. */
export function scope_after_const(node: SvelteNode, scope: FunctionScope): FunctionScope {
	const out = new Map(scope);
	for (const d of node.declaration?.declarations ?? []) {
		const names = new Set<string>();
		collect_pattern_names(d.id, names);
		const fn = d.id?.type === 'Identifier' && is_inline_function(d.init);
		for (const name of names) out.set(name, fn);
	}
	return out;
}

function is_inline_function(expr: SvelteNode | null | undefined): boolean {
	return expr?.type === 'ArrowFunctionExpression' || expr?.type === 'FunctionExpression';
}

function bound_by(node: SvelteNode): SvelteNode[] {
	switch (node.type) {
		case 'EachBlock':
			return [node.context, node.index ? { type: 'Identifier', name: node.index } : null];
		case 'AwaitBlock':
			return [node.value, node.error];
		case 'SnippetBlock':
			return node.parameters ?? [];
		default:
			return let_bindings(node);
	}
}

function let_bindings(node: SvelteNode): SvelteNode[] {
	const out: SvelteNode[] = [];
	for (const a of node.attributes ?? [])
		if (a.type === 'LetDirective') out.push(a.expression ?? { type: 'Identifier', name: a.name });
	return out;
}
