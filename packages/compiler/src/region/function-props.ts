import { collect_pattern_names } from '../free-vars.ts';
import type { SvelteNode } from './ir.ts';

/** The names the host's scripts bind to a function at the top level: a function declaration, or
 *  a variable that starts as an inline function. */
export function script_functions(scripts: SvelteNode[][]): ReadonlySet<string> {
	const out = new Set<string>();
	for (const body of scripts)
		for (const top of body) {
			const stmt = top.type === 'ExportNamedDeclaration' ? top.declaration : top;
			if (stmt?.type === 'FunctionDeclaration' && stmt.id) out.add(stmt.id.name);
			else if (stmt?.type === 'VariableDeclaration')
				for (const d of stmt.declarations ?? [])
					if (d.id?.type === 'Identifier' && is_inline_function(d.init)) out.add(d.id.name);
		}
	return out;
}

/** The attribute of an island's tag that hands it a function the build can see (inline, or a
 *  script function no template block shadows), or `null`. */
export function function_prop(
	node: SvelteNode,
	shadowed: ReadonlySet<string>,
	functions: ReadonlySet<string>
): SvelteNode | null {
	for (const attr of node.attributes ?? []) {
		if (attr.type !== 'Attribute') continue;
		const value = Array.isArray(attr.value) ? null : attr.value;
		const expr = value?.type === 'ExpressionTag' ? value.expression : null;
		if (!expr) continue;
		if (is_inline_function(expr)) return attr;
		if (expr.type === 'Identifier' && functions.has(expr.name) && !shadowed.has(expr.name))
			return attr;
	}
	return null;
}

/** The scope a template node's children see: `shadowed` plus the names the node binds for them. */
export function scope_inside(node: SvelteNode, shadowed: ReadonlySet<string>): ReadonlySet<string> {
	return with_names(shadowed, bound_by(node));
}

/** The scope a `{@const}` leaves its later siblings. */
export function scope_after_const(
	node: SvelteNode,
	shadowed: ReadonlySet<string>
): ReadonlySet<string> {
	return with_names(
		shadowed,
		(node.declaration?.declarations ?? []).map((d: SvelteNode) => d.id)
	);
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

function with_names(scope: ReadonlySet<string>, patterns: SvelteNode[]): ReadonlySet<string> {
	if (!patterns.some(Boolean)) return scope;
	const out = new Set(scope);
	for (const p of patterns) collect_pattern_names(p, out);
	return out;
}
